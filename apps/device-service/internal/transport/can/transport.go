// Package can implements the NexusEdge PhysicalTransport interface (see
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
	"sync"

	"github.com/edgexfoundry/go-mod-core-contracts/v4/clients/logger"
	"github.com/edgexfoundry/go-mod-core-contracts/v4/models"

	sdkModels "github.com/edgexfoundry/device-sdk-go/v4/pkg/models"

	"github.com/anatolii-semochko/iot-nexus-edge/apps/device-service/internal/transport"
)

// Transport is the CAN implementation of transport.PhysicalTransport.
type Transport struct {
	lc logger.LoggingClient

	mu       sync.Mutex
	bus      map[string]*busConn      // CAN interface name -> shared open connection
	counters map[string]*linkCounters // CAN interface name -> its traffic
	log      *transport.FrameLog      // the live frame monitor's log (nil - none)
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
