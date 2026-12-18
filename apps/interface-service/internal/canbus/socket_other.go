//go:build !linux

package canbus

import "fmt"

func openSocket(name string) (Link, error) {
	return nil, fmt.Errorf("SocketCAN is only supported on Linux, cannot open %q", name)
}
