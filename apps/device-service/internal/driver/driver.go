// Package driver implements the EdgeX ProtocolDriver interface for the
// Rasbora device-service. It does not, itself, know how to talk to any
// specific kind of device; per device it dispatches read/write commands to
// one of two backends (see backend.go):
//
//   - modePhysical: whichever PhysicalTransport (see internal/transport) is
//     named by the device's `transport.type` protocol property: CAN
//     (internal/transport/can) and Modbus TCP / RTU (internal/transport/modbus)
//     always, MQTT (internal/transport/mqtt) when a device broker is configured.
//   - modeVirtual: the generic Virtual Node Runtime (package virtual).
//
// See AGENTS.md section 6 for why the physical/virtual switch lives here
// rather than in EdgeX itself, and why it is config-time only (no live UI
// hot-swap).
package driver

import (
	"context"
	"fmt"
	"net/http"
	"os"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/edgexfoundry/go-mod-core-contracts/v4/clients/logger"
	"github.com/edgexfoundry/go-mod-core-contracts/v4/models"

	"github.com/edgexfoundry/device-sdk-go/v4/pkg/interfaces"
	sdkModels "github.com/edgexfoundry/device-sdk-go/v4/pkg/models"
	"github.com/labstack/echo/v4"

	"github.com/anatolii-semochko/rasbora/apps/device-service/internal/transport"
	"github.com/anatolii-semochko/rasbora/apps/device-service/internal/transport/can"
	"github.com/anatolii-semochko/rasbora/apps/device-service/internal/transport/canopen"
	"github.com/anatolii-semochko/rasbora/apps/device-service/internal/transport/modbus"
	"github.com/anatolii-semochko/rasbora/apps/device-service/internal/transport/mqtt"
	"github.com/anatolii-semochko/rasbora/apps/device-service/internal/virtual"
)

// RasboraDriver is the Rasbora ProtocolDriver implementation.
type RasboraDriver struct {
	lc  logger.LoggingClient
	sdk interfaces.DeviceServiceSDK

	virtual *virtual.Runtime

	// transports is populated once, in Initialize, and read-only
	// afterwards - no locking needed for lookups.
	transports map[string]transport.PhysicalTransport

	// frames is the live frame monitor's log (FramesRoute)
	frames *transport.FrameLog

	// buses - the bus records' settings read from the Devices API (nil - none)
	buses     *transport.BusRegistry
	stopBuses context.CancelFunc

	// stopLiveness ends the heartbeat watch (liveness.go)
	stopLiveness context.CancelFunc

	// session names this run of the service (SamplesRoute: the gaps' ids start over with it)
	session string
}

// New creates a RasboraDriver. Actual initialization happens in Initialize,
// once the SDK hands over a DeviceServiceSDK instance.
func New() *RasboraDriver {
	return &RasboraDriver{virtual: virtual.NewRuntime(), session: strconv.FormatInt(time.Now().UnixNano(), 36)}
}

// Initialize performs protocol-specific initialization for the device
// service, including registering every known PhysicalTransport.
func (d *RasboraDriver) Initialize(sdk interfaces.DeviceServiceSDK) error {
	d.lc = sdk.LoggingClient()
	d.sdk = sdk

	canTransport := can.New(d.lc)
	// the bus records (Communication -> Buses): a link's name and its own
	// settings, read from the Devices API in the background
	buses, err := transport.NewBusRegistryFromEnv()
	if err != nil {
		return err
	}
	d.buses = buses
	var busSource transport.BusSource
	if buses != nil {
		busSource = buses
		ctx, cancel := context.WithCancel(context.Background())
		d.stopBuses = cancel
		go buses.Run(ctx, func(err error) { d.lc.Warnf("bus settings: %s", err.Error()) })
	}
	// Modbus TCP / RTU client (meters, inverters, controllers) - links open
	// lazily, so a stack without Modbus devices only pays a map entry
	modbusTransport, err := modbus.New(d.lc, busSource)
	if err != nil {
		return err
	}
	// CANopen devices (SDO) on the CAN transport's own bus connections - one
	// interface shared with the platform's CAN nodes
	canopenTransport, err := canopen.New(d.lc, canTransport)
	if err != nil {
		return err
	}
	// an emulated CAN bus's records name its emulator (the simulation's values)
	canopenTransport.SetBusSource(busSource)
	d.transports = map[string]transport.PhysicalTransport{
		canTransport.Name():     canTransport,
		modbusTransport.Name():  modbusTransport,
		canopenTransport.Name(): canopenTransport,
	}

	// MQTT (network nodes, AGENTS.md section 79) only when a device broker
	// is configured - a stack without one keeps behaving exactly as before,
	// and an mqtt-bound device then fails validation with "unknown
	// transport" instead of hanging on a broker that doesn't exist.
	if mqtt.Enabled() {
		mqttTransport, err := mqtt.New(d.lc)
		if err != nil {
			return err
		}
		mqttTransport.SetBusSource(busSource)
		d.transports[mqttTransport.Name()] = mqttTransport
	}

	// The live frame monitor: every transport that can records its exchanges
	// into one log, read by the Communication -> Buses page
	frames, err := frameLogSize()
	if err != nil {
		return err
	}
	d.frames = transport.NewFrameLog(frames)
	for _, t := range d.transports {
		if fl, ok := t.(transport.FrameLogger); ok {
			fl.SetFrameLog(d.frames)
		}
	}

	// The links' traffic and frames for the Communication -> Buses page (the API
	// reads them inside the stack's network; the port is not published beyond localhost)
	if err := sdk.AddCustomRoute(BusesRoute, interfaces.Unauthenticated, d.busesHandler, http.MethodGet); err != nil {
		return fmt.Errorf("adding %s: %w", BusesRoute, err)
	}
	if err := sdk.AddCustomRoute(FramesRoute, interfaces.Unauthenticated, d.framesHandler, http.MethodGet); err != nil {
		return fmt.Errorf("adding %s: %w", FramesRoute, err)
	}
	if err := sdk.AddCustomRoute(SamplesRoute, interfaces.Unauthenticated, d.samplesHandler, http.MethodGet); err != nil {
		return fmt.Errorf("adding %s: %w", SamplesRoute, err)
	}
	// An emulated device's field (the simulation's values - field.go), from the API inside the network
	if err := sdk.AddCustomRoute(FieldRoute, interfaces.Unauthenticated, d.fieldHandler, http.MethodPost); err != nil {
		return fmt.Errorf("adding %s: %w", FieldRoute, err)
	}

	// Pushed values become EdgeX async readings (AGENTS.md section 80).
	// Without async readings enabled the SDK never creates the channel -
	// pushes are then simply not forwarded (Read still works), instead of
	// blocking forever on a nil channel.
	if sdk.AsyncReadingsEnabled() {
		ch := sdk.AsyncValuesChannel()
		for _, t := range d.transports {
			if p, ok := t.(transport.Pusher); ok {
				p.SetPushSink(func(v *sdkModels.AsyncValues) { ch <- v })
			}
		}
	} else {
		d.lc.Warn("async readings disabled (Device.EnableAsyncReadings) - device pushes will not be forwarded")
	}
	return nil
}

// syncPushBinding keeps every push-capable transport's bindings in step
// with one EdgeX device: bound on the transport it is physically on (with
// its profile's single resource), unbound everywhere else - so a device
// switched to virtual, or to another transport, stops pushing.
func (d *RasboraDriver) syncPushBinding(deviceName string, protocols map[string]models.ProtocolProperties, profileName string) {
	b, err := backendFor(protocols)
	for name, t := range d.transports {
		p, ok := t.(transport.Pusher)
		if !ok {
			continue
		}
		if err != nil || b.Mode != modePhysical || b.TransportName != name {
			p.Unbind(deviceName)
			continue
		}
		profile, perr := d.sdk.GetProfileByName(profileName)
		if perr != nil {
			d.lc.Errorf("device %s: push binding skipped, profile %s: %s", deviceName, profileName, perr.Error())
			continue
		}
		if len(profile.DeviceResources) != 1 {
			d.lc.Errorf("device %s: push binding skipped, profile %s has %d resources (a Rasbora device is atomic - exactly one)",
				deviceName, profileName, len(profile.DeviceResources))
			continue
		}
		res := profile.DeviceResources[0]
		if berr := p.Bind(deviceName, protocols[protocolTransport], res.Name, res.Properties.ValueType, res.Attributes); berr != nil {
			d.lc.Errorf("device %s: push binding: %s", deviceName, berr.Error())
		}
	}
}

// syncPushBindingByName resolves a device's profile from the SDK's own
// cache - the Add/UpdateDevice callbacks only hand over its protocols.
func (d *RasboraDriver) syncPushBindingByName(deviceName string, protocols map[string]models.ProtocolProperties) {
	dev, err := d.sdk.GetDeviceByName(deviceName)
	if err != nil {
		d.lc.Errorf("device %s: push binding skipped: %s", deviceName, err.Error())
		return
	}
	d.syncPushBinding(deviceName, protocols, dev.ProfileName)
}

// Start runs after the SDK is fully initialized. Bus connections are
// opened lazily by each transport; the only work here is binding every
// already-known device for push - AddDevice only fires for devices new to
// EdgeX metadata this run, not ones that existed before.
func (d *RasboraDriver) Start() error {
	for _, dev := range d.sdk.Devices() {
		d.syncPushBinding(dev.Name, dev.Protocols, dev.ProfileName)
	}
	every, err := livenessCheckEvery()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithCancel(context.Background())
	d.stopLiveness = cancel
	go d.watchLiveness(ctx, every)
	return nil
}

// Stop closes every registered transport.
func (d *RasboraDriver) Stop(force bool) error {
	if d.stopLiveness != nil {
		d.stopLiveness()
	}
	if d.stopBuses != nil {
		d.stopBuses()
	}
	for name, t := range d.transports {
		if err := t.Close(); err != nil {
			d.lc.Errorf("closing transport %s: %s", name, err.Error())
		}
	}
	return nil
}

// AddDevice is invoked when a new device bound to this service is added.
func (d *RasboraDriver) AddDevice(deviceName string, protocols map[string]models.ProtocolProperties, adminState models.AdminState) error {
	b, err := backendFor(protocols)
	if err != nil {
		return fmt.Errorf("device %s: %w", deviceName, err)
	}

	defer d.syncPushBindingByName(deviceName, protocols)

	if b.Mode == modeVirtual {
		d.virtual.EnsureDefault(deviceName, virtualSeedFrom(protocols))
		return nil
	}

	_, err = d.transportFor(b.TransportName)
	if err != nil {
		return fmt.Errorf("device %s: %w", deviceName, err)
	}
	return nil
}

// UpdateDevice is invoked when a device bound to this service is updated.
// Since the physical/virtual backend and transport are config-time only
// (see AGENTS.md section 6), this simply re-validates exactly as AddDevice
// does; it never migrates in-flight state between backends.
func (d *RasboraDriver) UpdateDevice(deviceName string, protocols map[string]models.ProtocolProperties, adminState models.AdminState) error {
	return d.AddDevice(deviceName, protocols, adminState)
}

// RemoveDevice is invoked when a device bound to this service is removed.
func (d *RasboraDriver) RemoveDevice(deviceName string, protocols map[string]models.ProtocolProperties) error {
	d.virtual.Remove(deviceName)
	for _, t := range d.transports {
		if p, ok := t.(transport.Pusher); ok {
			p.Unbind(deviceName)
		}
	}
	return nil
}

// HandleReadCommands dispatches a read to the device's configured backend.
func (d *RasboraDriver) HandleReadCommands(deviceName string, protocols map[string]models.ProtocolProperties, reqs []sdkModels.CommandRequest) ([]*sdkModels.CommandValue, error) {
	b, err := backendFor(protocols)
	if err != nil {
		return nil, fmt.Errorf("device %s: %w", deviceName, err)
	}

	if b.Mode == modeVirtual {
		// Lazily ensured here (not only in AddDevice): the SDK only calls
		// AddDevice for devices new to EdgeX metadata this run, not ones
		// that already existed from a previous run - the virtual runtime
		// must still work for those without relying on that callback.
		d.virtual.EnsureDefault(deviceName, virtualSeedFrom(protocols))
		return d.readVirtual(deviceName, reqs)
	}

	t, err := d.transportFor(b.TransportName)
	if err != nil {
		return nil, fmt.Errorf("device %s: %w", deviceName, err)
	}
	return t.Read(deviceName, protocols[protocolTransport], reqs)
}

// HandleWriteCommands dispatches a write to the device's configured backend.
func (d *RasboraDriver) HandleWriteCommands(deviceName string, protocols map[string]models.ProtocolProperties, reqs []sdkModels.CommandRequest, params []*sdkModels.CommandValue) error {
	b, err := backendFor(protocols)
	if err != nil {
		return fmt.Errorf("device %s: %w", deviceName, err)
	}

	if b.Mode == modeVirtual {
		d.virtual.EnsureDefault(deviceName, virtualSeedFrom(protocols))
		return d.writeVirtual(deviceName, reqs, params)
	}

	t, err := d.transportFor(b.TransportName)
	if err != nil {
		return fmt.Errorf("device %s: %w", deviceName, err)
	}
	return t.Write(deviceName, protocols[protocolTransport], reqs, params)
}

// Discover is not supported: device discovery is disabled in
// res/configuration.yaml (Device.Discovery.Enabled: false).
func (d *RasboraDriver) Discover() error {
	return nil
}

// ValidateDevice rejects a device whose protocol properties do not resolve
// to a valid backend and (for physical devices) a registered transport,
// before it is added to EdgeX or its binding changed. A transport that is a
// transport.Validator checks its own properties here too (over the
// profile's resource attributes when the profile is known).
func (d *RasboraDriver) ValidateDevice(device models.Device) error {
	b, err := backendFor(device.Protocols)
	if err != nil {
		return err
	}
	if b.Mode == modePhysical {
		t, err := d.transportFor(b.TransportName)
		if err != nil {
			return err
		}
		if v, ok := t.(transport.Validator); ok {
			var valueType string
			var attrs map[string]any
			if profile, perr := d.sdk.GetProfileByName(device.ProfileName); perr == nil && len(profile.DeviceResources) == 1 {
				valueType = profile.DeviceResources[0].Properties.ValueType
				attrs = profile.DeviceResources[0].Attributes
				if attrs == nil {
					attrs = map[string]any{}
				}
			}
			return v.Validate(device.Name, device.Protocols[protocolTransport], valueType, attrs)
		}
	}
	return nil
}

func (d *RasboraDriver) transportFor(name string) (transport.PhysicalTransport, error) {
	t, ok := d.transports[name]
	if !ok {
		return nil, fmt.Errorf("unknown transport %q", name)
	}
	return t, nil
}

// BusesRoute serves every bus link's traffic (transport.LinkStats), the links
// of all transports that count it, sorted by transport and link.
const BusesRoute = "/api/v3/nexus/buses"

func (d *RasboraDriver) busesHandler(e echo.Context) error {
	links := []transport.LinkStats{}
	for _, t := range d.transports {
		if r, ok := t.(transport.StatsReporter); ok {
			links = append(links, r.Links()...)
		}
	}
	sort.Slice(links, func(i, j int) bool {
		if links[i].Transport != links[j].Transport {
			return links[i].Transport < links[j].Transport
		}
		return links[i].Link < links[j].Link
	})
	return e.JSON(http.StatusOK, map[string]any{"links": links})
}

// SamplesRoute serves the nodes' sample numbers and the breaks in them
// (transport.NodeSamples), of every transport whose nodes number their samples.
const SamplesRoute = "/api/v3/nexus/samples"

func (d *RasboraDriver) samplesHandler(e echo.Context) error {
	nodes := []transport.NodeSamples{}
	for _, t := range d.transports {
		if r, ok := t.(transport.SamplesReporter); ok {
			nodes = append(nodes, r.Samples()...)
		}
	}
	return e.JSON(http.StatusOK, map[string]any{"session": d.session, "nodes": nodes})
}

// FramesRoute serves the live frame monitor: the records after `after` (a
// Seq the page last saw; 0 - from the oldest kept), at most `limit` newest,
// optionally only a `transport`, a `link`, `devices` (EdgeX names, comma-separated).
const FramesRoute = "/api/v3/nexus/buses/frames"

// envFrameLog is how many records the frame monitor keeps per link (0 - none).
const envFrameLog = "BUS_MONITOR_FRAMES"

// defaultFrameLog is the frame monitor's size per link when BUS_MONITOR_FRAMES is unset.
const defaultFrameLog = 2000

func frameLogSize() (int, error) {
	raw := strings.TrimSpace(os.Getenv(envFrameLog))
	if raw == "" {
		return defaultFrameLog, nil
	}
	n, err := strconv.Atoi(raw)
	if err != nil || n < 0 {
		return 0, fmt.Errorf("%s must be a non-negative integer, got %q", envFrameLog, raw)
	}
	return n, nil
}

func (d *RasboraDriver) framesHandler(e echo.Context) error {
	after, _ := strconv.ParseUint(e.QueryParam("after"), 10, 64)
	limit, _ := strconv.Atoi(e.QueryParam("limit"))
	// narrowed before the limit - a quiet link's or device's records however busy the rest
	filter := transport.FrameFilter{Transport: e.QueryParam("transport"), Link: e.QueryParam("link")}
	if devices := strings.TrimSpace(e.QueryParam("devices")); devices != "" {
		filter.Devices = strings.Split(devices, ",")
	}
	records, last := d.frames.SinceMatching(after, limit, filter)
	return e.JSON(http.StatusOK, map[string]any{"frames": records, "last": last, "capacity": d.frames.Capacity()})
}
