// Package canopen is the interface-service's CANopen adapter: every
// canopen-device process is one CANopen node (CiA 301) on a CAN bus - its
// tags as objects of the manufacturer area of its object dictionary, read and
// written by expedited SDO; a TPDO with chosen values in the operational state;
// the NMT state machine and its heartbeat; an EDS file of the dictionary for a
// PLC's or a configuration tool's import. A write from outside is the command
// of the person the process acts for.
package canopen

import (
	"encoding/binary"
	"encoding/json"
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"
)

// Tag is one exported object (devices/processes/canopen-device/api.ts).
type Tag struct {
	Name        string  `json:"name"`
	DeviceID    int     `json:"deviceId"`
	Index       string  `json:"index"` // "0x2001" - the manufacturer area 0x2000-0x5FFF
	Subindex    int     `json:"subindex"`
	DataType    string  `json:"dataType"`
	Scale       float64 `json:"scale"`
	Write       bool    `json:"write"`
	Description string  `json:"description"`

	index uint16
}

// Config is one node: the process's config.
type Config struct {
	ProcessID   int
	ProcessName string
	Bus         string `json:"bus"`
	NodeID      int    `json:"nodeId"`
	HeartbeatMs int    `json:"heartbeatMs"`
	Writes      bool   `json:"writes"`
	TPDO        struct {
		PeriodMs int      `json:"periodMs"`
		Tags     []string `json:"tags"`
	} `json:"tpdo"`
	Tags []Tag `json:"tags"`
}

// the CiA 301 basic data types used for values: their size and their code (the EDS's DataType)
var dataTypes = map[string]struct {
	size int
	code uint16
}{
	"bool": {1, 0x0001}, "int8": {1, 0x0002}, "int16": {2, 0x0003}, "int32": {4, 0x0004},
	"uint8": {1, 0x0005}, "uint16": {2, 0x0006}, "uint32": {4, 0x0007}, "real32": {4, 0x0008},
}

func parseIndex(s string) (uint16, error) {
	s = strings.TrimSpace(strings.ToLower(s))
	base := 10
	if strings.HasPrefix(s, "0x") {
		s, base = s[2:], 16
	}
	v, err := strconv.ParseUint(s, base, 16)
	return uint16(v), err
}

func key(index uint16, sub uint8) uint32 { return uint32(index)<<8 | uint32(sub) }

// Parse builds a node's config; problems - the tags left out and why.
func Parse(processID int, name string, raw json.RawMessage) (*Config, []string) {
	c := &Config{}
	if len(raw) > 0 {
		if err := json.Unmarshal(raw, c); err != nil {
			return nil, []string{fmt.Sprintf("the config is not a CANopen map: %s", err)}
		}
	}
	c.ProcessID, c.ProcessName = processID, name
	if c.Bus == "" || c.NodeID < 1 || c.NodeID > 127 {
		return nil, []string{"bus and nodeId (1-127) are required"}
	}
	if c.HeartbeatMs <= 0 {
		c.HeartbeatMs = 1000
	}
	if c.TPDO.PeriodMs <= 0 {
		c.TPDO.PeriodMs = 1000
	}
	var problems []string
	seen := map[uint32]string{}
	tags := c.Tags[:0]
	for _, t := range c.Tags {
		if t.DataType == "" {
			t.DataType = "real32"
		}
		if t.Scale == 0 {
			t.Scale = 1
		}
		idx, err := parseIndex(t.Index)
		switch {
		case err != nil || idx < 0x2000 || idx > 0x5FFF:
			problems = append(problems, fmt.Sprintf("tag %q: index %q is outside the manufacturer area 0x2000-0x5FFF", t.Name, t.Index))
			continue
		case t.Subindex < 0 || t.Subindex > 254:
			problems = append(problems, fmt.Sprintf("tag %q: subindex %d", t.Name, t.Subindex))
			continue
		case t.DeviceID <= 0 || t.Name == "":
			problems = append(problems, fmt.Sprintf("tag %q: no name or device", t.Name))
			continue
		}
		if _, ok := dataTypes[t.DataType]; !ok {
			problems = append(problems, fmt.Sprintf("tag %q: unknown dataType %q", t.Name, t.DataType))
			continue
		}
		k := key(idx, uint8(t.Subindex))
		if other, taken := seen[k]; taken {
			problems = append(problems, fmt.Sprintf("tag %q: 0x%04X:%02X is taken by %q", t.Name, idx, t.Subindex, other))
			continue
		}
		seen[k] = t.Name
		t.index = idx
		tags = append(tags, t)
	}
	sort.SliceStable(tags, func(i, j int) bool {
		return key(tags[i].index, uint8(tags[i].Subindex)) < key(tags[j].index, uint8(tags[j].Subindex))
	})
	c.Tags = tags
	// the TPDO's tags: known, at most 8 bytes together
	var tp []string
	bytes := 0
	for _, n := range c.TPDO.Tags {
		t := c.tag(n)
		if t == nil {
			problems = append(problems, fmt.Sprintf("TPDO: no tag %q", n))
			continue
		}
		size := dataTypes[t.DataType].size
		if bytes+size > 8 {
			problems = append(problems, fmt.Sprintf("TPDO: %q doesn't fit into 8 bytes", n))
			continue
		}
		bytes += size
		tp = append(tp, n)
	}
	c.TPDO.Tags = tp
	return c, problems
}

// records is the highest subindex of every index whose tags use subindexes
// above 0 and none at 0 - such an index is a record, its sub 0 the count.
func (c *Config) records() map[uint16]uint8 {
	out := map[uint16]uint8{}
	zero := map[uint16]bool{}
	for _, t := range c.Tags {
		if t.Subindex == 0 {
			zero[t.index] = true
		} else if uint8(t.Subindex) > out[t.index] {
			out[t.index] = uint8(t.Subindex)
		}
	}
	for idx := range zero {
		delete(out, idx)
	}
	return out
}

func (c *Config) tag(name string) *Tag {
	for i := range c.Tags {
		if c.Tags[i].Name == name {
			return &c.Tags[i]
		}
	}
	return nil
}

// DeviceIDs is the devices the node exports.
func (c *Config) DeviceIDs() []int {
	out := make([]int, 0, len(c.Tags))
	for _, t := range c.Tags {
		out = append(out, t.DeviceID)
	}
	return out
}

// encode is a value as a tag's bytes (raw = value / scale; integers rounded and clamped).
func encode(t Tag, v float64) []byte {
	raw := v / t.Scale
	clamp := func(lo, hi float64) float64 { return math.Max(lo, math.Min(hi, math.Round(raw))) }
	switch t.DataType {
	case "bool":
		if raw != 0 {
			return []byte{1}
		}
		return []byte{0}
	case "int8":
		return []byte{byte(int8(clamp(math.MinInt8, math.MaxInt8)))}
	case "uint8":
		return []byte{byte(clamp(0, math.MaxUint8))}
	case "int16":
		return binary.LittleEndian.AppendUint16(nil, uint16(int16(clamp(math.MinInt16, math.MaxInt16))))
	case "uint16":
		return binary.LittleEndian.AppendUint16(nil, uint16(clamp(0, math.MaxUint16)))
	case "int32":
		return binary.LittleEndian.AppendUint32(nil, uint32(int32(clamp(math.MinInt32, math.MaxInt32))))
	case "uint32":
		return binary.LittleEndian.AppendUint32(nil, uint32(clamp(0, math.MaxUint32)))
	}
	return binary.LittleEndian.AppendUint32(nil, math.Float32bits(float32(raw)))
}

// decode is a tag's bytes as a value (raw * scale).
func decode(t Tag, b []byte) float64 {
	var raw float64
	switch t.DataType {
	case "bool", "uint8":
		raw = float64(b[0])
	case "int8":
		raw = float64(int8(b[0]))
	case "int16":
		raw = float64(int16(binary.LittleEndian.Uint16(b)))
	case "uint16":
		raw = float64(binary.LittleEndian.Uint16(b))
	case "int32":
		raw = float64(int32(binary.LittleEndian.Uint32(b)))
	case "uint32":
		raw = float64(binary.LittleEndian.Uint32(b))
	default:
		raw = float64(math.Float32frombits(binary.LittleEndian.Uint32(b)))
	}
	return raw * t.Scale
}
