package sparkplug

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"time"

	"github.com/anatolii-semochko/iot-nexus-edge/apps/interface-service/internal/adapter"
	"github.com/anatolii-semochko/iot-nexus-edge/apps/interface-service/internal/api"
)

// Conn is one MQTT session (a paho client; a fake in tests).
type Conn interface {
	Publish(topic string, qos byte, retain bool, payload []byte) error
	Subscribe(topic string, qos byte, handler func(topic string, payload []byte)) error
	Connected() bool
	Close()
}

// Dial opens a session with its Will (the node's NDEATH); onLost - the session dropped.
type Dial func(clientID, willTopic string, willPayload []byte, onLost func(error)) (Conn, error)

// Commander sends a device's command as the person a process acts for.
type Commander interface {
	Command(ctx context.Context, actingProcess, deviceID int, value any) error
}

// ValueOf is a device's current value (the shared cache); ok is false for none.
type ValueOf func(deviceID int) (any, bool)

// DownOf tells whether a device does not answer - its EdgeX OperatingState is DOWN (iot
// PLAN_LIVENESS.md); nil - none is. A metric of such a device is published null (is_null), a
// Sparkplug device whose every metric is on one - dead (DDEATH), born again (DBIRTH) when one answers.
type DownOf func(deviceID int) bool

// nodeStats is one node's traffic since the service started.
type nodeStats struct {
	Births, Data, Commands, Refused, Errors uint64
	LastCommandAt, LastPublishAt            time.Time
	LastError                               string
}

// Node is one edge node: its session, its births and its data.
type Node struct {
	cfg      *Config
	clientID string
	dial     Dial
	cmd      Commander
	writes   *adapter.Ring
	log      *slog.Logger

	mu       sync.Mutex
	conn     Conn
	bdSeq    int64 // the current session's; -1 before the first
	seq      uint64
	born     bool
	rebirth  bool
	closed   bool              // Close ran - never reconnect
	alias    map[string]uint64 // device "\x00" name -> alias
	sent     map[uint64]any    // alias -> the value last published
	types    map[uint64]uint32 // alias -> the datatype in the birth
	dead     map[string]bool   // Sparkplug device -> its DDEATH published (every metric's device DOWN)
	stats    nodeStats
	problems []string
}

func newNode(cfg *Config, clientID string, dial Dial, cmd Commander, writes *adapter.Ring, log *slog.Logger) *Node {
	return &Node{cfg: cfg, clientID: clientID, dial: dial, cmd: cmd, writes: writes, log: log, bdSeq: -1}
}

func key(device, name string) string { return device + "\x00" + name }

// datatypeOf is the Sparkplug type of a device value (a number - Double).
func datatypeOf(v any) uint32 {
	switch v.(type) {
	case bool:
		return TypeBoolean
	case string:
		return TypeString
	}
	return TypeDouble
}

func now() uint64 { return uint64(time.Now().UnixMilli()) }

func (n *Node) topic(msgType, device string) string {
	return Topic(n.cfg.GroupID, msgType, n.cfg.EdgeNodeID, device)
}

func (n *Node) deathPayload() []byte {
	return Encode(Payload{Timestamp: now(), Metrics: []Metric{{Name: metricBdSeq, Timestamp: now(), Datatype: TypeInt64, Value: n.bdSeq}}})
}

// nextSeq is the seq of the next message (0-255, wrapping).
func (n *Node) nextSeq() *uint64 {
	s := n.seq
	n.seq = (n.seq + 1) % 256
	return &s
}

// Sync connects if needed (a new session - the next bdSeq), publishes the
// births when due, else the metrics that changed since the last publish.
func (n *Node) Sync(value ValueOf, down DownOf) {
	n.mu.Lock()
	defer n.mu.Unlock()
	if n.closed {
		return
	}
	if n.conn == nil || !n.conn.Connected() {
		if err := n.connect(); err != nil {
			n.failed(err)
			return
		}
	}
	value = withDown(value, down)
	if !n.born || n.rebirth {
		if err := n.births(value); err != nil {
			n.failed(err)
		}
		return
	}
	if err := n.data(value, down); err != nil {
		n.failed(err)
	}
}

// withDown - no value for a device that does not answer (its metric goes null).
func withDown(value ValueOf, down DownOf) ValueOf {
	if down == nil {
		return value
	}
	return func(id int) (any, bool) {
		if down(id) {
			return nil, false
		}
		return value(id)
	}
}

// allDown tells whether every metric of Sparkplug device d is on a device that does not answer.
func (n *Node) allDown(d string, down DownOf) bool {
	if down == nil {
		return false
	}
	found := false
	for _, t := range n.cfg.Tags {
		if t.Device == d {
			if !down(t.DeviceID) {
				return false
			}
			found = true
		}
	}
	return found
}

func (n *Node) failed(err error) {
	n.stats.Errors++
	n.stats.LastError = err.Error()
}

// connect opens a new session: bdSeq + 1 (0 after 255), its NDEATH as the Will,
// the command subscriptions; the births follow.
func (n *Node) connect() error {
	if n.conn != nil {
		n.conn.Close()
		n.conn = nil
	}
	n.bdSeq = (n.bdSeq + 1) % 256
	n.born = false
	conn, err := n.dial(n.clientID, n.topic("NDEATH", ""), n.deathPayload(), func(err error) {
		n.log.Warn("Sparkplug session lost", "node", n.cfg.EdgeNodeID, "err", err)
	})
	if err != nil {
		return fmt.Errorf("connecting: %w", err)
	}
	n.conn = conn
	if err := conn.Subscribe(n.topic("NCMD", ""), 1, n.onCommand); err != nil {
		return fmt.Errorf("subscribing NCMD: %w", err)
	}
	if err := conn.Subscribe(n.topic("DCMD", "+"), 1, n.onCommand); err != nil {
		return fmt.Errorf("subscribing DCMD: %w", err)
	}
	return nil
}

// births publishes NBIRTH (seq 0, bdSeq, Node Control/Rebirth, the node's own
// metrics) and a DBIRTH per device - every metric with its name and alias.
func (n *Node) births(value ValueOf) error {
	n.seq = 0
	n.alias, n.sent, n.types, n.dead = map[string]uint64{}, map[uint64]any{}, map[uint64]uint32{}, map[string]bool{}
	ts := now()
	metric := func(t Tag, a uint64) Metric {
		v, ok := value(t.DeviceID)
		dt := datatypeOf(v)
		n.alias[key(t.Device, t.Name)], n.types[a] = a, dt
		if ok {
			n.sent[a] = v
			return Metric{Name: t.Name, Alias: a, HasAlias: true, Timestamp: ts, Datatype: dt, Value: v}
		}
		n.sent[a] = null{}
		return Metric{Name: t.Name, Alias: a, HasAlias: true, Timestamp: ts, Datatype: dt, IsNull: true}
	}
	var next uint64 = 1
	node := []Metric{
		{Name: metricBdSeq, Timestamp: ts, Datatype: TypeInt64, Value: n.bdSeq},
		{Name: metricRebirth, Timestamp: ts, Datatype: TypeBoolean, Value: false},
	}
	for _, t := range n.cfg.Tags {
		if t.Device == "" {
			node = append(node, metric(t, next))
			next++
		}
	}
	if err := n.conn.Publish(n.topic("NBIRTH", ""), 0, false, Encode(Payload{Timestamp: ts, Metrics: node, Seq: n.nextSeq()})); err != nil {
		return fmt.Errorf("NBIRTH: %w", err)
	}
	for _, d := range n.cfg.Devices() {
		var ms []Metric
		for _, t := range n.cfg.Tags {
			if t.Device == d {
				ms = append(ms, metric(t, next))
				next++
			}
		}
		if err := n.conn.Publish(n.topic("DBIRTH", d), 0, false, Encode(Payload{Timestamp: ts, Metrics: ms, Seq: n.nextSeq()})); err != nil {
			return fmt.Errorf("DBIRTH %s: %w", d, err)
		}
	}
	n.born, n.rebirth = true, false
	n.stats.Births++
	n.stats.LastPublishAt = time.Now()
	return nil
}

// data publishes the metrics whose value changed (by alias only); a value of
// another type than its birth's - a rebirth instead.
func (n *Node) data(value ValueOf, down DownOf) error {
	ts := now()
	// a Sparkplug device whose every metric's device is DOWN - dead (DDEATH); one that answers again - born
	// again (DBIRTH: its metrics, the same aliases) before any DDATA of it, as the specification requires
	for _, d := range n.cfg.Devices() {
		switch dead := n.allDown(d, down); {
		case dead && !n.dead[d]:
			if err := n.conn.Publish(n.topic("DDEATH", d), 0, false, Encode(Payload{Timestamp: ts, Seq: n.nextSeq()})); err != nil {
				return fmt.Errorf("DDEATH %s: %w", d, err)
			}
			n.dead[d] = true
		case !dead && n.dead[d]:
			if err := n.deviceBirth(d, value, ts); err != nil {
				return err
			}
			delete(n.dead, d)
		}
	}
	changed := map[string][]Metric{}
	for _, t := range n.cfg.Tags {
		if n.dead[t.Device] {
			continue
		}
		a := n.alias[key(t.Device, t.Name)]
		v, ok := value(t.DeviceID)
		if !ok {
			// no value now: the device does not answer - null, once; else (none yet) nothing to say
			if down != nil && down(t.DeviceID) {
				if _, was := n.sent[a].(null); !was {
					n.sent[a] = null{}
					changed[t.Device] = append(changed[t.Device], Metric{Alias: a, HasAlias: true, Timestamp: ts, Datatype: n.types[a], IsNull: true})
				}
			}
			continue
		}
		if datatypeOf(v) != n.types[a] {
			return n.births(value)
		}
		if old, had := n.sent[a]; had && old == v {
			continue
		}
		n.sent[a] = v
		changed[t.Device] = append(changed[t.Device], Metric{Alias: a, HasAlias: true, Timestamp: ts, Datatype: n.types[a], Value: v})
	}
	if ms := changed[""]; len(ms) > 0 {
		if err := n.conn.Publish(n.topic("NDATA", ""), 0, false, Encode(Payload{Timestamp: ts, Metrics: ms, Seq: n.nextSeq()})); err != nil {
			return fmt.Errorf("NDATA: %w", err)
		}
		n.stats.Data++
	}
	for _, d := range n.cfg.Devices() {
		if ms := changed[d]; len(ms) > 0 {
			if err := n.conn.Publish(n.topic("DDATA", d), 0, false, Encode(Payload{Timestamp: ts, Metrics: ms, Seq: n.nextSeq()})); err != nil {
				return fmt.Errorf("DDATA %s: %w", d, err)
			}
			n.stats.Data++
		}
	}
	if len(changed) > 0 {
		n.stats.LastPublishAt = time.Now()
	}
	return nil
}

// null - a metric's last publish was null (is_null) - it does not answer.
type null struct{}

// deviceBirth publishes one device's DBIRTH again - every metric of it with its name and its alias.
func (n *Node) deviceBirth(d string, value ValueOf, ts uint64) error {
	var ms []Metric
	for _, t := range n.cfg.Tags {
		if t.Device != d {
			continue
		}
		a := n.alias[key(t.Device, t.Name)]
		if v, ok := value(t.DeviceID); ok && datatypeOf(v) == n.types[a] {
			n.sent[a] = v
			ms = append(ms, Metric{Name: t.Name, Alias: a, HasAlias: true, Timestamp: ts, Datatype: n.types[a], Value: v})
		} else {
			n.sent[a] = null{}
			ms = append(ms, Metric{Name: t.Name, Alias: a, HasAlias: true, Timestamp: ts, Datatype: n.types[a], IsNull: true})
		}
	}
	if err := n.conn.Publish(n.topic("DBIRTH", d), 0, false, Encode(Payload{Timestamp: ts, Metrics: ms, Seq: n.nextSeq()})); err != nil {
		return fmt.Errorf("DBIRTH %s: %w", d, err)
	}
	return nil
}

// onCommand handles a host's NCMD / DCMD: a rebirth request, or writes of the
// node's metrics - each a device command as the person the process acts for.
func (n *Node) onCommand(topic string, payload []byte) {
	device, verb := "", "NCMD"
	if parts := strings.Split(topic, "/"); len(parts) == 5 && parts[2] == "DCMD" {
		device, verb = parts[4], "DCMD"
	}
	p, err := Decode(payload)
	n.mu.Lock()
	n.stats.Commands++
	n.stats.LastCommandAt = time.Now()
	cfg, commands := n.cfg, n.cfg.Commands
	byAlias := map[uint64]string{}
	for k, a := range n.alias {
		byAlias[a] = k
	}
	n.mu.Unlock()
	if err != nil {
		n.refuse(verb, device, "", 0, nil, fmt.Sprintf("an unreadable payload: %s", err), false)
		return
	}
	for _, m := range p.Metrics {
		name := m.Name
		if name == "" {
			if k, ok := byAlias[m.Alias]; ok {
				name = k[strings.IndexByte(k, 0)+1:]
			}
		}
		if device == "" && name == metricRebirth {
			if b, ok := m.Value.(bool); ok && b {
				n.mu.Lock()
				n.rebirth = true
				n.mu.Unlock()
				n.log.Info("Sparkplug rebirth requested", "node", cfg.EdgeNodeID)
			}
			continue
		}
		var tag *Tag
		for i := range cfg.Tags {
			if cfg.Tags[i].Device == device && cfg.Tags[i].Name == name {
				tag = &cfg.Tags[i]
			}
		}
		switch {
		case tag == nil:
			n.refuse(verb, device, name, 0, m.Value, "no such metric", true)
		case !commands:
			n.refuse(verb, device, name, tag.DeviceID, m.Value, "commands are off in the map", true)
		case !tag.Write:
			n.refuse(verb, device, name, tag.DeviceID, m.Value, "the metric is read-only", true)
		case m.Value == nil:
			n.refuse(verb, device, name, tag.DeviceID, nil, "no value", true)
		default:
			n.write(verb, *tag, m.Value)
		}
	}
}

func (n *Node) write(verb string, t Tag, value any) {
	w := adapter.Write{Client: verb, ProcessID: n.cfg.ProcessID, Tag: t.Name, DeviceID: t.DeviceID, Address: n.place(t.Device), Value: value}
	if err := n.cmd.Command(context.Background(), n.cfg.ProcessID, t.DeviceID, value); err != nil {
		var se *api.StatusError
		refused := errors.As(err, &se) && se.Status >= 400 && se.Status < 500
		n.log.Info("a host's command refused", "node", n.cfg.EdgeNodeID, "metric", t.Name, "err", err)
		w.Error = err.Error()
		n.writes.Add(w)
		n.mu.Lock()
		if refused {
			n.stats.Refused++
		} else {
			n.failed(err)
		}
		n.mu.Unlock()
		return
	}
	n.writes.Add(w)
}

func (n *Node) refuse(verb, device, name string, deviceID int, value any, why string, refused bool) {
	n.writes.Add(adapter.Write{Client: verb, ProcessID: n.cfg.ProcessID, Tag: name, DeviceID: deviceID, Address: n.place(device), Value: value, Error: why})
	n.mu.Lock()
	if refused {
		n.stats.Refused++
	} else {
		n.stats.Errors++
		n.stats.LastError = why
	}
	n.mu.Unlock()
}

// place is where a command's metric lives: its Sparkplug device, or the edge node itself.
func (n *Node) place(device string) string {
	if device == "" {
		return n.cfg.EdgeNodeID
	}
	return device
}

// Reconfigure takes a changed map: the same group and node - a rebirth in the
// session; returns false when the node's identity changed (a new node is due).
func (n *Node) Reconfigure(cfg *Config) bool {
	n.mu.Lock()
	defer n.mu.Unlock()
	if cfg.GroupID != n.cfg.GroupID || cfg.EdgeNodeID != n.cfg.EdgeNodeID {
		return false
	}
	if !n.cfg.same(cfg) {
		n.cfg, n.rebirth = cfg, true
	}
	return true
}

// Close ends the session on purpose: its NDEATH first (the spec's intentional disconnect).
func (n *Node) Close() {
	n.mu.Lock()
	defer n.mu.Unlock()
	n.closed = true
	if n.conn == nil {
		return
	}
	if n.conn.Connected() {
		_ = n.conn.Publish(n.topic("NDEATH", ""), 1, false, n.deathPayload())
	}
	n.conn.Close()
	n.conn = nil
}
