package canopen

import (
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"sync"
	"time"

	"github.com/anatolii-semochko/iot-nexus-edge/apps/interface-service/internal/adapter"
	"github.com/anatolii-semochko/iot-nexus-edge/apps/interface-service/internal/api"
	"github.com/anatolii-semochko/iot-nexus-edge/apps/interface-service/internal/canbus"
)

// The COB-IDs of the predefined connection set and the NMT states (CiA 301).
const (
	cobNMT       = 0x000
	cobTPDO1     = 0x180
	cobSDOTx     = 0x580
	cobSDORx     = 0x600
	cobHeartbeat = 0x700

	stateBootup         = 0x00
	stateStopped        = 0x04
	stateOperational    = 0x05
	statePreOperational = 0x7F
)

// The SDO abort codes this node answers (CiA 301).
const (
	abortCommand     = 0x05040001
	abortReadOnly    = 0x06010002
	abortNoObject    = 0x06020000
	abortLength      = 0x06070010
	abortRange       = 0x06090030
	abortGeneral     = 0x08000000
	abortTransfer    = 0x08000020
	abortDeviceState = 0x08000022
	abortNoData      = 0x08000024
	// the device behind the object does not answer (EdgeX DOWN - iot PLAN_LIVENESS.md): CiA 301's
	// "access failed due to a hardware error"
	abortHardware = 0x06060000
)

// Commander sends a device's command as the person a process acts for.
type Commander interface {
	Command(ctx context.Context, actingProcess, deviceID int, value any) error
}

// ValueOf is a device's current value (the shared cache); ok false - none.
type ValueOf func(deviceID int) (any, bool)

// Dial opens the node's bus.
type Dial func(bus string) (canbus.Link, error)

type nodeStats struct {
	Requests, Writes, Refused, Errors, PDOs uint64
	LastRequestAt                           time.Time
	LastError                               string
}

// object is one dictionary entry: its bytes now, and its write (nil - read-only).
type object struct {
	name  string
	read  func() ([]byte, uint32)
	write func(data []byte) uint32
	size  int
}

// Node is one canopen-device process's CANopen node on its bus.
type Node struct {
	// down - a device does not answer (EdgeX DOWN); nil - none is
	down     func(deviceID int) bool
	dial     Dial
	cmd      Commander
	value    ValueOf
	writes   *adapter.Ring
	log      *slog.Logger
	vendorID uint32

	mu      sync.Mutex
	cfg     *Config
	link    canbus.Link
	state   byte
	stats   nodeStats
	closed  bool
	stop    chan struct{}
	objects map[uint32]object
}

func newNode(cfg *Config, dial Dial, cmd Commander, value ValueOf, writes *adapter.Ring, vendorID uint32, log *slog.Logger) *Node {
	n := &Node{cfg: cfg, dial: dial, cmd: cmd, value: value, writes: writes, vendorID: vendorID, log: log, state: statePreOperational}
	n.objects = n.dictionary(cfg)
	return n
}

func u8(v uint8) func() ([]byte, uint32) { return func() ([]byte, uint32) { return []byte{v}, 0 } }
func u16(v uint16) func() ([]byte, uint32) {
	return func() ([]byte, uint32) { return binary.LittleEndian.AppendUint16(nil, v), 0 }
}
func u32(v uint32) func() ([]byte, uint32) {
	return func() ([]byte, uint32) { return binary.LittleEndian.AppendUint32(nil, v), 0 }
}

// tpdoCOB is the TPDO's COB-ID (bit 31 - the PDO not valid, when it maps nothing).
func tpdoCOB(c *Config) uint32 {
	cob := uint32(cobTPDO1 + c.NodeID)
	if len(c.TPDO.Tags) == 0 {
		cob |= 0x80000000
	}
	return cob
}

// mapping is a TPDO mapping entry: index, subindex, length in bits.
func mapping(t *Tag) uint32 {
	return uint32(t.index)<<16 | uint32(t.Subindex)<<8 | uint32(dataTypes[t.DataType].size*8)
}

// dictionary builds the object dictionary of a config: the mandatory objects,
// the TPDO's communication and mapping, the tags.
func (n *Node) dictionary(c *Config) map[uint32]object {
	d := map[uint32]object{
		key(0x1000, 0): {name: "Device type", read: u32(0), size: 4},
		key(0x1001, 0): {name: "Error register", read: u8(0), size: 1},
		key(0x1017, 0): {name: "Producer heartbeat time", read: u16(uint16(c.HeartbeatMs)), size: 2},
		key(0x1018, 0): {name: "Identity object", read: u8(4), size: 1},
		key(0x1018, 1): {name: "Vendor-ID", read: u32(n.vendorID), size: 4},
		key(0x1018, 2): {name: "Product code", read: u32(uint32(c.ProcessID)), size: 4},
		key(0x1018, 3): {name: "Revision number", read: u32(1), size: 4},
		key(0x1018, 4): {name: "Serial number", read: u32(uint32(c.ProcessID)), size: 4},
		key(0x1800, 0): {name: "TPDO1 communication", read: u8(5), size: 1},
		key(0x1800, 1): {name: "COB-ID", read: u32(tpdoCOB(c)), size: 4},
		key(0x1800, 2): {name: "Transmission type", read: u8(0xFE), size: 1},
		key(0x1800, 5): {name: "Event timer", read: u16(uint16(c.TPDO.PeriodMs)), size: 2},
		key(0x1A00, 0): {name: "TPDO1 mapping", read: u8(uint8(len(c.TPDO.Tags))), size: 1},
	}
	for i, name := range c.TPDO.Tags {
		d[key(0x1A00, uint8(i+1))] = object{name: fmt.Sprintf("Mapped object %d", i+1), read: u32(mapping(c.tag(name))), size: 4}
	}
	for idx, max := range c.records() {
		d[key(idx, 0)] = object{name: "Highest sub-index supported", read: u8(max), size: 1}
	}
	for i := range c.Tags {
		t := c.Tags[i]
		o := object{name: t.Name, size: dataTypes[t.DataType].size}
		o.read = func() ([]byte, uint32) {
			if n.down != nil && n.down(t.DeviceID) {
				return nil, abortHardware
			}
			v, ok := n.value(t.DeviceID)
			if !ok {
				return nil, abortNoData
			}
			f, ok := number(v)
			if !ok {
				return nil, abortNoData
			}
			return encode(t, f), 0
		}
		o.write = func(data []byte) uint32 { return n.writeTag(t, data) }
		d[key(t.index, uint8(t.Subindex))] = o
	}
	return d
}

func number(v any) (float64, bool) {
	switch x := v.(type) {
	case float64:
		return x, true
	case bool:
		if x {
			return 1, true
		}
		return 0, true
	}
	return 0, false
}

// writeTag turns a client's SDO download into the device's command.
func (n *Node) writeTag(t Tag, data []byte) uint32 {
	n.mu.Lock()
	cfg := n.cfg
	n.stats.Writes++
	n.mu.Unlock()
	var value any = decode(t, data)
	if t.DataType == "bool" {
		value = data[0] != 0
	}
	w := adapter.Write{Client: "SDO", ProcessID: cfg.ProcessID, Tag: t.Name, DeviceID: t.DeviceID,
		Address: fmt.Sprintf("0x%04X:%02X", t.index, t.Subindex), Value: value}
	refuse := func(code uint32, why string) uint32 {
		w.Error = fmt.Sprintf("abort 0x%08X - %s", code, why)
		n.writes.Add(w)
		n.mu.Lock()
		n.stats.Refused++
		n.stats.LastError = w.Error
		n.mu.Unlock()
		return code
	}
	if !cfg.Writes || !t.Write {
		return refuse(abortReadOnly, "writes are off in the map or the tag is read-only")
	}
	if err := n.cmd.Command(context.Background(), cfg.ProcessID, t.DeviceID, value); err != nil {
		var se *api.StatusError
		code := uint32(abortGeneral)
		if errors.As(err, &se) {
			switch se.Status {
			case http.StatusForbidden, http.StatusUnauthorized:
				code = abortTransfer
			case http.StatusBadRequest:
				code = abortRange
			case http.StatusConflict:
				code = abortDeviceState
			}
		}
		n.log.Info("a CANopen write refused", "node", cfg.NodeID, "tag", t.Name, "err", err)
		return refuse(code, err.Error())
	}
	n.writes.Add(w)
	return 0
}

// sdo answers one expedited SDO request.
func (n *Node) sdo(req []byte) []byte {
	index, sub := binary.LittleEndian.Uint16(req[1:3]), req[3]
	abort := func(code uint32) []byte {
		out := []byte{4 << 5, req[1], req[2], sub, 0, 0, 0, 0}
		binary.LittleEndian.PutUint32(out[4:], code)
		return out
	}
	n.mu.Lock()
	o, ok := n.objects[key(index, sub)]
	n.stats.Requests++
	n.stats.LastRequestAt = time.Now()
	n.mu.Unlock()
	switch req[0] >> 5 {
	case 2: // upload
		if !ok {
			return abort(abortNoObject)
		}
		data, code := o.read()
		if code != 0 {
			return abort(code)
		}
		out := []byte{byte(2<<5 | (4-len(data))<<2 | 0x03), req[1], req[2], sub, 0, 0, 0, 0}
		copy(out[4:], data)
		return out
	case 1: // download
		if !ok {
			return abort(abortNoObject)
		}
		if o.write == nil {
			return abort(abortReadOnly)
		}
		if req[0]&0x02 == 0 {
			return abort(abortTransfer) // segmented - not served
		}
		size := 4
		if req[0]&0x01 != 0 {
			size = 4 - int((req[0]>>2)&0x03)
		}
		if size != o.size {
			return abort(abortLength)
		}
		if code := o.write(req[4 : 4+size]); code != 0 {
			return abort(code)
		}
		return []byte{3 << 5, req[1], req[2], sub, 0, 0, 0, 0}
	}
	return abort(abortCommand)
}

// Run joins the bus and serves it until Close; a lost bus is rejoined (a new boot-up).
func (n *Node) Run() {
	for {
		n.mu.Lock()
		if n.closed {
			n.mu.Unlock()
			return
		}
		bus := n.cfg.Bus
		n.mu.Unlock()
		link, err := n.dial(bus)
		if err != nil {
			n.failed(err)
			time.Sleep(3 * time.Second)
			continue
		}
		n.mu.Lock()
		if n.closed {
			n.mu.Unlock()
			_ = link.Close()
			return
		}
		n.link, n.state, n.stop = link, statePreOperational, make(chan struct{})
		stop := n.stop
		n.mu.Unlock()
		n.send(cobHeartbeat, []byte{stateBootup})
		go n.beat(stop)
		err = n.serve(link)
		close(stop)
		_ = link.Close()
		n.failed(fmt.Errorf("the bus lost: %w", err))
		time.Sleep(time.Second)
	}
}

func (n *Node) failed(err error) {
	n.mu.Lock()
	n.stats.Errors++
	n.stats.LastError = err.Error()
	n.mu.Unlock()
}

func (n *Node) send(cob uint32, data []byte) {
	n.mu.Lock()
	link, node := n.link, n.cfg.NodeID
	n.mu.Unlock()
	if link != nil {
		_ = link.Send(canbus.Frame{ID: cob + uint32(node), Data: data})
	}
}

// beat sends the heartbeat and, while operational, the TPDO, each on its clock.
func (n *Node) beat(stop chan struct{}) {
	n.mu.Lock()
	hb, pd := time.Duration(n.cfg.HeartbeatMs)*time.Millisecond, time.Duration(n.cfg.TPDO.PeriodMs)*time.Millisecond
	n.mu.Unlock()
	h, p := time.NewTicker(hb), time.NewTicker(pd)
	defer h.Stop()
	defer p.Stop()
	for {
		select {
		case <-stop:
			return
		case <-h.C:
			n.mu.Lock()
			st := n.state
			n.mu.Unlock()
			n.send(cobHeartbeat, []byte{st})
		case <-p.C:
			n.pdo()
		}
	}
}

// pdo sends TPDO1 with the mapped tags' values (operational only; a tag
// without a value sends the PDO not at all - no made-up zero).
func (n *Node) pdo() {
	n.mu.Lock()
	cfg, st := n.cfg, n.state
	n.mu.Unlock()
	if st != stateOperational || len(cfg.TPDO.Tags) == 0 {
		return
	}
	var data []byte
	for _, name := range cfg.TPDO.Tags {
		t := cfg.tag(name)
		v, ok := n.value(t.DeviceID)
		f, isNum := number(v)
		if !ok || !isNum {
			return
		}
		data = append(data, encode(*t, f)...)
	}
	n.send(cobTPDO1, data)
	n.mu.Lock()
	n.stats.PDOs++
	n.mu.Unlock()
}

func (n *Node) serve(link canbus.Link) error {
	for {
		f, err := link.Receive()
		if err != nil {
			return err
		}
		n.mu.Lock()
		node, st := uint8(n.cfg.NodeID), n.state
		n.mu.Unlock()
		switch {
		case f.ID == cobNMT && len(f.Data) >= 2 && (f.Data[1] == node || f.Data[1] == 0):
			n.nmt(f.Data[0])
		case f.ID == cobSDORx+uint32(node) && len(f.Data) == 8 && st != stateStopped:
			if ans := n.sdo(f.Data); ans != nil {
				_ = link.Send(canbus.Frame{ID: cobSDOTx + uint32(node), Data: ans})
			}
		}
	}
}

func (n *Node) nmt(cmd byte) {
	n.mu.Lock()
	switch cmd {
	case 0x01:
		n.state = stateOperational
	case 0x02:
		n.state = stateStopped
	case 0x80:
		n.state = statePreOperational
	case 0x81, 0x82:
		n.state = statePreOperational
		n.mu.Unlock()
		n.send(cobHeartbeat, []byte{stateBootup})
		return
	}
	n.mu.Unlock()
}

// Reconfigure takes a changed map; false - its bus or node id changed (a new node is due).
func (n *Node) Reconfigure(c *Config) bool {
	n.mu.Lock()
	defer n.mu.Unlock()
	if c.Bus != n.cfg.Bus || c.NodeID != n.cfg.NodeID {
		return false
	}
	n.cfg = c
	n.objects = n.dictionary(c)
	return true
}

// Close leaves the bus for good.
func (n *Node) Close() {
	n.mu.Lock()
	n.closed = true
	link := n.link
	n.mu.Unlock()
	if link != nil {
		_ = link.Close()
	}
}
