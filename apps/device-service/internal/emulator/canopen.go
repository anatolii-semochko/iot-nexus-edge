package emulator

import (
	"encoding/binary"
	"encoding/json"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"gopkg.in/yaml.v3"

	"github.com/anatolii-semochko/rasbora/apps/device-service/internal/transport/can"
	"github.com/anatolii-semochko/rasbora/apps/device-service/internal/transport/canopen"
)

// CANopenConfig is a CANopen line: the CAN bus it joins (a hub - tcp://can-hub:7000
// - or an interface - can0) and its nodes. Each node is on the bus on its own
// connection, as on a real bus; NMTMaster - the line is also the bus's NMT
// master (as a PLC: "start all" on joining, "start" to every node that boots).
type CANopenConfig struct {
	Bus         string       `yaml:"bus"`
	HeartbeatMs int          `yaml:"heartbeatMs"`
	VendorID    uint32       `yaml:"vendorId"`
	NMTMaster   bool         `yaml:"nmtMaster"`
	Nodes       []NodeConfig `yaml:"nodes"`
}

// NodeConfig is one emulated CANopen node: its objects and TPDOs from a
// Library node type (node.yaml canopen) or its own.
type NodeConfig struct {
	Node     int                       `yaml:"node"`
	NodeType string                    `yaml:"nodeType"`
	Objects  map[string]map[string]any `yaml:"objects"`
	TPDO     []TPDOConfig              `yaml:"tpdo"`
}

// TPDOConfig is one transmit PDO of a node type (node.yaml canopen.tpdo):
// its number, how often it is sent (eventMs - the event timer), its COB-ID
// (cobId - only beyond TPDO 4, the pre-defined connection set gives 1 - 4
// theirs) and the objects it carries, in order, by their roles.
type TPDOConfig struct {
	Number  int      `yaml:"number"`
	EventMs int      `yaml:"eventMs"`
	CobID   string   `yaml:"cobId"`
	Map     []string `yaml:"map"`
}

// CANopenDescription is a node type's CANopen part (node.yaml canopen).
type CANopenDescription struct {
	Objects map[string]map[string]any `yaml:"objects"`
	TPDO    []TPDOConfig              `yaml:"tpdo"`
}

// objectSizes are the data types' sizes (the CANopen transport's names).
var objectSizes = map[string]int{"bool": 1, "int8": 1, "uint8": 1, "int16": 2, "uint16": 2, "int32": 4, "uint32": 4, "real32": 4}

// CANopenObjects is a node type's objects (node.yaml canopen.objects): role ->
// index, subindex, dataType, writable.
func (lib Library) CANopenObjects(nodeType string) (map[string]map[string]any, error) {
	d, err := lib.CANopen(nodeType)
	return d.Objects, err
}

// CANopen is a node type's CANopen description (node.yaml canopen).
func (lib Library) CANopen(nodeType string) (CANopenDescription, error) {
	if strings.ContainsAny(nodeType, `/\`) || nodeType == "" || strings.HasPrefix(nodeType, ".") {
		return CANopenDescription{}, fmt.Errorf("node type %q", nodeType)
	}
	for _, dir := range lib.Dirs {
		data, err := os.ReadFile(filepath.Join(dir, nodeType, "node.yaml"))
		if os.IsNotExist(err) {
			continue
		}
		if err != nil {
			return CANopenDescription{}, err
		}
		var d struct {
			CANopen CANopenDescription `yaml:"canopen"`
		}
		if err := yaml.Unmarshal(data, &d); err != nil {
			return CANopenDescription{}, fmt.Errorf("%s node.yaml: %w", nodeType, err)
		}
		if len(d.CANopen.Objects) == 0 {
			return CANopenDescription{}, fmt.Errorf("%s node.yaml has no canopen.objects", nodeType)
		}
		return d.CANopen, nil
	}
	return CANopenDescription{}, fmt.Errorf("node type %s not found in the library (%s)", nodeType, strings.Join(lib.Dirs, ", "))
}

// object is one declared application object.
type object struct {
	role     string
	index    uint16
	sub      uint8
	size     int
	readOnly bool
	// uptime - the node counts it itself: seconds since it joined the bus (`behavior: uptime`)
	uptime bool
	// bootID, samples - the node's own too (`behavior: boot-id`, `behavior: samples`), counted with the TPDO
	// that carries them (canopen.TPDO)
	bootID, samples bool
}

func parseObjects(objects map[string]map[string]any) ([]object, error) {
	var out []object
	num := func(v any, bits int) (uint64, error) {
		s := strings.ToLower(strings.TrimSpace(fmt.Sprintf("%v", v)))
		if strings.HasPrefix(s, "0x") {
			return strconv.ParseUint(s[2:], 16, bits)
		}
		return strconv.ParseUint(s, 10, bits)
	}
	for role, o := range objects {
		idx, err := num(o["index"], 16)
		if err != nil {
			return nil, fmt.Errorf("%s: index %v", role, o["index"])
		}
		var sub uint64
		if v, ok := o["subindex"]; ok {
			if sub, err = num(v, 8); err != nil {
				return nil, fmt.Errorf("%s: subindex %v", role, v)
			}
		}
		dt := fmt.Sprintf("%v", o["dataType"])
		size, ok := objectSizes[dt]
		if dt == "string" { // a VISIBLE_STRING of its `size` bytes (segmented SDO)
			n, err := strconv.Atoi(fmt.Sprintf("%v", o["size"]))
			if err != nil || n < 1 || n > canopen.MaxSegmentedSize {
				return nil, fmt.Errorf("%s: a string needs its size, 1-%d bytes", role, canopen.MaxSegmentedSize)
			}
			size, ok = n, true
		}
		if !ok {
			return nil, fmt.Errorf("%s: dataType %q", role, dt)
		}
		writable := strings.EqualFold(fmt.Sprintf("%v", o["writable"]), "true")
		obj := object{role: role, index: uint16(idx), sub: uint8(sub), size: size, readOnly: !writable}
		if b, ok := o["behavior"]; ok {
			name := fmt.Sprintf("%v", b)
			obj.uptime, obj.bootID, obj.samples = name == "uptime", name == "boot-id", name == "samples"
			if size != 4 || !(obj.uptime || obj.bootID || obj.samples) {
				return nil, fmt.Errorf("%s: behavior %v (uptime, boot-id or samples - on a 4-byte object)", role, b)
			}
		}
		out = append(out, obj)
	}
	return out, nil
}

// parseTPDOs resolves a node's TPDOs: the mapped objects by their roles, the
// COB-IDs (TPDO 1 - 4's default, else the description's).
func parseTPDOs(cfgs []TPDOConfig, objects []object, node uint8) ([]canopen.TPDO, error) {
	byRole := map[string]object{}
	for _, o := range objects {
		byRole[o.role] = o
	}
	var out []canopen.TPDO
	for _, c := range cfgs {
		p := canopen.TPDO{Number: c.Number, Event: time.Duration(c.EventMs) * time.Millisecond}
		if c.CobID != "" {
			v, err := strconv.ParseUint(strings.TrimPrefix(strings.ToLower(c.CobID), "0x"), 16, 32)
			if err != nil || v > 0x7FF {
				return nil, fmt.Errorf("TPDO %d: cobId %q", c.Number, c.CobID)
			}
			p.CobID = uint32(v)
		} else {
			var err error
			if p.CobID, err = canopen.DefaultTPDOCobID(c.Number, node); err != nil {
				return nil, err
			}
		}
		if c.EventMs <= 0 {
			return nil, fmt.Errorf("TPDO %d: eventMs", c.Number)
		}
		size := 0
		for _, role := range c.Map {
			o, ok := byRole[role]
			if !ok {
				return nil, fmt.Errorf("TPDO %d maps %q - no such object", c.Number, role)
			}
			entry := canopen.MapEntry{Index: o.index, Sub: o.sub, Size: o.size}
			p.Map = append(p.Map, entry)
			if o.bootID {
				p.Boot = &entry
			}
			if o.samples {
				p.Samples = &entry
			}
			size += o.size
		}
		if size == 0 || size > 8 {
			return nil, fmt.Errorf("TPDO %d maps %d bytes (1 - 8)", c.Number, size)
		}
		out = append(out, p)
	}
	return out, nil
}

// canopenNode keeps one node across its bus connections (a rejoin keeps the
// values and the fault).
type canopenNode struct {
	id      uint8
	objects []object
	tpdos   []canopen.TPDO

	mu  sync.Mutex
	srv *canopen.Server
	// kept - the values and the fault while the node is between connections
	keptValues map[[2]uint16][]byte
	fault      canopen.Fault
}

func (n *canopenNode) current() *canopen.Server {
	n.mu.Lock()
	defer n.mu.Unlock()
	return n.srv
}

type canopenLine struct {
	cfg   CANopenConfig
	nodes map[uint8]*canopenNode
	log   *slog.Logger
	stop  chan struct{}

	mu    sync.Mutex
	dirty bool
}

// NewCANopenLine builds the nodes from their objects and joins the bus.
func NewCANopenLine(cfg CANopenConfig, lib Library, log *slog.Logger) (Line, error) {
	if cfg.Bus == "" {
		return nil, fmt.Errorf("a CANopen line needs its bus")
	}
	l := &canopenLine{cfg: cfg, nodes: map[uint8]*canopenNode{}, log: log, stop: make(chan struct{})}
	for _, nc := range cfg.Nodes {
		if nc.Node < 1 || nc.Node > 127 {
			return nil, fmt.Errorf("node %d: 1..127", nc.Node)
		}
		if _, dup := l.nodes[uint8(nc.Node)]; dup {
			return nil, fmt.Errorf("node %d twice", nc.Node)
		}
		desc := CANopenDescription{Objects: nc.Objects, TPDO: nc.TPDO}
		if nc.NodeType != "" {
			if nc.Objects != nil {
				return nil, fmt.Errorf("node %d: nodeType or objects, not both", nc.Node)
			}
			var err error
			if desc, err = lib.CANopen(nc.NodeType); err != nil {
				return nil, fmt.Errorf("node %d: %w", nc.Node, err)
			}
		}
		parsed, err := parseObjects(desc.Objects)
		if err != nil {
			return nil, fmt.Errorf("node %d: %w", nc.Node, err)
		}
		if len(parsed) == 0 {
			return nil, fmt.Errorf("node %d: no objects (nodeType or objects)", nc.Node)
		}
		tpdos, err := parseTPDOs(desc.TPDO, parsed, uint8(nc.Node))
		if err != nil {
			return nil, fmt.Errorf("node %d: %w", nc.Node, err)
		}
		l.nodes[uint8(nc.Node)] = &canopenNode{id: uint8(nc.Node), objects: parsed, tpdos: tpdos, keptValues: map[[2]uint16][]byte{}, fault: canopen.Fault{Mode: canopen.FaultNone}}
	}
	if len(l.nodes) == 0 {
		return nil, fmt.Errorf("no nodes")
	}
	if cfg.NMTMaster {
		go l.nmtMaster()
	}
	for _, n := range l.nodes {
		go l.runNode(n)
	}
	return l, nil
}

const rejoinDelay = 3 * time.Second

// runNode keeps a node on the bus: a lost connection is rejoined, the values
// and the fault carried over.
func (l *canopenLine) runNode(n *canopenNode) {
	for {
		select {
		case <-l.stop:
			return
		default:
		}
		link, err := can.OpenLink(l.cfg.Bus)
		if err != nil {
			l.log.Warn("CANopen node: joining the bus", "node", n.id, "error", err)
			time.Sleep(rejoinDelay)
			continue
		}
		srv := canopen.NewServer(link, n.id, time.Duration(l.cfg.HeartbeatMs)*time.Millisecond, l.cfg.VendorID, uint32(n.id))
		n.mu.Lock()
		for _, o := range n.objects {
			data, ok := n.keptValues[[2]uint16{o.index, uint16(o.sub)}]
			if !ok {
				data = make([]byte, o.size)
			}
			srv.Set(o.index, o.sub, data, o.readOnly)
		}
		for _, p := range n.tpdos {
			if err := srv.AddTPDO(p); err != nil {
				l.log.Warn("CANopen node: a TPDO not set", "node", n.id, "error", err)
			}
		}
		_ = srv.SetFault(n.fault)
		n.srv = srv
		n.mu.Unlock()
		l.log.Info("CANopen node on the bus", "node", n.id, "bus", l.cfg.Bus)
		joined := make(chan struct{})
		go countUptime(srv, n.objects, joined)
		err = srv.Run()
		close(joined)
		_ = link.Close()
		n.mu.Lock()
		for _, o := range n.objects {
			if data, ok := srv.Get(o.index, o.sub); ok {
				n.keptValues[[2]uint16{o.index, uint16(o.sub)}] = data
			}
		}
		n.fault = srv.CurrentFault()
		n.srv = nil
		n.mu.Unlock()
		select {
		case <-l.stop:
			return
		default:
		}
		l.log.Warn("CANopen node: the bus lost - rejoining", "node", n.id, "error", err)
		time.Sleep(time.Second)
	}
}

// countUptime keeps the node's uptime objects: seconds since it joined the bus,
// until done closes (a node that rejoins starts over - as a restarted one).
func countUptime(srv *canopen.Server, objects []object, done <-chan struct{}) {
	var mine []object
	for _, o := range objects {
		if o.uptime {
			mine = append(mine, o)
		}
	}
	if len(mine) == 0 {
		return
	}
	start := time.Now()
	t := time.NewTicker(time.Second)
	defer t.Stop()
	for {
		select {
		case <-done:
			return
		case <-t.C:
			secs := binary.LittleEndian.AppendUint32(nil, uint32(time.Since(start).Seconds()))
			for _, o := range mine {
				_ = srv.Field(o.index, o.sub, secs)
			}
		}
	}
}

// nmtMaster: "start all nodes" on joining, then "start" to each node whose
// boot-up message (0x700 + id, 0x00) it sees.
func (l *canopenLine) nmtMaster() {
	for {
		select {
		case <-l.stop:
			return
		default:
		}
		link, err := can.OpenLink(l.cfg.Bus)
		if err != nil {
			time.Sleep(rejoinDelay)
			continue
		}
		l.log.Info("NMT master on the bus", "bus", l.cfg.Bus)
		_ = link.Send(can.Frame{ID: 0x000, Data: []byte{0x01, 0x00}})
		for {
			f, err := link.Receive()
			if err != nil {
				break
			}
			if f.ID > 0x700 && f.ID <= 0x77F && len(f.Data) == 1 && f.Data[0] == 0x00 {
				_ = link.Send(can.Frame{ID: 0x000, Data: []byte{0x01, byte(f.ID - 0x700)}})
			}
		}
		_ = link.Close()
		time.Sleep(time.Second)
	}
}

func (l *canopenLine) node(id uint8) (*canopenNode, error) {
	n, ok := l.nodes[id]
	if !ok {
		return nil, fmt.Errorf("node %d is not emulated on this line", id)
	}
	return n, nil
}

func (l *canopenLine) Field(body json.RawMessage) error {
	var v canopen.FieldValue
	if err := json.Unmarshal(body, &v); err != nil {
		return err
	}
	n, err := l.node(v.Node)
	if err != nil {
		return err
	}
	n.mu.Lock()
	defer n.mu.Unlock()
	declared := false
	for _, o := range n.objects {
		if o.index == v.Index && o.sub == v.Sub {
			declared = o.size == len(v.Data)
		}
	}
	if !declared {
		return fmt.Errorf("node %d has no object 0x%04X:%02X of %d bytes", v.Node, v.Index, v.Sub, len(v.Data))
	}
	n.keptValues[[2]uint16{v.Index, uint16(v.Sub)}] = append([]byte(nil), v.Data...)
	if n.srv != nil {
		if err := n.srv.Field(v.Index, v.Sub, v.Data); err != nil {
			return err
		}
	}
	l.mu.Lock()
	l.dirty = true
	l.mu.Unlock()
	return nil
}

func (l *canopenLine) Fault(body json.RawMessage) error {
	var req struct {
		Node uint8 `json:"node"`
		canopen.Fault
	}
	if err := json.Unmarshal(body, &req); err != nil {
		return err
	}
	n, err := l.node(req.Node)
	if err != nil {
		return err
	}
	if srv := n.current(); srv != nil {
		if err := srv.SetFault(req.Fault); err != nil {
			return err
		}
	}
	n.mu.Lock()
	n.fault = req.Fault
	n.mu.Unlock()
	return nil
}

// NodeState is a node as the emulator's status shows it.
type NodeState struct {
	Node      uint8         `json:"node"`
	Addresses int           `json:"addresses"`
	OnBus     bool          `json:"onBus"`
	Fault     canopen.Fault `json:"fault"`
}

func (l *canopenLine) State() any {
	out := make([]NodeState, 0, len(l.nodes))
	for id, n := range l.nodes {
		n.mu.Lock()
		f := n.fault
		on := n.srv != nil
		if on {
			f = n.srv.CurrentFault()
		}
		n.mu.Unlock()
		out = append(out, NodeState{Node: id, Addresses: len(n.objects), OnBus: on, Fault: f})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Node < out[j].Node })
	return map[string]any{"protocol": "canopen", "bus": l.cfg.Bus, "nodes": out}
}

// kept values on disk: node -> "index:sub" (hex) -> bytes
func (l *canopenLine) Snapshot() ([]byte, bool, error) {
	l.mu.Lock()
	dirty := l.dirty
	l.dirty = false
	l.mu.Unlock()
	if !dirty {
		return nil, false, nil
	}
	mem := map[uint8]map[string][]byte{}
	for id, n := range l.nodes {
		n.mu.Lock()
		vals := map[string][]byte{}
		for _, o := range n.objects {
			k := [2]uint16{o.index, uint16(o.sub)}
			data, ok := n.keptValues[k]
			if n.srv != nil {
				data, ok = n.srv.Get(o.index, o.sub)
			}
			if ok {
				vals[fmt.Sprintf("%04X:%02X", o.index, o.sub)] = data
			}
		}
		n.mu.Unlock()
		mem[id] = vals
	}
	data, err := json.Marshal(mem)
	return data, err == nil, err
}

func (l *canopenLine) Restore(data []byte) error {
	var mem map[uint8]map[string][]byte
	if err := json.Unmarshal(data, &mem); err != nil {
		return err
	}
	for id, vals := range mem {
		n, ok := l.nodes[id]
		if !ok {
			continue
		}
		n.mu.Lock()
		for _, o := range n.objects {
			if v, ok := vals[fmt.Sprintf("%04X:%02X", o.index, o.sub)]; ok && len(v) == o.size {
				n.keptValues[[2]uint16{o.index, uint16(o.sub)}] = v
				if n.srv != nil {
					_ = n.srv.Field(o.index, o.sub, v)
				}
			}
		}
		n.mu.Unlock()
	}
	return nil
}

func (l *canopenLine) Close() error {
	close(l.stop)
	return nil
}

// u16 is a little-endian 16-bit object value (tests).
func u16(v uint16) []byte { return binary.LittleEndian.AppendUint16(nil, v) }
