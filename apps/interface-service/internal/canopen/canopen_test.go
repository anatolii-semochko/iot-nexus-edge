package canopen

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"io"
	"log/slog"
	"math"
	"net"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/anatolii-semochko/iot-nexus-edge/apps/interface-service/internal/adapter"
	"github.com/anatolii-semochko/iot-nexus-edge/apps/interface-service/internal/api"
	"github.com/anatolii-semochko/iot-nexus-edge/apps/interface-service/internal/canbus"
)

// testHub is a software bus for the tests: every frame to every other client.
func testHub(t *testing.T) string {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { l.Close() })
	var mu sync.Mutex
	var clients []net.Conn
	go func() {
		for {
			c, err := l.Accept()
			if err != nil {
				return
			}
			mu.Lock()
			clients = append(clients, c)
			mu.Unlock()
			go func(c net.Conn) {
				buf := make([]byte, canbus.FrameSize)
				for {
					if _, err := io.ReadFull(c, buf); err != nil {
						return
					}
					mu.Lock()
					for _, o := range clients {
						if o != c {
							_, _ = o.Write(buf)
						}
					}
					mu.Unlock()
				}
			}(c)
		}
	}()
	return "tcp://" + l.Addr().String()
}

type fakeCmd struct {
	calls [][3]any
	err   error
}

func (f *fakeCmd) Command(_ context.Context, acting, device int, value any) error {
	if f.err != nil {
		return f.err
	}
	f.calls = append(f.calls, [3]any{acting, device, value})
	return nil
}

// master: a raw client on the bus - it sends and waits for an ID
type master struct {
	link canbus.Link
	in   chan canbus.Frame
}

func newMaster(t *testing.T, bus string) *master {
	l, err := canbus.Open(bus, time.Second)
	if err != nil {
		t.Fatal(err)
	}
	m := &master{link: l, in: make(chan canbus.Frame, 64)}
	go func() {
		for {
			f, err := l.Receive()
			if err != nil {
				return
			}
			m.in <- f
		}
	}()
	return m
}

func (m *master) wait(t *testing.T, id uint32) canbus.Frame {
	t.Helper()
	deadline := time.After(2 * time.Second)
	for {
		select {
		case f := <-m.in:
			if f.ID == id {
				return f
			}
		case <-deadline:
			t.Fatalf("no frame 0x%X", id)
		}
	}
}

func (m *master) sdo(t *testing.T, data []byte) []byte {
	t.Helper()
	_ = m.link.Send(canbus.Frame{ID: 0x600 + 32, Data: data})
	return m.wait(t, 0x580+32).Data
}

func TestNode(t *testing.T) {
	bus := testHub(t)
	m := newMaster(t, bus)
	defer m.link.Close()

	cfg, probs := Parse(11, "PLC link", json.RawMessage(`{"bus": "`+bus+`", "nodeId": 32, "heartbeatMs": 100, "writes": false,
		"tpdo": {"periodMs": 100, "tags": ["power", "relay"]},
		"tags": [
			{"name": "power", "deviceId": 1, "index": "0x2000", "dataType": "real32"},
			{"name": "temp", "deviceId": 2, "index": "0x2001", "subindex": 1, "dataType": "int16", "scale": 0.1},
			{"name": "relay", "deviceId": 3, "index": "0x2002", "dataType": "bool", "write": true},
			{"name": "bad", "deviceId": 4, "index": "0x1000"}
		]}`))
	if cfg == nil || len(probs) != 1 || len(cfg.Tags) != 3 {
		t.Fatalf("parse %+v %v", cfg, probs)
	}
	vals := map[int]any{1: 126.5, 2: 82.3, 3: true}
	value := func(id int) (any, bool) { v, ok := vals[id]; return v, ok }
	cmd := &fakeCmd{}
	writes := adapter.NewRing(10)
	n := newNode(cfg, func(b string) (canbus.Link, error) { return canbus.Open(b, time.Second) }, cmd, value, writes, 0x4E45, slog.New(slog.NewTextHandler(io.Discard, nil)))
	go n.Run()
	defer n.Close()

	if boot := m.wait(t, 0x700+32); boot.Data[0] != stateBootup {
		t.Errorf("boot-up %v", boot.Data)
	}
	// reads: a REAL32, an INTEGER16 in 0.1 at sub 1, the record's sub 0, the identity
	if a := m.sdo(t, []byte{0x40, 0x00, 0x20, 0, 0, 0, 0, 0}); a[0] != 0x43 || math.Float32frombits(binary.LittleEndian.Uint32(a[4:])) != 126.5 {
		t.Errorf("power % X", a)
	}
	if a := m.sdo(t, []byte{0x40, 0x01, 0x20, 1, 0, 0, 0, 0}); a[0] != 0x4B || int16(binary.LittleEndian.Uint16(a[4:])) != 823 {
		t.Errorf("temp % X", a)
	}
	if a := m.sdo(t, []byte{0x40, 0x01, 0x20, 0, 0, 0, 0, 0}); a[0] != 0x4F || a[4] != 1 {
		t.Errorf("record sub 0 % X", a)
	}
	if a := m.sdo(t, []byte{0x40, 0x18, 0x10, 1, 0, 0, 0, 0}); binary.LittleEndian.Uint32(a[4:]) != 0x4E45 {
		t.Errorf("vendor % X", a)
	}
	if a := m.sdo(t, []byte{0x40, 0x99, 0x20, 0, 0, 0, 0, 0}); a[0] != 0x80 || binary.LittleEndian.Uint32(a[4:]) != abortNoObject {
		t.Errorf("missing % X", a)
	}
	// a write with writes off - refused; on - the device's command
	if a := m.sdo(t, []byte{0x2F, 0x02, 0x20, 0, 0, 0, 0, 0}); a[0] != 0x80 || binary.LittleEndian.Uint32(a[4:]) != abortReadOnly {
		t.Errorf("writes off % X", a)
	}
	cfg2, _ := Parse(11, "PLC link", json.RawMessage(`{"bus": "`+bus+`", "nodeId": 32, "writes": true,
		"tags": [{"name": "relay", "deviceId": 3, "index": "0x2002", "dataType": "bool", "write": true}]}`))
	if !n.Reconfigure(cfg2) {
		t.Fatal("same bus and node - a reconfigure")
	}
	if a := m.sdo(t, []byte{0x2F, 0x02, 0x20, 0, 0, 0, 0, 0}); a[0] != 0x60 {
		t.Errorf("write % X", a)
	}
	if len(cmd.calls) != 1 || cmd.calls[0] != [3]any{11, 3, false} {
		t.Errorf("commands %v", cmd.calls)
	}
	cmd.err = &api.StatusError{Status: 409}
	if a := m.sdo(t, []byte{0x2F, 0x02, 0x20, 0, 1, 0, 0, 0}); binary.LittleEndian.Uint32(a[4:]) != abortDeviceState {
		t.Errorf("interlock % X", a)
	}
	if ws := writes.Newest(); len(ws) != 3 || !strings.Contains(ws[0].Error, "0x08000022") {
		t.Errorf("writes %+v", ws)
	}
	// NMT start -> operational heartbeat and the TPDO (the first config's - reconfigure back)
	n.Reconfigure(cfg)
	_ = m.link.Send(canbus.Frame{ID: 0, Data: []byte{0x01, 32}})
	pdo := m.wait(t, 0x180+32)
	if len(pdo.Data) != 5 || math.Float32frombits(binary.LittleEndian.Uint32(pdo.Data)) != 126.5 || pdo.Data[4] != 1 {
		t.Errorf("TPDO % X", pdo.Data)
	}
	for {
		if hb := m.wait(t, 0x700+32); hb.Data[0] == stateOperational {
			break
		}
	}

	eds := EDS(cfg, 0x4E45, time.Date(2026, 12, 18, 0, 0, 0, 0, time.UTC))
	for _, want := range []string{"[DeviceInfo]", "VendorNumber=0x00004E45", "NrOfTXPDO=1", "[ManufacturerObjects]", "[2000]\r\nParameterName=power", "DataType=0x0008", "[2001sub1]", "[1A00sub1]\r\nParameterName=Mapped object 1", "DefaultValue=0x20000020", "PDOMapping=1"} {
		if !strings.Contains(eds, want) {
			t.Errorf("EDS without %q", want)
		}
	}
}
