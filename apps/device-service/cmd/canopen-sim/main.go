// canopen-sim - simulated CANopen nodes (internal/transport/canopen Server) on a
// CAN bus: the demo's "plant behind the bus" for the CANopen transport, as
// modbus-sim is for Modbus. Each node: an object dictionary over expedited SDO
// (an object a client writes is created - the plant's simulation fills the
// values over the bus), NMT, its heartbeat. Env CANOPEN_SIM_BUS (a bus name -
// "tcp://can-hub:7000" or "can0"), CANOPEN_SIM_NODES (node ids, "5,6"),
// CANOPEN_SIM_HEARTBEAT_MS, CANOPEN_SIM_VENDOR_ID, CANOPEN_SIM_NMT_MASTER (true - it is
// also the bus's NMT master, as a PLC is: "start all" on joining, and "start" to every
// node that boots up later). A lost bus is rejoined.
package main

import (
	"log/slog"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/anatolii-semochko/iot-nexus-edge/apps/device-service/internal/transport/can"
	"github.com/anatolii-semochko/iot-nexus-edge/apps/device-service/internal/transport/canopen"
)

func main() {
	log := slog.New(slog.NewTextHandler(os.Stdout, nil))
	bus := os.Getenv("CANOPEN_SIM_BUS")
	if bus == "" {
		log.Error("CANOPEN_SIM_BUS is required (tcp://can-hub:7000 or can0)")
		os.Exit(1)
	}
	var nodes []uint8
	for _, s := range strings.Split(os.Getenv("CANOPEN_SIM_NODES"), ",") {
		if s = strings.TrimSpace(s); s == "" {
			continue
		}
		n, err := strconv.Atoi(s)
		if err != nil || n < 1 || n > 127 {
			log.Error("CANOPEN_SIM_NODES: node ids 1-127", "got", s)
			os.Exit(1)
		}
		nodes = append(nodes, uint8(n))
	}
	if len(nodes) == 0 {
		log.Error("CANOPEN_SIM_NODES is required (e.g. 5,6)")
		os.Exit(1)
	}
	hb := envInt(log, "CANOPEN_SIM_HEARTBEAT_MS", 1000)
	vendor := uint32(envInt(log, "CANOPEN_SIM_VENDOR_ID", 0))
	if os.Getenv("CANOPEN_SIM_NMT_MASTER") == "true" {
		go nmtMaster(log, bus)
	}

	// each node on its own connection to the bus (its own node, as on a real bus);
	// the objects survive a rejoin
	for _, n := range nodes {
		go func(n uint8) {
			var objects *canopen.Server
			for {
				link, err := can.OpenLink(bus)
				if err != nil {
					log.Warn("joining the bus", "node", n, "err", err)
					time.Sleep(3 * time.Second)
					continue
				}
				srv := canopen.NewServer(link, n, time.Duration(hb)*time.Millisecond, vendor, uint32(n))
				if objects != nil {
					srv.CopyFrom(objects)
				}
				objects = srv
				log.Info("CANopen node on the bus", "node", n, "bus", bus)
				err = srv.Run()
				_ = link.Close()
				log.Warn("the bus lost - rejoining", "node", n, "err", err)
				time.Sleep(time.Second)
			}
		}(n)
	}
	select {}
}

func envInt(log *slog.Logger, key string, fallback int) int {
	raw := os.Getenv(key)
	if raw == "" {
		return fallback
	}
	n, err := strconv.Atoi(raw)
	if err != nil || n < 0 {
		log.Error(key+" must be a non-negative integer", "got", raw)
		os.Exit(1)
	}
	return n
}

// nmtMaster is the bus's NMT master: "start all nodes" on joining, then "start"
// to each node whose boot-up message it sees (0x700 + id, 0x00).
func nmtMaster(log *slog.Logger, bus string) {
	for {
		link, err := can.OpenLink(bus)
		if err != nil {
			time.Sleep(3 * time.Second)
			continue
		}
		log.Info("NMT master on the bus", "bus", bus)
		_ = link.Send(can.Frame{ID: 0x000, Data: []byte{0x01, 0x00}})
		for {
			f, err := link.Receive()
			if err != nil {
				break
			}
			if f.ID > 0x700 && f.ID <= 0x77F && len(f.Data) == 1 && f.Data[0] == 0x00 {
				node := byte(f.ID - 0x700)
				log.Info("a node booted - starting it", "node", node)
				_ = link.Send(can.Frame{ID: 0x000, Data: []byte{0x01, node}})
			}
		}
		_ = link.Close()
		time.Sleep(time.Second)
	}
}
