package exportmap

import (
	"encoding/json"
	"math"
	"testing"
)

func TestParseAndCover(t *testing.T) {
	cfg := json.RawMessage(`{"unitId": 3, "writes": true, "tags": [
		{"name": "power", "deviceId": 10, "register": 0},
		{"name": "temp", "deviceId": 11, "register": 2, "rawType": "int16", "scale": 0.1, "write": true},
		{"name": "clash", "deviceId": 12, "register": 1},
		{"name": "relay", "deviceId": 13, "table": "coil", "register": 0, "write": true},
		{"name": "bad", "deviceId": 14, "register": 9, "rawType": "int64"}
	]}`)
	m, problems := Parse(7, "SCADA", cfg)
	if m.UnitID != 3 || !m.Writes || len(m.Tags) != 3 || len(problems) != 2 {
		t.Fatalf("map %+v, problems %v", m, problems)
	}
	spans, ok := m.Cover(Holding, 0, 3)
	if !ok || len(spans) != 2 || spans[1].Tag.Name != "temp" || spans[1].Offset != 2 {
		t.Fatalf("cover 0..2: %v %v", spans, ok)
	}
	if _, ok := m.Cover(Holding, 1, 2); ok {
		t.Error("a range starting inside a tag must be refused")
	}
	if _, ok := m.Cover(Holding, 0, 1); ok {
		t.Error("a range cutting a tag must be refused")
	}
	if _, ok := m.Cover(Holding, 2, 2); ok {
		t.Error("an unmapped address must be refused")
	}
	if !m.Tags[1].Writable() || m.Tags[0].Writable() {
		t.Error("writable flags")
	}
	if ids := m.DeviceIDs(); len(ids) != 3 || ids[0] != 10 {
		t.Errorf("devices %v", ids)
	}
}

func TestEncodeDecode(t *testing.T) {
	cases := []struct {
		tag   Tag
		value float64
		regs  []uint16
	}{
		{Tag{RawType: "float32", WordOrder: "big", Scale: 1}, 1500.5, []uint16{0x44BB, 0x9000}},
		{Tag{RawType: "float32", WordOrder: "little", Scale: 1}, 1500.5, []uint16{0x9000, 0x44BB}},
		{Tag{RawType: "int16", Scale: 0.1}, -21.5, []uint16{0xFF29}},
		{Tag{RawType: "int32", WordOrder: "little", Scale: 0.01}, -21.5, []uint16{0xF79A, 0xFFFF}},
		{Tag{RawType: "uint16", Scale: 1}, 70000, []uint16{0xFFFF}},
	}
	for _, c := range cases {
		got := Encode(c.tag, c.value)
		if len(got) != len(c.regs) || got[0] != c.regs[0] || (len(got) > 1 && got[1] != c.regs[1]) {
			t.Errorf("%+v %v: %04X, want %04X", c.tag, c.value, got, c.regs)
		}
	}
	if v := Decode(Tag{RawType: "int32", WordOrder: "little", Scale: 0.01}, []uint16{0xF79A, 0xFFFF}); math.Abs(v+21.5) > 1e-9 {
		t.Errorf("decode int32: %v", v)
	}
	if v := Decode(Tag{RawType: "float32", WordOrder: "big", Scale: 1}, []uint16{0x44BB, 0x9000}); v != 1500.5 {
		t.Errorf("decode float32: %v", v)
	}
}
