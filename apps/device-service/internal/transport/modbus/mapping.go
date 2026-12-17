package modbus

import (
	"fmt"
	"strconv"
	"strings"
)

// Modbus data tables (the function codes that read / write them).
const (
	tableHolding  = "holding"  // 0x03 read, 0x06 / 0x10 write
	tableInput    = "input"    // 0x04 read only
	tableCoil     = "coil"     // 0x01 read, 0x05 write
	tableDiscrete = "discrete" // 0x02 read only
)

// resourceMapping is where a device resource lives in the device's register
// map and how its raw value becomes the resource's value. Declared per
// resource in the device profile's `attributes:` block, e.g.:
//
//	deviceResources:
//	  - name: Power
//	    properties:
//	      valueType: Float32
//	      readWrite: R
//	      units: W
//	    attributes:
//	      table: input        # holding (default) / input / coil / discrete
//	      register: "0x0C"    # 0-based protocol address
//	      rawType: float32    # int16 / uint16 / int32 / uint32 / float32 / int64 / uint64 / float64
//	      wordOrder: big      # big (default): the high word first / little
//	      scale: "1"          # value = raw * scale + offset
//	      offset: "0"
//	      scaleFactorRegister: "40084" # SunSpec: an int16 register in the same
//	                          # table, value = raw * 10^sf * scale + offset
//
// Register maps state their own word order and scaling (a meter's energy as
// uint32 in 0.1 kWh, an inverter's power as int16 with a scale factor) - the
// profile copies them as the manufacturer documents them.
type resourceMapping struct {
	Table     string
	Register  uint16
	RawType   string
	WordOrder string
	Scale     float64
	Offset    float64
	// ScaleFactor is the SunSpec scale-factor register (nil - none): the
	// device reports its own power of ten next to the value
	ScaleFactor *uint16
}

// placeKeys are the mapping keys a device's transport properties may set
// over its profile's attributes.
var placeKeys = []string{"table", "register", "rawType", "wordOrder", "scale", "offset", "scaleFactorRegister"}

func (m resourceMapping) isBit() bool { return m.Table == tableCoil || m.Table == tableDiscrete }

func (m resourceMapping) writable() bool { return m.Table == tableHolding || m.Table == tableCoil }

// mappingOf resolves a resource's location from its attributes; the
// device's own place keys override the profile's.
func (c deviceConfig) mappingOf(profileAttrs map[string]any) (resourceMapping, error) {
	attrs := profileAttrs
	if len(c.Place) > 0 {
		attrs = make(map[string]any, len(profileAttrs)+len(c.Place))
		for k, v := range profileAttrs {
			attrs[k] = v
		}
		for k, v := range c.Place {
			attrs[k] = v
		}
	}
	m := resourceMapping{Table: tableHolding, WordOrder: "big", Scale: 1}

	if t := strings.ToLower(attr(attrs, "table")); t != "" {
		switch t {
		case tableHolding, tableInput, tableCoil, tableDiscrete:
			m.Table = t
		default:
			return resourceMapping{}, fmt.Errorf("invalid %q attribute %q: holding, input, coil or discrete", "table", t)
		}
	}

	if attr(attrs, "register") == "" {
		return resourceMapping{}, fmt.Errorf("resource is missing required %q attribute", "register")
	}
	r, err := parseRegister(attr(attrs, "register"))
	if err != nil {
		return resourceMapping{}, err
	}
	m.Register = r

	if m.isBit() {
		m.RawType = rawBool
		return m, nil
	}

	m.RawType = strings.ToLower(attr(attrs, "rawType"))
	if m.RawType == "" {
		m.RawType = rawUint16
	}
	if _, err := registerCount(m.RawType); err != nil {
		return resourceMapping{}, err
	}

	if w := strings.ToLower(attr(attrs, "wordOrder")); w != "" {
		if w != "big" && w != "little" {
			return resourceMapping{}, fmt.Errorf("invalid %q attribute %q: big or little", "wordOrder", w)
		}
		m.WordOrder = w
	}

	if raw := attr(attrs, "scaleFactorRegister"); raw != "" {
		if m.Table != tableHolding && m.Table != tableInput {
			return resourceMapping{}, fmt.Errorf("%q needs a register table", "scaleFactorRegister")
		}
		sf, err := parseRegister(raw)
		if err != nil {
			return resourceMapping{}, err
		}
		m.ScaleFactor = &sf
	}

	if m.Scale, err = floatAttr(attrs, "scale", 1); err != nil {
		return resourceMapping{}, err
	}
	if m.Scale == 0 {
		return resourceMapping{}, fmt.Errorf("invalid %q attribute: must not be 0", "scale")
	}
	if m.Offset, err = floatAttr(attrs, "offset", 0); err != nil {
		return resourceMapping{}, err
	}
	return m, nil
}

func attr(attrs map[string]any, key string) string {
	raw, ok := attrs[key]
	if !ok || raw == nil {
		return ""
	}
	return strings.TrimSpace(fmt.Sprintf("%v", raw))
}

func floatAttr(attrs map[string]any, key string, fallback float64) (float64, error) {
	raw := attr(attrs, key)
	if raw == "" {
		return fallback, nil
	}
	f, err := strconv.ParseFloat(raw, 64)
	if err != nil {
		return 0, fmt.Errorf("invalid %q attribute %q: a number", key, raw)
	}
	return f, nil
}
