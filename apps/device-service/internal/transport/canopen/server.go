package canopen

import (
	"encoding/binary"
	"fmt"
	"sync"
	"time"

	"github.com/anatolii-semochko/rasbora/apps/device-service/internal/transport/can"
)

// NMT states as a heartbeat carries them.
const (
	StateBootup         = 0x00
	StateStopped        = 0x04
	StateOperational    = 0x05
	StatePreOperational = 0x7F
)

// Object is one entry of a node's object dictionary: its bytes (little endian)
// and whether a client may write it.
type Object struct {
	Data     []byte
	ReadOnly bool
}

// Server is an emulated CANopen node (the device emulator, the tests): an
// object dictionary answering expedited SDO, the NMT state machine, its
// heartbeat. Its objects are declared (Set - from the node type's description);
// an object it doesn't have answers abort 0x06020000 to a read and a write
// alike, a read-only one 0x06010002 to a write - as a real node. What the node
// measures comes from its field side (Field), not over the bus.
type Server struct {
	link      can.Link
	node      uint8
	heartbeat time.Duration

	mu      sync.Mutex
	objects map[uint32]*Object
	state   byte
	fault   Fault
	tpdos   []TPDO
	// seg - a segmented transfer in progress (an object longer than 4 bytes)
	seg *segTransfer
}

// segTransfer is one segmented SDO transfer: its object, its bytes, the next toggle.
type segTransfer struct {
	download bool
	index    uint16
	sub      uint8
	buf      []byte
	pos      int
	toggle   bool
}

// Fault modes of an emulated node.
const (
	FaultNone   = "none"
	FaultSilent = "silent" // the node lost its power: no heartbeat, no answers; back - it starts anew
	FaultCut    = "cut"    // its cable is cut: nothing gets through, the node itself runs on
	FaultAbort  = "abort"  // every SDO answered with the abort code (e.g. 0x06060000 - hardware)
)

// Fault is what an emulated node does instead of answering.
type Fault struct {
	Mode string `json:"mode"`
	Code uint32 `json:"code,omitempty"`
}

func key(index uint16, sub uint8) uint32 { return uint32(index)<<8 | uint32(sub) }

// NewServer creates node `node` on `link` with the mandatory objects: device
// type 0x1000, error register 0x1001, heartbeat time 0x1017, identity 0x1018.
func NewServer(link can.Link, node uint8, heartbeat time.Duration, vendorID, productCode uint32) *Server {
	s := &Server{link: link, node: node, heartbeat: heartbeat, objects: map[uint32]*Object{}, state: StatePreOperational}
	u32 := func(v uint32) []byte { return binary.LittleEndian.AppendUint32(nil, v) }
	s.Set(0x1000, 0, u32(0), true)
	s.Set(0x1001, 0, []byte{0}, true)
	s.Set(0x1017, 0, binary.LittleEndian.AppendUint16(nil, uint16(heartbeat.Milliseconds())), true)
	s.Set(0x1018, 0, []byte{4}, true)
	s.Set(0x1018, 1, u32(vendorID), true)
	s.Set(0x1018, 2, u32(productCode), true)
	s.Set(0x1018, 3, u32(1), true)
	s.Set(0x1018, 4, u32(uint32(node)), true)
	return s
}

// Set puts an object into the dictionary.
func (s *Server) Set(index uint16, sub uint8, data []byte, readOnly bool) {
	s.mu.Lock()
	s.objects[key(index, sub)] = &Object{Data: append([]byte(nil), data...), ReadOnly: readOnly}
	s.mu.Unlock()
}

// Get is an object's bytes.
func (s *Server) Get(index uint16, sub uint8) ([]byte, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	o, ok := s.objects[key(index, sub)]
	if !ok {
		return nil, false
	}
	return append([]byte(nil), o.Data...), true
}

// Field puts what the node measures into an object it has - read-only ones
// too (the field is the node's own side); its size must match.
func (s *Server) Field(index uint16, sub uint8, data []byte) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	o, ok := s.objects[key(index, sub)]
	if !ok {
		return fmt.Errorf("node %d has no object 0x%04X:%02X", s.node, index, sub)
	}
	if len(o.Data) != len(data) {
		return fmt.Errorf("node %d object 0x%04X:%02X holds %d bytes, got %d", s.node, index, sub, len(o.Data), len(data))
	}
	o.Data = append([]byte(nil), data...)
	return nil
}

// SetFault sets (or clears - mode none) the node's fault.
func (s *Server) SetFault(f Fault) error {
	switch f.Mode {
	case FaultNone, FaultSilent, FaultCut:
	case FaultAbort:
		if f.Code == 0 {
			return fmt.Errorf("an abort needs its code")
		}
	default:
		return fmt.Errorf("fault mode %q: none, silent, cut or abort", f.Mode)
	}
	s.mu.Lock()
	wasGone := s.fault.Mode == FaultSilent
	s.fault = f
	back := wasGone && f.Mode != FaultSilent
	if back {
		// a node coming back powers up: pre-operational, its boot-up message - the NMT master starts it
		s.state = StatePreOperational
		for _, p := range s.tpdos {
			s.startCounting(p)
		}
	}
	s.mu.Unlock()
	if back {
		return s.link.Send(can.Frame{ID: cobHeartbeat + uint32(s.node), Data: []byte{StateBootup}})
	}
	return nil
}

// CurrentFault is the node's fault (mode none - answers).
func (s *Server) CurrentFault() Fault {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.fault.Mode == "" {
		return Fault{Mode: FaultNone}
	}
	return s.fault
}

// gone - nothing of the node reaches the bus, nothing reaches it.
func (s *Server) gone() bool {
	m := s.CurrentFault().Mode
	return m == FaultSilent || m == FaultCut
}

// Objects is how many objects the node has.
func (s *Server) Objects() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.objects)
}

// State is the node's NMT state.
func (s *Server) State() byte {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.state
}

// Run sends the boot-up message, then serves the bus and beats until the link
// closes (its error).
func (s *Server) Run() error {
	if err := s.link.Send(can.Frame{ID: cobHeartbeat + uint32(s.node), Data: []byte{StateBootup}}); err != nil {
		return err
	}
	stop := make(chan struct{})
	defer close(stop)
	s.sendTPDOs(stop)
	if s.heartbeat > 0 {
		go func() {
			t := time.NewTicker(s.heartbeat)
			defer t.Stop()
			for {
				select {
				case <-stop:
					return
				case <-t.C:
					if !s.gone() {
						_ = s.link.Send(can.Frame{ID: cobHeartbeat + uint32(s.node), Data: []byte{s.State()}})
					}
				}
			}
		}()
	}
	for {
		f, err := s.link.Receive()
		if err != nil {
			return err
		}
		switch {
		case f.ID == cobNMT && len(f.Data) >= 2 && (f.Data[1] == s.node || f.Data[1] == 0):
			if !s.gone() {
				s.nmt(f.Data[0])
			}
		case f.ID == cobSDORx+uint32(s.node) && len(f.Data) == 8:
			if ans := s.sdo(f.Data); ans != nil {
				if err := s.link.Send(can.Frame{ID: cobSDOTx + uint32(s.node), Data: ans}); err != nil {
					return err
				}
			}
		}
	}
}

func (s *Server) nmt(cmd byte) {
	s.mu.Lock()
	defer s.mu.Unlock()
	switch cmd {
	case 0x01:
		s.state = StateOperational
	case 0x02:
		s.state = StateStopped
	case 0x80, 0x81, 0x82:
		s.state = StatePreOperational
	}
}

func abort(index uint16, sub uint8, code uint32) []byte {
	out := []byte{csAbort << 5, byte(index), byte(index >> 8), sub, 0, 0, 0, 0}
	binary.LittleEndian.PutUint32(out[4:], code)
	return out
}

// sdo answers one SDO request (nil - nothing to answer); a stopped node answers no SDO.
// An object longer than 4 bytes (a VISIBLE_STRING) goes segmented (segmented.go's client):
// a shorter text written to it is padded with zeros.
func (s *Server) sdo(req []byte) []byte {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.state == StateStopped || s.fault.Mode == FaultSilent || s.fault.Mode == FaultCut {
		return nil
	}
	cs := req[0] >> 5
	// the segments of a transfer in progress carry no index
	if cs == ccsDownloadSegment || cs == ccsUploadSegment {
		return s.segment(req)
	}
	index, sub := binary.LittleEndian.Uint16(req[1:3]), req[3]
	if s.fault.Mode == FaultAbort {
		return abort(index, sub, s.fault.Code)
	}
	o, exists := s.objects[key(index, sub)]
	switch cs {
	case ccsUploadInit:
		s.seg = nil
		if !exists {
			return abort(index, sub, 0x06020000)
		}
		if len(o.Data) > 4 {
			s.seg = &segTransfer{index: index, sub: sub, buf: append([]byte(nil), o.Data...)}
			out := []byte{scsUploadInit<<5 | 0x01, byte(index), byte(index >> 8), sub, 0, 0, 0, 0}
			binary.LittleEndian.PutUint32(out[4:], uint32(len(o.Data)))
			return out
		}
		out := []byte{byte(scsUploadInit<<5 | (4-len(o.Data))<<2 | 0x03), byte(index), byte(index >> 8), sub, 0, 0, 0, 0}
		copy(out[4:], o.Data)
		return out
	case ccsDownloadInit:
		s.seg = nil
		if !exists {
			return abort(index, sub, 0x06020000)
		}
		if o.ReadOnly {
			return abort(index, sub, 0x06010002)
		}
		if req[0]&0x02 == 0 { // segmented: the size in bytes 4-7 (when indicated)
			size := len(o.Data)
			if req[0]&0x01 != 0 {
				size = int(binary.LittleEndian.Uint32(req[4:8]))
			}
			if len(o.Data) <= 4 || size > len(o.Data) {
				return abort(index, sub, 0x06070010)
			}
			s.seg = &segTransfer{download: true, index: index, sub: sub, buf: make([]byte, 0, size)}
			return []byte{scsDownloadInit << 5, byte(index), byte(index >> 8), sub, 0, 0, 0, 0}
		}
		size := 4
		if req[0]&0x01 != 0 {
			size = 4 - int((req[0]>>2)&0x03)
		}
		if size != len(o.Data) {
			return abort(index, sub, 0x06070010)
		}
		o.Data = append([]byte(nil), req[4:4+size]...)
		return []byte{scsDownloadInit << 5, byte(index), byte(index >> 8), sub, 0, 0, 0, 0}
	}
	return abort(index, sub, 0x05040001)
}

// segment answers a segment of the transfer in progress.
func (s *Server) segment(req []byte) []byte {
	t := s.seg
	cs := req[0] >> 5
	if t == nil || t.download != (cs == ccsDownloadSegment) {
		return abort(0, 0, 0x05040001)
	}
	toggle := req[0]&0x10 != 0
	if toggle != t.toggle {
		s.seg = nil
		return abort(t.index, t.sub, 0x05030000) // toggle bit not alternated
	}
	if t.download {
		n := 7 - int((req[0]>>1)&0x07)
		t.buf = append(t.buf, req[1:1+n]...)
		ans := []byte{scsDownloadSegment<<5 | req[0]&0x10, 0, 0, 0, 0, 0, 0, 0}
		if req[0]&0x01 != 0 { // the last: store, padded to the object's size
			o := s.objects[key(t.index, t.sub)]
			if len(t.buf) > len(o.Data) {
				s.seg = nil
				return abort(t.index, t.sub, 0x06070012)
			}
			data := make([]byte, len(o.Data))
			copy(data, t.buf)
			o.Data = data
			s.seg = nil
		} else {
			t.toggle = !t.toggle
		}
		return ans
	}
	chunk := t.buf[t.pos:min(t.pos+7, len(t.buf))]
	t.pos += len(chunk)
	last := t.pos >= len(t.buf)
	out := make([]byte, 8)
	out[0] = byte(scsUploadSegment<<5) | req[0]&0x10 | byte(7-len(chunk))<<1
	if last {
		out[0] |= 0x01
		s.seg = nil
	} else {
		t.toggle = !t.toggle
	}
	copy(out[1:], chunk)
	return out
}

// CopyFrom takes another server's application objects (a node rejoining the bus
// keeps its values; the mandatory objects stay this one's).
func (s *Server) CopyFrom(o *Server) {
	o.mu.Lock()
	defer o.mu.Unlock()
	s.mu.Lock()
	defer s.mu.Unlock()
	for k, v := range o.objects {
		if k>>8 >= 0x2000 {
			s.objects[k] = &Object{Data: append([]byte(nil), v.Data...), ReadOnly: v.ReadOnly}
		}
	}
}
