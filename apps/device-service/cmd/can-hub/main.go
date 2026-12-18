// can-hub - the software CAN bus of a demo stack (internal/canhub): the
// device-service's transports and the interface-service reach it as a bus
// named "tcp://<host>:<port>" instead of a SocketCAN interface. Env
// CAN_HUB_LISTEN (the address), CAN_HUB_MAX_CLIENTS.
package main

import (
	"log/slog"
	"net"
	"os"
	"strconv"

	"github.com/anatolii-semochko/iot-nexus-edge/apps/device-service/internal/canhub"
)

func main() {
	log := slog.New(slog.NewTextHandler(os.Stdout, nil))
	listen := os.Getenv("CAN_HUB_LISTEN")
	if listen == "" {
		log.Error("CAN_HUB_LISTEN is required (e.g. :7000)")
		os.Exit(1)
	}
	max := 16
	if raw := os.Getenv("CAN_HUB_MAX_CLIENTS"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n <= 0 {
			log.Error("CAN_HUB_MAX_CLIENTS must be a positive integer", "got", raw)
			os.Exit(1)
		}
		max = n
	}
	l, err := net.Listen("tcp", listen)
	if err != nil {
		log.Error("listen", "err", err)
		os.Exit(1)
	}
	log.Info("CAN hub listening", "listen", listen, "maxClients", max)
	if err := canhub.New(log, max).Serve(l); err != nil {
		log.Error("serve", "err", err)
		os.Exit(1)
	}
}
