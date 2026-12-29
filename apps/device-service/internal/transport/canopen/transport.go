package canopen

import (
	"errors"
	"fmt"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/edgexfoundry/go-mod-core-contracts/v4/clients/logger"
	"github.com/edgexfoundry/go-mod-core-contracts/v4/models"

	sdkModels "github.com/edgexfoundry/device-sdk-go/v4/pkg/models"

	"github.com/anatolii-semochko/rasbora/apps/device-service/internal/transport"
	"github.com/anatolii-semochko/rasbora/apps/device-service/internal/transport/can"
)

// Env: the SDO answer timeout (ms), whether a node is started (NMT) on first contact.
const (
	envTimeout  = "CANOPEN_SDO_TIMEOUT_MS"
	envNMTStart = "CANOPEN_NMT_START"
	// envPDOMaxAge - how old a TPDO may be to give a value (ms); older - the node
	// stopped sending it (a device's pdoMaxAgeMs wins)
	envPDOMaxAge = "CANOPEN_PDO_MAX_AGE_MS"

	fallbackPDOMaxAge = 3 * time.Second
)

// Bus is what the transport needs of the CAN transport (its shared bus connections).
type Bus interface {
	Exchange(bus, device string, req can.Frame, answerID uint32, timeout time.Duration) (can.Frame, error)
	Send(bus, device string, f can.Frame) error
	// LastFrame - when a frame of `id` last arrived (a heartbeat consumer's view)
	LastFrame(bus string, id uint32) (can.Frame, time.Time, bool, error)
	// Listens - `device` takes its value from the frames of `id` (a TPDO)
	Listens(bus, device string, id uint32) error
	// Watch - every received frame of `id`, not only the last (a node's sample numbers)
	Watch(bus string, id uint32, fn func(can.Frame, time.Time)) error
}

// Transport is the CANopen implementation of transport.PhysicalTransport.
type Transport struct {
	lc       logger.LoggingClient
	bus      Bus
	timeout  time.Duration
	nmtStart bool
	pdoAge   time.Duration

	// buses - the bus records (an emulated bus's field side); nil - none
	buses transport.BusSource

	mu      sync.Mutex
	started map[string]bool         // bus/node -> the NMT start sent
	bootups map[string]time.Time    // bus/node -> the last boot-up heartbeat handled
	samples map[string]*sampleTrack // bus/node -> its sample numbers (samples.go)
}

// New creates the CANopen transport over the CAN transport's buses.
func New(lc logger.LoggingClient, bus Bus) (*Transport, error) {
	t := &Transport{lc: lc, bus: bus, timeout: 500 * time.Millisecond, nmtStart: true, pdoAge: fallbackPDOMaxAge, started: map[string]bool{}, bootups: map[string]time.Time{}, samples: map[string]*sampleTrack{}}
	if raw := strings.TrimSpace(os.Getenv(envPDOMaxAge)); raw != "" {
		ms, err := strconv.Atoi(raw)
		if err != nil || ms <= 0 {
			return nil, fmt.Errorf("%s must be a positive integer, got %q", envPDOMaxAge, raw)
		}
		t.pdoAge = time.Duration(ms) * time.Millisecond
	}
	if raw := strings.TrimSpace(os.Getenv(envTimeout)); raw != "" {
		ms, err := strconv.Atoi(raw)
		if err != nil || ms <= 0 {
			return nil, fmt.Errorf("%s must be a positive integer, got %q", envTimeout, raw)
		}
		t.timeout = time.Duration(ms) * time.Millisecond
	}
	if raw := strings.TrimSpace(os.Getenv(envNMTStart)); raw != "" {
		b, err := strconv.ParseBool(raw)
		if err != nil {
			return nil, fmt.Errorf("%s must be true or false, got %q", envNMTStart, raw)
		}
		t.nmtStart = b
	}
	return t, nil
}

// Name implements transport.PhysicalTransport.
func (t *Transport) Name() string { return "canopen" }

// place is a value's object on a node, from the profile's attributes and the
// device's own transport properties (the device's win - one shared profile,
// many devices on different objects).
type place struct {
	bus      string
	node     uint8
	index    uint16
	sub      uint8
	dataType string
	scale    float64
	offset   float64
	// pdo - the TPDO (1..512) the node sends the value in (0 - read over SDO):
	// at byte pdoOffset of the frame under pdoCob (pdoCobId, or TPDO 1 - 4's
	// default); pdoAge - how old the frame may be (0 - the transport's)
	pdo       int
	pdoOffset int
	pdoCob    uint32
	pdoAge    time.Duration
}

func pick(key string, props models.ProtocolProperties, attrs map[string]any) (string, bool) {
	if v, ok := props[key]; ok && fmt.Sprintf("%v", v) != "" {
		return fmt.Sprintf("%v", v), true
	}
	if v, ok := attrs[key]; ok {
		return fmt.Sprintf("%v", v), true
	}
	return "", false
}

func parseUint(s string, bits int) (uint64, error) {
	s = strings.TrimSpace(strings.ToLower(s))
	if strings.HasPrefix(s, "0x") {
		return strconv.ParseUint(s[2:], 16, bits)
	}
	return strconv.ParseUint(s, 10, bits)
}

func placeOf(props models.ProtocolProperties, attrs map[string]any) (place, error) {
	p := place{dataType: "real32", scale: 1}
	var ok bool
	if p.bus, ok = pick("bus", props, attrs); !ok {
		return p, errors.New("CANopen transport is missing required \"bus\" property")
	}
	raw, ok := pick("nodeId", props, attrs)
	if !ok {
		return p, errors.New("CANopen transport is missing required \"nodeId\" property")
	}
	n, err := parseUint(raw, 8)
	if err != nil || n < 1 || n > 127 {
		return p, fmt.Errorf("nodeId must be 1-127, got %q", raw)
	}
	p.node = uint8(n)
	if raw, ok = pick("index", props, attrs); !ok {
		return p, errors.New("CANopen transport is missing required \"index\"")
	}
	idx, err := parseUint(raw, 16)
	if err != nil {
		return p, fmt.Errorf("invalid index %q", raw)
	}
	p.index = uint16(idx)
	if raw, ok = pick("subindex", props, attrs); ok {
		s, err := parseUint(raw, 8)
		if err != nil {
			return p, fmt.Errorf("invalid subindex %q", raw)
		}
		p.sub = uint8(s)
	}
	if raw, ok = pick("dataType", props, attrs); ok {
		if _, known := dataTypes[raw]; !known {
			return p, fmt.Errorf("unknown dataType %q", raw)
		}
		p.dataType = raw
	}
	for key, dst := range map[string]*float64{"scale": &p.scale, "offset": &p.offset} {
		if raw, ok = pick(key, props, attrs); ok {
			f, err := strconv.ParseFloat(raw, 64)
			if err != nil {
				return p, fmt.Errorf("invalid %s %q", key, raw)
			}
			*dst = f
		}
	}
	if p.scale == 0 {
		return p, errors.New("scale can't be 0")
	}
	if raw, ok = pick("pdo", props, attrs); ok {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 1 || n > 512 {
			return p, fmt.Errorf("pdo must be a TPDO number 1-512, got %q", raw)
		}
		p.pdo = n
		if p.dataType == "string" {
			return p, errors.New("a string object is not carried in a PDO here")
		}
		if raw, ok = pick("pdoOffset", props, attrs); ok {
			if p.pdoOffset, err = strconv.Atoi(raw); err != nil || p.pdoOffset < 0 || p.pdoOffset+dataTypes[p.dataType] > 8 {
				return p, fmt.Errorf("pdoOffset %q: the value's bytes within the frame's 8", raw)
			}
		}
		if raw, ok = pick("pdoCobId", props, attrs); ok {
			cob, err := parseUint(raw, 32)
			if err != nil || cob > 0x7FF {
				return p, fmt.Errorf("invalid pdoCobId %q", raw)
			}
			p.pdoCob = uint32(cob)
		} else if p.pdoCob, err = DefaultTPDOCobID(n, p.node); err != nil {
			return p, err
		}
		if raw, ok = pick("pdoMaxAgeMs", props, attrs); ok {
			ms, err := strconv.Atoi(raw)
			if err != nil || ms <= 0 {
				return p, fmt.Errorf("pdoMaxAgeMs %q: a positive number of ms", raw)
			}
			p.pdoAge = time.Duration(ms) * time.Millisecond
		}
	}
	return p, nil
}

// readPDO is a value from the node's last TPDO frame - nothing goes on the bus
// (the node sends it unasked; NMT "start" first - a node sends PDOs only when Operational).
func (t *Transport) readPDO(device string, p place) ([]byte, error) {
	t.start(device, p)
	if err := t.bus.Listens(p.bus, device, p.pdoCob); err != nil {
		return nil, err
	}
	f, at, ok, err := t.bus.LastFrame(p.bus, p.pdoCob)
	if err != nil {
		return nil, err
	}
	age := p.pdoAge
	if age == 0 {
		age = t.pdoAge
	}
	if !ok || time.Since(at) > age {
		return nil, fmt.Errorf("no TPDO %d (0x%03X) from node %d within %s", p.pdo, p.pdoCob, p.node, age)
	}
	size := dataTypes[p.dataType]
	if len(f.Data) < p.pdoOffset+size {
		return nil, fmt.Errorf("TPDO %d (0x%03X) has %d bytes, the value needs %d at %d", p.pdo, p.pdoCob, len(f.Data), size, p.pdoOffset)
	}
	return f.Data[p.pdoOffset : p.pdoOffset+size], nil
}

// start sends NMT "start remote node" once per node and bus.
func (t *Transport) start(device string, p place) {
	if !t.nmtStart {
		return
	}
	key := fmt.Sprintf("%s/%d", p.bus, p.node)
	t.mu.Lock()
	done := t.started[key]
	t.started[key] = true
	t.mu.Unlock()
	if !done {
		if err := t.bus.Send(p.bus, device, can.Frame{ID: cobNMT, Data: []byte{nmtStart, p.node}}); err != nil {
			t.lc.Warnf("CANopen: starting node %d on %s: %s", p.node, p.bus, err.Error())
		}
	}
}

func (t *Transport) exchange(device string, p place, data []byte, upload bool) ([]byte, error) {
	ans, err := t.rawExchange(device, p, data)
	if err != nil {
		return nil, err
	}
	return parseAnswer(ans, p.index, p.sub, upload)
}

// rawExchange is one SDO request and the server's answer as it came (a segment's has no index).
func (t *Transport) rawExchange(device string, p place, data []byte) ([]byte, error) {
	t.start(device, p)
	ans, err := t.bus.Exchange(p.bus, device, can.Frame{ID: cobSDORx + uint32(p.node), Data: data}, cobSDOTx+uint32(p.node), t.timeout)
	if err != nil {
		return nil, err
	}
	return ans.Data, nil
}

// Read implements transport.PhysicalTransport: an SDO upload per resource.
func (t *Transport) Read(deviceName string, props models.ProtocolProperties, reqs []sdkModels.CommandRequest) ([]*sdkModels.CommandValue, error) {
	out := make([]*sdkModels.CommandValue, 0, len(reqs))
	for _, req := range reqs {
		p, err := placeOf(props, req.Attributes)
		if err != nil {
			return nil, fmt.Errorf("resource %s: %w", req.DeviceResourceName, err)
		}
		if p.dataType == "string" {
			b, err := t.sdoRead(deviceName, p)
			if err != nil {
				return nil, fmt.Errorf("resource %s: node %d 0x%04X:%02X: %w", req.DeviceResourceName, p.node, p.index, p.sub, err)
			}
			cv, err := sdkModels.NewCommandValueWithOrigin(req.DeviceResourceName, req.Type, visibleString(b), time.Now().UnixNano())
			if err != nil {
				return nil, err
			}
			out = append(out, cv)
			continue
		}
		var b []byte
		if p.pdo > 0 {
			b, err = t.readPDO(deviceName, p)
		} else {
			b, err = t.sdoRead(deviceName, p)
		}
		if err != nil {
			return nil, fmt.Errorf("resource %s: node %d 0x%04X:%02X: %w", req.DeviceResourceName, p.node, p.index, p.sub, err)
		}
		raw, err := decodeValue(p.dataType, b)
		if err != nil {
			return nil, fmt.Errorf("resource %s: %w", req.DeviceResourceName, err)
		}
		v, err := toResource(req.Type, raw*p.scale+p.offset)
		if err != nil {
			return nil, fmt.Errorf("resource %s: %w", req.DeviceResourceName, err)
		}
		cv, err := sdkModels.NewCommandValueWithOrigin(req.DeviceResourceName, req.Type, v, time.Now().UnixNano())
		if err != nil {
			return nil, err
		}
		out = append(out, cv)
	}
	return out, nil
}

// Write implements transport.PhysicalTransport: an SDO download per resource.
func (t *Transport) Write(deviceName string, props models.ProtocolProperties, reqs []sdkModels.CommandRequest, params []*sdkModels.CommandValue) error {
	for i, req := range reqs {
		p, err := placeOf(props, req.Attributes)
		if err != nil {
			return fmt.Errorf("resource %s: %w", req.DeviceResourceName, err)
		}
		var b []byte
		if p.dataType == "string" {
			text, ok := params[i].Value.(string)
			if !ok {
				return fmt.Errorf("resource %s: a string object takes text, not %T", req.DeviceResourceName, params[i].Value)
			}
			b = []byte(text)
		} else {
			v, err := fromResource(params[i].Value)
			if err != nil {
				return fmt.Errorf("resource %s: %w", req.DeviceResourceName, err)
			}
			if b, err = encodeValue(p.dataType, (v-p.offset)/p.scale); err != nil {
				return fmt.Errorf("resource %s: %w", req.DeviceResourceName, err)
			}
		}
		if err := t.sdoWrite(deviceName, p, b); err != nil {
			return fmt.Errorf("resource %s: node %d 0x%04X:%02X: %w", req.DeviceResourceName, p.node, p.index, p.sub, err)
		}
	}
	return nil
}

// Close implements transport.PhysicalTransport (the buses are the CAN transport's).
func (t *Transport) Close() error { return nil }

func toResource(valueType string, v float64) (any, error) {
	switch valueType {
	case "Bool":
		return v != 0, nil
	case "Float32":
		return float32(v), nil
	case "Float64":
		return v, nil
	case "Int8":
		return int8(v), nil
	case "Int16":
		return int16(v), nil
	case "Int32":
		return int32(v), nil
	case "Int64":
		return int64(v), nil
	case "Uint8":
		return uint8(v), nil
	case "Uint16":
		return uint16(v), nil
	case "Uint32":
		return uint32(v), nil
	case "Uint64":
		return uint64(v), nil
	}
	return nil, fmt.Errorf("value type %s is not a number or a switch", valueType)
}

func fromResource(v any) (float64, error) {
	switch x := v.(type) {
	case bool:
		if x {
			return 1, nil
		}
		return 0, nil
	case float32:
		return float64(x), nil
	case float64:
		return x, nil
	case int8:
		return float64(x), nil
	case int16:
		return float64(x), nil
	case int32:
		return float64(x), nil
	case int64:
		return float64(x), nil
	case uint8:
		return float64(x), nil
	case uint16:
		return float64(x), nil
	case uint32:
		return float64(x), nil
	case uint64:
		return float64(x), nil
	}
	return 0, fmt.Errorf("unsupported value %T", v)
}

// Validate checks the object's address - bus, node, index - over the
// profile's attributes (transport.Validator); without them only the bus.
func (t *Transport) Validate(deviceName string, props models.ProtocolProperties, valueType string, attributes map[string]any) error {
	if attributes == nil {
		if _, ok := pick("bus", props, nil); !ok {
			return fmt.Errorf("CANopen transport is missing required %q property", "bus")
		}
		return nil
	}
	_, err := placeOf(props, attributes)
	return err
}

// Heartbeat implements transport.HeartbeatSource - CiA 301's heartbeat
// consumer: a node repeats 0x700+node-ID (its NMT state in the byte) every
// producer heartbeat time (its object 0x1017); the device's
// `heartbeatTimeoutMs` is the consumer heartbeat time (object 0x1016) - how
// long a silence may last. A device without it is not watched.
func (t *Transport) Heartbeat(deviceName string, props models.ProtocolProperties) (time.Time, time.Duration, bool, error) {
	raw, ok := props["heartbeatTimeoutMs"]
	if !ok || fmt.Sprintf("%v", raw) == "" {
		return time.Time{}, 0, false, nil
	}
	ms, err := strconv.Atoi(fmt.Sprintf("%v", raw))
	if err != nil || ms <= 0 {
		return time.Time{}, 0, false, fmt.Errorf("invalid %q property %v: a positive number of ms", "heartbeatTimeoutMs", raw)
	}
	p, err := placeOf(props, nil)
	if err != nil {
		// the address beyond the node (index) may come from the profile - only bus and node matter here
		bus, okBus := pick("bus", props, nil)
		node, okNode := pick("nodeId", props, nil)
		if !okBus || !okNode {
			return time.Time{}, 0, false, err
		}
		n, perr := parseUint(node, 8)
		if perr != nil || n < 1 || n > 127 {
			return time.Time{}, 0, false, fmt.Errorf("nodeId must be 1-127, got %q", node)
		}
		p = place{bus: bus, node: uint8(n)}
	}
	f, at, seen, err := t.bus.LastFrame(p.bus, cobHeartbeat+uint32(p.node))
	if err == nil && seen && len(f.Data) > 0 && (f.Data[0] == StateBootup || f.Data[0] == StatePreOperational) {
		t.rebooted(deviceName, p, at)
	}
	if err == nil {
		if serr := t.watchSamples(deviceName, props, p); serr != nil {
			t.lc.Warnf("device %s: its node's sample numbers: %s", deviceName, serr.Error())
		}
	}
	return at, time.Duration(ms) * time.Millisecond, true, err
}

// rebooted - the node's heartbeat says boot-up (CiA 301: the first heartbeat
// after a reset) or pre-operational (the ones after it - the check may miss
// the boot-up frame itself): the NMT master starts it again, as it did the
// first time - once per such heartbeat, until it reports operational.
func (t *Transport) rebooted(device string, p place, at time.Time) {
	key := fmt.Sprintf("%s/%d", p.bus, p.node)
	t.mu.Lock()
	if !t.bootups[key].Before(at) {
		t.mu.Unlock()
		return
	}
	t.bootups[key] = at
	delete(t.started, key)
	t.mu.Unlock()
	t.lc.Infof("CANopen: node %d on %s is not operational (boot-up / pre-operational) - starting it", p.node, p.bus)
	t.start(device, p)
}
