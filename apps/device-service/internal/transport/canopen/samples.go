package canopen

import (
	"encoding/binary"
	"fmt"
	"sort"
	"sync"
	"time"

	"github.com/edgexfoundry/go-mod-core-contracts/v4/models"

	"github.com/anatolii-semochko/rasbora/apps/device-service/internal/transport"
	"github.com/anatolii-semochko/rasbora/apps/device-service/internal/transport/can"
)

// A node that numbers its samples (iot AGENTS_TO_DO.md 2026-12-29): one TPDO -
// the device's `samplesPdo` (node.yaml bus.samples.tpdo) - carries the boot ID
// (UNSIGNED32, another one after every start) and the sample number (UNSIGNED32,
// 1, 2, 3.. since the start - counted off the bus too). A jump within one boot is
// how many samples nobody received; another boot ID - the node restarted.

// maxGaps is how many breaks a node keeps for the API's next read.
const maxGaps = 200

type sampleTrack struct {
	mu      sync.Mutex
	bus     string
	node    uint8
	devices map[string]struct{}
	seen    bool
	first   transport.SamplePoint
	last    transport.SamplePoint
	gaps    []transport.SampleGap
	nextID  uint64
}

func (s *sampleTrack) add(kind string, to time.Time, missed uint32) {
	s.nextID++
	s.gaps = append(s.gaps, transport.SampleGap{ID: s.nextID, Kind: kind, From: s.last.At, To: to, Missed: missed})
	if len(s.gaps) > maxGaps {
		s.gaps = s.gaps[len(s.gaps)-maxGaps:]
	}
}

// receive takes one frame of the node's samples TPDO.
func (s *sampleTrack) receive(f can.Frame, at time.Time) {
	if len(f.Data) < 8 {
		return
	}
	p := transport.SamplePoint{BootID: binary.LittleEndian.Uint32(f.Data), Seq: binary.LittleEndian.Uint32(f.Data[4:]), At: at}
	s.mu.Lock()
	defer s.mu.Unlock()
	switch {
	case !s.seen:
		s.seen, s.first = true, p
	case p.BootID != s.last.BootID:
		missed := uint32(0)
		if p.Seq > 0 {
			missed = p.Seq - 1
		}
		s.add("restart", at, missed)
	default:
		step := p.Seq - s.last.Seq // wraps with the counter
		if step == 0 || step > 1<<31 {
			return // the same one again, or an older one late
		}
		if step > 1 {
			s.add("gap", at, step-1)
		}
	}
	s.last = p
}

// watchSamples follows the samples TPDO the device's properties name (none - nothing).
func (t *Transport) watchSamples(device string, props models.ProtocolProperties, p place) error {
	raw, ok := props["samplesPdo"]
	if !ok || fmt.Sprintf("%v", raw) == "" {
		return nil
	}
	n, err := parseUint(fmt.Sprintf("%v", raw), 16)
	if err != nil {
		return fmt.Errorf("invalid \"samplesPdo\" %v", raw)
	}
	cob, err := DefaultTPDOCobID(int(n), p.node)
	if err != nil {
		return err
	}
	key := fmt.Sprintf("%s/%d", p.bus, p.node)
	t.mu.Lock()
	track, known := t.samples[key]
	if !known {
		track = &sampleTrack{bus: p.bus, node: p.node, devices: map[string]struct{}{}}
	}
	t.mu.Unlock()
	if !known {
		if err := t.bus.Watch(p.bus, cob, track.receive); err != nil {
			return err // the bus isn't there yet - the next check tries again
		}
		t.mu.Lock()
		t.samples[key] = track
		t.mu.Unlock()
		// PDOs flow in Operational only
		t.start(device, p)
	}
	track.mu.Lock()
	track.devices[device] = struct{}{}
	track.mu.Unlock()
	return nil
}

// Samples implements transport.SamplesReporter: the nodes heard so far.
func (t *Transport) Samples() []transport.NodeSamples {
	t.mu.Lock()
	tracks := make([]*sampleTrack, 0, len(t.samples))
	for _, s := range t.samples {
		tracks = append(tracks, s)
	}
	t.mu.Unlock()
	out := []transport.NodeSamples{}
	for _, s := range tracks {
		s.mu.Lock()
		if s.seen {
			out = append(out, transport.NodeSamples{
				Transport: t.Name(), Bus: s.bus, Node: fmt.Sprint(s.node), Devices: transport.SortedKeys(s.devices),
				First: s.first, Last: s.last, Gaps: append([]transport.SampleGap{}, s.gaps...),
			})
		}
		s.mu.Unlock()
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Bus+"/"+out[i].Node < out[j].Bus+"/"+out[j].Node })
	return out
}
