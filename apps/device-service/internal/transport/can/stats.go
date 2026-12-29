package can

import (
	"sync"
	"time"

	"github.com/anatolii-semochko/rasbora/apps/device-service/internal/transport"
)

// linkCounters is one CAN interface's traffic, kept across reopens of its
// connection (a re-plugged adapter is the same link).
type linkCounters struct {
	mu          sync.Mutex
	received    uint64
	sent        uint64
	errors      uint64
	reconnects  uint64
	lastFrame   time.Time
	lastError   string
	lastErrorAt time.Time
	devices     map[string]struct{}
	// ids - the devices read or written by each arbitration ID (the frame monitor's names)
	ids map[uint32]map[string]struct{}
	// watch - who gets every frame of an arbitration ID (Watch)
	watch map[uint32]func(Frame, time.Time)
}

func newLinkCounters() *linkCounters {
	return &linkCounters{devices: map[string]struct{}{}, ids: map[uint32]map[string]struct{}{}}
}

// servedID records that `device` lives on arbitration ID `id`.
func (c *linkCounters) servedID(device string, id uint32) {
	c.mu.Lock()
	set, ok := c.ids[id]
	if !ok {
		set = map[string]struct{}{}
		c.ids[id] = set
	}
	set[device] = struct{}{}
	c.mu.Unlock()
}

// devicesOf is the devices known on arbitration ID `id`, nil for none.
func (c *linkCounters) devicesOf(id uint32) []string {
	c.mu.Lock()
	defer c.mu.Unlock()
	set, ok := c.ids[id]
	if !ok {
		return nil
	}
	return transport.SortedKeys(set)
}

// watched hands a received frame to its ID's watcher.
func (c *linkCounters) watched(f Frame, at time.Time) {
	c.mu.Lock()
	fn := c.watch[f.ID]
	c.mu.Unlock()
	if fn != nil {
		fn(f, at)
	}
}

func (c *linkCounters) frameIn(at time.Time) {
	c.mu.Lock()
	c.received++
	c.lastFrame = at
	c.mu.Unlock()
}

func (c *linkCounters) frameOut() {
	c.mu.Lock()
	c.sent++
	c.mu.Unlock()
}

func (c *linkCounters) failed(err error) {
	c.mu.Lock()
	c.errors++
	c.lastError = err.Error()
	c.lastErrorAt = time.Now()
	c.mu.Unlock()
}

func (c *linkCounters) reopened() {
	c.mu.Lock()
	c.reconnects++
	c.mu.Unlock()
}

func (c *linkCounters) served(device string) {
	c.mu.Lock()
	c.devices[device] = struct{}{}
	c.mu.Unlock()
}

func (c *linkCounters) snapshot(link string, up bool) transport.LinkStats {
	c.mu.Lock()
	defer c.mu.Unlock()
	return transport.LinkStats{
		Transport:    "can",
		Link:         link,
		Up:           up,
		Received:     c.received,
		Sent:         c.sent,
		Errors:       c.errors,
		Counters:     map[string]uint64{"reconnects": c.reconnects},
		LastActivity: transport.TimePtr(c.lastFrame),
		LastError:    c.lastError,
		LastErrorAt:  transport.TimePtr(c.lastErrorAt),
		Devices:      transport.SortedKeys(c.devices),
	}
}
