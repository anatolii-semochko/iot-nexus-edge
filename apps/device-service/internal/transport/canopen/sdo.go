// Package canopen implements the NexusEdge PhysicalTransport interface for
// CANopen (CiA 301) devices, as the client (the master): a device's value is
// an object of its object dictionary (index, subindex), read and written with
// expedited SDO transfers (up to 4 bytes) on the CAN transport's shared bus
// connection (a SocketCAN interface or the software bus - can.Transport);
// a node is started with an NMT command on first contact. Values a device
// sends in its PDOs are read with the CAN transport itself (canId = the PDO's
// COB-ID, byteOffset - its mapping).
package canopen

import (
	"encoding/binary"
	"fmt"
	"math"
)

// The COB-IDs of the predefined connection set (CiA 301).
const (
	cobNMT       = 0x000
	cobSDORx     = 0x600 // client -> server, + node id
	cobSDOTx     = 0x580 // server -> client, + node id
	cobHeartbeat = 0x700
)

// NMT commands.
const (
	nmtStart = 0x01
)

// The SDO command specifiers used here.
const (
	ccsDownloadInit = 1 // client: download (write) initiate
	ccsUploadInit   = 2 // client: upload (read) initiate
	scsUploadInit   = 2 // server: upload initiate answer
	scsDownloadInit = 3 // server: download initiate answer
	csAbort         = 4
)

// abortText is a server's SDO abort code in words (CiA 301's table, the codes
// a client meets most).
var abortText = map[uint32]string{
	0x05040000: "SDO protocol timed out",
	0x05040001: "command specifier not valid",
	0x06010000: "unsupported access to the object",
	0x06010001: "the object is write-only",
	0x06010002: "the object is read-only",
	0x06020000: "the object does not exist",
	0x06040041: "the object cannot be mapped to a PDO",
	0x06070010: "data type does not match (length)",
	0x06090011: "the subindex does not exist",
	0x06090030: "value range exceeded",
	0x06090031: "value too high",
	0x06090032: "value too low",
	0x08000000: "general error",
	0x08000020: "data cannot be transferred or stored",
	0x08000021: "data cannot be transferred - local control",
	0x08000022: "data cannot be transferred - the device's state",
}

// AbortError is a server's refusal of an SDO transfer.
type AbortError struct {
	Code uint32
}

func (e *AbortError) Error() string {
	if t, ok := abortText[e.Code]; ok {
		return fmt.Sprintf("SDO abort 0x%08X: %s", e.Code, t)
	}
	return fmt.Sprintf("SDO abort 0x%08X", e.Code)
}

// uploadRequest is the frame data asking for an object (expedited or not - the server decides).
func uploadRequest(index uint16, sub uint8) []byte {
	return []byte{ccsUploadInit << 5, byte(index), byte(index >> 8), sub, 0, 0, 0, 0}
}

// downloadRequest is the frame data writing up to 4 bytes expedited.
func downloadRequest(index uint16, sub uint8, data []byte) ([]byte, error) {
	if len(data) == 0 || len(data) > 4 {
		return nil, fmt.Errorf("an expedited SDO write takes 1-4 bytes, not %d", len(data))
	}
	n := 4 - len(data)
	out := []byte{byte(ccsDownloadInit<<5 | n<<2 | 0x03), byte(index), byte(index >> 8), sub, 0, 0, 0, 0}
	copy(out[4:], data)
	return out, nil
}

// parseAnswer checks a server's answer to a request on (index, sub): an abort -
// *AbortError; an upload's data - its bytes (expedited only).
func parseAnswer(data []byte, index uint16, sub uint8, upload bool) ([]byte, error) {
	if len(data) < 8 {
		return nil, fmt.Errorf("short SDO answer (%d bytes)", len(data))
	}
	if gotIdx, gotSub := binary.LittleEndian.Uint16(data[1:3]), data[3]; gotIdx != index || gotSub != sub {
		return nil, fmt.Errorf("SDO answer for 0x%04X:%02X, asked 0x%04X:%02X", gotIdx, gotSub, index, sub)
	}
	cs := data[0] >> 5
	if cs == csAbort {
		return nil, &AbortError{Code: binary.LittleEndian.Uint32(data[4:8])}
	}
	if !upload {
		if cs != scsDownloadInit {
			return nil, fmt.Errorf("unexpected SDO answer 0x%02X to a write", data[0])
		}
		return nil, nil
	}
	if cs != scsUploadInit {
		return nil, fmt.Errorf("unexpected SDO answer 0x%02X to a read", data[0])
	}
	if data[0]&0x02 == 0 {
		return nil, fmt.Errorf("the object needs a segmented transfer (more than 4 bytes) - sdoRead")
	}
	size := 4
	if data[0]&0x01 != 0 {
		size = 4 - int((data[0]>>2)&0x03)
	}
	return append([]byte(nil), data[4:4+size]...), nil
}

// dataTypes: name -> size in bytes (the CiA 301 basic types used for values).
var dataTypes = map[string]int{
	"bool": 1, "int8": 1, "uint8": 1, "int16": 2, "uint16": 2, "int32": 4, "uint32": 4, "real32": 4,
	// VISIBLE_STRING - its own length (segmented SDO beyond 4 bytes - segmented.go); not in a PDO here
	"string": 0,
}

// decodeValue is an object's bytes as a number (bool: 0 / 1).
func decodeValue(dataType string, b []byte) (float64, error) {
	if size := dataTypes[dataType]; len(b) < size {
		return 0, fmt.Errorf("%s needs %d bytes, the device sent %d", dataType, size, len(b))
	}
	switch dataType {
	case "bool", "uint8":
		return float64(b[0]), nil
	case "int8":
		return float64(int8(b[0])), nil
	case "int16":
		return float64(int16(binary.LittleEndian.Uint16(b))), nil
	case "uint16":
		return float64(binary.LittleEndian.Uint16(b)), nil
	case "int32":
		return float64(int32(binary.LittleEndian.Uint32(b))), nil
	case "uint32":
		return float64(binary.LittleEndian.Uint32(b)), nil
	case "real32":
		return float64(math.Float32frombits(binary.LittleEndian.Uint32(b))), nil
	}
	return 0, fmt.Errorf("unknown data type %q", dataType)
}

// encodeValue is a number as an object's bytes (rounded for an integer type, clamped to its range).
func encodeValue(dataType string, v float64) ([]byte, error) {
	clamp := func(lo, hi float64) float64 { return math.Max(lo, math.Min(hi, math.Round(v))) }
	switch dataType {
	case "bool":
		if v != 0 {
			return []byte{1}, nil
		}
		return []byte{0}, nil
	case "uint8":
		return []byte{byte(clamp(0, math.MaxUint8))}, nil
	case "int8":
		return []byte{byte(int8(clamp(math.MinInt8, math.MaxInt8)))}, nil
	case "int16":
		return binary.LittleEndian.AppendUint16(nil, uint16(int16(clamp(math.MinInt16, math.MaxInt16)))), nil
	case "uint16":
		return binary.LittleEndian.AppendUint16(nil, uint16(clamp(0, math.MaxUint16))), nil
	case "int32":
		return binary.LittleEndian.AppendUint32(nil, uint32(int32(clamp(math.MinInt32, math.MaxInt32)))), nil
	case "uint32":
		return binary.LittleEndian.AppendUint32(nil, uint32(clamp(0, math.MaxUint32))), nil
	case "real32":
		return binary.LittleEndian.AppendUint32(nil, math.Float32bits(float32(v))), nil
	}
	return nil, fmt.Errorf("unknown data type %q", dataType)
}
