package transport

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/edgexfoundry/go-mod-core-contracts/v4/models"
)

// The field side of an emulated line (iot PLAN_SIMULATION.md, 2026-12-21). A
// simulation is a model of the world (the processes) and devices that stand in
// for the real ones on a real protocol (cmd/device-emulator); the model gives a
// device what it would measure - its "field" - not over the bus as a master
// would (a real meter takes no writes to its measurements), but over the
// emulator's own channel. The device-service is the one that knows where a
// device's value lives (its transport's mapping), so it encodes the value the
// way the device would hold it and sends it to the line's emulator - the bus
// record's `emulator` URL. A line with no emulator is real: no field writes.

// ErrNotEmulated is a field write to a device whose line has no emulator.
var ErrNotEmulated = fmt.Errorf("the device's line has no emulator (its bus record's emulator)")

// ErrBusesPending is a field write before the bus records were read: whether the
// line is emulated is not known yet (the caller tries again later).
var ErrBusesPending = fmt.Errorf("the bus records are not read yet")

// LoadedSource is a BusSource that knows whether it has read its records.
type LoadedSource interface {
	Loaded() bool
}

// FieldWriter is a transport whose lines may be emulated.
type FieldWriter interface {
	// FieldWrite gives the device the value it measures: encoded as the device
	// keeps it (attrs - the resource's profile attributes) and sent to its line's emulator.
	FieldWrite(deviceName string, props models.ProtocolProperties, attrs map[string]any, value any) error
}

// FieldCallTimeout bounds one field write's calls to an emulator (inside the stack's network).
const FieldCallTimeout = 5 * time.Second

var fieldClient = &http.Client{Timeout: FieldCallTimeout}

// PostEmulator sends a JSON body to an emulated line's endpoint ("field",
// "fault") - base is the bus record's emulator URL.
func PostEmulator(ctx context.Context, base, path string, body any) error {
	data, err := json.Marshal(body)
	if err != nil {
		return err
	}
	url := strings.TrimRight(base, "/") + "/" + path
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(data))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := fieldClient.Do(req)
	if err != nil {
		return fmt.Errorf("emulator %s: %w", url, err)
	}
	defer res.Body.Close()
	if res.StatusCode/100 != 2 {
		msg, _ := io.ReadAll(io.LimitReader(res.Body, 512))
		return fmt.Errorf("emulator %s answered %d: %s", url, res.StatusCode, strings.TrimSpace(string(msg)))
	}
	return nil
}
