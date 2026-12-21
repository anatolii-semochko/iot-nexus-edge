package emulator

import (
	"encoding/json"
	"fmt"
	"log/slog"
	"sort"
	"strings"
	"sync"
	"time"

	paho "github.com/eclipse/paho.mqtt.golang"

	"github.com/anatolii-semochko/iot-nexus-edge/apps/device-service/internal/transport/mqtt"
)

// MQTTConfig is an MQTT line: network nodes on the device broker, each its own
// client as a real node is - the topic convention of the MQTT transport
// (<root>/<node>/<device>/state | set, <root>/<node>/status with the Last Will
// "offline"). A real node on the same broker is not the emulator's.
type MQTTConfig struct {
	Broker string           `yaml:"broker"`
	Root   string           `yaml:"root"`
	Nodes  []MQTTNodeConfig `yaml:"nodes"`
}

// MQTTNodeConfig is one emulated network node and its devices.
type MQTTNodeConfig struct {
	Node    string             `yaml:"node"`
	Devices []MQTTDeviceConfig `yaml:"devices"`
}

// MQTTDeviceConfig is one device of a node: Retained - its state is published
// retained (a value); a media device's frames are not (each is a new frame).
type MQTTDeviceConfig struct {
	Name     string `yaml:"name"`
	Retained bool   `yaml:"retained"`
}

const (
	mqttQoS         = 1
	mqttWait        = 5 * time.Second
	mqttStatusTopic = "status"
)

type mqttNode struct {
	cfg     MQTTNodeConfig
	devices map[string]MQTTDeviceConfig

	mu     sync.Mutex
	client paho.Client
	gone   bool
	last   map[string]time.Time // device -> its last state published
}

type mqttLine struct {
	cfg   MQTTConfig
	nodes map[string]*mqttNode
	log   *slog.Logger
}

// NewMQTTLine connects every node to the broker.
func NewMQTTLine(cfg MQTTConfig, log *slog.Logger) (Line, error) {
	if cfg.Broker == "" || strings.Trim(cfg.Root, "/") == "" {
		return nil, fmt.Errorf("an MQTT line needs its broker and root")
	}
	cfg.Root = strings.Trim(cfg.Root, "/")
	l := &mqttLine{cfg: cfg, nodes: map[string]*mqttNode{}, log: log}
	for _, nc := range cfg.Nodes {
		if nc.Node == "" || strings.ContainsAny(nc.Node, "/+#") {
			return nil, fmt.Errorf("node %q", nc.Node)
		}
		if _, dup := l.nodes[nc.Node]; dup {
			return nil, fmt.Errorf("node %s twice", nc.Node)
		}
		n := &mqttNode{cfg: nc, devices: map[string]MQTTDeviceConfig{}, last: map[string]time.Time{}}
		for _, d := range nc.Devices {
			if d.Name == "" || strings.ContainsAny(d.Name, "/+#") {
				return nil, fmt.Errorf("node %s: device %q", nc.Node, d.Name)
			}
			n.devices[d.Name] = d
		}
		if len(n.devices) == 0 {
			return nil, fmt.Errorf("node %s: no devices", nc.Node)
		}
		l.nodes[nc.Node] = n
		l.connect(n)
	}
	if len(l.nodes) == 0 {
		return nil, fmt.Errorf("no nodes")
	}
	return l, nil
}

func (l *mqttLine) topic(node string, parts ...string) string {
	return strings.Join(append([]string{l.cfg.Root, node}, parts...), "/")
}

// connect puts the node on the broker: its Last Will "offline", "online" on
// every (re)connect, a device's set echoed as its state (the device applied it).
func (l *mqttLine) connect(n *mqttNode) {
	status := l.topic(n.cfg.Node, mqttStatusTopic)
	opts := paho.NewClientOptions().
		AddBroker(l.cfg.Broker).
		SetClientID("emulated-" + n.cfg.Node).
		SetAutoReconnect(true).
		SetConnectRetry(true).
		SetConnectRetryInterval(3*time.Second).
		SetWill(status, "offline", mqttQoS, true).
		SetOnConnectHandler(func(c paho.Client) {
			c.Publish(status, mqttQoS, true, "online")
			c.Subscribe(l.topic(n.cfg.Node, "+", "set"), mqttQoS, func(c paho.Client, m paho.Message) {
				parts := strings.Split(m.Topic(), "/")
				device := parts[len(parts)-2]
				d, ok := n.devices[device]
				if !ok {
					return
				}
				c.Publish(l.topic(n.cfg.Node, device, "state"), mqttQoS, d.Retained, m.Payload())
			})
			l.log.Info("MQTT node on the broker", "node", n.cfg.Node, "broker", l.cfg.Broker)
		})
	c := paho.NewClient(opts)
	c.Connect() // retried in the background until the broker answers
	n.mu.Lock()
	n.client = c
	n.mu.Unlock()
}

func (l *mqttLine) Field(body json.RawMessage) error {
	var v mqtt.FieldValue
	if err := json.Unmarshal(body, &v); err != nil {
		return err
	}
	n, ok := l.nodes[v.Node]
	if !ok {
		return fmt.Errorf("node %s is not emulated on this line", v.Node)
	}
	d, ok := n.devices[v.Device]
	if !ok {
		return fmt.Errorf("node %s has no device %s", v.Node, v.Device)
	}
	n.mu.Lock()
	c, gone := n.client, n.gone
	n.mu.Unlock()
	if gone || c == nil || !c.IsConnectionOpen() {
		return fmt.Errorf("node %s is off the broker", v.Node)
	}
	t := c.Publish(l.topic(v.Node, v.Device, "state"), mqttQoS, d.Retained, v.Payload)
	if !t.WaitTimeout(mqttWait) {
		return fmt.Errorf("publishing %s/%s timed out", v.Node, v.Device)
	}
	if err := t.Error(); err != nil {
		return err
	}
	n.mu.Lock()
	n.last[v.Device] = time.Now()
	n.mu.Unlock()
	return nil
}

// Fault: silent - the node leaves the network (its status "offline", as its
// Last Will would say); none - it comes back.
func (l *mqttLine) Fault(body json.RawMessage) error {
	var req struct {
		Node string `json:"node"`
		Mode string `json:"mode"`
	}
	if err := json.Unmarshal(body, &req); err != nil {
		return err
	}
	n, ok := l.nodes[req.Node]
	if !ok {
		return fmt.Errorf("node %s is not emulated on this line", req.Node)
	}
	switch req.Mode {
	case "silent":
		n.mu.Lock()
		c := n.client
		n.gone, n.client = true, nil
		n.mu.Unlock()
		if c != nil {
			c.Publish(l.topic(req.Node, mqttStatusTopic), mqttQoS, true, "offline").WaitTimeout(mqttWait)
			c.Disconnect(250)
		}
	case "none":
		n.mu.Lock()
		wasGone := n.gone
		n.gone = false
		n.mu.Unlock()
		if wasGone {
			l.connect(n)
		}
	default:
		return fmt.Errorf("fault mode %q: none or silent", req.Mode)
	}
	return nil
}

// MQTTNodeState is a node as the emulator's status shows it.
type MQTTNodeState struct {
	Node    string   `json:"node"`
	Online  bool     `json:"online"`
	Devices []string `json:"devices"`
	Fault   struct {
		Mode string `json:"mode"`
	} `json:"fault"`
}

func (l *mqttLine) State() any {
	out := make([]MQTTNodeState, 0, len(l.nodes))
	for name, n := range l.nodes {
		n.mu.Lock()
		st := MQTTNodeState{Node: name, Online: n.client != nil && n.client.IsConnectionOpen()}
		st.Fault.Mode = map[bool]string{true: "silent", false: "none"}[n.gone]
		n.mu.Unlock()
		for d := range n.devices {
			st.Devices = append(st.Devices, d)
		}
		sort.Strings(st.Devices)
		out = append(out, st)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Node < out[j].Node })
	return map[string]any{"protocol": "mqtt", "broker": l.cfg.Broker, "nodes": out}
}

// The broker keeps the retained states - nothing of the line's own to keep.
func (l *mqttLine) Snapshot() ([]byte, bool, error) { return nil, false, nil }

func (l *mqttLine) Restore([]byte) error { return nil }

func (l *mqttLine) Close() error {
	for _, n := range l.nodes {
		n.mu.Lock()
		c := n.client
		n.mu.Unlock()
		if c != nil {
			c.Disconnect(250)
		}
	}
	return nil
}
