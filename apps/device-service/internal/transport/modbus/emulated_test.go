package modbus

import (
	"errors"
	"testing"
	"time"

	mb "github.com/simonvetter/modbus"
)

// the grid meter's map (node.yaml) plus a writable set point
var testPlaces = map[string]map[string]any{
	"voltage-l1": {"table": "holding", "register": 19000, "rawType": "float32"},
	"power":      {"table": "holding", "register": 19026, "rawType": "float32", "scale": 0.001},
	"setpoint":   {"table": "holding", "register": 100, "rawType": "int16", "writable": true},
	"relay":      {"table": "coil", "register": 0, "writable": true},
	"inverter":   {"table": "input", "register": 40083, "rawType": "int16", "scaleFactorRegister": 40084},
}

func newTestLine(t *testing.T) *EmulatedLine {
	t.Helper()
	u, err := NewEmulatedUnit(testPlaces)
	if err != nil {
		t.Fatal(err)
	}
	return NewEmulatedLine(map[uint8]*EmulatedUnit{1: u}, 10*time.Millisecond)
}

func TestEmulatedReadsTheField(t *testing.T) {
	l := newTestLine(t)
	m, _ := deviceConfig{}.mappingOf(testPlaces["power"])
	values, err := fieldValues(1, m, 12.5) // kW - the register holds W
	if err != nil {
		t.Fatal(err)
	}
	for _, v := range values {
		if err := l.Field(v); err != nil {
			t.Fatal(err)
		}
	}
	regs, err := l.HandleHoldingRegisters(&mb.HoldingRegistersRequest{UnitId: 1, Addr: 19026, Quantity: 2})
	if err != nil {
		t.Fatal(err)
	}
	if got := decodeRaw(m, regs) * m.Scale; got != 12.5 {
		t.Fatalf("read back %v, want 12.5", got)
	}
}

func TestEmulatedAnswersAsTheDevice(t *testing.T) {
	l := newTestLine(t)
	cases := []struct {
		name string
		err  error
		run  func() error
	}{
		{"an address outside the map", mb.ErrIllegalDataAddress, func() error {
			_, err := l.HandleHoldingRegisters(&mb.HoldingRegistersRequest{UnitId: 1, Addr: 19002, Quantity: 2})
			return err
		}},
		{"a range running past a value", mb.ErrIllegalDataAddress, func() error {
			_, err := l.HandleHoldingRegisters(&mb.HoldingRegistersRequest{UnitId: 1, Addr: 19000, Quantity: 3})
			return err
		}},
		{"a write to a measurement", mb.ErrIllegalDataAddress, func() error {
			_, err := l.HandleHoldingRegisters(&mb.HoldingRegistersRequest{UnitId: 1, Addr: 19000, Quantity: 2, IsWrite: true, Args: []uint16{1, 2}})
			return err
		}},
		{"a unit nobody emulates", mb.ErrGWTargetFailedToRespond, func() error {
			_, err := l.HandleHoldingRegisters(&mb.HoldingRegistersRequest{UnitId: 7, Addr: 19000, Quantity: 2})
			return err
		}},
		{"a write to a set point", nil, func() error {
			_, err := l.HandleHoldingRegisters(&mb.HoldingRegistersRequest{UnitId: 1, Addr: 100, Quantity: 1, IsWrite: true, Args: []uint16{820}})
			return err
		}},
		{"a coil write", nil, func() error {
			_, err := l.HandleCoils(&mb.CoilsRequest{UnitId: 1, Addr: 0, Quantity: 1, IsWrite: true, Args: []bool{true}})
			return err
		}},
		{"the SunSpec scale factor", nil, func() error {
			_, err := l.HandleInputRegisters(&mb.InputRegistersRequest{UnitId: 1, Addr: 40084, Quantity: 1})
			return err
		}},
	}
	for _, c := range cases {
		if err := c.run(); !errors.Is(err, c.err) {
			t.Errorf("%s: got %v, want %v", c.name, err, c.err)
		}
	}
}

func TestEmulatedFaults(t *testing.T) {
	l := newTestLine(t)
	read := func() error {
		_, err := l.HandleHoldingRegisters(&mb.HoldingRegistersRequest{UnitId: 1, Addr: 19000, Quantity: 2})
		return err
	}
	if err := l.SetFault(1, Fault{Mode: FaultException, Code: 0x04}); err != nil {
		t.Fatal(err)
	}
	if err := read(); !errors.Is(err, mb.ErrServerDeviceFailure) {
		t.Fatalf("exception fault: %v", err)
	}
	if err := l.SetFault(1, Fault{Mode: FaultSilent}); err != nil {
		t.Fatal(err)
	}
	start := time.Now()
	if err := read(); err == nil || time.Since(start) < 10*time.Millisecond {
		t.Fatalf("silent fault answered at once: %v", err)
	}
	if err := l.SetFault(1, Fault{Mode: FaultNone}); err != nil {
		t.Fatal(err)
	}
	if err := read(); err != nil {
		t.Fatalf("recovered: %v", err)
	}
	if err := l.SetFault(1, Fault{Mode: FaultException, Code: 9}); err == nil {
		t.Fatal("an unknown exception code taken")
	}
}

func TestEmulatedFieldChecks(t *testing.T) {
	l := newTestLine(t)
	if err := l.Field(FieldValue{Unit: 1, Table: "holding", Register: 19010, Words: []uint16{1}}); err == nil {
		t.Error("a field write outside the map taken")
	}
	if err := l.Field(FieldValue{Unit: 2, Table: "holding", Register: 19000, Words: []uint16{1, 2}}); err == nil {
		t.Error("a field write to a unit not emulated taken")
	}
	if err := l.Field(FieldValue{Unit: 1, Table: "coil", Register: 0, Words: []uint16{1}}); err == nil {
		t.Error("words for a coil taken")
	}
}

func TestEmulatedKeepsValues(t *testing.T) {
	l := newTestLine(t)
	if err := l.Field(FieldValue{Unit: 1, Table: "holding", Register: 19000, Words: []uint16{0x4366, 0}}); err != nil {
		t.Fatal(err)
	}
	data, changed, err := l.Snapshot()
	if err != nil || !changed {
		t.Fatalf("snapshot: %v %v", changed, err)
	}
	again := newTestLine(t)
	if err := again.Restore(data); err != nil {
		t.Fatal(err)
	}
	regs, err := again.HandleHoldingRegisters(&mb.HoldingRegistersRequest{UnitId: 1, Addr: 19000, Quantity: 2})
	if err != nil || regs[0] != 0x4366 {
		t.Fatalf("restored %v %v", regs, err)
	}
}
