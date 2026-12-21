package canopen

import (
	"encoding/binary"
	"fmt"
	"strings"
)

// Segmented SDO (CiA 301): an object longer than 4 bytes - a VISIBLE_STRING
// (dataType "string": a display's text) - goes in 7-byte segments after an
// initiate that states its size; each segment carries a toggle bit the other
// side echoes, the last one says so (c). The client's side here, the server's
// in server.go (the device emulator) and in the firmware library
// (devices/firmware-lib/canopen-node).

// More SDO command specifiers.
const (
	ccsDownloadSegment = 0 // client: a download segment
	ccsUploadSegment   = 3 // client: asks the next upload segment
	scsUploadSegment   = 0 // server: an upload segment
	scsDownloadSegment = 1 // server: a download segment's confirmation
	// MaxSegmentedSize bounds one segmented transfer here (a display's lines, a name).
	MaxSegmentedSize = 256
)

// segmentedDownloadInit is the initiate of a segmented write: size indicated, not expedited.
func segmentedDownloadInit(index uint16, sub uint8, size int) []byte {
	out := []byte{ccsDownloadInit<<5 | 0x01, byte(index), byte(index >> 8), sub, 0, 0, 0, 0}
	binary.LittleEndian.PutUint32(out[4:], uint32(size))
	return out
}

// downloadSegment is one segment of a write: up to 7 bytes, the toggle, the last's mark.
func downloadSegment(chunk []byte, toggle, last bool) []byte {
	b := byte(ccsDownloadSegment<<5) | byte(7-len(chunk))<<1
	if toggle {
		b |= 0x10
	}
	if last {
		b |= 0x01
	}
	out := make([]byte, 8)
	out[0] = b
	copy(out[1:], chunk)
	return out
}

// uploadSegmentRequest asks the server for the next segment.
func uploadSegmentRequest(toggle bool) []byte {
	b := byte(ccsUploadSegment << 5)
	if toggle {
		b |= 0x10
	}
	return []byte{b, 0, 0, 0, 0, 0, 0, 0}
}

// abortOf is a frame's abort, if it is one.
func abortOf(data []byte) error {
	if len(data) == 8 && data[0]>>5 == csAbort {
		return &AbortError{Code: binary.LittleEndian.Uint32(data[4:8])}
	}
	return nil
}

// sdoWrite writes an object: expedited 1-4 bytes, segmented beyond (and an empty text).
func (t *Transport) sdoWrite(device string, p place, data []byte) error {
	if len(data) >= 1 && len(data) <= 4 && p.dataType != "string" {
		req, err := downloadRequest(p.index, p.sub, data)
		if err != nil {
			return err
		}
		_, err = t.exchange(device, p, req, false)
		return err
	}
	if len(data) > MaxSegmentedSize {
		return fmt.Errorf("%d bytes - a segmented write here takes up to %d", len(data), MaxSegmentedSize)
	}
	if _, err := t.exchange(device, p, segmentedDownloadInit(p.index, p.sub, len(data)), false); err != nil {
		return err
	}
	toggle := false
	for off := 0; ; off += 7 {
		end := min(off+7, len(data))
		ans, err := t.rawExchange(device, p, downloadSegment(data[off:end], toggle, end == len(data)))
		if err != nil {
			return err
		}
		if err := abortOf(ans); err != nil {
			return err
		}
		if ans[0]>>5 != scsDownloadSegment || (ans[0]&0x10 != 0) != toggle {
			return fmt.Errorf("unexpected SDO segment answer 0x%02X", ans[0])
		}
		if end == len(data) {
			return nil
		}
		toggle = !toggle
	}
}

// sdoRead reads an object: the server answers expedited (up to 4 bytes) or
// starts a segmented upload, whose segments are asked for one by one.
func (t *Transport) sdoRead(device string, p place) ([]byte, error) {
	t.start(device, p)
	ans, err := t.rawExchange(device, p, uploadRequest(p.index, p.sub))
	if err != nil {
		return nil, err
	}
	if len(ans) < 8 || ans[0]>>5 != scsUploadInit || ans[0]&0x02 != 0 {
		return parseAnswer(ans, p.index, p.sub, true) // expedited, an abort or a stray answer
	}
	size := MaxSegmentedSize
	if ans[0]&0x01 != 0 {
		size = int(binary.LittleEndian.Uint32(ans[4:8]))
	}
	if size > MaxSegmentedSize {
		return nil, fmt.Errorf("the object has %d bytes - a segmented read here takes up to %d", size, MaxSegmentedSize)
	}
	var out []byte
	toggle := false
	for {
		seg, err := t.rawExchange(device, p, uploadSegmentRequest(toggle))
		if err != nil {
			return nil, err
		}
		if err := abortOf(seg); err != nil {
			return nil, err
		}
		if len(seg) < 8 || seg[0]>>5 != scsUploadSegment || (seg[0]&0x10 != 0) != toggle {
			return nil, fmt.Errorf("unexpected SDO upload segment 0x%02X", seg[0])
		}
		n := 7 - int((seg[0]>>1)&0x07)
		out = append(out, seg[1:1+n]...)
		if seg[0]&0x01 != 0 || len(out) >= MaxSegmentedSize {
			break
		}
		toggle = !toggle
	}
	if len(out) > size {
		out = out[:size]
	}
	return out, nil
}

// visibleString is a VISIBLE_STRING's text: up to its first NUL (a fixed-size
// object padded with zeros).
func visibleString(b []byte) string {
	if i := strings.IndexByte(string(b), 0); i >= 0 {
		return string(b[:i])
	}
	return string(b)
}
