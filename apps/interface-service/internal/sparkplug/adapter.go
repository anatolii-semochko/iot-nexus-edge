package sparkplug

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

// Kind is the process kind whose config is an edge node's map.
const Kind = "sparkplug-b"

// API is what the adapter needs of the Nexus Edge API.
type API interface {
	Processes(ctx context.Context, kind string) ([]api.Process, error)
	Commander
	Metrics(ctx context.Context, processID int, metrics map[string]any) error
	Warning(ctx context.Context, processID int, warning bool) error
	Warnings(ctx context.Context, processID int, entries []api.Message) error
}

// Adapter runs an edge node per sparkplug-b process.
type Adapter struct {
	api      API
	values   *values.Cache
	dial     Dial
	broker   string
	clientID string // the prefix; a node's - "<prefix>-<process id>"
	writes   *adapter.Ring
	log      *slog.Logger

	mu       sync.Mutex
	nodes    map[int]*Node
	problems map[int][]string
}

// New creates the adapter; broker - for the status page only (dial connects).
func New(a API, cache *values.Cache, dial Dial, broker, clientID string, recentWrites int, log *slog.Logger) *Adapter {
	return &Adapter{api: a, values: cache, dial: dial, broker: broker, clientID: clientID, writes: adapter.NewRing(recentWrites), log: log,
		nodes: map[int]*Node{}, problems: map[int][]string{}}
}

// RefreshMaps re-reads the sparkplug-b processes: a new one - a node, a changed
// map - a rebirth (or a new node for a new identity), a removed one - its NDEATH.
// Two processes with one group / node: the older keeps it.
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
	problems := map[int][]string{}
	for _, p := range procs {
		cfg, probs := Parse(p.ID, p.Name, p.Config)
		problems[p.ID] = probs
		if cfg == nil {
			continue
		}
		id := cfg.GroupID + "/" + cfg.EdgeNodeID
		if other, ok := taken[id]; ok {
			problems[p.ID] = append(problems[p.ID], fmt.Sprintf("edge node %s is already published by process %q", id, other))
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
		a.nodes[p.ID] = newNode(cfg, fmt.Sprintf("%s-%d", a.clientID, p.ID), a.dial, a.api, a.writes, a.log)
	}
	for id, n := range a.nodes {
		if !keep[id] {
			n.Close()
			delete(a.nodes, id)
		}
	}
	a.problems = problems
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

// Sync publishes every node (connecting it first if needed).
func (a *Adapter) Sync() {
	a.mu.Lock()
	nodes := make([]*Node, 0, len(a.nodes))
	for _, n := range a.nodes {
		nodes = append(nodes, n)
	}
	a.mu.Unlock()
	value := func(id int) (any, bool) {
		v, ok := a.values.Get(id)
		if !ok || v.Value == nil {
			return nil, false
		}
		return v.Value, true
	}
	down := func(id int) bool { return a.values.Down(id) }
	for _, n := range nodes {
		n.Sync(value, down)
	}
}

// Close ends every session with its NDEATH.
func (a *Adapter) Close() {
	a.mu.Lock()
	defer a.mu.Unlock()
	for _, n := range a.nodes {
		n.Close()
	}
}

// MapStatus is one edge node for the Communication -> Interfaces page.
type MapStatus struct {
	ProcessID     int       `json:"processId"`
	ProcessName   string    `json:"processName"`
	Serving       bool      `json:"serving"`
	Address       string    `json:"address,omitempty"`
	Tags          int       `json:"tags"`
	WritesEnabled bool      `json:"writesEnabled"`
	Requests      uint64    `json:"requests"`
	Writes        uint64    `json:"writes"`
	Refused       uint64    `json:"refused"`
	Errors        uint64    `json:"errors"`
	Problems      []string  `json:"problems"`
	LastRequestAt time.Time `json:"lastRequestAt,omitzero"`
	BdSeq         int64     `json:"bdSeq"`
	Births        uint64    `json:"births"`
	Data          uint64    `json:"data"`
	LastPublishAt time.Time `json:"lastPublishAt,omitzero"`
	LastError     string    `json:"lastError,omitempty"`
}

// Status is the edge nodes and the recent commands; up - a session is open.
func (a *Adapter) Status() (maps []MapStatus, writes []adapter.Write, up bool) {
	a.mu.Lock()
	defer a.mu.Unlock()
	for id, probs := range a.problems {
		ms := MapStatus{ProcessID: id, Problems: append([]string{}, probs...)}
		if n := a.nodes[id]; n != nil {
			n.mu.Lock()
			connected := n.conn != nil && n.conn.Connected() && n.born
			st := n.stats
			ms.ProcessName, ms.Serving, ms.Tags, ms.WritesEnabled = n.cfg.ProcessName, connected, len(n.cfg.Tags), n.cfg.Commands
			ms.Address = Topic(n.cfg.GroupID, "*", n.cfg.EdgeNodeID, "")
			ms.Requests, ms.Refused, ms.Errors, ms.LastRequestAt = st.Commands, st.Refused, st.Errors, st.LastCommandAt
			ms.BdSeq, ms.Births, ms.Data, ms.LastPublishAt, ms.LastError = n.bdSeq, st.Births, st.Data, st.LastPublishAt, st.LastError
			ms.Problems = append(ms.Problems, n.problems...)
			n.mu.Unlock()
			up = up || connected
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
		metrics := map[string]any{"serving": m.Serving, "tags": m.Tags, "commandsEnabled": m.WritesEnabled,
			"births": m.Births, "data": m.Data, "commands": m.Requests, "refused": m.Refused, "errors": m.Errors}
		if m.Address != "" {
			metrics["bdSeq"], metrics["topic"] = m.BdSeq, m.Address
		}
		if !m.LastPublishAt.IsZero() {
			metrics["lastPublishAt"] = m.LastPublishAt.UTC().Format(time.RFC3339)
		}
		if m.LastError != "" {
			metrics["lastError"] = m.LastError
		}
		var warnings []api.Message
		for i, p := range m.Problems {
			warnings = append(warnings, api.Message{Code: fmt.Sprintf("map_problem_%d", i), Level: 1, Text: p})
		}
		if m.Address != "" && !m.Serving {
			warnings = append(warnings, api.Message{Code: "broker", Level: 1, Text: fmt.Sprintf("not connected to the broker %s: %s", a.broker, m.LastError)})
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
