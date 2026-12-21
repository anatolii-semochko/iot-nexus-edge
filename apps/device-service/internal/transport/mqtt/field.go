package mqtt

import (
	"context"
	"encoding/base64"
	"fmt"
	"strconv"

	"github.com/edgexfoundry/go-mod-core-contracts/v4/models"

	"github.com/anatolii-semochko/iot-nexus-edge/apps/device-service/internal/transport"
)

// FieldValue is an MQTT field write to an emulated network node
// (transport/field.go): what the node's device publishes on its state topic -
// its payload's bytes (a media device's frame, a value as text).
type FieldValue struct {
	Node    string `json:"node"`
	Device  string `json:"device"`
	Payload []byte `json:"payload"`
}

// FieldWrite implements transport.FieldWriter. The broker's bus record names
// the emulator standing in for some of its nodes (a real node on the same
// broker is not emulated - the emulator refuses it). A media device's value
// is its frame, base64-encoded; any other value its text as the device would
// publish it.
func (t *Transport) FieldWrite(deviceName string, props models.ProtocolProperties, attrs map[string]any, value any) error {
	dev, err := deviceConfigFrom(deviceName, props)
	if err != nil {
		return err
	}
	var bus transport.BusSettings
	ok := false
	if t.buses != nil {
		if l, isLoaded := t.buses.(transport.LoadedSource); isLoaded && !l.Loaded() {
			return transport.ErrBusesPending
		}
		bus, ok = t.buses.Bus(t.Name(), t.cfg.BrokerURL)
	}
	if !ok || bus.Emulator == "" {
		return fmt.Errorf("%s (%s): %w", deviceName, t.cfg.BrokerURL, transport.ErrNotEmulated)
	}
	payload, err := fieldPayload(attrs, value)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), transport.FieldCallTimeout)
	defer cancel()
	return transport.PostEmulator(ctx, bus.Emulator, "field", FieldValue{Node: dev.Node, Device: dev.Device, Payload: payload})
}

// fieldPayload is the bytes a device would publish for the value.
func fieldPayload(attrs map[string]any, value any) ([]byte, error) {
	if ext, err := mediaExtensionFrom(attrs); err == nil && ext != "" {
		s, ok := value.(string)
		if !ok {
			return nil, fmt.Errorf("a media device's field value is its frame, base64-encoded")
		}
		return base64.StdEncoding.DecodeString(s)
	}
	switch v := value.(type) {
	case string:
		return []byte(v), nil
	case bool:
		return []byte(strconv.FormatBool(v)), nil
	case float64:
		return []byte(strconv.FormatFloat(v, 'f', -1, 64)), nil
	}
	return nil, fmt.Errorf("unsupported field value %T", value)
}

// SetBusSource gives the transport the bus records (the broker's emulator).
func (t *Transport) SetBusSource(buses transport.BusSource) { t.buses = buses }
