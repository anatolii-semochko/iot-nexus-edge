package driver

import (
	"errors"
	"fmt"
	"net/http"

	"github.com/labstack/echo/v4"

	"github.com/anatolii-semochko/iot-nexus-edge/apps/device-service/internal/transport"
)

// FieldRoute gives an emulated device what it measures (transport/field.go;
// iot PLAN_SIMULATION.md): POST {device: EdgeX name, value} - the device's one
// resource encoded by its transport's mapping and sent to its line's emulator.
// The API calls it for a simulation's value of a physical device on an emulated
// line; a real line answers 409 (no emulator - the model can't set a real meter),
// 503 - the bus records not read yet (just started).
const FieldRoute = "/api/v3/nexus/field"

type fieldRequest struct {
	Device string `json:"device"`
	Value  any    `json:"value"`
}

func (d *NexusDriver) fieldHandler(e echo.Context) error {
	var req fieldRequest
	if err := e.Bind(&req); err != nil || req.Device == "" || req.Value == nil {
		return e.JSON(http.StatusBadRequest, map[string]string{"error": "a body {device, value}"})
	}
	if err := d.fieldWrite(req.Device, req.Value); err != nil {
		code := http.StatusBadRequest
		switch {
		case errors.Is(err, transport.ErrNotEmulated):
			code = http.StatusConflict
		case errors.Is(err, transport.ErrBusesPending):
			code = http.StatusServiceUnavailable
		}
		return e.JSON(code, map[string]string{"error": err.Error()})
	}
	return e.NoContent(http.StatusNoContent)
}

func (d *NexusDriver) fieldWrite(deviceName string, value any) error {
	dev, err := d.sdk.GetDeviceByName(deviceName)
	if err != nil {
		return fmt.Errorf("device %s: %w", deviceName, err)
	}
	b, err := backendFor(dev.Protocols)
	if err != nil {
		return err
	}
	if b.Mode != modePhysical {
		return fmt.Errorf("device %s is not physical: %w", deviceName, transport.ErrNotEmulated)
	}
	t, err := d.transportFor(b.TransportName)
	if err != nil {
		return err
	}
	fw, ok := t.(transport.FieldWriter)
	if !ok {
		return fmt.Errorf("the %s transport has no emulated lines: %w", b.TransportName, transport.ErrNotEmulated)
	}
	profile, err := d.sdk.GetProfileByName(dev.ProfileName)
	if err != nil {
		return err
	}
	if len(profile.DeviceResources) != 1 {
		return fmt.Errorf("device %s: profile %s has %d resources, a field write needs one", deviceName, dev.ProfileName, len(profile.DeviceResources))
	}
	attrs := profile.DeviceResources[0].Attributes
	if attrs == nil {
		attrs = map[string]any{}
	}
	return fw.FieldWrite(deviceName, dev.Protocols[protocolTransport], attrs, value)
}
