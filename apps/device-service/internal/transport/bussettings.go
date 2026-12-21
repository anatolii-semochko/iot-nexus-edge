package transport

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Bus settings (Communication -> Buses, 2026-12-18): a bus is a record of the
// Devices API (table buses) named by the same link its devices already name -
// "tcp://10.0.0.5:502", "rtu:///dev/ttyUSB0", "tcp://can-hub:7000". It gives
// the link a name and, for Modbus, the line's own settings (a serial line's
// speed and framing, the timeout, the retries, a pause between requests), which
// then win over what each device repeats in its transport properties. The
// device-service reads the records from the API (BUS_SETTINGS_URL, with the
// internal services' token) every BUS_SETTINGS_REFRESH_MS; without the URL -
// no records, every link as its devices say.

// Environment variables of the bus settings' source.
const (
	envBusSettingsURL     = "BUS_SETTINGS_URL"
	envBusSettingsRefresh = "BUS_SETTINGS_REFRESH_MS"
	envServiceToken       = "SERVICE_API_TOKEN"

	defaultBusSettingsRefresh = 10 * time.Second
	busSettingsTimeout        = 5 * time.Second
)

// BusSettings is one bus record. A zero / nil field - not set: the transport's
// own default (env) or the devices' properties.
type BusSettings struct {
	ID          int    `json:"id"`
	Name        string `json:"name"`
	Transport   string `json:"transport"`
	Link        string `json:"link"`
	Description string `json:"description,omitempty"`

	// Modbus: one request's timeout, its retries, the pause after each answer
	TimeoutMs *int `json:"timeoutMs,omitempty"`
	Retries   *int `json:"retries,omitempty"`
	GapMs     *int `json:"gapMs,omitempty"`
	// Modbus RTU: the serial line
	Baud     int    `json:"baud,omitempty"`
	Parity   string `json:"parity,omitempty"`
	StopBits int    `json:"stopBits,omitempty"`
	// Emulator - the URL of the emulator standing in for the line's devices
	// (field.go); empty - the line is real
	Emulator string `json:"emulator,omitempty"`
}

// BusSource gives a link's settings, if it has a record.
type BusSource interface {
	Bus(transportName, link string) (BusSettings, bool)
}

// BusRegistry keeps the records last read from the API. Safe on a nil registry
// (no records).
type BusRegistry struct {
	url, token string
	refresh    time.Duration
	client     *http.Client

	mu      sync.RWMutex
	buses   map[string]BusSettings // transport + " " + link
	lastErr string
	// loaded - the records were read at least once
	loaded bool
}

// Loaded reports whether the records were read at least once - before that a
// link's lack of a record says nothing. True on a nil registry (no records ever).
func (r *BusRegistry) Loaded() bool {
	if r == nil {
		return true
	}
	r.mu.RLock()
	defer r.mu.RUnlock()
	return r.loaded
}

// NewBusRegistryFromEnv is the registry of BUS_SETTINGS_URL, or nil when unset.
func NewBusRegistryFromEnv() (*BusRegistry, error) {
	url := strings.TrimSpace(os.Getenv(envBusSettingsURL))
	if url == "" {
		return nil, nil
	}
	refresh := defaultBusSettingsRefresh
	if raw := strings.TrimSpace(os.Getenv(envBusSettingsRefresh)); raw != "" {
		ms, err := strconv.Atoi(raw)
		if err != nil || ms <= 0 {
			return nil, fmt.Errorf("%s must be a positive integer, got %q", envBusSettingsRefresh, raw)
		}
		refresh = time.Duration(ms) * time.Millisecond
	}
	return &BusRegistry{
		url: url, token: strings.TrimSpace(os.Getenv(envServiceToken)), refresh: refresh,
		client: &http.Client{Timeout: busSettingsTimeout}, buses: map[string]BusSettings{},
	}, nil
}

func busKey(transportName, link string) string { return transportName + " " + link }

// Bus implements BusSource.
func (r *BusRegistry) Bus(transportName, link string) (BusSettings, bool) {
	if r == nil {
		return BusSettings{}, false
	}
	r.mu.RLock()
	defer r.mu.RUnlock()
	b, ok := r.buses[busKey(transportName, link)]
	return b, ok
}

// Set replaces the records (the API's answer; tests).
func (r *BusRegistry) Set(buses []BusSettings) {
	m := make(map[string]BusSettings, len(buses))
	for _, b := range buses {
		m[busKey(b.Transport, b.Link)] = b
	}
	r.mu.Lock()
	r.buses = m
	r.loaded = true
	r.mu.Unlock()
}

// Load reads the records once; a failed read keeps the last ones.
func (r *BusRegistry) Load(ctx context.Context) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, r.url, nil)
	if err != nil {
		return err
	}
	if r.token != "" {
		req.Header.Set("X-Service-Token", r.token)
	}
	res, err := r.client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("%s answered %d", r.url, res.StatusCode)
	}
	var body struct {
		Buses []BusSettings `json:"buses"`
	}
	if err := json.NewDecoder(res.Body).Decode(&body); err != nil {
		return fmt.Errorf("%s: %w", r.url, err)
	}
	r.Set(body.Buses)
	return nil
}

// Run reloads the records every refresh until ctx ends; a failure is reported
// once per change of its text (onErr), not on every tick.
func (r *BusRegistry) Run(ctx context.Context, onErr func(error)) {
	if r == nil {
		return
	}
	tick := time.NewTicker(r.refresh)
	defer tick.Stop()
	for {
		err := r.Load(ctx)
		text := ""
		if err != nil {
			text = err.Error()
		}
		r.mu.Lock()
		changed := text != r.lastErr
		r.lastErr = text
		r.mu.Unlock()
		if err != nil && changed && onErr != nil {
			onErr(err)
		}
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}

// LinkConflict is a device whose own properties ask for another line than the
// link runs: another serial speed or framing on the same port.
type LinkConflict struct {
	Device string `json:"device"`
	// Line - what the device's properties ask ("19200 8E1")
	Line string `json:"line"`
}
