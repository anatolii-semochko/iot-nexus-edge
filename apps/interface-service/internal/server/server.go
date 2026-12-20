// Package server is the interface-service's Modbus TCP server: every
// modbus-server process's export map answers on its unit id, from the devices'
// values (re-read every ValuesRefresh); a client's write becomes the device's
// command, sent as the person the process acts for. It also reports each
// process's metrics and warnings (the map's problems, the devices without a value).
package server

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"sort"
	"strconv"
	"sync"
	"time"

	mb "github.com/simonvetter/modbus"

	"github.com/anatolii-semochko/iot-nexus-edge/apps/interface-service/internal/adapter"
	"github.com/anatolii-semochko/iot-nexus-edge/apps/interface-service/internal/api"
	"github.com/anatolii-semochko/iot-nexus-edge/apps/interface-service/internal/exportmap"
	"github.com/anatolii-semochko/iot-nexus-edge/apps/interface-service/internal/values"
)

// Kind is the process kind whose config is an export map.
const Kind = "modbus-server"

// API is what the server needs of the Nexus Edge API (api.Client; a fake in tests).
type API interface {
	Processes(ctx context.Context, kind string) ([]api.Process, error)
	Command(ctx context.Context, actingProcess, deviceID int, value any) error
	Metrics(ctx context.Context, processID int, metrics map[string]any) error
	Warning(ctx context.Context, processID int, warning bool) error
	Warnings(ctx context.Context, processID int, entries []api.Message) error
}

// stats is one process's traffic since the service started.
type stats struct {
	Reads, Writes, Refused, Errors uint64
	LastClient                     string
	LastRequestAt, LastWriteAt     time.Time
	LastError                      string
}

// Client is one Modbus client as the server has seen it (a TCP connection's
// address; the library does not report connections - a client is "seen").
type Client struct {
	Addr     string    `json:"addr"`
	Unit     uint8     `json:"unitId"`
	LastAt   time.Time `json:"lastAt"`
	Requests uint64    `json:"requests"`
}

// Server serves the export maps.
type Server struct {
	api API
	log *slog.Logger
	// values - the devices' values (shared with the other adapters)
	values *values.Cache
	// writes - the recent writes from outside, for Status
	writes *adapter.Ring

	mu       sync.RWMutex
	byUnit   map[uint8]*exportmap.Map
	problems map[int][]string // process id -> its map's problems
	stats    map[int]*stats
	clients  map[string]*Client
}

// New creates a server over the API and the shared values, keeping the last `recentWrites` writes for Status.
func New(a API, cache *values.Cache, log *slog.Logger, recentWrites int) *Server {
	return &Server{api: a, log: log, values: cache, writes: adapter.NewRing(recentWrites), byUnit: map[uint8]*exportmap.Map{},
		problems: map[int][]string{}, stats: map[int]*stats{}, clients: map[string]*Client{}}
}

// noteWrite keeps a write for Status.
func (s *Server) noteWrite(w adapter.Write) { s.writes.Add(w) }

// RefreshMaps re-reads the modbus-server processes. Two processes on one
// unit id: the older (lower id) keeps it, the other is reported.
func (s *Server) RefreshMaps(ctx context.Context) error {
	procs, err := s.api.Processes(ctx, Kind)
	if err != nil {
		return err
	}
	sort.Slice(procs, func(i, j int) bool { return procs[i].ID < procs[j].ID })
	byUnit := map[uint8]*exportmap.Map{}
	problems := map[int][]string{}
	for _, p := range procs {
		m, probs := exportmap.Parse(p.ID, p.Name, p.Config)
		problems[p.ID] = probs
		if m == nil {
			continue
		}
		if other, taken := byUnit[m.UnitID]; taken {
			problems[p.ID] = append(problems[p.ID], fmt.Sprintf("unit id %d is already served by process %q", m.UnitID, other.ProcessName))
			continue
		}
		byUnit[m.UnitID] = m
	}
	s.mu.Lock()
	s.byUnit = byUnit
	s.problems = problems
	for id := range problems {
		if s.stats[id] == nil {
			s.stats[id] = &stats{}
		}
	}
	s.mu.Unlock()
	return nil
}

// DeviceIDs is every device the served maps export.
func (s *Server) DeviceIDs() []int {
	s.mu.RLock()
	defer s.mu.RUnlock()
	var lists [][]int
	for _, m := range s.byUnit {
		lists = append(lists, m.DeviceIDs())
	}
	return values.Union(lists...)
}

// Report sends each process's metrics and warnings.
func (s *Server) Report(ctx context.Context) {
	type report struct {
		id       int
		metrics  map[string]any
		warnings []api.Message
	}
	var reports []report
	s.mu.RLock()
	served := map[int]*exportmap.Map{}
	for _, m := range s.byUnit {
		served[m.ProcessID] = m
	}
	for id, probs := range s.problems {
		st := s.stats[id]
		r := report{id: id, metrics: map[string]any{"serving": false}}
		for i, p := range probs {
			r.warnings = append(r.warnings, api.Message{Code: "map_problem_" + strconv.Itoa(i), Level: 1, Text: p})
		}
		if m := served[id]; m != nil {
			missing, down := 0, 0
			for _, t := range m.Tags {
				v, _ := s.values.Get(t.DeviceID)
				if v.Down {
					down++
				} else if _, ok := values.Number(v); !ok {
					missing++
				}
			}
			r.metrics = map[string]any{
				"serving": true, "unitId": int(m.UnitID), "tags": len(m.Tags), "writesEnabled": m.Writes,
				"tagsWithoutValue": missing, "tagsDeviceDown": down,
				"requests": st.Reads + st.Writes, "writesDone": st.Writes, "refused": st.Refused, "errors": st.Errors,
			}
			if st.LastClient != "" {
				r.metrics["lastClient"] = st.LastClient
				r.metrics["lastRequestAt"] = st.LastRequestAt.UTC().Format(time.RFC3339)
			}
			if !st.LastWriteAt.IsZero() {
				r.metrics["lastWriteAt"] = st.LastWriteAt.UTC().Format(time.RFC3339)
			}
			if st.LastError != "" {
				r.metrics["lastError"] = st.LastError
			}
			if missing > 0 {
				r.warnings = append(r.warnings, api.Message{Code: "tags_without_value", Level: 1,
					Text: fmt.Sprintf("%d of %d tags have no value - a client reading them gets exception 04", missing, len(m.Tags))})
			}
			if down > 0 {
				r.warnings = append(r.warnings, api.Message{Code: "tags_device_down", Level: 1,
					Text: fmt.Sprintf("%d of %d tags are on devices that do not answer - a client reading them gets exception 0B", down, len(m.Tags))})
			}
		}
		reports = append(reports, r)
	}
	s.mu.RUnlock()
	for _, r := range reports {
		if err := s.api.Metrics(ctx, r.id, r.metrics); err != nil {
			s.log.Warn("reporting metrics", "process", r.id, "err", err)
		}
		if err := s.api.Warnings(ctx, r.id, r.warnings); err != nil {
			s.log.Warn("reporting warnings", "process", r.id, "err", err)
		}
		if err := s.api.Warning(ctx, r.id, len(r.warnings) > 0); err != nil {
			s.log.Warn("reporting the warning flag", "process", r.id, "err", err)
		}
	}
}

// request finds the unit's map and counts the request; nil - no such unit.
func (s *Server) request(unit uint8, client string, write bool) (*exportmap.Map, *stats) {
	s.mu.Lock()
	defer s.mu.Unlock()
	m := s.byUnit[unit]
	if m == nil {
		return nil, nil
	}
	st := s.stats[m.ProcessID]
	if st == nil {
		st = &stats{}
		s.stats[m.ProcessID] = st
	}
	st.LastClient = client
	st.LastRequestAt = time.Now()
	c := s.clients[client]
	if c == nil {
		c = &Client{Addr: client}
		s.clients[client] = c
	}
	c.Unit, c.LastAt = unit, st.LastRequestAt
	c.Requests++
	if write {
		st.Writes++
	} else {
		st.Reads++
	}
	return m, st
}

// fail counts a refused or failed request.
func (s *Server) fail(st *stats, refused bool, err error) error {
	s.mu.Lock()
	if refused {
		st.Refused++
	} else {
		st.Errors++
	}
	st.LastError = err.Error()
	s.mu.Unlock()
	return err
}

// read is the registers / bits of a request's tags from the cached values.
func (s *Server) read(unit uint8, client, table string, addr, quantity uint16) ([]uint16, error) {
	m, st := s.request(unit, client, false)
	if m == nil {
		return nil, mb.ErrGWTargetFailedToRespond
	}
	spans, ok := m.Cover(table, addr, quantity)
	if !ok {
		return nil, s.fail(st, true, mb.ErrIllegalDataAddress)
	}
	// the values first (one read lock), then the registers
	nums := make([]float64, len(spans))
	missing, down := false, false
	for i, sp := range spans {
		v, _ := s.values.Get(sp.Tag.DeviceID)
		n, ok := values.Number(v)
		nums[i] = n
		missing = missing || !ok
		down = down || v.Down
	}
	if down {
		// a device behind the tag does not answer (EdgeX DOWN) - Modbus's own word for it: exception 0x0B,
		// gateway target device failed to respond (Nexus Edge is the gateway to it)
		return nil, s.fail(st, false, mb.ErrGWTargetFailedToRespond)
	}
	if missing {
		return nil, s.fail(st, false, mb.ErrServerDeviceFailure)
	}
	out := make([]uint16, 0, quantity)
	for i, sp := range spans {
		if sp.Tag.IsBit() {
			var bit uint16
			if nums[i] != 0 {
				bit = 1
			}
			out = append(out, bit)
		} else {
			out = append(out, exportmap.Encode(sp.Tag, nums[i])...)
		}
	}
	return out, nil
}

// write turns a client's write into each tag's device command.
func (s *Server) write(unit uint8, client, table string, addr uint16, regs []uint16) error {
	m, st := s.request(unit, client, true)
	if m == nil {
		return mb.ErrGWTargetFailedToRespond
	}
	// a refusal before any command: the tag it is about (when the address is one's), the exception and why
	refuse := func(sp *exportmap.Span, why string, err error) error {
		w := adapter.Write{Client: client, ProcessID: m.ProcessID, Unit: unit, Table: table, Register: int(addr), Error: fmt.Sprintf("%s - %s", err, why)}
		if sp != nil {
			w.Tag, w.DeviceID, w.Register, w.Value = sp.Tag.Name, sp.Tag.DeviceID, sp.Tag.Register, valueOf(sp, regs)
		}
		s.noteWrite(w)
		return s.fail(st, true, err)
	}
	spans, ok := m.Cover(table, addr, uint16(len(regs)))
	if !ok {
		return refuse(nil, "no whole tag at the address", mb.ErrIllegalDataAddress)
	}
	if !m.Writes {
		return refuse(&spans[0], "writes are off in the export map", mb.ErrIllegalFunction)
	}
	for i := range spans {
		if !spans[i].Tag.Writable() {
			return refuse(&spans[i], "the tag is read-only", mb.ErrIllegalFunction)
		}
	}
	for i := range spans {
		if s.values.Down(spans[i].Tag.DeviceID) {
			return refuse(&spans[i], "the device does not answer (EdgeX DOWN)", mb.ErrGWTargetFailedToRespond)
		}
	}
	// the API client's own timeout bounds each command
	ctx := context.Background()
	for _, sp := range spans {
		value := valueOf(&sp, regs)
		w := adapter.Write{Client: client, ProcessID: m.ProcessID, Unit: unit, Tag: sp.Tag.Name, DeviceID: sp.Tag.DeviceID,
			Table: table, Register: sp.Tag.Register, Value: value}
		if err := s.api.Command(ctx, m.ProcessID, sp.Tag.DeviceID, value); err != nil {
			s.log.Info("a client's write refused", "process", m.ProcessID, "tag", sp.Tag.Name, "client", client, "err", err)
			ex := exceptionOf(err)
			w.Error = fmt.Sprintf("%s - %s", ex, err)
			s.noteWrite(w)
			return s.fail(st, isRefusal(err), ex)
		}
		s.noteWrite(w)
		s.values.Set(sp.Tag.DeviceID, value)
		s.mu.Lock()
		st.LastWriteAt = time.Now()
		s.mu.Unlock()
	}
	return nil
}

// valueOf is the value a client's registers / bits carry for one tag of its write.
func valueOf(sp *exportmap.Span, regs []uint16) any {
	if sp.Tag.IsBit() {
		return regs[sp.Offset] != 0
	}
	return exportmap.Decode(sp.Tag, regs[sp.Offset:sp.Offset+sp.Tag.Words()])
}

// exceptionOf maps the API's answer to a Modbus exception: a refusal by the
// rights - 01, a value refused (invalid, an interlock) - 03, anything else - 04.
func exceptionOf(err error) error {
	var se *api.StatusError
	if errors.As(err, &se) {
		switch se.Status {
		case http.StatusForbidden, http.StatusUnauthorized:
			return mb.ErrIllegalFunction
		case http.StatusBadRequest, http.StatusConflict:
			return mb.ErrIllegalDataValue
		}
	}
	return mb.ErrServerDeviceFailure
}

func isRefusal(err error) bool {
	var se *api.StatusError
	return errors.As(err, &se) && se.Status >= 400 && se.Status < 500
}

// The mb.RequestHandler implementation.

// HandleCoils implements mb.RequestHandler.
func (s *Server) HandleCoils(req *mb.CoilsRequest) ([]bool, error) {
	if req.IsWrite {
		regs := make([]uint16, len(req.Args))
		for i, b := range req.Args {
			if b {
				regs[i] = 1
			}
		}
		if err := s.write(req.UnitId, req.ClientAddr, exportmap.Coil, req.Addr, regs); err != nil {
			return nil, err
		}
		return req.Args, nil
	}
	regs, err := s.read(req.UnitId, req.ClientAddr, exportmap.Coil, req.Addr, req.Quantity)
	return bits(regs), err
}

// HandleDiscreteInputs implements mb.RequestHandler.
func (s *Server) HandleDiscreteInputs(req *mb.DiscreteInputsRequest) ([]bool, error) {
	regs, err := s.read(req.UnitId, req.ClientAddr, exportmap.Discrete, req.Addr, req.Quantity)
	return bits(regs), err
}

// HandleHoldingRegisters implements mb.RequestHandler.
func (s *Server) HandleHoldingRegisters(req *mb.HoldingRegistersRequest) ([]uint16, error) {
	if req.IsWrite {
		if err := s.write(req.UnitId, req.ClientAddr, exportmap.Holding, req.Addr, req.Args); err != nil {
			return nil, err
		}
		return req.Args, nil
	}
	return s.read(req.UnitId, req.ClientAddr, exportmap.Holding, req.Addr, req.Quantity)
}

// HandleInputRegisters implements mb.RequestHandler.
func (s *Server) HandleInputRegisters(req *mb.InputRegistersRequest) ([]uint16, error) {
	return s.read(req.UnitId, req.ClientAddr, exportmap.Input, req.Addr, req.Quantity)
}

func bits(regs []uint16) []bool {
	if regs == nil {
		return nil
	}
	out := make([]bool, len(regs))
	for i, r := range regs {
		out[i] = r != 0
	}
	return out
}

// MapStatus is one export map as Status shows it.
type MapStatus struct {
	ProcessID   int    `json:"processId"`
	ProcessName string `json:"processName"`
	Serving     bool   `json:"serving"`
	UnitID      uint8  `json:"unitId,omitempty"`
	// Address - where a client finds the map ("unit 1")
	Address       string    `json:"address,omitempty"`
	Tags          int       `json:"tags"`
	WritesEnabled bool      `json:"writesEnabled"`
	Requests      uint64    `json:"requests"`
	Writes        uint64    `json:"writes"`
	Refused       uint64    `json:"refused"`
	Errors        uint64    `json:"errors"`
	Problems      []string  `json:"problems"`
	LastRequestAt time.Time `json:"lastRequestAt,omitzero"`
}

// Status is the Modbus adapter's state for the Communication -> Interfaces page:
// the maps, the clients seen within `seen`, the recent writes (newest first).
func (s *Server) Status(seen time.Duration) (maps []MapStatus, clients []Client, writes []adapter.Write) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	served := map[int]*exportmap.Map{}
	for _, m := range s.byUnit {
		served[m.ProcessID] = m
	}
	for id, probs := range s.problems {
		ms := MapStatus{ProcessID: id, Problems: append([]string{}, probs...)}
		if st := s.stats[id]; st != nil {
			ms.Requests, ms.Writes, ms.Refused, ms.Errors, ms.LastRequestAt = st.Reads+st.Writes, st.Writes, st.Refused, st.Errors, st.LastRequestAt
		}
		if m := served[id]; m != nil {
			ms.Serving, ms.ProcessName, ms.UnitID, ms.Tags, ms.WritesEnabled = true, m.ProcessName, m.UnitID, len(m.Tags), m.Writes
			ms.Address = fmt.Sprintf("unit %d", m.UnitID)
		}
		maps = append(maps, ms)
	}
	sort.Slice(maps, func(i, j int) bool { return maps[i].ProcessID < maps[j].ProcessID })
	since := time.Now().Add(-seen)
	for _, c := range s.clients {
		if c.LastAt.After(since) {
			clients = append(clients, *c)
		}
	}
	sort.Slice(clients, func(i, j int) bool { return clients[i].LastAt.After(clients[j].LastAt) })
	return maps, clients, s.writes.Newest()
}
