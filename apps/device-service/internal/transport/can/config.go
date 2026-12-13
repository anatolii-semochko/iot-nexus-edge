package can

import (
	"fmt"
	"strconv"

	"github.com/edgexfoundry/go-mod-core-contracts/v4/models"
)

// deviceConfig is one device's CAN-specific transport properties -
// `protocols.transport` for a device whose `transport.type` is "can".
type deviceConfig struct {
	// Bus is the SocketCAN interface name (e.g. "can0").
	Bus string
	// CanID / ByteOffset, when set, place the device's resource in the
	// frame instead of the profile's attributes - so one shared one-value
	// profile (NexusEdge-LightPowerTarget...) serves many devices on
	// different arbitration IDs (a light node's eight channels). Meant for
	// one-resource profiles: it applies to every resource of the device.
	CanID      *uint32
	ByteOffset *int
	// Prefix selects the device's frame among those of its ID (see
	// mapping.go) - a status frame per channel, the channel in byte 0.
	Prefix []byte
}

func configFrom(props models.ProtocolProperties) (deviceConfig, error) {
	bus, ok := props["bus"]
	if !ok {
		return deviceConfig{}, fmt.Errorf("CAN transport is missing required %q property", "bus")
	}
	cfg := deviceConfig{Bus: fmt.Sprintf("%v", bus)}
	if raw, ok := props["canId"]; ok {
		id, err := parseCANID(fmt.Sprintf("%v", raw))
		if err != nil {
			return deviceConfig{}, err
		}
		cfg.CanID = &id
	}
	if raw, ok := props["byteOffset"]; ok {
		off, err := strconv.Atoi(fmt.Sprintf("%v", raw))
		if err != nil {
			return deviceConfig{}, fmt.Errorf("invalid %q property: %w", "byteOffset", err)
		}
		cfg.ByteOffset = &off
	}
	if raw, ok := props["prefix"]; ok {
		p, err := parsePrefix(fmt.Sprintf("%v", raw))
		if err != nil {
			return deviceConfig{}, err
		}
		cfg.Prefix = p
	}
	return cfg, nil
}

// mappingOf resolves a resource's CAN location: the profile's attributes,
// overridden by the device's own canId / byteOffset where it sets them.
func (c deviceConfig) mappingOf(attrs map[string]any, valueType string) (resourceMapping, error) {
	if c.CanID != nil {
		merged := make(map[string]any, len(attrs)+1)
		for k, v := range attrs {
			merged[k] = v
		}
		merged["canId"] = fmt.Sprintf("0x%X", *c.CanID)
		attrs = merged
	}
	m, err := mappingFor(attrs, valueType)
	if err != nil {
		return m, err
	}
	if c.ByteOffset != nil {
		m.ByteOffset = *c.ByteOffset
	}
	if c.Prefix != nil {
		m.Prefix = c.Prefix
	}
	return m, nil
}
