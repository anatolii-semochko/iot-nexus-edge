package can

import (
	"fmt"
	"sync"
	"sync/atomic"
	"time"

	"github.com/edgexfoundry/go-mod-core-contracts/v4/clients/logger"

	"github.com/anatolii-semochko/rasbora/apps/device-service/internal/transport"
)

// cachedFrame pairs a received Frame with the wall-clock time it actually
// arrived on the bus - see Latest's own comment for why this is tracked at
// all (AGENTS_TO_DO.md, 2026-08-15).
type cachedFrame struct {
	frame      Frame
	receivedAt time.Time
}

// MaxPrefixLen is the longest frame prefix a resource can select by (see
// frameKey).
const MaxPrefixLen = 2

// frameKey is a cache slot: an arbitration ID alone (n = 0), or the ID with
// the frame's first n data bytes - a node that multiplexes one ID (a status
// frame per channel: channel @0; a setting per channel and field: channel
// @0, field @1) keeps one latest frame per selector, not one per ID.
type frameKey struct {
	id     uint32
	n      uint8
	b0, b1 byte
}

func keyOf(id uint32, prefix []byte) frameKey {
	k := frameKey{id: id, n: uint8(len(prefix))}
	if len(prefix) > 0 {
		k.b0 = prefix[0]
	}
	if len(prefix) > 1 {
		k.b1 = prefix[1]
	}
	return k
}

// busConn is one open CAN interface, shared by every device bound to it. A
// background goroutine continuously reads frames and caches the latest one
// per arbitration ID, since physical nodes broadcast telemetry on their own
// schedule - Read must not block waiting for the bus to happen to send the
// right frame.
type busConn struct {
	conn Link
	lc   logger.LoggingClient
	name string

	// the reader hit an error (the interface went away) - the connection
	// is to be reopened (see stale)
	dead atomic.Bool

	mu     sync.RWMutex
	latest map[frameKey]cachedFrame

	stop chan struct{}

	// counters is the interface's traffic (shared by its reopened connections)
	counters *linkCounters
	// log is the live frame monitor's log (nil - not recorded)
	log *transport.FrameLog

	// waiters - the answers someone waits for, by arbitration ID (Exchange)
	wmu     sync.Mutex
	waiters map[uint32][]chan Frame
}

// await registers for the next frame of `id`; cancel - stop waiting.
func (b *busConn) await(id uint32) (<-chan Frame, func()) {
	ch := make(chan Frame, 1)
	b.wmu.Lock()
	if b.waiters == nil {
		b.waiters = map[uint32][]chan Frame{}
	}
	b.waiters[id] = append(b.waiters[id], ch)
	b.wmu.Unlock()
	return ch, func() {
		b.wmu.Lock()
		defer b.wmu.Unlock()
		list := b.waiters[id]
		for i, c := range list {
			if c == ch {
				b.waiters[id] = append(list[:i], list[i+1:]...)
				break
			}
		}
	}
}

// deliver hands a received frame to whoever waits for its ID.
func (b *busConn) deliver(f Frame) {
	b.wmu.Lock()
	list := b.waiters[f.ID]
	delete(b.waiters, f.ID)
	b.wmu.Unlock()
	for _, ch := range list {
		ch <- f
	}
}

// newBusConn opens `ifaceName`; `latest` - the frames a previous
// connection to it had cached (kept across a reopen - each still carries
// its true receipt time), nil for none.
func newBusConn(ifaceName string, lc logger.LoggingClient, latest map[frameKey]cachedFrame, counters *linkCounters, log *transport.FrameLog) (*busConn, error) {
	conn, err := openLink(ifaceName)
	if err != nil {
		return nil, err
	}
	if latest == nil {
		latest = make(map[frameKey]cachedFrame)
	}

	b := &busConn{
		conn:     conn,
		lc:       lc,
		name:     ifaceName,
		latest:   latest,
		stop:     make(chan struct{}),
		counters: counters,
		log:      log,
	}
	go b.readLoop(ifaceName)
	return b, nil
}

func (b *busConn) readLoop(ifaceName string) {
	for {
		frame, err := b.conn.Receive()
		if err != nil {
			select {
			case <-b.stop:
				// Close() closed the socket to unblock Receive; exit quietly.
				return
			default:
				b.lc.Errorf("CAN bus %s: read error, stopping bus reader (reopened on next use): %s", ifaceName, err.Error())
				b.counters.failed(err)
				b.dead.Store(true)
				return
			}
		}

		at := time.Now()
		b.store(frame, at)
		b.counters.frameIn(at)
		b.counters.watched(frame, at)
		b.deliver(frame)
		b.record(frame, "in", at, "")
	}
}

// record puts a frame into the live frame monitor's log.
func (b *busConn) record(f Frame, dir string, at time.Time, errText string) {
	if b.log == nil {
		return
	}
	b.log.Add(transport.FrameRecord{
		At: at, Transport: "can", Link: b.name, Dir: dir,
		Address: fmt.Sprintf("0x%X", f.ID), Data: transport.HexBytes(f.Data), Error: errText,
		Devices: b.counters.devicesOf(f.ID),
	})
}

// Latest returns the most recently received frame for the given
// arbitration ID (if any has been seen since the bus was opened) alongside
// the time it actually arrived. The cache itself never expires - a
// physical node may legitimately broadcast a given signal rarely - so
// staleness is not decided here. Instead the receivedAt time is threaded
// through to the EdgeX Reading's own origin (transport.go's Read, via
// NewCommandValueWithOrigin) so this cached-but-old frame is reported with
// its true age rather than "now", letting the existing timestamp-based
// overdue checks (Devices list, Data Logger) do their job honestly
// (AGENTS_TO_DO.md, 2026-08-15 - previously every on-demand read re-
// stamped stale data as fresh, defeating those checks for any physically
// silent node).
func (b *busConn) Latest(id uint32) (Frame, time.Time, bool) {
	return b.LatestWith(id, nil)
}

// LatestWith is Latest for the frames of `id` whose data starts with
// `prefix` (at most MaxPrefixLen bytes; empty - any frame of the ID).
func (b *busConn) LatestWith(id uint32, prefix []byte) (Frame, time.Time, bool) {
	b.mu.RLock()
	defer b.mu.RUnlock()
	c, ok := b.latest[keyOf(id, prefix)]
	return c.frame, c.receivedAt, ok
}

// store caches a received frame under its ID and under each of its
// prefixes (1..MaxPrefixLen data bytes).
func (b *busConn) store(f Frame, at time.Time) {
	c := cachedFrame{frame: f, receivedAt: at}
	b.mu.Lock()
	defer b.mu.Unlock()
	b.latest[keyOf(f.ID, nil)] = c
	for n := 1; n <= MaxPrefixLen && n <= len(f.Data); n++ {
		b.latest[keyOf(f.ID, f.Data[:n])] = c
	}
}

// stale tells whether this connection no longer reaches the interface
// named `name`: its reader died, or the interface was re-created under the
// same name (a new kernel index - a re-plugged USB adapter, the interface
// moved into this container's namespace again). One netlink lookup.
func (b *busConn) stale() bool {
	if b.dead.Load() {
		return true
	}
	return b.conn.gone(b.name)
}

// frames is a copy of the cached frames (handed to a reopened connection).
func (b *busConn) frames() map[frameKey]cachedFrame {
	b.mu.RLock()
	defer b.mu.RUnlock()
	out := make(map[frameKey]cachedFrame, len(b.latest))
	for id, f := range b.latest {
		out[id] = f
	}
	return out
}

// Send writes a frame to the bus.
func (b *busConn) Send(f Frame) error {
	if err := b.conn.Send(f); err != nil {
		b.counters.failed(err)
		b.record(f, "out", time.Now(), err.Error())
		return err
	}
	b.counters.frameOut()
	b.record(f, "out", time.Now(), "")
	return nil
}

// Close stops the reader goroutine and closes the underlying socket.
func (b *busConn) Close() error {
	close(b.stop)
	return b.conn.Close()
}
