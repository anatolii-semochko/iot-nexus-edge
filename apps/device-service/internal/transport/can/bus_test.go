package can

import (
	"testing"
	"time"

	"github.com/edgexfoundry/go-mod-core-contracts/v4/common"
	"github.com/edgexfoundry/go-mod-core-contracts/v4/models"
)

func TestPrefixSelectsMultiplexedFrame(t *testing.T) {
	b := &busConn{latest: make(map[frameKey]cachedFrame)}
	now := time.Now()
	// a status frame per channel: channel @0, state @1, current mA @4
	b.store(Frame{ID: 0x337, Data: []byte{0, 1, 0, 0, 24, 0, 0, 0}}, now)
	b.store(Frame{ID: 0x337, Data: []byte{3, 12, 0, 0, 0, 0, 0, 0}}, now)

	f, _, ok := b.LatestWith(0x337, []byte{0})
	if !ok || f.Data[1] != 1 || f.Data[4] != 24 {
		t.Fatalf("channel 0: %v %v", f, ok)
	}
	f, _, ok = b.LatestWith(0x337, []byte{3})
	if !ok || f.Data[1] != 12 {
		t.Fatalf("channel 3: %v %v", f, ok)
	}
	if _, _, ok = b.LatestWith(0x337, []byte{5}); ok {
		t.Fatal("channel 5 never sent")
	}
	// the ID alone - the latest frame of any channel
	f, _, _ = b.Latest(0x337)
	if f.Data[0] != 3 {
		t.Fatalf("latest of the ID: %v", f)
	}
	// two selector bytes: channel @0, field @1
	b.store(Frame{ID: 0x336, Data: []byte{2, 0, 0, 0, 0x80, 0x3f, 1}}, now)
	if _, _, ok = b.LatestWith(0x336, []byte{2, 0}); !ok {
		t.Fatal("channel 2 field 0")
	}
	if _, _, ok = b.LatestWith(0x336, []byte{2, 1}); ok {
		t.Fatal("channel 2 field 1 never sent")
	}
}

func TestPrefixMapping(t *testing.T) {
	cfg, err := configFrom(models.ProtocolProperties{"bus": "can0", "canId": "0x337", "prefix": "0x03", "byteOffset": "4"})
	if err != nil {
		t.Fatal(err)
	}
	m, err := cfg.mappingOf(map[string]any{}, common.ValueTypeUint16)
	if err != nil || m.ArbitrationID != 0x337 || m.ByteOffset != 4 || m.Length != 2 || len(m.Prefix) != 1 || m.Prefix[0] != 3 {
		t.Fatalf("mapping: %+v %v", m, err)
	}
	// a profile attribute works too, two bytes
	m, err = mappingFor(map[string]any{"canId": "0x335", "prefix": "7,0", "byteOffset": 2}, common.ValueTypeFloat32)
	if err != nil || len(m.Prefix) != 2 || m.Prefix[0] != 7 || m.Prefix[1] != 0 {
		t.Fatalf("profile prefix: %+v %v", m, err)
	}
	if _, err := parsePrefix("1 2 3"); err == nil {
		t.Fatal("three bytes accepted")
	}
	if _, err := parsePrefix("0x100"); err == nil {
		t.Fatal("a byte over 255 accepted")
	}
}

func TestSmallIntegers(t *testing.T) {
	buf := make([]byte, 2)
	if err := encodeValue(common.ValueTypeUint16, uint16(10000), buf); err != nil {
		t.Fatal(err)
	}
	v, err := decodeValue(common.ValueTypeUint16, buf)
	if err != nil || v.(uint16) != 10000 {
		t.Fatalf("uint16: %v %v", v, err)
	}
	if err := encodeValue(common.ValueTypeInt16, int16(-5), buf); err != nil {
		t.Fatal(err)
	}
	if v, _ := decodeValue(common.ValueTypeInt16, buf); v.(int16) != -5 {
		t.Fatalf("int16: %v", v)
	}
	if v, _ := decodeValue(common.ValueTypeUint8, []byte{12}); v.(uint8) != 12 {
		t.Fatalf("uint8: %v", v)
	}
}
