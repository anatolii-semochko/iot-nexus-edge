package modbus

import (
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"sync"
	"time"

	mb "github.com/simonvetter/modbus"
)

// The server side of an emulated Modbus line (cmd/device-emulator, iot
// PLAN_SIMULATION.md 2026-12-21): the devices behind one listener, each a unit
// id with its register map from a description (a Library node type's node.yaml
// `modbus.registers`). It answers as the real device would: an address outside
// the map is exception 02, a write to a value the device only measures is 02
// too, a unit nobody emulates is 0B (the line acts as a gateway). The values
// come from the field side (field.go - the device-service encodes them), never
// from a master's write to a read-only register.

// EmulatedUnit is one emulated device: the addresses its map declares (true -
// a master may write it) and what each holds.
type EmulatedUnit struct {
	defined map[string]map[uint16]bool
	words   map[string]map[uint16]uint16
	bits    map[string]map[uint16]bool
}

// NewEmulatedUnit builds a device from its register map: role -> its place
// (the mapping keys - table, register, rawType, ...; `writable: true` - a
// setting a master may write, e.g. a set point).
func NewEmulatedUnit(places map[string]map[string]any) (*EmulatedUnit, error) {
	u := &EmulatedUnit{defined: map[string]map[uint16]bool{}, words: map[string]map[uint16]uint16{}, bits: map[string]map[uint16]bool{}}
	for _, table := range []string{tableHolding, tableInput, tableCoil, tableDiscrete} {
		u.defined[table] = map[uint16]bool{}
		u.words[table] = map[uint16]uint16{}
		u.bits[table] = map[uint16]bool{}
	}
	for role, place := range places {
		m, err := deviceConfig{}.mappingOf(place)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", role, err)
		}
		writable := strings.EqualFold(attr(place, "writable"), "true") && m.writable()
		count := 1
		if !m.isBit() {
			count, _ = registerCount(m.RawType)
		}
		for i := 0; i < count; i++ {
			u.defined[m.Table][m.Register+uint16(i)] = writable
		}
		if m.ScaleFactor != nil {
			if _, ok := u.defined[m.Table][*m.ScaleFactor]; !ok {
				u.defined[m.Table][*m.ScaleFactor] = false
			}
		}
	}
	return u, nil
}

// Fault modes of an emulated device (the field side's "fault").
const (
	FaultNone      = "none"
	FaultSilent    = "silent"    // no answer - the master times out
	FaultException = "exception" // every request answered with the code
)

// Fault is what an emulated device does instead of answering.
type Fault struct {
	Mode string `json:"mode"`
	Code uint8  `json:"code,omitempty"`
}

var exceptionErrors = map[uint8]error{
	0x01: mb.ErrIllegalFunction,
	0x02: mb.ErrIllegalDataAddress,
	0x03: mb.ErrIllegalDataValue,
	0x04: mb.ErrServerDeviceFailure,
	0x06: mb.ErrServerDeviceBusy,
	0x0A: mb.ErrGWPathUnavailable,
	0x0B: mb.ErrGWTargetFailedToRespond,
}

func (f Fault) check() error {
	switch f.Mode {
	case FaultNone, FaultSilent:
		return nil
	case FaultException:
		if _, ok := exceptionErrors[f.Code]; !ok {
			return fmt.Errorf("exception code %d: 1, 2, 3, 4, 6, 10 or 11", f.Code)
		}
		return nil
	}
	return fmt.Errorf("fault mode %q: none, silent or exception", f.Mode)
}

// EmulatedLine is the devices behind one listener; it is the listener's
// mb.RequestHandler. Safe for concurrent use.
type EmulatedLine struct {
	// silentHold - how long a silent device keeps a request unanswered
	silentHold time.Duration

	mu     sync.Mutex
	units  map[uint8]*EmulatedUnit
	faults map[uint8]Fault
	dirty  bool
	// faultChanged is closed (and replaced) on every fault change - a held
	// silent request ends then, not after the whole hold
	faultChanged chan struct{}
}

// NewEmulatedLine is a line of units (unit id -> device).
func NewEmulatedLine(units map[uint8]*EmulatedUnit, silentHold time.Duration) *EmulatedLine {
	return &EmulatedLine{silentHold: silentHold, units: units, faults: map[uint8]Fault{}, faultChanged: make(chan struct{})}
}

// serve finds the unit and applies its fault; a silent one holds the request
// (outside the lock) and then answers nothing useful.
func (l *EmulatedLine) serve(unitID uint8, fn func(u *EmulatedUnit) error) error {
	l.mu.Lock()
	u, ok := l.units[unitID]
	fault := l.faults[unitID]
	if !ok {
		l.mu.Unlock()
		return mb.ErrGWTargetFailedToRespond
	}
	switch fault.Mode {
	case FaultSilent:
		changed := l.faultChanged
		l.mu.Unlock()
		hold := time.NewTimer(l.silentHold)
		defer hold.Stop()
		select {
		case <-hold.C:
		case <-changed:
		}
		return mb.ErrGWTargetFailedToRespond
	case FaultException:
		l.mu.Unlock()
		return exceptionErrors[fault.Code]
	}
	defer l.mu.Unlock()
	return fn(u)
}

// span checks a master's request: every address declared, and writable for a write.
func (u *EmulatedUnit) span(table string, addr, qty uint16, write bool) error {
	if qty == 0 {
		return mb.ErrIllegalDataValue
	}
	for i := uint32(0); i < uint32(qty); i++ {
		a := uint32(addr) + i
		if a > 0xFFFF {
			return mb.ErrIllegalDataAddress
		}
		w, ok := u.defined[table][uint16(a)]
		if !ok || (write && !w) {
			return mb.ErrIllegalDataAddress
		}
	}
	return nil
}

func (l *EmulatedLine) registers(table string, unitID uint8, addr, qty uint16, write bool, args []uint16) ([]uint16, error) {
	var out []uint16
	err := l.serve(unitID, func(u *EmulatedUnit) error {
		if err := u.span(table, addr, qty, write); err != nil {
			return err
		}
		out = make([]uint16, qty)
		for i := range out {
			a := addr + uint16(i)
			if write {
				u.words[table][a] = args[i]
				l.dirty = true
			}
			out[i] = u.words[table][a]
		}
		return nil
	})
	return out, err
}

func (l *EmulatedLine) bitsOf(table string, unitID uint8, addr, qty uint16, write bool, args []bool) ([]bool, error) {
	var out []bool
	err := l.serve(unitID, func(u *EmulatedUnit) error {
		if err := u.span(table, addr, qty, write); err != nil {
			return err
		}
		out = make([]bool, qty)
		for i := range out {
			a := addr + uint16(i)
			if write {
				u.bits[table][a] = args[i]
				l.dirty = true
			}
			out[i] = u.bits[table][a]
		}
		return nil
	})
	return out, err
}

// HandleCoils implements mb.RequestHandler.
func (l *EmulatedLine) HandleCoils(req *mb.CoilsRequest) ([]bool, error) {
	return l.bitsOf(tableCoil, req.UnitId, req.Addr, req.Quantity, req.IsWrite, req.Args)
}

// HandleDiscreteInputs implements mb.RequestHandler.
func (l *EmulatedLine) HandleDiscreteInputs(req *mb.DiscreteInputsRequest) ([]bool, error) {
	return l.bitsOf(tableDiscrete, req.UnitId, req.Addr, req.Quantity, false, nil)
}

// HandleHoldingRegisters implements mb.RequestHandler.
func (l *EmulatedLine) HandleHoldingRegisters(req *mb.HoldingRegistersRequest) ([]uint16, error) {
	return l.registers(tableHolding, req.UnitId, req.Addr, req.Quantity, req.IsWrite, req.Args)
}

// HandleInputRegisters implements mb.RequestHandler.
func (l *EmulatedLine) HandleInputRegisters(req *mb.InputRegistersRequest) ([]uint16, error) {
	return l.registers(tableInput, req.UnitId, req.Addr, req.Quantity, false, nil)
}

// Field puts what the device measures into its memory - any declared address,
// read-only ones too (the field is the device's own side).
func (l *EmulatedLine) Field(v FieldValue) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	u, ok := l.units[v.Unit]
	if !ok {
		return fmt.Errorf("unit %d is not emulated on this line", v.Unit)
	}
	defined, ok := u.defined[v.Table]
	if !ok {
		return fmt.Errorf("table %q: holding, input, coil or discrete", v.Table)
	}
	isBit := v.Table == tableCoil || v.Table == tableDiscrete
	n := len(v.Words)
	if isBit {
		n = len(v.Bits)
	}
	if n == 0 || (isBit && len(v.Words) > 0) || (!isBit && len(v.Bits) > 0) {
		return fmt.Errorf("a %s value is %s", v.Table, map[bool]string{true: "bits", false: "words"}[isBit])
	}
	for i := 0; i < n; i++ {
		a := uint32(v.Register) + uint32(i)
		if _, ok := defined[uint16(a)]; a > 0xFFFF || !ok {
			return fmt.Errorf("unit %d has no %s register %d in its map", v.Unit, v.Table, a)
		}
	}
	for i := 0; i < n; i++ {
		a := v.Register + uint16(i)
		if isBit {
			u.bits[v.Table][a] = v.Bits[i]
		} else {
			u.words[v.Table][a] = v.Words[i]
		}
	}
	l.dirty = true
	return nil
}

// SetFault sets (or clears - mode none) a unit's fault.
func (l *EmulatedLine) SetFault(unitID uint8, f Fault) error {
	if err := f.check(); err != nil {
		return err
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if _, ok := l.units[unitID]; !ok {
		return fmt.Errorf("unit %d is not emulated on this line", unitID)
	}
	if f.Mode == FaultNone {
		delete(l.faults, unitID)
	} else {
		l.faults[unitID] = f
	}
	close(l.faultChanged)
	l.faultChanged = make(chan struct{})
	return nil
}

// UnitState is a unit as the emulator's status shows it.
type UnitState struct {
	Unit      uint8 `json:"unit"`
	Addresses int   `json:"addresses"`
	Fault     Fault `json:"fault"`
}

// State is the line's units, by unit id.
func (l *EmulatedLine) State() []UnitState {
	l.mu.Lock()
	defer l.mu.Unlock()
	out := make([]UnitState, 0, len(l.units))
	for id, u := range l.units {
		n := 0
		for _, d := range u.defined {
			n += len(d)
		}
		f, ok := l.faults[id]
		if !ok {
			f = Fault{Mode: FaultNone}
		}
		out = append(out, UnitState{Unit: id, Addresses: n, Fault: f})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Unit < out[j].Unit })
	return out
}

// memory is the line's values as kept on disk: unit -> table -> address -> word / bit.
type memory map[uint8]struct {
	Words map[string]map[uint16]uint16 `json:"words"`
	Bits  map[string]map[uint16]bool   `json:"bits"`
}

// Snapshot is the values to keep, if any changed since the last one.
func (l *EmulatedLine) Snapshot() ([]byte, bool, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if !l.dirty {
		return nil, false, nil
	}
	mem := memory{}
	for id, u := range l.units {
		e := mem[id]
		e.Words, e.Bits = u.words, u.bits
		mem[id] = e
	}
	data, err := json.Marshal(mem)
	if err != nil {
		return nil, false, err
	}
	l.dirty = false
	return data, true, nil
}

// Restore takes kept values back - only the addresses the maps still declare.
func (l *EmulatedLine) Restore(data []byte) error {
	var mem memory
	if err := json.Unmarshal(data, &mem); err != nil {
		return err
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	for id, kept := range mem {
		u, ok := l.units[id]
		if !ok {
			continue
		}
		for table, words := range kept.Words {
			for a, w := range words {
				if _, ok := u.defined[table][a]; ok {
					u.words[table][a] = w
				}
			}
		}
		for table, bits := range kept.Bits {
			for a, b := range bits {
				if _, ok := u.defined[table][a]; ok {
					u.bits[table][a] = b
				}
			}
		}
	}
	return nil
}
