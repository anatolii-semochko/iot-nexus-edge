package main

import (
	"path/filepath"
	"testing"

	mb "github.com/simonvetter/modbus"
)

func TestStoreMirrorsAndPersists(t *testing.T) {
	s := &store{units: map[uint8]*unit{}}
	s.registers(1, 19026, 2, true, []uint16{0x44BB, 0x9000})
	if got := s.registers(1, 19026, 2, false, nil); got[0] != 0x44BB || got[1] != 0x9000 {
		t.Errorf("holding read back: %x", got)
	}
	// another unit id is another device
	if got := s.registers(2, 19026, 1, false, nil); got[0] != 0 {
		t.Errorf("unit 2: %x", got)
	}
	h := &handler{s: s}
	in, _ := h.HandleInputRegisters(&mb.InputRegistersRequest{UnitId: 1, Addr: 19026, Quantity: 1})
	if in[0] != 0x44BB {
		t.Errorf("input mirrors holding: %x", in)
	}
	s.bits(1, 3, 1, true, []bool{true})

	path := filepath.Join(t.TempDir(), "state.json")
	if err := s.save(path); err != nil {
		t.Fatal(err)
	}
	r := &store{units: map[uint8]*unit{}}
	if err := r.load(path); err != nil {
		t.Fatal(err)
	}
	if got := r.registers(1, 19027, 1, false, nil); got[0] != 0x9000 || !r.bits(1, 3, 1, false, nil)[0] {
		t.Errorf("after reload: %x", got)
	}
}
