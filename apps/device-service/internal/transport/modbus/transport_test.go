package modbus

import (
	"net"
	"strconv"
	"sync"
	"testing"
	"time"

	"github.com/edgexfoundry/go-mod-core-contracts/v4/clients/logger"
	"github.com/edgexfoundry/go-mod-core-contracts/v4/models"
	mb "github.com/simonvetter/modbus"

	sdkModels "github.com/edgexfoundry/device-sdk-go/v4/pkg/models"

	"github.com/anatolii-semochko/iot-nexus-edge/apps/device-service/internal/transport"
)

// fakeDevice is a register map served by the library's own Modbus TCP server.
type fakeDevice struct {
	mu      sync.Mutex
	holding map[uint16]uint16
	input   map[uint16]uint16
	coils   map[uint16]bool
}

func (d *fakeDevice) HandleCoils(req *mb.CoilsRequest) ([]bool, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	out := make([]bool, req.Quantity)
	for i := range out {
		a := req.Addr + uint16(i)
		if req.IsWrite {
			d.coils[a] = req.Args[i]
		}
		out[i] = d.coils[a]
	}
	return out, nil
}

func (d *fakeDevice) HandleDiscreteInputs(req *mb.DiscreteInputsRequest) ([]bool, error) {
	return nil, mb.ErrIllegalFunction
}

func (d *fakeDevice) HandleHoldingRegisters(req *mb.HoldingRegistersRequest) ([]uint16, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	out := make([]uint16, req.Quantity)
	for i := range out {
		a := req.Addr + uint16(i)
		if req.IsWrite {
			d.holding[a] = req.Args[i]
		}
		out[i] = d.holding[a]
	}
	return out, nil
}

func (d *fakeDevice) HandleInputRegisters(req *mb.InputRegistersRequest) ([]uint16, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	out := make([]uint16, req.Quantity)
	for i := range out {
		v, ok := d.input[req.Addr+uint16(i)]
		if !ok {
			return nil, mb.ErrIllegalDataAddress
		}
		out[i] = v
	}
	return out, nil
}

func freePort(t *testing.T) int {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	return l.Addr().(*net.TCPAddr).Port
}

func TestTransportAgainstServer(t *testing.T) {
	dev := &fakeDevice{
		holding: map[uint16]uint16{},
		// 0x0C-0x0D: power as float32 1500.5 W (0x44BB9000); 0x20: energy as uint16 in 0.1 kWh
		// 0x30 / 0x31: SunSpec-style power 12345 with scale factor -2 (123.45)
		input: map[uint16]uint16{0x0C: 0x44BB, 0x0D: 0x9000, 0x20: 1234, 0x30: 12345, 0x31: 0xFFFE},
		coils: map[uint16]bool{},
	}
	port := freePort(t)
	srv, err := mb.NewServer(&mb.ServerConfiguration{URL: "tcp://127.0.0.1:" + strconv.Itoa(port), Timeout: 5 * time.Second, MaxClients: 4}, dev)
	if err != nil {
		t.Fatal(err)
	}
	if err := srv.Start(); err != nil {
		t.Fatal(err)
	}
	defer srv.Stop()

	t.Setenv(envTimeout, "500")
	t.Setenv(envRetries, "1")
	tr, err := New(logger.NewMockClient(), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer tr.Close()
	frames := transport.NewFrameLog(100)
	tr.SetFrameLog(frames)
	props := models.ProtocolProperties{"type": "modbus", "mode": "tcp", "host": "127.0.0.1", "port": strconv.Itoa(port)}

	vals, err := tr.Read("meter", props, []sdkModels.CommandRequest{
		{DeviceResourceName: "Power", Type: "Float32", Attributes: map[string]any{"table": "input", "register": "0x0C", "rawType": "float32"}},
		{DeviceResourceName: "Energy", Type: "Float64", Attributes: map[string]any{"table": "input", "register": "0x20", "scale": "0.1"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if p := vals[0].Value.(float32); p != 1500.5 {
		t.Errorf("power: %v", p)
	}
	if e := vals[1].Value.(float64); e < 123.39 || e > 123.41 {
		t.Errorf("energy: %v", e)
	}

	// SunSpec: the value with its own scale-factor register, the place on the device
	sunspec := models.ProtocolProperties{"type": "modbus", "host": "127.0.0.1", "port": strconv.Itoa(port), "table": "input", "register": "0x30", "rawType": "int16", "scaleFactorRegister": "0x31"}
	ss, err := tr.Read("inverter", sunspec, []sdkModels.CommandRequest{{DeviceResourceName: "Power", Type: "Float32", Attributes: map[string]any{}}})
	if err != nil || ss[0].Value.(float32) < 123.44 || ss[0].Value.(float32) > 123.46 {
		t.Errorf("sunspec: %v %v", ss, err)
	}

	// a setpoint as int32 in 0.01 units, little word order; then read back
	sp := sdkModels.CommandRequest{DeviceResourceName: "Setpoint", Type: "Float32", Attributes: map[string]any{"register": "100", "rawType": "int32", "wordOrder": "little", "scale": "0.01"}}
	v, _ := sdkModels.NewCommandValue("Setpoint", "Float32", float32(-21.5))
	if err := tr.Write("ctl", props, []sdkModels.CommandRequest{sp}, []*sdkModels.CommandValue{v}); err != nil {
		t.Fatal(err)
	}
	if dev.holding[100] != 0xF79A || dev.holding[101] != 0xFFFF {
		t.Errorf("setpoint registers: %x %x", dev.holding[100], dev.holding[101])
	}
	back, err := tr.Read("ctl", props, []sdkModels.CommandRequest{sp})
	if err != nil || back[0].Value.(float32) != -21.5 {
		t.Errorf("setpoint read back: %v %v", back, err)
	}

	coil := sdkModels.CommandRequest{DeviceResourceName: "Relay", Type: "Bool", Attributes: map[string]any{"table": "coil", "register": "3"}}
	on, _ := sdkModels.NewCommandValue("Relay", "Bool", true)
	if err := tr.Write("ctl", props, []sdkModels.CommandRequest{coil}, []*sdkModels.CommandValue{on}); err != nil || !dev.coils[3] {
		t.Errorf("coil write: %v %v", err, dev.coils[3])
	}

	// read-only table
	ro := sdkModels.CommandRequest{DeviceResourceName: "Power", Type: "Float32", Attributes: map[string]any{"table": "input", "register": "0x0C", "rawType": "float32"}}
	pv, _ := sdkModels.NewCommandValue("Power", "Float32", float32(1))
	if err := tr.Write("meter", props, []sdkModels.CommandRequest{ro}, []*sdkModels.CommandValue{pv}); err == nil {
		t.Error("input write: expected an error")
	}

	// an exception is not retried and counted as such
	if _, err := tr.Read("meter", props, []sdkModels.CommandRequest{{DeviceResourceName: "X", Type: "Uint16", Attributes: map[string]any{"table": "input", "register": "999"}}}); err == nil {
		t.Error("missing register: expected an error")
	}
	st := tr.Links()
	if len(st) != 1 || st[0].Counters["exceptions"] != 1 || st[0].Errors != 1 || st[0].Sent < 7 || len(st[0].Devices) != 3 {
		t.Errorf("stats: %+v", st)
	}

	// the frame monitor: every exchange, with its function, data and device
	recs, _ := frames.Since(0, 0)
	byOp := map[string]transport.FrameRecord{}
	for _, r := range recs {
		byOp[r.Op] = r
	}
	if r := byOp["04 input 12 x2"]; r.Data != "44BB 9000" || r.Address != "unit 1" || r.Devices[0] != "meter" || r.Error != "" {
		t.Errorf("power read record: %+v", r)
	}
	if r := byOp["16 holding 100 x2"]; r.Data != "F79A FFFF" {
		t.Errorf("setpoint write record: %+v", r)
	}
	if r := byOp["05 coil 3 x1"]; r.Data != "1" {
		t.Errorf("coil write record: %+v", r)
	}
	if r := byOp["04 input 999 x1"]; r.Error == "" {
		t.Errorf("exception record: %+v", r)
	}
}

func TestTransportUnreachable(t *testing.T) {
	t.Setenv(envTimeout, "200")
	t.Setenv(envRetries, "1")
	tr, err := New(logger.NewMockClient(), nil)
	if err != nil {
		t.Fatal(err)
	}
	props := models.ProtocolProperties{"host": "127.0.0.1", "port": strconv.Itoa(freePort(t))}
	_, err = tr.Read("gone", props, []sdkModels.CommandRequest{{DeviceResourceName: "X", Type: "Uint16", Attributes: map[string]any{"register": "0"}}})
	if err == nil {
		t.Fatal("expected an error")
	}
	if st := tr.Links(); st[0].Errors != 2 || st[0].Up {
		t.Errorf("one try + one retry: %+v", st[0])
	}
}

// The bus record's settings win over the devices' own: one serial port is one
// line at the record's speed, timing from the record; a device asking for
// another speed is a conflict. Without a record the first device sets the line.
func TestBusSettings(t *testing.T) {
	reg := &transport.BusRegistry{}
	reg.Set(nil)
	tr, err := New(logger.NewMockClient(), reg)
	if err != nil {
		t.Fatal(err)
	}
	a, _ := configFrom(models.ProtocolProperties{"mode": "rtu", "serial": "/dev/ttyX", "baud": "9600"})
	b, _ := configFrom(models.ProtocolProperties{"mode": "rtu", "serial": "/dev/ttyX", "baud": "19200", "parity": "E"})

	ep := tr.endpointFor("meter-a", a)
	if ep2 := tr.endpointFor("meter-b", b); ep2 != ep || ep.key != "rtu:///dev/ttyX" {
		t.Fatalf("one port, one link: %s %s", ep.key, ep2.key)
	}
	if ep.line.Baud != 9600 || ep.conflicts["meter-b"] != "19200 8E1" || ep.conflicts["meter-a"] != "" {
		t.Errorf("no record - the first device's line: %+v %v", ep.line, ep.conflicts)
	}

	timeout, retries, gap := 300, 0, 50
	reg.Set([]transport.BusSettings{{Transport: "modbus", Link: "rtu:///dev/ttyX", Name: "Line 1", Baud: 19200, Parity: "E", TimeoutMs: &timeout, Retries: &retries, GapMs: &gap}})
	tr.endpointFor("meter-a", a)
	tr.endpointFor("meter-b", b)
	if ep.line.Baud != 19200 || ep.line.Parity != "E" || ep.timeout != 300*time.Millisecond || ep.retries != 0 || ep.gap != 50*time.Millisecond {
		t.Errorf("the record's line and timing: %+v %v %d %v", ep.line, ep.timeout, ep.retries, ep.gap)
	}
	if ep.conflicts["meter-a"] != "9600 8N1" || ep.conflicts["meter-b"] != "" {
		t.Errorf("conflicts against the record: %v", ep.conflicts)
	}
	if st := ep.snapshot(); st.Line != "19200 8E1" || len(st.Conflicts) != 1 || st.Conflicts[0].Device != "meter-a" {
		t.Errorf("snapshot: %+v", st)
	}

	// the record removed - the line as the device asking now has it
	reg.Set(nil)
	tr.endpointFor("meter-a", a)
	if ep.line.Baud != 9600 || ep.fromBus || ep.timeout != tr.svc.Timeout {
		t.Errorf("record removed: %+v %v", ep.line, ep.timeout)
	}
}
