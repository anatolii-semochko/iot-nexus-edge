package canopen

import (
	"context"
	"fmt"

	"github.com/edgexfoundry/go-mod-core-contracts/v4/models"

	"github.com/anatolii-semochko/iot-nexus-edge/apps/device-service/internal/transport"
)

// FieldValue is a CANopen field write to an emulated bus (transport/field.go):
// a node's object gets the bytes it would hold (little endian, its data type's
// size). The emulator's side - the node's Server.Field.
type FieldValue struct {
	Node  uint8  `json:"node"`
	Index uint16 `json:"index"`
	Sub   uint8  `json:"sub"`
	Data  []byte `json:"data"`
}

// SetBusSource gives the transport the bus records (their emulators); CANopen
// runs on the CAN transport's links, so its records are the "can" ones.
func (t *Transport) SetBusSource(buses transport.BusSource) { t.buses = buses }

// FieldWrite implements transport.FieldWriter: the value encoded by the
// object's data type and scale and sent to the bus's emulator.
func (t *Transport) FieldWrite(deviceName string, props models.ProtocolProperties, attrs map[string]any, value any) error {
	p, err := placeOf(props, attrs)
	if err != nil {
		return err
	}
	var bus transport.BusSettings
	ok := false
	if t.buses != nil {
		if l, isLoaded := t.buses.(transport.LoadedSource); isLoaded && !l.Loaded() {
			return transport.ErrBusesPending
		}
		bus, ok = t.buses.Bus("can", p.bus)
	}
	if !ok || bus.Emulator == "" {
		return fmt.Errorf("%s (%s): %w", deviceName, p.bus, transport.ErrNotEmulated)
	}
	v, err := fromResource(value)
	if err != nil {
		return err
	}
	b, err := encodeValue(p.dataType, (v-p.offset)/p.scale)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), transport.FieldCallTimeout)
	defer cancel()
	return transport.PostEmulator(ctx, bus.Emulator, "field", FieldValue{Node: p.node, Index: p.index, Sub: p.sub, Data: b})
}
