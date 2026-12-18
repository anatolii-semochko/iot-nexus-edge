// Package exportmap is a modbus-server process's export map: which device
// values a Modbus client sees at which registers of the process's unit id,
// and how a value becomes registers and back (the process config's schema -
// devices/processes/modbus-server/api.ts).
package exportmap

import (
	"encoding/json"
	"fmt"
	"math"
	"sort"
)

// Tables.
const (
	Holding  = "holding"
	Input    = "input"
	Coil     = "coil"
	Discrete = "discrete"
)

// Tag is one exported value.
type Tag struct {
	Name        string  `json:"name"`
	DeviceID    int     `json:"deviceId"`
	Table       string  `json:"table"`
	Register    int     `json:"register"`
	RawType     string  `json:"rawType"`
	WordOrder   string  `json:"wordOrder"`
	Scale       float64 `json:"scale"`
	Write       bool    `json:"write"`
	Description string  `json:"description"`
}

// IsBit tells a one-bit tag (a coil, a discrete input).
func (t Tag) IsBit() bool { return t.Table == Coil || t.Table == Discrete }

// Words is how many 16-bit registers the tag takes (1 for a bit).
func (t Tag) Words() int {
	if t.IsBit() || t.RawType == "int16" || t.RawType == "uint16" {
		return 1
	}
	return 2
}

// Writable tells whether a client may write the tag (its table allows it).
func (t Tag) Writable() bool { return t.Write && (t.Table == Holding || t.Table == Coil) }

// Map is one process's export map, indexed by address.
type Map struct {
	ProcessID   int
	ProcessName string
	UnitID      uint8
	Writes      bool
	Tags        []Tag
	// at[table][address] - the tag covering the address and the word of it (0 - the first)
	at map[string]map[uint16]slot
}

type slot struct {
	tag  int
	word int
}

type rawConfig struct {
	UnitID *int  `json:"unitId"`
	Writes bool  `json:"writes"`
	Tags   []Tag `json:"tags"`
}

// Parse builds a process's map from its config; problems - the tags left out
// and why (an overlap, a bad type), for the process's warnings.
func Parse(processID int, name string, config json.RawMessage) (*Map, []string) {
	var rc rawConfig
	var problems []string
	if len(config) > 0 {
		if err := json.Unmarshal(config, &rc); err != nil {
			return nil, []string{fmt.Sprintf("the config is not an export map: %s", err)}
		}
	}
	unit := 1
	if rc.UnitID != nil {
		unit = *rc.UnitID
	}
	if unit < 1 || unit > 247 {
		return nil, []string{fmt.Sprintf("unit id %d is outside 1-247", unit)}
	}
	m := &Map{ProcessID: processID, ProcessName: name, UnitID: uint8(unit), Writes: rc.Writes, at: map[string]map[uint16]slot{}}
	for _, t := range rc.Tags {
		if t.Table == "" {
			t.Table = Holding
		}
		if t.RawType == "" {
			t.RawType = "float32"
		}
		if t.WordOrder == "" {
			t.WordOrder = "big"
		}
		if t.Scale == 0 {
			t.Scale = 1
		}
		if err := t.check(); err != nil {
			problems = append(problems, fmt.Sprintf("tag %q: %s", t.Name, err))
			continue
		}
		idx := m.at[t.Table]
		if idx == nil {
			idx = map[uint16]slot{}
			m.at[t.Table] = idx
		}
		clash := ""
		for w := 0; w < t.Words(); w++ {
			if s, ok := idx[uint16(t.Register+w)]; ok {
				clash = m.Tags[s.tag].Name
				break
			}
		}
		if clash != "" {
			problems = append(problems, fmt.Sprintf("tag %q: %s %d overlaps tag %q", t.Name, t.Table, t.Register, clash))
			continue
		}
		m.Tags = append(m.Tags, t)
		for w := 0; w < t.Words(); w++ {
			idx[uint16(t.Register+w)] = slot{tag: len(m.Tags) - 1, word: w}
		}
	}
	return m, problems
}

func (t Tag) check() error {
	switch t.Table {
	case Holding, Input, Coil, Discrete:
	default:
		return fmt.Errorf("unknown table %q", t.Table)
	}
	switch t.RawType {
	case "int16", "uint16", "int32", "uint32", "float32":
	default:
		return fmt.Errorf("unknown rawType %q", t.RawType)
	}
	if t.WordOrder != "big" && t.WordOrder != "little" {
		return fmt.Errorf("unknown wordOrder %q", t.WordOrder)
	}
	if t.DeviceID <= 0 {
		return fmt.Errorf("no device")
	}
	if t.Register < 0 || t.Register+t.Words()-1 > 65535 {
		return fmt.Errorf("register %d is outside 0-65535", t.Register)
	}
	return nil
}

// DeviceIDs is every device the map exports, sorted.
func (m *Map) DeviceIDs() []int {
	seen := map[int]bool{}
	var out []int
	for _, t := range m.Tags {
		if !seen[t.DeviceID] {
			seen[t.DeviceID] = true
			out = append(out, t.DeviceID)
		}
	}
	sort.Ints(out)
	return out
}

// Span is a tag's part of a request: the tag, its first address, the
// request's words / bits from offset.
type Span struct {
	Tag    Tag
	Offset int // the tag's first word's index in the request
}

// Cover is the tags a request of `quantity` addresses from `addr` touches,
// in order; ok is false when an address in the range belongs to no tag, or
// the range cuts a tag in two (a client must read / write a tag whole).
func (m *Map) Cover(table string, addr, quantity uint16) ([]Span, bool) {
	idx := m.at[table]
	var out []Span
	for i := 0; i < int(quantity); {
		s, ok := idx[uint16(int(addr)+i)]
		if !ok || s.word != 0 {
			return nil, false
		}
		t := m.Tags[s.tag]
		if i+t.Words() > int(quantity) {
			return nil, false
		}
		out = append(out, Span{Tag: t, Offset: i})
		i += t.Words()
	}
	return out, true
}

// Encode is a value's registers for the tag: value / scale, rounded for an
// integer type, clamped to its range.
func Encode(t Tag, value float64) []uint16 {
	raw := value / t.Scale
	var bits uint32
	switch t.RawType {
	case "int16":
		return []uint16{uint16(int16(clamp(math.Round(raw), math.MinInt16, math.MaxInt16)))}
	case "uint16":
		return []uint16{uint16(clamp(math.Round(raw), 0, math.MaxUint16))}
	case "int32":
		bits = uint32(int32(clamp(math.Round(raw), math.MinInt32, math.MaxInt32)))
	case "uint32":
		bits = uint32(clamp(math.Round(raw), 0, math.MaxUint32))
	default: // float32
		bits = math.Float32bits(float32(raw))
	}
	hi, lo := uint16(bits>>16), uint16(bits)
	if t.WordOrder == "little" {
		return []uint16{lo, hi}
	}
	return []uint16{hi, lo}
}

// Decode is the value a client's registers carry for the tag (raw * scale).
func Decode(t Tag, regs []uint16) float64 {
	var raw float64
	switch t.RawType {
	case "int16":
		raw = float64(int16(regs[0]))
	case "uint16":
		raw = float64(regs[0])
	default:
		hi, lo := regs[0], regs[1]
		if t.WordOrder == "little" {
			hi, lo = lo, hi
		}
		bits := uint32(hi)<<16 | uint32(lo)
		switch t.RawType {
		case "int32":
			raw = float64(int32(bits))
		case "uint32":
			raw = float64(bits)
		default:
			raw = float64(math.Float32frombits(bits))
		}
	}
	return raw * t.Scale
}

func clamp(v, lo, hi float64) float64 {
	return math.Max(lo, math.Min(hi, v))
}
