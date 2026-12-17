package modbus

import (
	"math"
	"testing"

	"github.com/edgexfoundry/go-mod-core-contracts/v4/models"
)

func TestRawRoundTrip(t *testing.T) {
	cases := []struct {
		raw   string
		order string
		value float64
	}{
		{rawInt16, "big", -1234},
		{rawUint16, "big", 65535},
		{rawInt32, "big", -123456789},
		{rawUint32, "little", 4000000000},
		{rawFloat32, "big", 230.5},
		{rawFloat32, "little", -0.25},
		{rawInt64, "big", -9000000000},
		{rawUint64, "little", 9000000000},
		{rawFloat64, "big", 50.0123456789},
	}
	for _, c := range cases {
		m := resourceMapping{RawType: c.raw, WordOrder: c.order, Scale: 1}
		regs, err := encodeRaw(m, c.value)
		if err != nil {
			t.Fatalf("%s %s: encode: %v", c.raw, c.order, err)
		}
		if got := decodeRaw(m, regs); math.Abs(got-c.value) > 1e-9*math.Max(1, math.Abs(c.value)) {
			t.Errorf("%s %s: round trip %v -> %v", c.raw, c.order, c.value, got)
		}
	}
}

func TestWordOrder(t *testing.T) {
	// 0x12345678: big - the high word first, little - the low word first
	big := resourceMapping{RawType: rawUint32, WordOrder: "big"}
	if got := decodeRaw(big, []uint16{0x1234, 0x5678}); got != 0x12345678 {
		t.Errorf("big: got %x", uint32(got))
	}
	little := resourceMapping{RawType: rawUint32, WordOrder: "little"}
	if got := decodeRaw(little, []uint16{0x5678, 0x1234}); got != 0x12345678 {
		t.Errorf("little: got %x", uint32(got))
	}
	// IEEE 754 230.0 = 0x43660000
	f := resourceMapping{RawType: rawFloat32, WordOrder: "big"}
	if got := decodeRaw(f, []uint16{0x4366, 0x0000}); got != 230 {
		t.Errorf("float32: got %v", got)
	}
}

func TestEncodeRange(t *testing.T) {
	if _, err := encodeRaw(resourceMapping{RawType: rawUint16, WordOrder: "big"}, -1); err == nil {
		t.Error("uint16 -1: expected an error")
	}
	if _, err := encodeRaw(resourceMapping{RawType: rawInt16, WordOrder: "big"}, 40000); err == nil {
		t.Error("int16 40000: expected an error")
	}
	regs, err := encodeRaw(resourceMapping{RawType: rawInt16, WordOrder: "big"}, -1)
	if err != nil || regs[0] != 0xFFFF {
		t.Errorf("int16 -1: got %v %v", regs, err)
	}
}

func TestToResource(t *testing.T) {
	if v, err := toResource("Float32", 1.5); err != nil || v.(float32) != 1.5 {
		t.Errorf("Float32: %v %v", v, err)
	}
	if v, err := toResource("Int16", -2.6); err != nil || v.(int16) != -3 {
		t.Errorf("Int16: %v %v", v, err)
	}
	if _, err := toResource("Uint8", 300); err == nil {
		t.Error("Uint8 300: expected an error")
	}
	if v, err := toResource("Bool", 1); err != nil || v.(bool) != true {
		t.Errorf("Bool: %v %v", v, err)
	}
}

func TestConfigAndMapping(t *testing.T) {
	cfg, err := configFrom(models.ProtocolProperties{"type": "modbus", "host": "meter.local", "unitId": "3"})
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Mode != modeTCP || cfg.Port != 502 || cfg.UnitID != 3 || cfg.endpointKey() != "tcp://meter.local:502" {
		t.Errorf("tcp defaults: %+v %s", cfg, cfg.endpointKey())
	}

	rtu, err := configFrom(models.ProtocolProperties{"mode": "rtu", "serial": "/dev/ttyUSB0", "parity": "e"})
	if err != nil {
		t.Fatal(err)
	}
	if rtu.Baud != 9600 || rtu.Parity != "E" || rtu.StopBits != 1 {
		t.Errorf("rtu defaults: %+v", rtu)
	}

	for _, bad := range []models.ProtocolProperties{
		{"mode": "tcp"},
		{"mode": "rtu"},
		{"mode": "udp", "host": "x"},
		{"host": "x", "unitId": "300"},
		{"mode": "rtu", "serial": "/dev/ttyUSB0", "parity": "X"},
	} {
		if _, err := configFrom(bad); err == nil {
			t.Errorf("%v: expected an error", bad)
		}
	}

	m, err := cfg.mappingOf(map[string]any{"table": "input", "register": "0x0C", "rawType": "float32", "scale": "0.001"})
	if err != nil {
		t.Fatal(err)
	}
	if m.Table != tableInput || m.Register != 12 || m.Scale != 0.001 || m.WordOrder != "big" || m.writable() {
		t.Errorf("mapping: %+v", m)
	}
	coil, err := cfg.mappingOf(map[string]any{"table": "coil", "register": 5})
	if err != nil || coil.RawType != rawBool || !coil.writable() {
		t.Errorf("coil: %+v %v", coil, err)
	}
	if _, err := cfg.mappingOf(map[string]any{"register": "1", "rawType": "int24"}); err == nil {
		t.Error("int24: expected an error")
	}
	if _, err := cfg.mappingOf(map[string]any{"rawType": "int16"}); err == nil {
		t.Error("no register: expected an error")
	}

	// the device's own place keys win over the profile's
	dev, err := configFrom(models.ProtocolProperties{"host": "x", "register": "40", "rawType": "int32", "scaleFactorRegister": "41"})
	if err != nil {
		t.Fatal(err)
	}
	if m, err := dev.mappingOf(map[string]any{"register": "1", "rawType": "uint16", "scale": "2"}); err != nil || m.Register != 40 || m.RawType != rawInt32 || m.Scale != 2 || m.ScaleFactor == nil || *m.ScaleFactor != 41 {
		t.Errorf("device place: %+v %v", m, err)
	}
}
