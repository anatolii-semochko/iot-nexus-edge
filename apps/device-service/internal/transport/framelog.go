package transport

import (
	"fmt"
	"sort"
	"strings"
	"sync"
	"time"
)

// FrameRecord is one exchange on a bus for the live frame monitor
// (Communication -> Buses): a CAN frame, a Modbus request with its answer,
// an MQTT message. The fields a transport has no use for stay empty.
type FrameRecord struct {
	// Seq orders the records across every transport (FrameLog.Since)
	Seq       uint64    `json:"seq"`
	At        time.Time `json:"at"`
	Transport string    `json:"transport"`
	Link      string    `json:"link"`
	// Dir - "in" (received), "out" (sent), "req" (a request and its answer)
	Dir string `json:"dir"`
	// Address - where on the link: a CAN ID ("0x310"), a Modbus unit ("unit 1"), a topic
	Address string `json:"address"`
	// Op - what was asked: a Modbus function and its range ("03 holding 19026 x2")
	Op string `json:"op,omitempty"`
	// Data - the payload as hex (CAN bytes, Modbus registers) or text (MQTT)
	Data string `json:"data,omitempty"`
	// Error - empty for a good exchange; a timeout, an exception, a link error
	Error     string  `json:"error,omitempty"`
	LatencyMs float64 `json:"latencyMs,omitempty"`
	// Devices - the EdgeX devices this record belongs to, as far as known
	Devices []string `json:"devices,omitempty"`
}

// FrameLog keeps the last records of each link in a ring of its own, newest
// last (2026-12-20 - one shared ring let a busy link, a meter polled every
// second, push a rarely read device's exchanges out within minutes). Seq is
// shared, so the records of all links still read in one order. Writers never
// block on readers; a reader asks for what came after the last record it saw.
type FrameLog struct {
	mu      sync.Mutex
	perLink int
	rings   map[string]*frameRing // transport + " " + link -> its records
	seq     uint64                // the last record's Seq
}

type frameRing struct {
	ring []FrameRecord
	next int  // where the next record goes
	full bool // the ring has wrapped
}

// NewFrameLog keeps up to perLink records of each link; perLink <= 0 - a log
// that keeps nothing.
func NewFrameLog(perLink int) *FrameLog {
	if perLink < 0 {
		perLink = 0
	}
	return &FrameLog{perLink: perLink, rings: map[string]*frameRing{}}
}

// Add stores a record, stamping its Seq (and At, if unset). Safe on a nil log.
func (l *FrameLog) Add(r FrameRecord) {
	if l == nil || l.perLink == 0 {
		return
	}
	if r.At.IsZero() {
		r.At = time.Now()
	}
	key := r.Transport + " " + r.Link
	l.mu.Lock()
	ring := l.rings[key]
	if ring == nil {
		ring = &frameRing{ring: make([]FrameRecord, l.perLink)}
		l.rings[key] = ring
	}
	l.seq++
	r.Seq = l.seq
	ring.ring[ring.next] = r
	ring.next++
	if ring.next == len(ring.ring) {
		ring.next = 0
		ring.full = true
	}
	l.mu.Unlock()
}

// FrameFilter narrows a read to some records; an empty field - any.
type FrameFilter struct {
	Transport string
	Link      string
	// Devices - a record of any of these EdgeX devices
	Devices []string
}

func (f FrameFilter) matches(r FrameRecord) bool {
	if f.Transport != "" && r.Transport != f.Transport {
		return false
	}
	if f.Link != "" && r.Link != f.Link {
		return false
	}
	if len(f.Devices) == 0 {
		return true
	}
	for _, d := range r.Devices {
		for _, want := range f.Devices {
			if d == want {
				return true
			}
		}
	}
	return false
}

// Since returns the records after seq `after` (oldest first), at most limit of
// the newest of them (limit <= 0 - all kept), and the last Seq written.
func (l *FrameLog) Since(after uint64, limit int) ([]FrameRecord, uint64) {
	return l.SinceMatching(after, limit, FrameFilter{})
}

// SinceMatching is Since over the records the filter lets through - the limit
// counts only those, so a quiet link's or device's records are found however
// busy the others are.
func (l *FrameLog) SinceMatching(after uint64, limit int, f FrameFilter) ([]FrameRecord, uint64) {
	if l == nil {
		return []FrameRecord{}, 0
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	out := make([]FrameRecord, 0)
	for _, ring := range l.rings {
		n := ring.next
		start := 0
		if ring.full {
			n = len(ring.ring)
			start = ring.next
		}
		for i := 0; i < n; i++ {
			r := ring.ring[(start+i)%len(ring.ring)]
			if r.Seq > after && f.matches(r) {
				out = append(out, r)
			}
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Seq < out[j].Seq })
	if limit > 0 && len(out) > limit {
		out = out[len(out)-limit:]
	}
	return out, l.seq
}

// Capacity is how many records the log keeps per link.
func (l *FrameLog) Capacity() int {
	if l == nil {
		return 0
	}
	return l.perLink
}

// FrameLogger is implemented by a transport that records its exchanges in the
// live frame monitor's log.
type FrameLogger interface {
	SetFrameLog(log *FrameLog)
}

// HexBytes is a payload for FrameRecord.Data: "01 A2 FF".
func HexBytes(b []byte) string {
	parts := make([]string, len(b))
	for i, x := range b {
		parts[i] = fmt.Sprintf("%02X", x)
	}
	return strings.Join(parts, " ")
}

// HexWords is a register list for FrameRecord.Data: "0042 F79A".
func HexWords(w []uint16) string {
	parts := make([]string, len(w))
	for i, x := range w {
		parts[i] = fmt.Sprintf("%04X", x)
	}
	return strings.Join(parts, " ")
}
