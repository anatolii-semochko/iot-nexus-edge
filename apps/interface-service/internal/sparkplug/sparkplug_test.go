package sparkplug

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"strings"
	"sync"
	"testing"

	"github.com/anatolii-semochko/iot-nexus-edge/apps/interface-service/internal/adapter"
	"github.com/anatolii-semochko/iot-nexus-edge/apps/interface-service/internal/api"
)

type pub struct {
	topic   string
	qos     byte
	payload Payload
}

type fakeConn struct {
	mu        sync.Mutex
	pubs      []pub
	subs      map[string]func(string, []byte)
	connected bool
	will      string
	willBody  Payload
}

func (f *fakeConn) Publish(topic string, qos byte, _ bool, b []byte) error {
	p, err := Decode(b)
	if err != nil {
		return err
	}
	f.mu.Lock()
	f.pubs = append(f.pubs, pub{topic, qos, p})
	f.mu.Unlock()
	return nil
}
func (f *fakeConn) Subscribe(topic string, _ byte, h func(string, []byte)) error {
	f.subs[topic] = h
	return nil
}
func (f *fakeConn) Connected() bool { return f.connected }
func (f *fakeConn) Close()          { f.connected = false }

type fakeCmd struct {
	calls []command
	err   error
}
type command struct {
	acting, device int
	value          any
}

func (c *fakeCmd) Command(_ context.Context, acting, device int, value any) error {
	if c.err != nil {
		return c.err
	}
	c.calls = append(c.calls, command{acting, device, value})
	return nil
}

func TestPayloadRoundTrip(t *testing.T) {
	seq := uint64(7)
	in := Payload{Timestamp: 1700000000000, Seq: &seq, Metrics: []Metric{
		{Name: "bdSeq", Timestamp: 1, Datatype: TypeInt64, Value: int64(3)},
		{Name: "Power", Alias: 4, HasAlias: true, Timestamp: 2, Datatype: TypeDouble, Value: 126.5},
		{Alias: 5, HasAlias: true, Timestamp: 3, Datatype: TypeBoolean, Value: true},
		{Name: "Gone", Timestamp: 4, Datatype: TypeDouble, IsNull: true},
	}}
	out, err := Decode(Encode(in))
	if err != nil || out.Timestamp != in.Timestamp || *out.Seq != 7 || len(out.Metrics) != 4 {
		t.Fatalf("%+v %v", out, err)
	}
	if out.Metrics[0].Value != float64(3) || out.Metrics[1].Value != 126.5 || out.Metrics[1].Alias != 4 || out.Metrics[2].Value != true || !out.Metrics[3].IsNull {
		t.Errorf("metrics %+v", out.Metrics)
	}
}

func TestEdgeNode(t *testing.T) {
	var conns []*fakeConn
	dial := func(_, willTopic string, will []byte, _ func(error)) (Conn, error) {
		w, _ := Decode(will)
		c := &fakeConn{subs: map[string]func(string, []byte){}, connected: true, will: willTopic, willBody: w}
		conns = append(conns, c)
		return c, nil
	}
	cfg, probs := Parse(9, "UNS", json.RawMessage(`{"groupId": "Site", "edgeNodeId": "NE", "commands": true, "tags": [
		{"name": "Status/Load", "deviceId": 1},
		{"name": "Power", "deviceId": 2, "device": "GridMeter"},
		{"name": "Relay", "deviceId": 3, "device": "Compressor", "write": true},
		{"name": "Pressure", "deviceId": 4, "device": "Compressor"},
		{"name": "bdSeq", "deviceId": 5},
		{"name": "Power", "deviceId": 6, "device": "GridMeter"}
	]}`))
	if cfg == nil || len(cfg.Tags) != 4 || len(probs) != 2 {
		t.Fatalf("parse: %+v %v", cfg, probs)
	}
	cmd := &fakeCmd{}
	writes := adapter.NewRing(10)
	n := newNode(cfg, "ne-9", dial, cmd, writes, slog.New(slog.NewTextHandler(io.Discard, nil)))
	vals := map[int]any{1: 0.5, 2: 120.0, 3: true}
	value := func(id int) (any, bool) { v, ok := vals[id]; return v, ok }

	n.Sync(value, nil)
	c := conns[0]
	if c.will != "spBv1.0/Site/NDEATH/NE" || c.willBody.Metrics[0].Name != "bdSeq" || c.willBody.Metrics[0].Value != float64(0) || c.willBody.Seq != nil {
		t.Errorf("will %s %+v", c.will, c.willBody)
	}
	if len(c.pubs) != 3 || c.pubs[0].topic != "spBv1.0/Site/NBIRTH/NE" || *c.pubs[0].payload.Seq != 0 ||
		c.pubs[1].topic != "spBv1.0/Site/DBIRTH/NE/Compressor" || *c.pubs[2].payload.Seq != 2 {
		t.Fatalf("births: %+v", c.pubs)
	}
	nb := c.pubs[0].payload.Metrics
	if nb[0].Name != "bdSeq" || nb[1].Name != "Node Control/Rebirth" || nb[1].Value != false || nb[2].Name != "Status/Load" || !nb[2].HasAlias {
		t.Errorf("NBIRTH metrics %+v", nb)
	}
	if pr := c.pubs[1].payload.Metrics[1]; pr.Name != "Pressure" || !pr.IsNull {
		t.Errorf("a metric with no value is born null: %+v", pr)
	}
	if _, ok := c.subs["spBv1.0/Site/NCMD/NE"]; !ok {
		t.Error("NCMD not subscribed")
	}

	// by exception: only the change, by alias, no name, the next seq
	vals[2] = 121.5
	n.Sync(value, nil)
	n.Sync(value, nil)
	if len(c.pubs) != 4 || c.pubs[3].topic != "spBv1.0/Site/DDATA/NE/GridMeter" || c.pubs[3].payload.Metrics[0].Name != "" ||
		c.pubs[3].payload.Metrics[0].Value != 121.5 || *c.pubs[3].payload.Seq != 3 {
		t.Fatalf("data: %+v", c.pubs[3:])
	}

	// a host writes the relay (by alias), a read-only metric, asks for a rebirth
	relayAlias := n.alias[key("Compressor", "Relay")]
	c.subs["spBv1.0/Site/DCMD/NE/+"]("spBv1.0/Site/DCMD/NE/Compressor", Encode(Payload{Metrics: []Metric{
		{Alias: relayAlias, HasAlias: true, Datatype: TypeBoolean, Value: false},
		{Name: "Pressure", Datatype: TypeDouble, Value: 9.0},
	}}))
	if len(cmd.calls) != 1 || cmd.calls[0] != (command{9, 3, false}) {
		t.Errorf("commands %+v", cmd.calls)
	}
	ws := writes.Newest()
	if len(ws) != 2 || !strings.Contains(ws[0].Error, "read-only") || ws[1].Error != "" || ws[1].Tag != "Relay" {
		t.Errorf("writes %+v", ws)
	}
	c.subs["spBv1.0/Site/NCMD/NE"]("spBv1.0/Site/NCMD/NE", Encode(Payload{Metrics: []Metric{{Name: "Node Control/Rebirth", Datatype: TypeBoolean, Value: true}}}))
	n.Sync(value, nil)
	if last := c.pubs[len(c.pubs)-3]; last.topic != "spBv1.0/Site/NBIRTH/NE" || *last.payload.Seq != 0 || last.payload.Metrics[0].Value != float64(0) {
		t.Errorf("rebirth in the same session (same bdSeq, seq 0): %+v", last)
	}

	// a refused command (an interlock) is kept with its reason
	cmd.err = &api.StatusError{Status: 409, Body: "forbidden state"}
	c.subs["spBv1.0/Site/DCMD/NE/+"]("spBv1.0/Site/DCMD/NE/Compressor", Encode(Payload{Metrics: []Metric{{Name: "Relay", Datatype: TypeBoolean, Value: true}}}))
	if w := writes.Newest()[0]; !strings.Contains(w.Error, "409") {
		t.Errorf("refused: %+v", w)
	}

	// the session drops: a new one with bdSeq 1, births again
	c.connected = false
	n.Sync(value, nil)
	if len(conns) != 2 || conns[1].willBody.Metrics[0].Value != float64(1) || conns[1].pubs[0].payload.Metrics[0].Value != float64(1) {
		t.Errorf("reconnect bdSeq: %+v", conns[1].pubs)
	}
	// closing on purpose: NDEATH (QoS 1) first
	n.Close()
	if last := conns[1].pubs[len(conns[1].pubs)-1]; last.topic != "spBv1.0/Site/NDEATH/NE" || last.qos != 1 {
		t.Errorf("close: %+v", last)
	}
	n.Sync(value, nil)
	if len(conns) != 2 {
		t.Error("a closed node must not reconnect")
	}
}

// A device that does not answer (EdgeX DOWN): its metric goes null; a Sparkplug device whose every metric
// is on one - DDEATH, then DBIRTH when one answers, before any DDATA of it (iot PLAN_LIVENESS.md).
func TestDeviceDown(t *testing.T) {
	var c *fakeConn
	dial := func(_, _ string, _ []byte, _ func(error)) (Conn, error) {
		c = &fakeConn{subs: map[string]func(string, []byte){}, connected: true}
		return c, nil
	}
	cfg, _ := Parse(9, "UNS", json.RawMessage(`{"groupId": "Site", "edgeNodeId": "NE", "tags": [
		{"name": "Power", "deviceId": 2, "device": "GridMeter"},
		{"name": "Pressure", "deviceId": 4, "device": "Compressor"},
		{"name": "Power", "deviceId": 5, "device": "Compressor"}
	]}`))
	n := newNode(cfg, "ne-9", dial, &fakeCmd{}, adapter.NewRing(10), slog.New(slog.NewTextHandler(io.Discard, nil)))
	vals := map[int]any{2: 120.0, 4: 6.5, 5: 3.0}
	downs := map[int]bool{}
	value := func(id int) (any, bool) { v, ok := vals[id]; return v, ok }
	down := func(id int) bool { return downs[id] }
	n.Sync(value, down)
	births := len(c.pubs)

	// one of the compressor's devices DOWN - its metric null (DDATA, is_null), the device alive
	downs[4] = true
	n.Sync(value, down)
	if p := c.pubs[births]; p.topic != "spBv1.0/Site/DDATA/NE/Compressor" || len(p.payload.Metrics) != 1 || !p.payload.Metrics[0].IsNull {
		t.Fatalf("a DOWN metric: %+v", c.pubs[births:])
	}
	// both - DDEATH, once
	downs[5] = true
	n.Sync(value, down)
	n.Sync(value, down)
	if p := c.pubs[len(c.pubs)-1]; p.topic != "spBv1.0/Site/DDEATH/NE/Compressor" || len(c.pubs) != births+2 {
		t.Fatalf("DDEATH: %+v", c.pubs[births:])
	}
	// one answers - DBIRTH with every metric (the DOWN one null), no DDATA before it
	downs[5] = false
	vals[5] = 3.5
	n.Sync(value, down)
	p := c.pubs[len(c.pubs)-1]
	if p.topic != "spBv1.0/Site/DBIRTH/NE/Compressor" || len(p.payload.Metrics) != 2 || !p.payload.Metrics[0].IsNull || p.payload.Metrics[1].Value != 3.5 {
		t.Fatalf("DBIRTH: %+v", c.pubs[births:])
	}
}
