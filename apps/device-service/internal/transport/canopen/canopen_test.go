package canopen

import (
	"errors"
	"io"
	"log/slog"
	"net"
	"testing"
	"time"

	"github.com/edgexfoundry/go-mod-core-contracts/v4/clients/logger"
	"github.com/edgexfoundry/go-mod-core-contracts/v4/models"

	sdkModels "github.com/edgexfoundry/device-sdk-go/v4/pkg/models"

	"github.com/anatolii-semochko/iot-nexus-edge/apps/device-service/internal/canhub"
	"github.com/anatolii-semochko/iot-nexus-edge/apps/device-service/internal/transport/can"
)

func TestCodec(t *testing.T) {
	for _, c := range []struct {
		dt string
		v  float64
	}{{"int16", -215}, {"uint16", 60000}, {"int32", -100000}, {"uint8", 7}, {"real32", 6.5}, {"bool", 1}} {
		b, err := encodeValue(c.dt, c.v)
		if err != nil {
			t.Fatal(err)
		}
		if got, _ := decodeValue(c.dt, b); got != c.v {
			t.Errorf("%s %v -> %v", c.dt, c.v, got)
		}
	}
	req, _ := downloadRequest(0x2001, 1, []byte{1, 2})
	if req[0] != 0x2B { // 2 bytes, expedited, size indicated
		t.Errorf("download of 2 bytes: 0x%02X", req[0])
	}
}

// The master (the transport over the CAN transport) against a simulated node,
// both on the software bus.
func TestTransportAgainstNode(t *testing.T) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	go canhub.New(slog.New(slog.NewTextHandler(io.Discard, nil)), 4).Serve(l)
	bus := "tcp://" + l.Addr().String()

	link, err := can.OpenLink(bus)
	if err != nil {
		t.Fatal(err)
	}
	defer link.Close()
	node := NewServer(link, 5, 0, 0x4E45, 1)
	node.Set(0x2002, 0, []byte{0x2C, 0x01}, true) // a read-only INTEGER16: 300
	node.Set(0x2001, 0, []byte{0, 0}, false)      // a writable INTEGER16
	go node.Run()
	time.Sleep(50 * time.Millisecond)

	lc := logger.NewMockClient()
	ct := can.New(lc)
	defer ct.Close()
	tr, err := New(lc, ct)
	if err != nil {
		t.Fatal(err)
	}
	props := models.ProtocolProperties{"bus": bus, "nodeId": "5"}
	read := func(attrs map[string]any, typ string) (any, error) {
		v, err := tr.Read("drive", props, []sdkModels.CommandRequest{{DeviceResourceName: "V", Type: typ, Attributes: attrs}})
		if err != nil {
			return nil, err
		}
		return v[0].Value, nil
	}
	// a pressure as INTEGER16 in 0.01 bar - written by the "simulation", read back
	sp := sdkModels.CommandRequest{DeviceResourceName: "V", Type: "Float32", Attributes: map[string]any{"index": "0x2001", "dataType": "int16", "scale": "0.01"}}
	val, _ := sdkModels.NewCommandValue("V", "Float32", float32(7.25))
	if err := tr.Write("drive", props, []sdkModels.CommandRequest{sp}, []*sdkModels.CommandValue{val}); err != nil {
		t.Fatal(err)
	}
	if v, err := read(sp.Attributes, "Float32"); err != nil || v.(float32) != 7.25 {
		t.Errorf("read back %v %v", v, err)
	}
	if node.State() != StateOperational {
		t.Errorf("NMT start not sent: state 0x%02X", node.State())
	}
	if v, err := read(map[string]any{"index": "0x2002", "dataType": "int16"}, "Float32"); err != nil || v.(float32) != 300 {
		t.Errorf("read-only object %v %v", v, err)
	}
	// refusals: a write to a read-only object, a read of a missing one
	ro := sdkModels.CommandRequest{DeviceResourceName: "V", Type: "Float32", Attributes: map[string]any{"index": "0x2002", "dataType": "int16"}}
	var ab *AbortError
	if err := tr.Write("drive", props, []sdkModels.CommandRequest{ro}, []*sdkModels.CommandValue{val}); !errors.As(err, &ab) || ab.Code != 0x06010002 {
		t.Errorf("read-only: %v", err)
	}
	if _, err := read(map[string]any{"index": "0x2099"}, "Float32"); !errors.As(err, &ab) || ab.Code != 0x06020000 {
		t.Errorf("missing: %v", err)
	}
	// the identity
	if v, err := read(map[string]any{"index": "0x1018", "subindex": "1", "dataType": "uint32"}, "Uint32"); err != nil || v.(uint32) != 0x4E45 {
		t.Errorf("vendor id %v %v", v, err)
	}
	// a node that doesn't answer
	if _, err := tr.Read("gone", models.ProtocolProperties{"bus": bus, "nodeId": "9"}, []sdkModels.CommandRequest{{DeviceResourceName: "V", Type: "Float32", Attributes: map[string]any{"index": "0x2001"}}}); err == nil {
		t.Error("node 9 doesn't exist - expected a timeout")
	}
}

// A value in a TPDO (CiA 301): the node sends TPDO1 unasked once Operational
// (the transport's NMT start), the transport reads the value from the frame -
// no SDO; the mapping is readable over SDO; a silent node's TPDO grows old.
func TestTransportReadsTPDO(t *testing.T) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	go canhub.New(slog.New(slog.NewTextHandler(io.Discard, nil)), 4).Serve(l)
	bus := "tcp://" + l.Addr().String()

	link, err := can.OpenLink(bus)
	if err != nil {
		t.Fatal(err)
	}
	defer link.Close()
	node := NewServer(link, 7, 0, 0x4E45, 1)
	node.Set(0x2101, 1, []byte{0, 0}, true)
	node.Set(0x2101, 2, []byte{0, 0}, true)
	if err := node.AddTPDO(TPDO{Number: 1, CobID: 0x187, Event: 20 * time.Millisecond, Map: []MapEntry{{0x2101, 1, 2}, {0x2101, 2, 2}}}); err != nil {
		t.Fatal(err)
	}
	if err := node.Field(0x2101, 2, []byte{0xE8, 0x03}); err != nil { // 1000 -> 10.00 W
		t.Fatal(err)
	}
	go node.Run()
	time.Sleep(50 * time.Millisecond)

	lc := logger.NewMockClient()
	ct := can.New(lc)
	defer ct.Close()
	tr, err := New(lc, ct)
	if err != nil {
		t.Fatal(err)
	}
	props := models.ProtocolProperties{"bus": bus, "nodeId": "7", "pdo": "1", "pdoOffset": "2", "pdoMaxAgeMs": "200"}
	req := sdkModels.CommandRequest{DeviceResourceName: "V", Type: "Float32", Attributes: map[string]any{"index": "0x2101", "subindex": "2", "dataType": "uint16", "scale": "0.01"}}
	var v []*sdkModels.CommandValue
	for i := 0; i < 20; i++ { // the first read starts the node; its TPDOs follow
		if v, err = tr.Read("light", props, []sdkModels.CommandRequest{req}); err == nil {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	if err != nil || v[0].Value.(float32) != 10 {
		t.Fatalf("from the TPDO: %v %v", v, err)
	}
	// the mapping as the node describes it: 0x1A00 sub 2 - 0x2101 sub 2, 16 bits
	m, err := tr.Read("light", models.ProtocolProperties{"bus": bus, "nodeId": "7"}, []sdkModels.CommandRequest{{DeviceResourceName: "V", Type: "Uint32", Attributes: map[string]any{"index": "0x1A00", "subindex": "2", "dataType": "uint32"}}})
	if err != nil || m[0].Value.(uint32) != 0x21010210 {
		t.Fatalf("the mapping: %v %v", m, err)
	}
	_ = node.SetFault(Fault{Mode: FaultSilent})
	time.Sleep(300 * time.Millisecond)
	if _, err := tr.Read("light", props, []sdkModels.CommandRequest{req}); err == nil {
		t.Fatal("a silent node's old TPDO still gave a value")
	}
}

// A VISIBLE_STRING over segmented SDO (a display's two lines): written in
// 7-byte segments, read back the same way, a shorter text padded; too long - aborted.
func TestTransportSegmentedString(t *testing.T) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	go canhub.New(slog.New(slog.NewTextHandler(io.Discard, nil)), 4).Serve(l)
	bus := "tcp://" + l.Addr().String()
	link, err := can.OpenLink(bus)
	if err != nil {
		t.Fatal(err)
	}
	defer link.Close()
	node := NewServer(link, 11, 0, 0x4E45, 1)
	node.Set(0x2011, 0, make([]byte, 32), false)
	go node.Run()
	time.Sleep(50 * time.Millisecond)

	lc := logger.NewMockClient()
	ct := can.New(lc)
	defer ct.Close()
	tr, err := New(lc, ct)
	if err != nil {
		t.Fatal(err)
	}
	props := models.ProtocolProperties{"bus": bus, "nodeId": "11", "index": "0x2011", "dataType": "string"}
	req := sdkModels.CommandRequest{DeviceResourceName: "Text", Type: "String"}
	for _, text := range []string{"Plant 1 40.7 W\nMoon 12 %", "ok", ""} {
		val, _ := sdkModels.NewCommandValue("Text", "String", text)
		if err := tr.Write("panel", props, []sdkModels.CommandRequest{req}, []*sdkModels.CommandValue{val}); err != nil {
			t.Fatalf("write %q: %v", text, err)
		}
		v, err := tr.Read("panel", props, []sdkModels.CommandRequest{req})
		if err != nil || v[0].Value.(string) != text {
			t.Fatalf("read back %q: %v %v", text, v, err)
		}
	}
	long, _ := sdkModels.NewCommandValue("Text", "String", "this text is far longer than the display's 32 bytes")
	var ab *AbortError
	if err := tr.Write("panel", props, []sdkModels.CommandRequest{req}, []*sdkModels.CommandValue{long}); !errors.As(err, &ab) {
		t.Fatalf("too long: %v", err)
	}
}
