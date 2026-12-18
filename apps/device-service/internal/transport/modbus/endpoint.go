package modbus

import (
	"errors"
	"fmt"
	"sync"
	"time"

	mb "github.com/simonvetter/modbus"

	"github.com/anatolii-semochko/iot-nexus-edge/apps/device-service/internal/transport"
)

// stats is one link's traffic - for the Buses page (Communication) and the logs.
type stats struct {
	Requests    uint64
	Answers     uint64
	Errors      uint64
	Timeouts    uint64
	Exceptions  uint64 // the device answered with a Modbus exception
	Reconnects  uint64
	LastLatency time.Duration
	LastOK      time.Time
	LastError   string
	LastErrorAt time.Time
}

// endpoint is one physical link (a TCP connection, a serial line) shared by
// every device behind it. Requests go strictly one at a time: RS-485 is
// half-duplex, and many Modbus TCP devices serve one request at a time too.
type endpoint struct {
	key string

	mu sync.Mutex
	// the line as it runs: the bus record's settings, else the first device's
	line    lineConf
	timeout time.Duration
	retries int
	// gap - the pause after an answer before the next request (a slow device)
	gap time.Duration
	// fromBus - line and timing come from a bus record (not a device's properties)
	fromBus  bool
	lastDone time.Time

	client  *mb.ModbusClient
	stats   stats
	devices map[string]struct{}
	// conflicts - the devices whose own properties ask for another line: their text
	conflicts map[string]string
	// log is the live frame monitor's log (nil - not recorded)
	log *transport.FrameLog
}

func newEndpoint(key string, log *transport.FrameLog) *endpoint {
	return &endpoint{key: key, devices: map[string]struct{}{}, conflicts: map[string]string{}, log: log}
}

// timing is how the link runs requests: a bus record's values, else the service's.
type timing struct {
	timeout time.Duration
	retries int
	gap     time.Duration
}

// configure sets the line and the timing a device's request runs with: a bus
// record's (fromBus) always win - a change reopens the connection; without a
// record the line stays as its first device opened it. A device asking for
// another serial speed or framing is noted as a conflict.
func (e *endpoint) configure(device string, own lineConf, line lineConf, tm timing, fromBus bool) {
	e.mu.Lock()
	defer e.mu.Unlock()
	fresh := len(e.devices) == 0 && e.client == nil && e.line == (lineConf{})
	if fromBus || fresh || e.fromBus {
		if !fresh && (e.line != line || e.timeout != tm.timeout) {
			e.drop()
		}
		e.line, e.timeout, e.retries, e.gap, e.fromBus = line, tm.timeout, tm.retries, tm.gap, fromBus
	}
	if own.Mode == modeRTU && own != e.line {
		e.conflicts[device] = own.text()
	} else {
		delete(e.conflicts, device)
	}
}

// exchange describes one request for the frame monitor: the function and its
// range ("03 holding 19026 x2"); the request fills Data with what went over
// the wire (the registers read or written).
type exchange struct {
	Op   string
	Data string
}

// do runs one request for a unit id; a link failure closes the connection and
// the request is repeated on a fresh one (up to retries), a Modbus exception
// is returned at once. Every attempt goes to the frame monitor's log.
func (e *endpoint) do(device string, unitID uint8, ex *exchange, req func(c *mb.ModbusClient) error) error {
	e.mu.Lock()
	defer e.mu.Unlock()
	e.devices[device] = struct{}{}
	defer func() { e.lastDone = time.Now() }()

	var err error
	for attempt := 0; attempt <= e.retries; attempt++ {
		if e.gap > 0 && !e.lastDone.IsZero() {
			if wait := e.gap - time.Since(e.lastDone); wait > 0 {
				time.Sleep(wait)
			}
		}
		start := time.Now()
		if err = e.open(); err == nil {
			if err = e.client.SetUnitId(unitID); err == nil {
				start = time.Now()
				err = req(e.client)
				e.stats.Requests++
				if err == nil {
					e.stats.Answers++
					e.stats.LastLatency = time.Since(start)
					e.stats.LastOK = time.Now()
					e.record(device, unitID, ex, start, nil)
					return nil
				}
			}
		}
		e.record(device, unitID, ex, start, err)
		e.lastDone = time.Now()
		e.stats.Errors++
		e.stats.LastError = err.Error()
		e.stats.LastErrorAt = time.Now()
		if isException(err) {
			e.stats.Exceptions++
			return err
		}
		if errors.Is(err, mb.ErrRequestTimedOut) {
			e.stats.Timeouts++
		}
		e.drop()
	}
	return err
}

// record puts one exchange (a request and its answer, or its failure) into
// the frame monitor's log.
func (e *endpoint) record(device string, unitID uint8, ex *exchange, start time.Time, err error) {
	if e.log == nil {
		return
	}
	r := transport.FrameRecord{
		At: start, Transport: "modbus", Link: e.key, Dir: "req",
		Address: fmt.Sprintf("unit %d", unitID), Op: ex.Op, Data: ex.Data,
		LatencyMs: float64(time.Since(start).Microseconds()) / 1000,
		Devices:   []string{device},
	}
	if err != nil {
		r.Error = err.Error()
	}
	e.log.Add(r)
	ex.Data = ""
}

func (e *endpoint) open() error {
	if e.client != nil {
		return nil
	}
	c, err := mb.NewClient(e.line.clientConfig(e.timeout))
	if err != nil {
		return fmt.Errorf("Modbus %s: %w", e.key, err)
	}
	if err := c.Open(); err != nil {
		return fmt.Errorf("Modbus %s: open: %w", e.key, err)
	}
	if e.stats.Requests > 0 {
		e.stats.Reconnects++
	}
	e.client = c
	return nil
}

func (e *endpoint) drop() {
	if e.client != nil {
		_ = e.client.Close()
		e.client = nil
	}
}

func (e *endpoint) close() error {
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.client == nil {
		return nil
	}
	err := e.client.Close()
	e.client = nil
	return err
}

func (e *endpoint) snapshot() transport.LinkStats {
	e.mu.Lock()
	defer e.mu.Unlock()
	st := e.stats
	return transport.LinkStats{
		Transport:     "modbus",
		Link:          e.key,
		Up:            e.client != nil,
		Received:      st.Answers,
		Sent:          st.Requests,
		Errors:        st.Errors,
		Counters:      map[string]uint64{"timeouts": st.Timeouts, "exceptions": st.Exceptions, "reconnects": st.Reconnects},
		LastLatencyMs: float64(st.LastLatency.Microseconds()) / 1000,
		LastActivity:  transport.TimePtr(st.LastOK),
		LastError:     st.LastError,
		LastErrorAt:   transport.TimePtr(st.LastErrorAt),
		Devices:       transport.SortedKeys(e.devices),
		Line:          e.line.text(),
		Conflicts:     e.conflictList(),
	}
}

// isException reports a device's own Modbus exception answer - the link
// works, the request itself is wrong (an address, a value) or the device is busy.
func isException(err error) bool {
	for _, ex := range []error{
		mb.ErrIllegalFunction, mb.ErrIllegalDataAddress, mb.ErrIllegalDataValue,
		mb.ErrServerDeviceFailure, mb.ErrAcknowledge, mb.ErrServerDeviceBusy,
		mb.ErrMemoryParityError, mb.ErrGWPathUnavailable, mb.ErrGWTargetFailedToRespond,
	} {
		if errors.Is(err, ex) {
			return true
		}
	}
	return false
}

// conflictList is the conflicts by device; nil - none.
func (e *endpoint) conflictList() []transport.LinkConflict {
	if len(e.conflicts) == 0 {
		return nil
	}
	out := make([]transport.LinkConflict, 0, len(e.conflicts))
	for _, d := range transport.SortedKeys(setOf(e.conflicts)) {
		out = append(out, transport.LinkConflict{Device: d, Line: e.conflicts[d]})
	}
	return out
}

func setOf(m map[string]string) map[string]struct{} {
	out := make(map[string]struct{}, len(m))
	for k := range m {
		out[k] = struct{}{}
	}
	return out
}
