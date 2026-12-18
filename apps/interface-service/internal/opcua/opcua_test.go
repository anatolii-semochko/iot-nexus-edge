package opcua

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net"
	"testing"
	"time"

	gopcua "github.com/gopcua/opcua"
	"github.com/gopcua/opcua/id"
	"github.com/gopcua/opcua/ua"

	"github.com/anatolii-semochko/iot-nexus-edge/apps/interface-service/internal/api"
	"github.com/anatolii-semochko/iot-nexus-edge/apps/interface-service/internal/values"
)

type command struct {
	acting, device int
	value          any
}

type fakeAPI struct {
	procs    []api.Process
	values   map[int]api.Value
	commands []command
	refuse   error
	metrics  map[int]map[string]any
}

func (f *fakeAPI) Processes(context.Context, string) ([]api.Process, error) { return f.procs, nil }
func (f *fakeAPI) Values(_ context.Context, ids []int) (map[int]api.Value, error) {
	out := map[int]api.Value{}
	for _, i := range ids {
		if v, ok := f.values[i]; ok {
			out[i] = v
		}
	}
	return out, nil
}
func (f *fakeAPI) Command(_ context.Context, acting, device int, value any) error {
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
func (f *fakeAPI) Warning(context.Context, int, bool) error           { return nil }
func (f *fakeAPI) Warnings(context.Context, int, []api.Message) error { return nil }

func freePort(t *testing.T) int {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	return l.Addr().(*net.TCPAddr).Port
}

func TestParse(t *testing.T) {
	m, probs := Parse(3, "SCADA", json.RawMessage(`{"tags": [
		{"name": "Grid/Power", "deviceId": 1},
		{"name": "Grid", "deviceId": 2},
		{"name": "Grid/Power/X", "deviceId": 3},
		{"name": "Oven//T", "deviceId": 4},
		{"name": "Oven/T", "deviceId": 5}
	]}`))
	if m.Folder != "SCADA" || len(m.Tags) != 2 || len(probs) != 3 {
		t.Errorf("%+v %v", m, probs)
	}
}

func TestServer(t *testing.T) {
	fake := &fakeAPI{
		procs: []api.Process{{ID: 7, Name: "OPC", Kind: Kind, Config: json.RawMessage(`{"folder": "Site", "writes": false, "tags": [
			{"name": "Grid/Power", "deviceId": 1, "unit": "kW"},
			{"name": "Compressor/Relay", "deviceId": 2, "write": true},
			{"name": "Oven/Setpoint", "deviceId": 3, "write": true}
		]}`)}},
		values:  map[int]api.Value{1: {Value: 126.5}, 2: {Value: true}, 3: {Value: 80.0}},
		metrics: map[int]map[string]any{},
	}
	cache := values.New(fake)
	port := freePort(t)
	ad := New(fake, cache, slog.New(slog.NewTextHandler(io.Discard, nil)), Options{Port: port, Advertise: []string{"127.0.0.1"}, URI: "urn:nexus-edge:test", RecentWrites: 10, Sampling: time.Second})
	ctx := context.Background()
	if err := ad.RefreshMaps(ctx); err != nil {
		t.Fatal(err)
	}
	if err := cache.Refresh(ctx, ad.DeviceIDs()); err != nil {
		t.Fatal(err)
	}
	if err := ad.Start(ctx); err != nil {
		t.Fatal(err)
	}
	defer ad.Close()

	c, err := gopcua.NewClient(ad.Endpoint(), gopcua.SecurityMode(ua.MessageSecurityModeNone), gopcua.AutoReconnect(false))
	if err != nil {
		t.Fatal(err)
	}
	cctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	if err := c.Connect(cctx); err != nil {
		t.Fatal(err)
	}
	defer c.Close(cctx)

	ns, err := c.FindNamespace(cctx, "urn:nexus-edge:test")
	if err != nil {
		t.Fatalf("namespace: %v", err)
	}
	// browse: the server's Objects -> Nexus Edge -> the process's folder -> Grid -> Power
	path := []string{"NexusEdge", "Site", "Grid", "Power"}
	node := c.Node(ua.NewNumericNodeID(0, id.ObjectsFolder))
	for _, name := range path {
		refs, err := node.ReferencedNodes(cctx, 0, ua.BrowseDirectionForward, ua.NodeClassAll, true)
		if err != nil {
			t.Fatalf("browse to %s: %v", name, err)
		}
		var next *gopcua.Node
		for _, r := range refs {
			bn, err := r.BrowseName(cctx)
			if err == nil && bn.Name == name {
				next = r
			}
		}
		if next == nil {
			t.Fatalf("no %s under %s", name, node.ID)
		}
		node = next
	}
	if node.ID.String() != ua.NewStringNodeID(uint16(ns), "p7/Grid/Power").String() {
		t.Errorf("node id %s", node.ID)
	}
	v, err := node.Value(cctx)
	if err != nil || v.Value() != 126.5 {
		t.Errorf("read: %v %v", v, err)
	}

	write := func(nid string, val any) ua.StatusCode {
		res, err := c.Write(cctx, &ua.WriteRequest{NodesToWrite: []*ua.WriteValue{{
			NodeID: ua.NewStringNodeID(uint16(ns), nid), AttributeID: ua.AttributeIDValue,
			Value: &ua.DataValue{EncodingMask: ua.DataValueValue, Value: ua.MustVariant(val)},
		}}})
		if err != nil {
			t.Fatalf("write %s: %v", nid, err)
		}
		return res.Results[0]
	}
	if s := write("p7/Compressor/Relay", false); s != ua.StatusBadNotWritable {
		t.Errorf("writes off: %v", s)
	}
	fake.procs[0].Config = json.RawMessage(`{"folder": "Site", "writes": true, "tags": [
		{"name": "Grid/Power", "deviceId": 1},
		{"name": "Compressor/Relay", "deviceId": 2, "write": true},
		{"name": "Oven/Setpoint", "deviceId": 3, "write": true}
	]}`)
	if err := ad.RefreshMaps(ctx); err != nil {
		t.Fatal(err)
	}
	if s := write("p7/Grid/Power", 1.0); s != ua.StatusBadNotWritable {
		t.Errorf("a read-only tag: %v", s)
	}
	if s := write("p7/Compressor/Relay", "on"); s != ua.StatusBadTypeMismatch {
		t.Errorf("text to a switch: %v", s)
	}
	if s := write("p7/Compressor/Relay", false); s != ua.StatusOK {
		t.Errorf("relay: %v", s)
	}
	if s := write("p7/Oven/Setpoint", float32(82)); s != ua.StatusOK {
		t.Errorf("setpoint: %v", s)
	}
	if len(fake.commands) != 2 || fake.commands[0] != (command{7, 2, false}) || fake.commands[1] != (command{7, 3, 82.0}) {
		t.Errorf("commands %+v", fake.commands)
	}
	fake.refuse = &api.StatusError{Status: 409, Body: "forbidden state"}
	if s := write("p7/Oven/Setpoint", 500.0); s != ua.StatusBadInvalidState {
		t.Errorf("interlock: %v", s)
	}
	if n := statusName(ua.StatusBadNotWritable); n != "BadNotWritable" {
		t.Errorf("status name %q", n)
	}
	maps, writes := ad.Status()
	if len(maps) != 1 || maps[0].Tags != 3 || !maps[0].WritesEnabled || maps[0].Refused != 4 || len(writes) != 6 {
		t.Errorf("status %+v %+v", maps, writes)
	}
}
