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
	key     string
	conf    deviceConfig
	timeout time.Duration
	retries int

	mu      sync.Mutex
	client  *mb.ModbusClient
	stats   stats
	devices map[string]struct{}
}

func newEndpoint(key string, conf deviceConfig, svc serviceConfig) *endpoint {
	return &endpoint{key: key, conf: conf, timeout: svc.Timeout, retries: svc.Retries, devices: map[string]struct{}{}}
}

// do runs one request for a unit id; a link failure closes the connection and
// the request is repeated on a fresh one (up to retries), a Modbus exception
// is returned at once.
func (e *endpoint) do(device string, unitID uint8, req func(c *mb.ModbusClient) error) error {
	e.mu.Lock()
	defer e.mu.Unlock()
	e.devices[device] = struct{}{}

	var err error
	for attempt := 0; attempt <= e.retries; attempt++ {
		if err = e.open(); err == nil {
			if err = e.client.SetUnitId(unitID); err == nil {
				start := time.Now()
				err = req(e.client)
				e.stats.Requests++
				if err == nil {
					e.stats.Answers++
					e.stats.LastLatency = time.Since(start)
					e.stats.LastOK = time.Now()
					return nil
				}
			}
		}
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

func (e *endpoint) open() error {
	if e.client != nil {
		return nil
	}
	c, err := mb.NewClient(e.conf.clientConfig(e.timeout))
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
