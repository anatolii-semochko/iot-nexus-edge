package modbus

import (
	"fmt"
	"math"

	"github.com/edgexfoundry/go-mod-core-contracts/v4/common"
)

// Raw register types - how a register map stores a value.
const (
	rawBool    = "bool" // a coil or a discrete input
	rawInt16   = "int16"
	rawUint16  = "uint16"
	rawInt32   = "int32"
	rawUint32  = "uint32"
	rawFloat32 = "float32"
	rawInt64   = "int64"
	rawUint64  = "uint64"
	rawFloat64 = "float64"
)

// registerCount is how many 16-bit registers a raw type takes.
func registerCount(rawType string) (int, error) {
	switch rawType {
	case rawInt16, rawUint16:
		return 1, nil
	case rawInt32, rawUint32, rawFloat32:
		return 2, nil
	case rawInt64, rawUint64, rawFloat64:
		return 4, nil
	default:
		return 0, fmt.Errorf("invalid %q attribute %q: int16, uint16, int32, uint32, float32, int64, uint64 or float64", "rawType", rawType)
	}
}

// join packs registers into one 64-bit word. Each register is big-endian on
// the wire (the standard); wordOrder says which register holds the high word.
func join(regs []uint16, wordOrder string) uint64 {
	var v uint64
	for i := range regs {
		r := regs[i]
		if wordOrder == "little" {
			r = regs[len(regs)-1-i]
		}
		v = v<<16 | uint64(r)
	}
	return v
}

// split is join's inverse: n registers for the value's bits.
func split(v uint64, n int, wordOrder string) []uint16 {
	regs := make([]uint16, n)
	for i := n - 1; i >= 0; i-- {
		regs[i] = uint16(v)
		v >>= 16
	}
	if wordOrder == "little" {
		for i, j := 0, n-1; i < j; i, j = i+1, j-1 {
			regs[i], regs[j] = regs[j], regs[i]
		}
	}
	return regs
}

// decodeRaw turns the registers read into the raw number they encode.
func decodeRaw(m resourceMapping, regs []uint16) float64 {
	bits := join(regs, m.WordOrder)
	switch m.RawType {
	case rawInt16:
		return float64(int16(bits))
	case rawUint16:
		return float64(uint16(bits))
	case rawInt32:
		return float64(int32(bits))
	case rawUint32:
		return float64(uint32(bits))
	case rawFloat32:
		return float64(math.Float32frombits(uint32(bits)))
	case rawInt64:
		return float64(int64(bits))
	case rawUint64:
		return float64(bits)
	default: // rawFloat64
		return math.Float64frombits(bits)
	}
}

// encodeRaw is decodeRaw's inverse; integer types are rounded and must fit.
func encodeRaw(m resourceMapping, raw float64) ([]uint16, error) {
	n, _ := registerCount(m.RawType)
	if math.IsNaN(raw) || math.IsInf(raw, 0) {
		return nil, fmt.Errorf("value %v cannot be written", raw)
	}
	var bits uint64
	switch m.RawType {
	case rawFloat32:
		bits = uint64(math.Float32bits(float32(raw)))
	case rawFloat64:
		bits = math.Float64bits(raw)
	default:
		r := math.Round(raw)
		lo, hi := intRange(m.RawType)
		if r < lo || r > hi {
			return nil, fmt.Errorf("value %v is out of the %s register's range", raw, m.RawType)
		}
		if lo < 0 {
			bits = uint64(int64(r))
		} else {
			bits = uint64(r)
		}
		if n < 4 {
			bits &= 1<<(16*n) - 1
		}
	}
	return split(bits, n, m.WordOrder), nil
}

func intRange(rawType string) (float64, float64) {
	switch rawType {
	case rawInt16:
		return math.MinInt16, math.MaxInt16
	case rawUint16:
		return 0, math.MaxUint16
	case rawInt32:
		return math.MinInt32, math.MaxInt32
	case rawUint32:
		return 0, math.MaxUint32
	case rawInt64:
		return math.MinInt64, math.MaxInt64
	default: // rawUint64
		return 0, math.MaxUint64
	}
}

// toResource converts the scaled number into the resource's EdgeX value type.
func toResource(valueType string, v float64) (any, error) {
	switch valueType {
	case common.ValueTypeFloat32:
		return float32(v), nil
	case common.ValueTypeFloat64:
		return v, nil
	case common.ValueTypeBool:
		return v != 0, nil
	}
	r := math.Round(v)
	switch valueType {
	case common.ValueTypeInt8:
		return int8(r), checkRange(r, math.MinInt8, math.MaxInt8, valueType)
	case common.ValueTypeInt16:
		return int16(r), checkRange(r, math.MinInt16, math.MaxInt16, valueType)
	case common.ValueTypeInt32:
		return int32(r), checkRange(r, math.MinInt32, math.MaxInt32, valueType)
	case common.ValueTypeInt64:
		return int64(r), checkRange(r, math.MinInt64, math.MaxInt64, valueType)
	case common.ValueTypeUint8:
		return uint8(r), checkRange(r, 0, math.MaxUint8, valueType)
	case common.ValueTypeUint16:
		return uint16(r), checkRange(r, 0, math.MaxUint16, valueType)
	case common.ValueTypeUint32:
		return uint32(r), checkRange(r, 0, math.MaxUint32, valueType)
	case common.ValueTypeUint64:
		return uint64(r), checkRange(r, 0, math.MaxUint64, valueType)
	}
	return nil, fmt.Errorf("unsupported value type for Modbus mapping: %s", valueType)
}

func checkRange(v, lo, hi float64, valueType string) error {
	if v < lo || v > hi {
		return fmt.Errorf("value %v does not fit %s", v, valueType)
	}
	return nil
}

// fromResource is the number a command's value carries.
func fromResource(value any) (float64, error) {
	switch v := value.(type) {
	case bool:
		if v {
			return 1, nil
		}
		return 0, nil
	case float32:
		return float64(v), nil
	case float64:
		return v, nil
	case int8:
		return float64(v), nil
	case int16:
		return float64(v), nil
	case int32:
		return float64(v), nil
	case int64:
		return float64(v), nil
	case uint8:
		return float64(v), nil
	case uint16:
		return float64(v), nil
	case uint32:
		return float64(v), nil
	case uint64:
		return float64(v), nil
	}
	return 0, fmt.Errorf("unsupported value %T for Modbus", value)
}
