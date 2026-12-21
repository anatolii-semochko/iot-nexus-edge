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
