package transport

import (
	"fmt"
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

// FrameLog keeps the last records of every bus in one ring, newest last.
// Writers never block on readers; a reader asks for what came after the last
// record it saw.
type FrameLog struct {
	mu   sync.Mutex
	ring []FrameRecord
	next int    // where the next record goes
	full bool   // the ring has wrapped
	seq  uint64 // the last record's Seq
}

// NewFrameLog keeps up to size records; size <= 0 - a log that keeps nothing.
func NewFrameLog(size int) *FrameLog {
	if size < 0 {
		size = 0
	}
	return &FrameLog{ring: make([]FrameRecord, size)}
}

// Add stores a record, stamping its Seq (and At, if unset). Safe on a nil log.
func (l *FrameLog) Add(r FrameRecord) {
	if l == nil || len(l.ring) == 0 {
		return
	}
	if r.At.IsZero() {
		r.At = time.Now()
	}
	l.mu.Lock()
	l.seq++
	r.Seq = l.seq
	l.ring[l.next] = r
	l.next++
	if l.next == len(l.ring) {
		l.next = 0
		l.full = true
	}
	l.mu.Unlock()
}

// Since returns the records after seq `after` (oldest first), at most limit of
// the newest of them (limit <= 0 - all kept), and the last Seq written.
func (l *FrameLog) Since(after uint64, limit int) ([]FrameRecord, uint64) {
	if l == nil {
		return []FrameRecord{}, 0
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	n := l.next
	if l.full {
		n = len(l.ring)
	}
	out := make([]FrameRecord, 0, n)
	start := 0
	if l.full {
		start = l.next
	}
	for i := 0; i < n; i++ {
		r := l.ring[(start+i)%len(l.ring)]
		if r.Seq > after {
			out = append(out, r)
		}
	}
	if limit > 0 && len(out) > limit {
		out = out[len(out)-limit:]
	}
	return out, l.seq
}

// Capacity is how many records the log keeps.
func (l *FrameLog) Capacity() int {
	if l == nil {
		return 0
	}
	return len(l.ring)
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
