// Command modbus-sim is a Modbus TCP server standing in for real Modbus
// devices (meters, inverters) in a simulated installation - the demo's
// "plant behind the bus" (iot AGENTS_TO_DO 2026-12-17, the Modbus plan's
// stage 1c). It knows no device: every unit id has its own register
// memory, a write stores, a read answers what was stored. The simulation
// writes a meter's values through NexusEdge's own Modbus transport (the
// API's simulate-over-the-bus path) and NexusEdge reads them back the same
// way - the protocol is real from end to end.
//
// Input registers mirror the holding ones and discrete inputs the coils (a
// client can't write those tables, a simulation must), so a device whose
// register map is in the input table works too. Unknown addresses read 0.
//
// Env: MODBUS_SIM_LISTEN (e.g. tcp://0.0.0.0:5020), MODBUS_SIM_MAX_CLIENTS,
// MODBUS_SIM_IDLE_SECONDS (an idle client's connection is closed after it),
// MODBUS_SIM_STATE_FILE (optional - the registers kept across restarts) and
// MODBUS_SIM_SAVE_SECONDS (how often they are saved).
package main

import (
	"encoding/json"
	"fmt"
	"log"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	mb "github.com/simonvetter/modbus"
)

// unit is one simulated device's memory.
type unit struct {
	Holding map[uint16]uint16 `json:"holding"`
	Coils   map[uint16]bool   `json:"coils"`
}

type store struct {
	mu    sync.Mutex
	units map[uint8]*unit
	dirty bool
}

func (s *store) unit(id uint8) *unit {
	u, ok := s.units[id]
	if !ok {
		u = &unit{Holding: map[uint16]uint16{}, Coils: map[uint16]bool{}}
		s.units[id] = u
	}
	return u
}

func (s *store) registers(id uint8, addr, qty uint16, write bool, args []uint16) []uint16 {
	s.mu.Lock()
	defer s.mu.Unlock()
	u := s.unit(id)
	out := make([]uint16, qty)
	for i := range out {
		a := addr + uint16(i)
		if write {
			u.Holding[a] = args[i]
			s.dirty = true
		}
		out[i] = u.Holding[a]
	}
	return out
}

func (s *store) bits(id uint8, addr, qty uint16, write bool, args []bool) []bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	u := s.unit(id)
	out := make([]bool, qty)
	for i := range out {
		a := addr + uint16(i)
		if write {
			u.Coils[a] = args[i]
			s.dirty = true
		}
		out[i] = u.Coils[a]
	}
	return out
}

// handler serves every unit id from the store.
type handler struct{ s *store }

func (h *handler) HandleCoils(req *mb.CoilsRequest) ([]bool, error) {
	return h.s.bits(req.UnitId, req.Addr, req.Quantity, req.IsWrite, req.Args), nil
}

func (h *handler) HandleDiscreteInputs(req *mb.DiscreteInputsRequest) ([]bool, error) {
	return h.s.bits(req.UnitId, req.Addr, req.Quantity, false, nil), nil
}

func (h *handler) HandleHoldingRegisters(req *mb.HoldingRegistersRequest) ([]uint16, error) {
	return h.s.registers(req.UnitId, req.Addr, req.Quantity, req.IsWrite, req.Args), nil
}

func (h *handler) HandleInputRegisters(req *mb.InputRegistersRequest) ([]uint16, error) {
	return h.s.registers(req.UnitId, req.Addr, req.Quantity, false, nil), nil
}

func (s *store) load(path string) error {
	data, err := os.ReadFile(path)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	var units map[uint8]*unit
	if err := json.Unmarshal(data, &units); err != nil {
		return err
	}
	for _, u := range units {
		if u.Holding == nil {
			u.Holding = map[uint16]uint16{}
		}
		if u.Coils == nil {
			u.Coils = map[uint16]bool{}
		}
	}
	s.units = units
	return nil
}

func (s *store) save(path string) error {
	s.mu.Lock()
	if !s.dirty {
		s.mu.Unlock()
		return nil
	}
	data, err := json.Marshal(s.units)
	s.dirty = false
	s.mu.Unlock()
	if err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func envInt(name string) (int, error) {
	raw := strings.TrimSpace(os.Getenv(name))
	n, err := strconv.Atoi(raw)
	if err != nil || n <= 0 {
		return 0, fmt.Errorf("%s must be a positive integer, got %q", name, raw)
	}
	return n, nil
}

func main() {
	listen := strings.TrimSpace(os.Getenv("MODBUS_SIM_LISTEN"))
	if listen == "" {
		log.Fatal("MODBUS_SIM_LISTEN is required (e.g. tcp://0.0.0.0:5020)")
	}
	maxClients, err := envInt("MODBUS_SIM_MAX_CLIENTS")
	if err != nil {
		log.Fatal(err)
	}
	idle, err := envInt("MODBUS_SIM_IDLE_SECONDS")
	if err != nil {
		log.Fatal(err)
	}
	statePath := strings.TrimSpace(os.Getenv("MODBUS_SIM_STATE_FILE"))

	s := &store{units: map[uint8]*unit{}}
	var saveEvery time.Duration
	if statePath != "" {
		secs, err := envInt("MODBUS_SIM_SAVE_SECONDS")
		if err != nil {
			log.Fatal(err)
		}
		saveEvery = time.Duration(secs) * time.Second
		if err := s.load(statePath); err != nil {
			log.Printf("state file %s not loaded: %v - starting empty", statePath, err)
		}
	}

	srv, err := mb.NewServer(&mb.ServerConfiguration{URL: listen, Timeout: time.Duration(idle) * time.Second, MaxClients: uint(maxClients)}, &handler{s: s})
	if err != nil {
		log.Fatal(err)
	}
	if err := srv.Start(); err != nil {
		log.Fatal(err)
	}
	log.Printf("modbus-sim listening on %s (%d units loaded)", listen, len(s.units))

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, syscall.SIGINT, syscall.SIGTERM)
	var tick <-chan time.Time
	if saveEvery > 0 {
		t := time.NewTicker(saveEvery)
		defer t.Stop()
		tick = t.C
	}
	for {
		select {
		case <-tick:
			if err := s.save(statePath); err != nil {
				log.Printf("saving %s: %v", statePath, err)
			}
		case <-stop:
			if statePath != "" {
				if err := s.save(statePath); err != nil {
					log.Printf("saving %s: %v", statePath, err)
				}
			}
			_ = srv.Stop()
			return
		}
	}
}
