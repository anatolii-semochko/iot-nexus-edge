//go:build linux

package canbus

import (
	"fmt"
	"net"

	"golang.org/x/sys/unix"
)

type socket struct{ fd int }

func openSocket(name string) (Link, error) {
	iface, err := net.InterfaceByName(name)
	if err != nil {
		return nil, fmt.Errorf("lookup CAN interface %q: %w", name, err)
	}
	fd, err := unix.Socket(unix.AF_CAN, unix.SOCK_RAW, unix.CAN_RAW)
	if err != nil {
		return nil, fmt.Errorf("open CAN raw socket: %w", err)
	}
	if err := unix.Bind(fd, &unix.SockaddrCAN{Ifindex: iface.Index}); err != nil {
		_ = unix.Close(fd)
		return nil, fmt.Errorf("bind CAN socket to %q: %w", name, err)
	}
	return &socket{fd: fd}, nil
}

func (s *socket) Send(f Frame) error {
	buf, err := Encode(f)
	if err != nil {
		return err
	}
	_, err = unix.Write(s.fd, buf)
	return err
}

func (s *socket) Receive() (Frame, error) {
	buf := make([]byte, FrameSize)
	n, err := unix.Read(s.fd, buf)
	if err != nil {
		return Frame{}, err
	}
	return Decode(buf[:n])
}

func (s *socket) Close() error { return unix.Close(s.fd) }
