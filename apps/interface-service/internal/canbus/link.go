// Package canbus is the interface-service's connection to a CAN bus: a
// SocketCAN interface ("can0") or the software bus of a demo stack
// ("tcp://can-hub:7000" - the device-service's cmd/can-hub). A frame on the
// wire is SocketCAN's can_frame (16 bytes) both ways. Classic CAN, 11-bit ids.
package canbus

import (
	"bufio"
	"fmt"
	"io"
	"net"
	"strings"
	"sync"
	"time"
)

// FrameSize is one frame on the wire.
const FrameSize = 16

// Frame is a classic CAN data frame.
type Frame struct {
	ID   uint32
	Data []byte
}

// Link is one open connection to a bus.
type Link interface {
	Send(f Frame) error
	Receive() (Frame, error)
	Close() error
}

// Open opens a bus by its name.
func Open(name string, timeout time.Duration) (Link, error) {
	if strings.HasPrefix(name, "tcp://") {
		c, err := net.DialTimeout("tcp", strings.TrimPrefix(name, "tcp://"), timeout)
		if err != nil {
			return nil, fmt.Errorf("connect to the CAN hub %s: %w", name, err)
		}
		return &hub{conn: c, r: bufio.NewReader(c)}, nil
	}
	return openSocket(name)
}

// Encode is a frame's wire form.
func Encode(f Frame) ([]byte, error) {
	if len(f.Data) > 8 {
		return nil, fmt.Errorf("CAN frame data too long: %d bytes", len(f.Data))
	}
	buf := make([]byte, FrameSize)
	buf[0], buf[1], buf[2], buf[3] = byte(f.ID), byte(f.ID>>8), byte(f.ID>>16), byte(f.ID>>24)
	buf[4] = byte(len(f.Data))
	copy(buf[8:], f.Data)
	return buf, nil
}

// Decode reads a frame's wire form.
func Decode(buf []byte) (Frame, error) {
	if len(buf) != FrameSize || buf[4] > 8 {
		return Frame{}, fmt.Errorf("invalid CAN frame")
	}
	id := uint32(buf[0]) | uint32(buf[1])<<8 | uint32(buf[2])<<16 | uint32(buf[3])<<24
	return Frame{ID: id, Data: append([]byte(nil), buf[8:8+buf[4]]...)}, nil
}

type hub struct {
	conn net.Conn
	r    *bufio.Reader
	wmu  sync.Mutex
}

func (h *hub) Send(f Frame) error {
	buf, err := Encode(f)
	if err != nil {
		return err
	}
	h.wmu.Lock()
	defer h.wmu.Unlock()
	_, err = h.conn.Write(buf)
	return err
}

func (h *hub) Receive() (Frame, error) {
	buf := make([]byte, FrameSize)
	if _, err := io.ReadFull(h.r, buf); err != nil {
		return Frame{}, err
	}
	return Decode(buf)
}

func (h *hub) Close() error { return h.conn.Close() }
