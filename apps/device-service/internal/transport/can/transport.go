// Package can implements the Rasbora PhysicalTransport interface (see
// internal/transport) over classic (not CAN-FD) SocketCAN: open an
// interface, send/receive raw frames, map device resources to bytes on the
// bus via device profile attributes. It is Linux-only (see can_linux.go /
// can_other.go) and has no knowledge of any specific device's signal
// layout beyond the generic one-resource-per-arbitration-ID mapping in
// mapping.go.
package can

import (
	"fmt"
	"sort"
	"strconv"
	"sync"
	"time"

	"github.com/edgexfoundry/go-mod-core-contracts/v4/clients/logger"
	"github.com/edgexfoundry/go-mod-core-contracts/v4/models"

	sdkModels "github.com/edgexfoundry/device-sdk-go/v4/pkg/models"

	"github.com/anatolii-semochko/rasbora/apps/device-service/internal/transport"
)

// Transport is the CAN implementation of transport.PhysicalTransport.
type Transport struct {
	lc logger.LoggingClient

	mu       sync.Mutex
	bus      map[string]*busConn      // CAN interface name -> shared open connection
	counters map[string]*linkCounters // CAN interface name -> its traffic
	log      *transport.FrameLog      // the live frame monitor's log (nil - none)
	// exchanges - one lock per (bus, answer ID): a request and its answer at a time
	exchanges map[string]*sync.Mutex
}

// SetFrameLog implements transport.FrameLogger; called once, before any bus opens.
func (t *Transport) SetFrameLog(log *transport.FrameLog) {
	t.mu.Lock()
	t.log = log
	t.mu.Unlock()
}

// New creates a CAN Transport. Bus connections are opened lazily, on first
// device bound to a given interface.
func New(lc logger.LoggingClient) *Transport {
	return &Transport{lc: lc, bus: make(map[string]*busConn), counters: make(map[string]*linkCounters)}
}

// Name implements transport.PhysicalTransport.
func (t *Transport) Name() string {
	return "can"
}

// Read implements transport.PhysicalTransport.
func (t *Transport) Read(deviceName string, props models.ProtocolProperties, reqs []sdkModels.CommandRequest) ([]*sdkModels.CommandValue, error) {
	cfg, err := configFrom(props)
	if err != nil {
		return nil, err
	}
	bus, err := t.ensureBus(cfg.Bus)
	if err != nil {
		return nil, err
	}
	bus.counters.served(deviceName)

	results := make([]*sdkModels.CommandValue, 0, len(reqs))

	for _, req := range reqs {
		mapping, err := cfg.mappingOf(req.Attributes, req.Type)
		if err != nil {
			return nil, fmt.Errorf("resource %s: %w", req.DeviceResourceName, err)
		}
		bus.counters.servedID(deviceName, mapping.ArbitrationID)

		frame, receivedAt, ok := bus.LatestWith(mapping.ArbitrationID, mapping.Prefix)
		if !ok {
			return nil, fmt.Errorf("resource %s: no data received yet for CAN ID 0x%X%s", req.DeviceResourceName, mapping.ArbitrationID, prefixText(mapping.Prefix))
		}
		if mapping.ByteOffset+mapping.Length > len(frame.Data) {
			return nil, fmt.Errorf("resource %s: byte range [%d:%d] out of bounds for %d-byte frame 0x%X",
				req.DeviceResourceName, mapping.ByteOffset, mapping.ByteOffset+mapping.Length, len(frame.Data), mapping.ArbitrationID)
		}

		field := frame.Data[mapping.ByteOffset : mapping.ByteOffset+mapping.Length]
		value, err := decodeValue(req.Type, field)
		if err != nil {
			return nil, fmt.Errorf("resource %s: %w", req.DeviceResourceName, err)
		}

		// Origin is the frame's own true receipt time, not time.Now() (see
		// bus.go's Latest doc comment) - a resource whose CAN frame hasn't
		// actually been re-broadcast in a while must report itself as that
		// old, not freshly read, or every downstream staleness check
		// (Devices list, Data Logger) is silently defeated.
		cv, err := sdkModels.NewCommandValueWithOrigin(req.DeviceResourceName, req.Type, value, receivedAt.UnixNano())
		if err != nil {
			return nil, fmt.Errorf("resource %s: %w", req.DeviceResourceName, err)
		}
		results = append(results, cv)
	}

	return results, nil
}

// Write implements transport.PhysicalTransport.
func (t *Transport) Write(deviceName string, props models.ProtocolProperties, reqs []sdkModels.CommandRequest, params []*sdkModels.CommandValue) error {
	cfg, err := configFrom(props)
	if err != nil {
		return err
	}
	bus, err := t.ensureBus(cfg.Bus)
	if err != nil {
		return err
	}
	bus.counters.served(deviceName)

	for i, req := range reqs {
		mapping, err := cfg.mappingOf(req.Attributes, req.Type)
		if err != nil {
			return fmt.Errorf("resource %s: %w", req.DeviceResourceName, err)
		}
		bus.counters.servedID(deviceName, mapping.ArbitrationID)

		frameLen := mapping.ByteOffset + mapping.Length
		if frameLen < len(mapping.Prefix) {
			frameLen = len(mapping.Prefix)
		}
		data := make([]byte, frameLen)
		// Preserve the other signals already carried by this arbitration ID
		// (and selector prefix), since one CAN ID may in principle be shared
		// - see mapping.go. receivedAt is irrelevant here, only the byte
		// layout is reused.
		if existing, _, ok := bus.LatestWith(mapping.ArbitrationID, mapping.Prefix); ok {
			n := copy(data, existing.Data)
			if n < len(existing.Data) {
				data = append(data, existing.Data[n:]...)
			}
		}

		// the selector bytes (a channel, a field) lead the frame
		copy(data, mapping.Prefix)
		if err := encodeValue(req.Type, params[i].Value, data[mapping.ByteOffset:mapping.ByteOffset+mapping.Length]); err != nil {
			return fmt.Errorf("resource %s: %w", req.DeviceResourceName, err)
		}

		frame := Frame{ID: mapping.ArbitrationID, Data: data}
		if err := bus.Send(frame); err != nil {
			// the interface may have gone and come back between the stale
			// check and this write - reopen once and retry
			bus.dead.Store(true)
			retry, rerr := t.ensureBus(cfg.Bus)
			if rerr != nil {
				return fmt.Errorf("resource %s: sending CAN frame: %w (reopen: %v)", req.DeviceResourceName, err, rerr)
			}
			if err := retry.Send(frame); err != nil {
				return fmt.Errorf("resource %s: sending CAN frame: %w", req.DeviceResourceName, err)
			}
			bus = retry
		}
	}

	return nil
}

// Close implements transport.PhysicalTransport.
func (t *Transport) Close() error {
	t.mu.Lock()
	defer t.mu.Unlock()

	for name, b := range t.bus {
		if err := b.Close(); err != nil {
			t.lc.Errorf("closing CAN bus %s: %s", name, err.Error())
		}
	}
	return nil
}

func (t *Transport) ensureBus(ifaceName string) (*busConn, error) {
	t.mu.Lock()
	defer t.mu.Unlock()

	// An open connection is reused while it still reaches the interface;
	// one that doesn't (a re-plugged adapter, a dead reader) is reopened
	// here, on the next read / write - no service restart needed.
	var latest map[frameKey]cachedFrame
	if b, ok := t.bus[ifaceName]; ok {
		if !b.stale() {
			return b, nil
		}
		t.lc.Infof("CAN bus %s: the interface changed or its reader stopped - reopening", ifaceName)
		b.counters.reopened()
		latest = b.frames()
		if err := b.Close(); err != nil {
			t.lc.Debugf("closing stale CAN bus %s: %s", ifaceName, err.Error())
		}
		delete(t.bus, ifaceName)
	}

	counters, ok := t.counters[ifaceName]
	if !ok {
		counters = newLinkCounters()
		t.counters[ifaceName] = counters
	}
	b, err := newBusConn(ifaceName, t.lc, latest, counters, t.log)
	if err != nil {
		counters.failed(err)
		return nil, fmt.Errorf("open CAN bus %s: %w", ifaceName, err)
	}
	t.bus[ifaceName] = b
	return b, nil
}

// Exchange sends `req` on the bus and waits up to `timeout` for the next frame
// of arbitration ID `answerID` - a request and its answer (a CANopen SDO).
// Exchanges for one answer ID on one bus go one at a time. `device` - who
// asks (the link's devices, the frame monitor's names).
func (t *Transport) Exchange(bus, device string, req Frame, answerID uint32, timeout time.Duration) (Frame, error) {
	lock := t.exchangeLock(bus, answerID)
	lock.Lock()
	defer lock.Unlock()
	b, err := t.ensureBus(bus)
	if err != nil {
		return Frame{}, err
	}
	b.counters.served(device)
	b.counters.servedID(device, req.ID)
	b.counters.servedID(device, answerID)
	ch, cancel := b.await(answerID)
	defer cancel()
	if err := b.Send(req); err != nil {
		return Frame{}, err
	}
	select {
	case f := <-ch:
		return f, nil
	case <-time.After(timeout):
		err := fmt.Errorf("no answer on 0x%X within %s", answerID, timeout)
		b.counters.failed(err)
		return Frame{}, err
	}
}

// Listens notes that `device` takes its value from the frames of arbitration ID
// `id` (a CANopen TPDO it reads from the last one) - the link's devices, the
// frame monitor's names for those frames.
func (t *Transport) Listens(bus, device string, id uint32) error {
	b, err := t.ensureBus(bus)
	if err != nil {
		return err
	}
	b.counters.served(device)
	b.counters.servedID(device, id)
	return nil
}

// Watch calls `fn` with every received frame of arbitration ID `id` (one watcher
// per ID; kept across the bus's reopens), on the bus's reader - it must not block.
func (t *Transport) Watch(bus string, id uint32, fn func(Frame, time.Time)) error {
	b, err := t.ensureBus(bus)
	if err != nil {
		return err
	}
	b.counters.mu.Lock()
	defer b.counters.mu.Unlock()
	if b.counters.watch == nil {
		b.counters.watch = map[uint32]func(Frame, time.Time){}
	}
	b.counters.watch[id] = fn
	return nil
}

// Send puts one frame on the bus (a CANopen NMT command) on behalf of `device`.
func (t *Transport) Send(bus, device string, f Frame) error {
	b, err := t.ensureBus(bus)
	if err != nil {
		return err
	}
	b.counters.served(device)
	return b.Send(f)
}

func (t *Transport) exchangeLock(bus string, id uint32) *sync.Mutex {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.exchanges == nil {
		t.exchanges = map[string]*sync.Mutex{}
	}
	k := fmt.Sprintf("%s/%d", bus, id)
	m, ok := t.exchanges[k]
	if !ok {
		m = &sync.Mutex{}
		t.exchanges[k] = m
	}
	return m
}

// Links implements transport.StatsReporter: every interface used so far.
func (t *Transport) Links() []transport.LinkStats {
	t.mu.Lock()
	defer t.mu.Unlock()
	out := make([]transport.LinkStats, 0, len(t.counters))
	for name, c := range t.counters {
		b, open := t.bus[name]
		out = append(out, c.snapshot(name, open && !b.dead.Load()))
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Link < out[j].Link })
	return out
}

// Validate checks the bus and frame properties and, with the profile's
// attributes, the value's place in the frame (transport.Validator).
func (t *Transport) Validate(deviceName string, props models.ProtocolProperties, valueType string, attributes map[string]any) error {
	cfg, err := configFrom(props)
	if err != nil || attributes == nil {
		return err
	}
	_, err = cfg.mappingOf(attributes, valueType)
	return err
}

// LastFrame is when a frame of arbitration ID `id` last arrived on `bus` (the
// bus opened if it is not yet). A heartbeat consumer's view of the bus.
func (t *Transport) LastFrame(bus string, id uint32) (Frame, time.Time, bool, error) {
	b, err := t.ensureBus(bus)
	if err != nil {
		return Frame{}, time.Time{}, false, err
	}
	f, at, ok := b.Latest(id)
	return f, at, ok, nil
}

// Heartbeat implements transport.HeartbeatSource for a node's own heartbeat
// frame: the device's `heartbeatCanId` (the frame its node repeats) and
// `heartbeatTimeoutMs` (how long a silence may last - CiA 301's consumer
// heartbeat time); a device without them is not watched.
func (t *Transport) Heartbeat(deviceName string, props models.ProtocolProperties) (time.Time, time.Duration, bool, error) {
	rawID, okID := props["heartbeatCanId"]
	rawMs, okMs := props["heartbeatTimeoutMs"]
	if !okID || !okMs || fmt.Sprintf("%v", rawID) == "" || fmt.Sprintf("%v", rawMs) == "" {
		return time.Time{}, 0, false, nil
	}
	id, err := parseCANID(fmt.Sprintf("%v", rawID))
	if err != nil {
		return time.Time{}, 0, false, fmt.Errorf("invalid %q property: %w", "heartbeatCanId", err)
	}
	ms, err := strconv.Atoi(fmt.Sprintf("%v", rawMs))
	if err != nil || ms <= 0 {
		return time.Time{}, 0, false, fmt.Errorf("invalid %q property %v: a positive number of ms", "heartbeatTimeoutMs", rawMs)
	}
	cfg, err := configFrom(props)
	if err != nil {
		return time.Time{}, 0, false, err
	}
	_, at, _, err := t.LastFrame(cfg.Bus, id)
	return at, time.Duration(ms) * time.Millisecond, true, err
}
