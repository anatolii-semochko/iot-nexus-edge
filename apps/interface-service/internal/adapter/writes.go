// Package adapter holds what the interface-service's adapters share for the
// Communication -> Interfaces page: a write from outside and the ring of the
// recent ones.
package adapter

import (
	"sync"
	"time"
)

// Write is one write a client asked for - done or refused.
type Write struct {
	At        time.Time `json:"at"`
	Client    string    `json:"client"`
	ProcessID int       `json:"processId"`
	Unit      uint8     `json:"unitId,omitempty"`
	Tag       string    `json:"tag,omitempty"`
	DeviceID  int       `json:"deviceId,omitempty"`
	// Table / Register - a Modbus write's place; Address - another protocol's (a metric's topic)
	Table    string `json:"table,omitempty"`
	Register int    `json:"register"`
	Address  string `json:"address,omitempty"`
	Value    any    `json:"value,omitempty"`
	// Error - empty for a write done; the refusal the client got and why
	Error string `json:"error,omitempty"`
}

// Ring keeps the last writes.
type Ring struct {
	size int
	mu   sync.Mutex
	w    []Write // the newest last
}

// NewRing keeps up to size writes (0 - none).
func NewRing(size int) *Ring { return &Ring{size: size} }

// Add stamps and keeps a write.
func (r *Ring) Add(w Write) {
	if r == nil || r.size <= 0 {
		return
	}
	w.At = time.Now()
	r.mu.Lock()
	r.w = append(r.w, w)
	if len(r.w) > r.size {
		r.w = r.w[len(r.w)-r.size:]
	}
	r.mu.Unlock()
}

// Newest is the kept writes, newest first.
func (r *Ring) Newest() []Write {
	if r == nil {
		return nil
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	out := make([]Write, 0, len(r.w))
	for i := len(r.w) - 1; i >= 0; i-- {
		out = append(out, r.w[i])
	}
	return out
}
