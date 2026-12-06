package can

import (
	"fmt"
	"strconv"
	"strings"
)

// resourceMapping is where in a CAN frame a single device resource lives.
// It is declared per-resource in the device profile's `attributes:` block,
// e.g.:
//
//	deviceResources:
//	  - name: Temperature
//	    properties:
//	      valueType: Float32
//	      readWrite: R
//	    attributes:
//	      canId: "0x100"
//	      byteOffset: 0
//
// Several resources may share an ID at different offsets; bit-packed
// multi-signal frames are not supported (see codec.go). A node that
// multiplexes one ID (a status frame per channel, the channel in byte 0)
// is read with a `prefix` - the leading data bytes that select the frame
// ("0x03", "0x03 0x00"); a write puts them in front.
type resourceMapping struct {
	ArbitrationID uint32
	ByteOffset    int
	Length        int
	Prefix        []byte
}

// mappingFor resolves a resource's CAN location from its profile
// attributes and value type. length is derived from valueType unless
// overridden by an explicit "length" attribute.
func mappingFor(attrs map[string]any, valueType string) (resourceMapping, error) {
	rawID, ok := attrs["canId"]
	if !ok {
		return resourceMapping{}, fmt.Errorf("resource is missing required %q attribute", "canId")
	}
	id, err := parseCANID(fmt.Sprintf("%v", rawID))
	if err != nil {
		return resourceMapping{}, err
	}

	offset := 0
	if rawOffset, ok := attrs["byteOffset"]; ok {
		offset, err = strconv.Atoi(fmt.Sprintf("%v", rawOffset))
		if err != nil {
			return resourceMapping{}, fmt.Errorf("invalid %q attribute: %w", "byteOffset", err)
		}
	}

	length, err := byteLengthFor(valueType)
	if err != nil {
		return resourceMapping{}, err
	}
	if rawLength, ok := attrs["length"]; ok {
		length, err = strconv.Atoi(fmt.Sprintf("%v", rawLength))
		if err != nil {
			return resourceMapping{}, fmt.Errorf("invalid %q attribute: %w", "length", err)
		}
	}

	var prefix []byte
	if rawPrefix, ok := attrs["prefix"]; ok {
		prefix, err = parsePrefix(fmt.Sprintf("%v", rawPrefix))
		if err != nil {
			return resourceMapping{}, err
		}
	}

	return resourceMapping{ArbitrationID: id, ByteOffset: offset, Length: length, Prefix: prefix}, nil
}

// parsePrefix reads a frame selector: up to MaxPrefixLen bytes, hex or
// decimal, separated by spaces or commas ("0x03 0x00", "3,0").
func parsePrefix(s string) ([]byte, error) {
	fields := strings.FieldsFunc(s, func(r rune) bool { return r == ' ' || r == ',' })
	if len(fields) > MaxPrefixLen {
		return nil, fmt.Errorf("invalid %q %q: at most %d bytes", "prefix", s, MaxPrefixLen)
	}
	out := make([]byte, 0, len(fields))
	for _, f := range fields {
		v, err := strconv.ParseUint(f, 0, 8)
		if err != nil {
			return nil, fmt.Errorf("invalid %q %q: %w", "prefix", s, err)
		}
		out = append(out, byte(v))
	}
	return out, nil
}

// prefixText is a prefix for error messages ("" for none).
func prefixText(p []byte) string {
	if len(p) == 0 {
		return ""
	}
	return fmt.Sprintf(" (prefix % X)", p)
}

// parseCANID accepts both hex ("0x100") and decimal ("256") arbitration IDs.
func parseCANID(s string) (uint32, error) {
	id, err := strconv.ParseUint(s, 0, 32)
	if err != nil {
		return 0, fmt.Errorf("invalid CAN arbitration ID %q: %w", s, err)
	}
	return uint32(id), nil
}
