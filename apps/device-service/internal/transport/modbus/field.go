package modbus

import (
	"context"
	"fmt"
	"math"

	"github.com/edgexfoundry/go-mod-core-contracts/v4/models"

	"github.com/anatolii-semochko/iot-nexus-edge/apps/device-service/internal/transport"
)

// FieldValue is a Modbus field write to an emulated line (transport/field.go):
// a unit's table at a register gets the words (registers) or bits (coils,
// discrete inputs) the device would hold. The emulator's side - emulated.go.
type FieldValue struct {
	Unit     uint8    `json:"unit"`
	Table    string   `json:"table"`
	Register uint16   `json:"register"`
	Words    []uint16 `json:"words,omitempty"`
	Bits     []bool   `json:"bits,omitempty"`
}

// FieldWrite implements transport.FieldWriter: the value encoded by the
// device's mapping (as Write would, any table - the field fills read-only
// tables too) and sent to the line's emulator. A SunSpec value gets its scale
// factor register set to 0 with it (the raw value is then the value itself).
func (t *Transport) FieldWrite(deviceName string, props models.ProtocolProperties, attrs map[string]any, value any) error {
	cfg, err := configFrom(props)
	if err != nil {
		return err
	}
	link := cfg.line().key()
	var bus transport.BusSettings
	ok := false
	if t.buses != nil {
		if l, isLoaded := t.buses.(transport.LoadedSource); isLoaded && !l.Loaded() {
			return transport.ErrBusesPending
		}
		bus, ok = t.buses.Bus(t.Name(), link)
	}
	if !ok || bus.Emulator == "" {
		return fmt.Errorf("%s (%s): %w", deviceName, link, transport.ErrNotEmulated)
	}
	m, err := cfg.mappingOf(attrs)
	if err != nil {
		return err
	}
	v, err := fromResource(value)
	if err != nil {
		return err
	}
	values, err := fieldValues(cfg.UnitID, m, v)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), transport.FieldCallTimeout)
	defer cancel()
	for _, fv := range values {
		if err := transport.PostEmulator(ctx, bus.Emulator, "field", fv); err != nil {
			return err
		}
	}
	return nil
}

// fieldValues is what a field write puts into the unit's memory: the value's
// registers (or bit), and a SunSpec value's scale factor 0 first.
func fieldValues(unit uint8, m resourceMapping, v float64) ([]FieldValue, error) {
	if m.isBit() {
		return []FieldValue{{Unit: unit, Table: m.Table, Register: m.Register, Bits: []bool{v != 0}}}, nil
	}
	raw := (v - m.Offset) / m.Scale
	if math.IsNaN(raw) || math.IsInf(raw, 0) {
		return nil, fmt.Errorf("value %v cannot be written", v)
	}
	words, err := encodeRaw(m, raw)
	if err != nil {
		return nil, err
	}
	out := []FieldValue{}
	if m.ScaleFactor != nil {
		out = append(out, FieldValue{Unit: unit, Table: m.Table, Register: *m.ScaleFactor, Words: []uint16{0}})
	}
	return append(out, FieldValue{Unit: unit, Table: m.Table, Register: m.Register, Words: words}), nil
}
