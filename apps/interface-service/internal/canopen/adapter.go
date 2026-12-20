package canopen

import (
	"context"
	"fmt"
	"log/slog"
	"sort"
	"sync"
	"time"

	"github.com/anatolii-semochko/iot-nexus-edge/apps/interface-service/internal/adapter"
	"github.com/anatolii-semochko/iot-nexus-edge/apps/interface-service/internal/api"
	"github.com/anatolii-semochko/iot-nexus-edge/apps/interface-service/internal/values"
)

// Kind is the process kind whose config is a CANopen node.
const Kind = "canopen-device"

// API is what the adapter needs of the Nexus Edge API.
type API interface {
	Processes(ctx context.Context, kind string) ([]api.Process, error)
	Commander
	Metrics(ctx context.Context, processID int, metrics map[string]any) error
	Warning(ctx context.Context, processID int, warning bool) error
	Warnings(ctx context.Context, processID int, entries []api.Message) error
}

// Adapter runs a CANopen node per canopen-device process.
type Adapter struct {
	api      API
	values   *values.Cache
	dial     Dial
	vendorID uint32
	writes   *adapter.Ring
	log      *slog.Logger

	mu       sync.Mutex
	nodes    map[int]*Node
	problems map[int][]string
	names    map[int]string
}

// New creates the adapter; vendorID - the identity object's vendor (0 - none assigned).
func New(a API, cache *values.Cache, dial Dial, vendorID uint32, recentWrites int, log *slog.Logger) *Adapter {
	return &Adapter{api: a, values: cache, dial: dial, vendorID: vendorID, writes: adapter.NewRing(recentWrites), log: log,
		nodes: map[int]*Node{}, problems: map[int][]string{}, names: map[int]string{}}
}

func (a *Adapter) value(id int) (any, bool) {
	v, ok := a.values.Get(id)
	if !ok || v.Value == nil {
		return nil, false
	}
	return v.Value, true
}

// RefreshMaps re-reads the canopen-device processes: a new one - a node on its
// bus, a changed map - the node's dictionary rebuilt (or a new node for a new bus
// or node id), a removed one - off the bus. Two processes with one node id on
// one bus: the older keeps it.
func (a *Adapter) RefreshMaps(ctx context.Context) error {
	procs, err := a.api.Processes(ctx, Kind)
	if err != nil {
		return err
	}
	sort.Slice(procs, func(i, j int) bool { return procs[i].ID < procs[j].ID })
	a.mu.Lock()
	defer a.mu.Unlock()
	keep := map[int]bool{}
	taken := map[string]string{}
	problems, names := map[int][]string{}, map[int]string{}
	for _, p := range procs {
		cfg, probs := Parse(p.ID, p.Name, p.Config)
		problems[p.ID], names[p.ID] = probs, p.Name
		if cfg == nil {
			continue
		}
		id := fmt.Sprintf("%s/%d", cfg.Bus, cfg.NodeID)
		if other, ok := taken[id]; ok {
			problems[p.ID] = append(problems[p.ID], fmt.Sprintf("node %d on %s is already process %q", cfg.NodeID, cfg.Bus, other))
			continue
		}
		taken[id] = p.Name
		keep[p.ID] = true
		if n, ok := a.nodes[p.ID]; ok {
			if n.Reconfigure(cfg) {
				continue
			}
			n.Close()
		}
		n := newNode(cfg, a.dial, a.api, a.value, a.writes, a.vendorID, a.log)
		n.down = a.values.Down
		a.nodes[p.ID] = n
		go n.Run()
	}
	for id, n := range a.nodes {
		if !keep[id] {
			n.Close()
			delete(a.nodes, id)
		}
	}
	a.problems, a.names = problems, names
	return nil
}

// DeviceIDs is every device the nodes export.
func (a *Adapter) DeviceIDs() []int {
	a.mu.Lock()
	defer a.mu.Unlock()
	var lists [][]int
	for _, n := range a.nodes {
		n.mu.Lock()
		lists = append(lists, n.cfg.DeviceIDs())
		n.mu.Unlock()
	}
	return values.Union(lists...)
}

// EDS is a process's node's electronic data sheet; ok false - no such node.
func (a *Adapter) EDS(processID int) (string, bool) {
	a.mu.Lock()
	n := a.nodes[processID]
	a.mu.Unlock()
	if n == nil {
		return "", false
	}
	n.mu.Lock()
	cfg := n.cfg
	n.mu.Unlock()
	return EDS(cfg, a.vendorID, time.Now()), true
}

// Close takes every node off its bus.
func (a *Adapter) Close() {
	a.mu.Lock()
	defer a.mu.Unlock()
	for _, n := range a.nodes {
		n.Close()
	}
}

var stateName = map[byte]string{stateOperational: "operational", statePreOperational: "pre-operational", stateStopped: "stopped"}

// MapStatus is one node for the Communication -> Interfaces page.
type MapStatus struct {
	ProcessID     int       `json:"processId"`
	ProcessName   string    `json:"processName"`
	Serving       bool      `json:"serving"`
	Address       string    `json:"address,omitempty"`
	State         string    `json:"state,omitempty"`
	Tags          int       `json:"tags"`
	WritesEnabled bool      `json:"writesEnabled"`
	Requests      uint64    `json:"requests"`
	Writes        uint64    `json:"writes"`
	Refused       uint64    `json:"refused"`
	Errors        uint64    `json:"errors"`
	PDOs          uint64    `json:"pdos"`
	Problems      []string  `json:"problems"`
	LastRequestAt time.Time `json:"lastRequestAt,omitzero"`
	LastError     string    `json:"lastError,omitempty"`
	EDS           bool      `json:"eds"`
}

// Status is the nodes and the recent writes; up - a node is on its bus.
func (a *Adapter) Status() (maps []MapStatus, writes []adapter.Write, up bool) {
	a.mu.Lock()
	defer a.mu.Unlock()
	for pid, probs := range a.problems {
		ms := MapStatus{ProcessID: pid, ProcessName: a.names[pid], Problems: append([]string{}, probs...)}
		if n := a.nodes[pid]; n != nil {
			n.mu.Lock()
			st := n.stats
			on := n.link != nil
			ms.Serving, ms.EDS = on, true
			ms.Address = fmt.Sprintf("node %d @ %s", n.cfg.NodeID, n.cfg.Bus)
			ms.State = stateName[n.state]
			ms.Tags, ms.WritesEnabled = len(n.cfg.Tags), n.cfg.Writes
			ms.Requests, ms.Writes, ms.Refused, ms.Errors, ms.PDOs = st.Requests, st.Writes, st.Refused, st.Errors, st.PDOs
			ms.LastRequestAt, ms.LastError = st.LastRequestAt, st.LastError
			n.mu.Unlock()
			up = up || on
		}
		maps = append(maps, ms)
	}
	sort.Slice(maps, func(i, j int) bool { return maps[i].ProcessID < maps[j].ProcessID })
	return maps, a.writes.Newest(), up
}

// Report sends each node's metrics and warnings to its process.
func (a *Adapter) Report(ctx context.Context) {
	maps, _, _ := a.Status()
	for _, m := range maps {
		metrics := map[string]any{"serving": m.Serving, "node": m.Address, "nmtState": m.State, "tags": m.Tags,
			"writesEnabled": m.WritesEnabled, "sdoRequests": m.Requests, "writes": m.Writes, "refused": m.Refused,
			"errors": m.Errors, "pdos": m.PDOs}
		if m.LastError != "" {
			metrics["lastError"] = m.LastError
		}
		var warnings []api.Message
		for i, p := range m.Problems {
			warnings = append(warnings, api.Message{Code: fmt.Sprintf("map_problem_%d", i), Level: 1, Text: p})
		}
		if m.Address != "" && !m.Serving {
			warnings = append(warnings, api.Message{Code: "bus", Level: 1, Text: "not on its CAN bus: " + m.LastError})
		}
		if err := a.api.Metrics(ctx, m.ProcessID, metrics); err != nil {
			a.log.Warn("reporting metrics", "process", m.ProcessID, "err", err)
		}
		if err := a.api.Warnings(ctx, m.ProcessID, warnings); err != nil {
			a.log.Warn("reporting warnings", "process", m.ProcessID, "err", err)
		}
		if err := a.api.Warning(ctx, m.ProcessID, len(warnings) > 0); err != nil {
			a.log.Warn("reporting the warning flag", "process", m.ProcessID, "err", err)
		}
	}
}
