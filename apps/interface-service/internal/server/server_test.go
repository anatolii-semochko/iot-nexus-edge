package server

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net"
	"strconv"
	"sync"
	"testing"
	"time"

	mb "github.com/simonvetter/modbus"

	"github.com/anatolii-semochko/iot-nexus-edge/apps/interface-service/internal/api"
	"github.com/anatolii-semochko/iot-nexus-edge/apps/interface-service/internal/values"
)

type command struct {
	acting, device int
	value          any
}

type fakeAPI struct {
	mu       sync.Mutex
	procs    []api.Process
	values   map[int]api.Value
	commands []command
	refuse   error
	metrics  map[int]map[string]any
	warnings map[int][]api.Message
}

func (f *fakeAPI) Processes(context.Context, string) ([]api.Process, error) { return f.procs, nil }
func (f *fakeAPI) Values(_ context.Context, ids []int) (map[int]api.Value, error) {
	out := map[int]api.Value{}
	for _, id := range ids {
		if v, ok := f.values[id]; ok {
			out[id] = v
		}
	}
	return out, nil
}
func (f *fakeAPI) Command(_ context.Context, acting, device int, value any) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.refuse != nil {
		return f.refuse
	}
	f.commands = append(f.commands, command{acting, device, value})
	return nil
}
func (f *fakeAPI) Metrics(_ context.Context, id int, m map[string]any) error {
	f.metrics[id] = m
	return nil
}
func (f *fakeAPI) Warning(context.Context, int, bool) error { return nil }
func (f *fakeAPI) Warnings(_ context.Context, id int, e []api.Message) error {
	f.warnings[id] = e
	return nil
}

func freePort(t *testing.T) string {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	return strconv.Itoa(l.Addr().(*net.TCPAddr).Port)
}

func TestServeExportMap(t *testing.T) {
	fake := &fakeAPI{
		procs: []api.Process{
			{ID: 5, Name: "SCADA", Kind: Kind, Config: json.RawMessage(`{"unitId": 1, "tags": [
				{"name": "power", "deviceId": 10, "register": 0},
				{"name": "setpoint", "deviceId": 11, "register": 2, "rawType": "int16", "scale": 0.1, "write": true},
				{"name": "pump", "deviceId": 12, "table": "coil", "register": 0, "write": true},
				{"name": "silent", "deviceId": 13, "table": "input", "register": 0, "rawType": "uint16"}
			]}`)},
			{ID: 6, Name: "Twin", Kind: Kind, Config: json.RawMessage(`{"unitId": 1}`)},
		},
		values:   map[int]api.Value{10: {Value: 1500.5}, 11: {Value: 21.5}, 12: {Value: true}, 13: {Value: nil, Source: "error"}},
		metrics:  map[int]map[string]any{},
		warnings: map[int][]api.Message{},
	}
	cache := values.New(fake)
	srv := New(fake, cache, slog.New(slog.NewTextHandler(io.Discard, nil)), 10)
	ctx := context.Background()
	if err := srv.RefreshMaps(ctx); err != nil {
		t.Fatal(err)
	}
	if err := cache.Refresh(ctx, srv.DeviceIDs()); err != nil {
		t.Fatal(err)
	}
	url := "tcp://127.0.0.1:" + freePort(t)
	mbs, err := mb.NewServer(&mb.ServerConfiguration{URL: url, Timeout: 5 * time.Second, MaxClients: 2}, srv)
	if err != nil {
		t.Fatal(err)
	}
	if err := mbs.Start(); err != nil {
		t.Fatal(err)
	}
	defer mbs.Stop()

	c, err := mb.NewClient(&mb.ClientConfiguration{URL: url, Timeout: 2 * time.Second})
	if err != nil {
		t.Fatal(err)
	}
	if err := c.Open(); err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	_ = c.SetUnitId(1)

	// a block read across two tags: float32 1500.5, then 21.5 as int16 in 0.1
	regs, err := c.ReadRegisters(0, 3, mb.HOLDING_REGISTER)
	if err != nil || regs[0] != 0x44BB || regs[1] != 0x9000 || regs[2] != 215 {
		t.Fatalf("holding 0..2: %04X %v", regs, err)
	}
	if on, err := c.ReadCoil(0); err != nil || !on {
		t.Errorf("coil: %v %v", on, err)
	}
	if _, err := c.ReadRegisters(1, 1, mb.HOLDING_REGISTER); !errors.Is(err, mb.ErrIllegalDataAddress) {
		t.Errorf("half a tag: %v", err)
	}
	if _, err := c.ReadRegister(0, mb.INPUT_REGISTER); !errors.Is(err, mb.ErrServerDeviceFailure) {
		t.Errorf("no value: %v", err)
	}

	// writes are off by default
	if err := c.WriteRegister(2, 230); !errors.Is(err, mb.ErrIllegalFunction) {
		t.Errorf("writes off: %v", err)
	}
	fake.procs[0].Config = json.RawMessage(`{"unitId": 1, "writes": true, "tags": [
		{"name": "power", "deviceId": 10, "register": 0},
		{"name": "setpoint", "deviceId": 11, "register": 2, "rawType": "int16", "scale": 0.1, "write": true},
		{"name": "pump", "deviceId": 12, "table": "coil", "register": 0, "write": true}
	]}`)
	if err := srv.RefreshMaps(ctx); err != nil {
		t.Fatal(err)
	}
	if err := c.WriteRegister(0, 1); !errors.Is(err, mb.ErrIllegalDataAddress) {
		t.Errorf("half of a float: %v", err)
	}
	if err := c.WriteRegisters(0, []uint16{0x44BB, 0x9000}); !errors.Is(err, mb.ErrIllegalFunction) {
		t.Errorf("a read-only tag: %v", err)
	}
	if err := c.WriteRegister(2, 230); err != nil {
		t.Fatalf("setpoint write: %v", err)
	}
	if err := c.WriteCoil(0, false); err != nil {
		t.Fatalf("coil write: %v", err)
	}
	if len(fake.commands) != 2 || fake.commands[0] != (command{5, 11, 23.0}) || fake.commands[1] != (command{5, 12, false}) {
		t.Errorf("commands: %+v", fake.commands)
	}
	// the written value is read back at once
	if regs, _ := c.ReadRegisters(2, 1, mb.HOLDING_REGISTER); len(regs) != 1 || regs[0] != 230 {
		t.Errorf("read back: %v", regs)
	}
	// an interlock / a bad value - exception 03; no rights - 01
	fake.refuse = &api.StatusError{Status: 409, Body: "forbidden state"}
	if err := c.WriteRegister(2, 999); !errors.Is(err, mb.ErrIllegalDataValue) {
		t.Errorf("interlock: %v", err)
	}
	fake.refuse = &api.StatusError{Status: 403, Body: "the process acts for no one"}
	if err := c.WriteRegister(2, 999); !errors.Is(err, mb.ErrIllegalFunction) {
		t.Errorf("no rights: %v", err)
	}

	srv.Report(ctx)
	if m := fake.metrics[5]; m["serving"] != true || m["tags"] != 3 || m["refused"].(uint64) < 4 {
		t.Errorf("metrics: %+v", m)
	}
	if w := fake.warnings[6]; len(w) != 1 {
		t.Errorf("the second process on unit 1 must be reported: %+v", w)
	}

	maps, clients, writes := srv.Status(time.Minute)
	if len(maps) != 2 || !maps[0].Serving || maps[1].Serving || len(maps[1].Problems) != 1 {
		t.Errorf("status maps: %+v", maps)
	}
	if len(clients) != 1 || clients[0].Unit != 1 || clients[0].Requests < 10 {
		t.Errorf("status clients: %+v", clients)
	}
	// newest first: the 403, the 409, the coil, the setpoint, then the refusals before them
	if len(writes) < 6 || writes[0].Error == "" || writes[2].Tag != "pump" || writes[2].Error != "" || writes[3].Value != 23.0 {
		t.Errorf("status writes: %+v", writes)
	}
}
