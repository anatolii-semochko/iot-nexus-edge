// Package modbus implements the NexusEdge PhysicalTransport interface (see
// internal/transport) for Modbus TCP and Modbus RTU (RS-485), as a client:
// NexusEdge polls the devices (meters, inverters, controllers). A device's
// link is in its transport properties (config.go), each resource's place in
// the register map in its profile attributes (mapping.go).
package modbus

import (
	"fmt"
	"math"
	"sort"
	"sync"
	"time"

	"github.com/edgexfoundry/go-mod-core-contracts/v4/clients/logger"
	"github.com/edgexfoundry/go-mod-core-contracts/v4/models"
	mb "github.com/simonvetter/modbus"

	"github.com/anatolii-semochko/iot-nexus-edge/apps/device-service/internal/transport"

	sdkModels "github.com/edgexfoundry/device-sdk-go/v4/pkg/models"
)

// Transport is the Modbus implementation of transport.PhysicalTransport.
type Transport struct {
	lc  logger.LoggingClient
	svc serviceConfig

	mu        sync.Mutex
	endpoints map[string]*endpoint // endpointKey -> shared link
	log       *transport.FrameLog  // the live frame monitor's log (nil - none)
}

// SetFrameLog implements transport.FrameLogger; called once, before any link opens.
func (t *Transport) SetFrameLog(log *transport.FrameLog) {
	t.mu.Lock()
	t.log = log
	t.mu.Unlock()
}

// readOp / writeOp name a request for the frame monitor: the function code and
// the table ("03 holding 19026 x2").
func readOp(m resourceMapping, count int) string {
	fn := map[string]string{tableCoil: "01", tableDiscrete: "02", tableHolding: "03", tableInput: "04"}[m.Table]
	return fmt.Sprintf("%s %s %d x%d", fn, m.Table, m.Register, count)
}

func writeOp(m resourceMapping, count int) string {
	fn := "06"
	switch {
	case m.Table == tableCoil:
		fn = "05"
	case count > 1:
		fn = "16"
	}
	return fmt.Sprintf("%s %s %d x%d", fn, m.Table, m.Register, count)
}

// New creates a Modbus Transport; links are opened lazily, on a device's
// first request.
func New(lc logger.LoggingClient) (*Transport, error) {
	svc, err := serviceConfigFromEnv()
	if err != nil {
		return nil, err
	}
	return &Transport{lc: lc, svc: svc, endpoints: make(map[string]*endpoint)}, nil
}

// Name implements transport.PhysicalTransport.
func (t *Transport) Name() string {
	return "modbus"
}

// Read implements transport.PhysicalTransport.
func (t *Transport) Read(deviceName string, props models.ProtocolProperties, reqs []sdkModels.CommandRequest) ([]*sdkModels.CommandValue, error) {
	cfg, err := configFrom(props)
	if err != nil {
		return nil, err
	}
	ep := t.endpointFor(cfg)

	results := make([]*sdkModels.CommandValue, 0, len(reqs))
	for _, req := range reqs {
		m, err := cfg.mappingOf(req.Attributes)
		if err != nil {
			return nil, fmt.Errorf("resource %s: %w", req.DeviceResourceName, err)
		}

		var value float64
		count := 1
		if !m.isBit() {
			count, _ = registerCount(m.RawType)
		}
		ex := &exchange{Op: readOp(m, count)}
		if m.ScaleFactor != nil {
			ex.Op += fmt.Sprintf(" + sf %d", *m.ScaleFactor)
		}
		err = ep.do(deviceName, cfg.UnitID, ex, func(c *mb.ModbusClient) error {
			switch m.Table {
			case tableCoil, tableDiscrete:
				var bit bool
				var rerr error
				if m.Table == tableCoil {
					bit, rerr = c.ReadCoil(m.Register)
				} else {
					bit, rerr = c.ReadDiscreteInput(m.Register)
				}
				if bit {
					value = 1
				}
				if rerr == nil {
					ex.Data = fmt.Sprintf("%d", int(value))
				}
				return rerr
			default:
				regType := mb.HOLDING_REGISTER
				if m.Table == tableInput {
					regType = mb.INPUT_REGISTER
				}
				regs, rerr := c.ReadRegisters(m.Register, uint16(count), regType)
				if rerr != nil {
					return rerr
				}
				ex.Data = transport.HexWords(regs)
				raw := decodeRaw(m, regs)
				if m.ScaleFactor != nil {
					sf, rerr := c.ReadRegister(*m.ScaleFactor, regType)
					if rerr != nil {
						return rerr
					}
					raw *= math.Pow10(int(int16(sf)))
				}
				value = raw*m.Scale + m.Offset
				return nil
			}
		})
		if err != nil {
			return nil, fmt.Errorf("resource %s: %s %s %d: %w", req.DeviceResourceName, ep.key, m.Table, m.Register, err)
		}

		v, err := toResource(req.Type, value)
		if err != nil {
			return nil, fmt.Errorf("resource %s: %w", req.DeviceResourceName, err)
		}
		cv, err := sdkModels.NewCommandValueWithOrigin(req.DeviceResourceName, req.Type, v, time.Now().UnixNano())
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
	ep := t.endpointFor(cfg)

	for i, req := range reqs {
		m, err := cfg.mappingOf(req.Attributes)
		if err != nil {
			return fmt.Errorf("resource %s: %w", req.DeviceResourceName, err)
		}
		if m.ScaleFactor != nil {
			return fmt.Errorf("resource %s: writing a SunSpec value with a scale factor is not supported", req.DeviceResourceName)
		}
		if !m.writable() {
			return fmt.Errorf("resource %s: the %s table is read-only", req.DeviceResourceName, m.Table)
		}
		value, err := fromResource(params[i].Value)
		if err != nil {
			return fmt.Errorf("resource %s: %w", req.DeviceResourceName, err)
		}

		if m.Table == tableCoil {
			bit := value != 0
			ex := &exchange{Op: writeOp(m, 1)}
			err = ep.do(deviceName, cfg.UnitID, ex, func(c *mb.ModbusClient) error {
				ex.Data = "0"
				if bit {
					ex.Data = "1"
				}
				return c.WriteCoil(m.Register, bit)
			})
		} else {
			regs, eerr := encodeRaw(m, (value-m.Offset)/m.Scale)
			if eerr != nil {
				return fmt.Errorf("resource %s: %w", req.DeviceResourceName, eerr)
			}
			data := transport.HexWords(regs)
			ex := &exchange{Op: writeOp(m, len(regs))}
			// one register - function 0x06 (every device has it), more - 0x10;
			// the data is set inside the request - a retry's record carries it too
			if len(regs) == 1 {
				err = ep.do(deviceName, cfg.UnitID, ex, func(c *mb.ModbusClient) error { ex.Data = data; return c.WriteRegister(m.Register, regs[0]) })
			} else {
				err = ep.do(deviceName, cfg.UnitID, ex, func(c *mb.ModbusClient) error { ex.Data = data; return c.WriteRegisters(m.Register, regs) })
			}
		}
		if err != nil {
			return fmt.Errorf("resource %s: %s %s %d: %w", req.DeviceResourceName, ep.key, m.Table, m.Register, err)
		}
	}
	return nil
}

// Close implements transport.PhysicalTransport.
func (t *Transport) Close() error {
	t.mu.Lock()
	defer t.mu.Unlock()
	for key, ep := range t.endpoints {
		if err := ep.close(); err != nil {
			t.lc.Errorf("closing Modbus link %s: %s", key, err.Error())
		}
	}
	return nil
}

// Links implements transport.StatsReporter: every link opened so far, by link.
func (t *Transport) Links() []transport.LinkStats {
	t.mu.Lock()
	eps := make([]*endpoint, 0, len(t.endpoints))
	for _, ep := range t.endpoints {
		eps = append(eps, ep)
	}
	t.mu.Unlock()

	out := make([]transport.LinkStats, 0, len(eps))
	for _, ep := range eps {
		out = append(out, ep.snapshot())
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Link < out[j].Link })
	return out
}

func (t *Transport) endpointFor(cfg deviceConfig) *endpoint {
	key := cfg.endpointKey()
	t.mu.Lock()
	defer t.mu.Unlock()
	ep, ok := t.endpoints[key]
	if !ok {
		ep = newEndpoint(key, cfg, t.svc, t.log)
		t.endpoints[key] = ep
	}
	return ep
}
