package canopen

import (
	"encoding/binary"
	"fmt"
	"math/rand/v2"
	"time"

	"github.com/anatolii-semochko/rasbora/apps/device-service/internal/transport/can"
)

// PDOs (CiA 301): a node sends its process data unasked - a TPDO is one CAN
// frame of up to 8 bytes, the values of the objects its mapping (0x1A00 + n - 1)
// names, in order, under its COB-ID (0x1800 + n - 1, sub 1); the pre-defined
// connection set gives TPDO 1 - 4 the COB-IDs 0x180 / 0x280 / 0x380 / 0x480 +
// node-ID. Sent in the Operational state only.

// DefaultTPDOCobID is TPDO n's COB-ID in the pre-defined connection set (n 1 - 4).
func DefaultTPDOCobID(n int, node uint8) (uint32, error) {
	if n < 1 || n > 4 {
		return 0, fmt.Errorf("TPDO %d has no default COB-ID (1 - 4); give its pdoCobId", n)
	}
	return uint32(0x180+0x100*(n-1)) + uint32(node), nil
}

// MapEntry is one mapped object: its index, sub-index and size in bytes.
type MapEntry struct {
	Index uint16
	Sub   uint8
	Size  int
}

// TPDO is one transmit PDO of an emulated node.
type TPDO struct {
	Number int
	CobID  uint32
	Event  time.Duration // the event timer - how often it is sent
	Map    []MapEntry
	// Boot, Samples - mapped UNSIGNED32 objects the node keeps itself (nil - none):
	// another random value after every start; the sample number, one more at each
	// event timer - off the bus too, a node samples whether anybody listens or not
	Boot    *MapEntry
	Samples *MapEntry
}

// AddTPDO declares a TPDO: its communication (0x1800 + n - 1: COB-ID, transmission
// type 254 - event-driven, event timer) and mapping (0x1A00 + n - 1) objects, read-only.
func (s *Server) AddTPDO(p TPDO) error {
	size := 0
	for _, m := range p.Map {
		size += m.Size
	}
	if size > 8 || len(p.Map) == 0 {
		return fmt.Errorf("TPDO %d maps %d bytes in %d objects (1 - 8 bytes)", p.Number, size, len(p.Map))
	}
	comm, mapping := uint16(0x1800+p.Number-1), uint16(0x1A00+p.Number-1)
	s.Set(comm, 0, []byte{5}, true)
	s.Set(comm, 1, binary.LittleEndian.AppendUint32(nil, p.CobID), true)
	s.Set(comm, 2, []byte{254}, true)
	s.Set(comm, 5, binary.LittleEndian.AppendUint16(nil, uint16(p.Event.Milliseconds())), true)
	s.Set(mapping, 0, []byte{byte(len(p.Map))}, true)
	for i, m := range p.Map {
		s.Set(mapping, uint8(i+1), binary.LittleEndian.AppendUint32(nil, uint32(m.Index)<<16|uint32(m.Sub)<<8|uint32(m.Size*8)), true)
	}
	s.mu.Lock()
	s.tpdos = append(s.tpdos, p)
	s.startCounting(p)
	s.mu.Unlock()
	return nil
}

// tpdoFrame is a TPDO's frame now (false - an object it maps is missing).
func (s *Server) tpdoFrame(p TPDO) (can.Frame, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var data []byte
	for _, m := range p.Map {
		o, ok := s.objects[key(m.Index, m.Sub)]
		if !ok || len(o.Data) != m.Size {
			return can.Frame{}, false
		}
		data = append(data, o.Data...)
	}
	return can.Frame{ID: p.CobID, Data: data}, true
}

// countSample is the TPDO's next sample number.
func (s *Server) countSample(p TPDO) {
	if p.Samples == nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if o, ok := s.objects[key(p.Samples.Index, p.Samples.Sub)]; ok && len(o.Data) == 4 && s.fault.Mode != FaultSilent {
		o.Data = binary.LittleEndian.AppendUint32(nil, binary.LittleEndian.Uint32(o.Data)+1)
	}
}

// startCounting - the node starts: another boot ID, its samples from the first. Under s.mu.
func (s *Server) startCounting(p TPDO) {
	if p.Boot != nil {
		s.objects[key(p.Boot.Index, p.Boot.Sub)] = &Object{Data: binary.LittleEndian.AppendUint32(nil, rand.Uint32()), ReadOnly: true}
	}
	if p.Samples != nil {
		s.objects[key(p.Samples.Index, p.Samples.Sub)] = &Object{Data: make([]byte, 4), ReadOnly: true}
	}
}

// sendTPDOs sends each TPDO every its event timer while the node is
// Operational (and not gone), until stop closes.
func (s *Server) sendTPDOs(stop <-chan struct{}) {
	s.mu.Lock()
	tpdos := append([]TPDO(nil), s.tpdos...)
	s.mu.Unlock()
	for _, p := range tpdos {
		if p.Event <= 0 {
			continue
		}
		go func(p TPDO) {
			t := time.NewTicker(p.Event)
			defer t.Stop()
			for {
				select {
				case <-stop:
					return
				case <-t.C:
					s.countSample(p)
					if s.State() != StateOperational || s.gone() {
						continue
					}
					if f, ok := s.tpdoFrame(p); ok {
						_ = s.link.Send(f)
					}
				}
			}
		}(p)
	}
}
