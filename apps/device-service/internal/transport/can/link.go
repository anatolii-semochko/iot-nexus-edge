package can

import (
	"bufio"
	"fmt"
	"io"
	"net"
	"strings"
	"sync"
	"time"
)

// Link is one open connection to a CAN bus: a SocketCAN interface, or the
// software bus of a demo stack (a CAN hub over TCP - cmd/can-hub).
type Link interface {
	Send(f Frame) error
	Receive() (Frame, error)
	Close() error
	// gone tells a connection that no longer reaches its bus (a SocketCAN
	// interface re-created under the same name); a TCP hub's dead reader is
	// seen by the bus connection itself
	gone(name string) bool
}

// OpenLink opens a bus by its name ("can0", "tcp://can-hub:7000") for a
// program of its own (a simulated CANopen node).
func OpenLink(name string) (Link, error) { return openLink(name) }

// hubPrefix names a software bus: "tcp://can-hub:7000" instead of "can0".
const hubPrefix = "tcp://"

// IsHub tells a software bus's name from a SocketCAN interface's.
func IsHub(name string) bool { return strings.HasPrefix(name, hubPrefix) }

// openLink opens a SocketCAN interface or a software bus by its name.
func openLink(name string) (Link, error) {
	if IsHub(name) {
		return dialHub(strings.TrimPrefix(name, hubPrefix))
	}
	c, err := Open(name)
	if err != nil {
		return nil, err
	}
	return socketLink{c}, nil
}

type socketLink struct{ *Conn }

func (s socketLink) gone(name string) bool {
	iface, err := net.InterfaceByName(name)
	return err != nil || iface.Index != s.Ifindex()
}

// hubLink is a connection to the CAN hub: every frame is the 16 bytes of a
// SocketCAN can_frame (frame.go), both ways; the hub hands each frame to
// every other connection - as a bus does, the sender doesn't get its own.
type hubLink struct {
	conn net.Conn
	r    *bufio.Reader
	wmu  sync.Mutex
}

// HubDialTimeout bounds connecting to the hub.
var HubDialTimeout = 5 * time.Second

func dialHub(addr string) (*hubLink, error) {
	c, err := net.DialTimeout("tcp", addr, HubDialTimeout)
	if err != nil {
		return nil, fmt.Errorf("connect to the CAN hub %s: %w", addr, err)
	}
	return &hubLink{conn: c, r: bufio.NewReader(c)}, nil
}

func (h *hubLink) Send(f Frame) error {
	buf, err := encode(f)
	if err != nil {
		return err
	}
	h.wmu.Lock()
	defer h.wmu.Unlock()
	if _, err := h.conn.Write(buf); err != nil {
		return fmt.Errorf("write to the CAN hub: %w", err)
	}
	return nil
}

func (h *hubLink) Receive() (Frame, error) {
	buf := make([]byte, FrameSize)
	if _, err := io.ReadFull(h.r, buf); err != nil {
		return Frame{}, fmt.Errorf("read from the CAN hub: %w", err)
	}
	return decode(buf)
}

func (h *hubLink) Close() error { return h.conn.Close() }

func (h *hubLink) gone(string) bool { return false }

// EncodeFrame / DecodeFrame are the wire form of a frame (SocketCAN's
// can_frame) - for the CAN hub and its tests.
func EncodeFrame(f Frame) ([]byte, error) { return encode(f) }

// DecodeFrame reads the wire form of a frame.
func DecodeFrame(b []byte) (Frame, error) { return decode(b) }
