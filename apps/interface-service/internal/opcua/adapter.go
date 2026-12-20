package opcua

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/gopcua/opcua/id"
	"github.com/gopcua/opcua/server"
	"github.com/gopcua/opcua/ua"

	"github.com/anatolii-semochko/iot-nexus-edge/apps/interface-service/internal/adapter"
	"github.com/anatolii-semochko/iot-nexus-edge/apps/interface-service/internal/api"
	"github.com/anatolii-semochko/iot-nexus-edge/apps/interface-service/internal/values"
)

// Kind is the process kind whose config is a part of the OPC UA address space.
const Kind = "opcua-server"

// API is what the adapter needs of the Nexus Edge API.
type API interface {
	Processes(ctx context.Context, kind string) ([]api.Process, error)
	Command(ctx context.Context, actingProcess, deviceID int, value any) error
	Metrics(ctx context.Context, processID int, metrics map[string]any) error
	Warning(ctx context.Context, processID int, warning bool) error
	Warnings(ctx context.Context, processID int, entries []api.Message) error
}

// Options is the server's settings.
type Options struct {
	// Port - the port it listens on (in the container); Advertise - the host names clients are told to use
	Port      int
	Advertise []string
	// URI - the namespace's URI
	URI          string
	RecentWrites int
	// Sampling - how often the values change at most (the values' refresh) - the variables' MinimumSamplingInterval
	Sampling time.Duration
}

type stats struct {
	Reads, Writes, Refused, Errors uint64
	LastRequestAt                  time.Time
	LastError                      string
}

// Adapter is the OPC UA server and its namespace.
type Adapter struct {
	api      API
	values   *values.Cache
	writes   *adapter.Ring
	log      *slog.Logger
	sampling time.Duration
	srv      *server.Server
	ns       *namespace
	endpoint string

	mu       sync.RWMutex
	tree     *tree
	problems map[int][]string
	names    map[int]string
	stats    map[int]*stats
	last     map[string]any // a variable's last value notified to the subscriptions
}

// New creates the server (security None, anonymous) with its namespace; Start listens.
func New(a API, cache *values.Cache, log *slog.Logger, o Options) *Adapter {
	ad := &Adapter{api: a, values: cache, writes: adapter.NewRing(o.RecentWrites), log: log, sampling: o.Sampling,
		tree: build(nil), problems: map[int][]string{}, names: map[int]string{}, stats: map[int]*stats{}, last: map[string]any{}}
	opts := []server.Option{
		server.EnableSecurity("None", ua.MessageSecurityModeNone),
		server.EnableAuthMode(ua.UserTokenTypeAnonymous),
		server.ServerName("Nexus Edge"),
		server.ManufacturerName("Nexus Edge"),
		server.ProductName("Nexus Edge interface-service"),
		server.EndPoint("0.0.0.0", o.Port), // the first - where it listens
	}
	for _, h := range o.Advertise {
		opts = append(opts, server.EndPoint(h, o.Port))
	}
	ad.endpoint = fmt.Sprintf("opc.tcp://0.0.0.0:%d", o.Port)
	if len(o.Advertise) > 0 {
		ad.endpoint = fmt.Sprintf("opc.tcp://%s:%d", o.Advertise[0], o.Port)
	}
	ad.srv = server.New(opts...)
	ad.ns = &namespace{srv: ad.srv, uri: o.URI, a: ad}
	ad.srv.AddNamespace(ad.ns)
	if root, err := ad.srv.Namespace(0); err == nil {
		root.Objects().AddRef(ad.ns.Objects(), id.Organizes, true)
	}
	return ad
}

// Endpoint is the URL clients are told to use.
func (a *Adapter) Endpoint() string { return a.endpoint }

// Start listens.
func (a *Adapter) Start(ctx context.Context) error { return a.srv.Start(ctx) }

// Close stops the server.
func (a *Adapter) Close() { _ = a.srv.Close() }

func (a *Adapter) item(id string) *item {
	a.mu.RLock()
	defer a.mu.RUnlock()
	return a.tree.items[id]
}

func (a *Adapter) top() []string {
	a.mu.RLock()
	defer a.mu.RUnlock()
	return a.tree.top
}

// deviceDown - a subscription's last "value" while its device is DOWN (a change to notify, never sent)
type deviceDown struct{}

func (a *Adapter) value(deviceID int) (any, bool) {
	v, ok := a.values.Get(deviceID)
	if !ok || v.Value == nil {
		return nil, false
	}
	return v.Value, true
}

func (a *Adapter) counted(process int, write bool) *stats {
	a.mu.Lock()
	defer a.mu.Unlock()
	st := a.stats[process]
	if st == nil {
		st = &stats{}
		a.stats[process] = st
	}
	if write {
		st.Writes++
	} else {
		st.Reads++
	}
	st.LastRequestAt = time.Now()
	return st
}

// RefreshMaps re-reads the opcua-server processes and swaps the address space.
func (a *Adapter) RefreshMaps(ctx context.Context) error {
	procs, err := a.api.Processes(ctx, Kind)
	if err != nil {
		return err
	}
	var maps []*Map
	problems, names := map[int][]string{}, map[int]string{}
	for _, p := range procs {
		m, probs := Parse(p.ID, p.Name, p.Config)
		problems[p.ID], names[p.ID] = probs, p.Name
		if m != nil {
			maps = append(maps, m)
		}
	}
	t := build(maps)
	a.mu.Lock()
	a.tree, a.problems, a.names = t, problems, names
	a.mu.Unlock()
	return nil
}

// DeviceIDs is every device the address space exports.
func (a *Adapter) DeviceIDs() []int {
	a.mu.RLock()
	defer a.mu.RUnlock()
	var ids []int
	for _, it := range a.tree.items {
		if it.variable {
			ids = append(ids, it.tag.DeviceID)
		}
	}
	return values.Union(ids)
}

// Notify tells the subscriptions about every variable whose value changed since the last call.
func (a *Adapter) Notify() {
	var changed []string
	a.mu.Lock()
	for vid, it := range a.tree.items {
		if !it.variable {
			continue
		}
		v, ok := a.value(it.tag.DeviceID)
		// DOWN and back is a change too - a subscriber gets the Bad_CommunicationError, then the value
		if a.values.Down(it.tag.DeviceID) {
			v, ok = deviceDown{}, true
		}
		if old, had := a.last[vid]; ok && (!had || old != v) {
			a.last[vid] = v
			changed = append(changed, vid)
		}
	}
	a.mu.Unlock()
	for _, vid := range changed {
		a.srv.ChangeNotification(ua.NewStringNodeID(a.ns.idx, vid))
	}
}

// toDevice is a client's value as the device's: a switch takes a boolean
// (or 0 / 1), a number any number, text a string; ok false - a type mismatch.
func toDevice(current, v any) (any, bool) {
	switch current.(type) {
	case bool:
		switch x := v.(type) {
		case bool:
			return x, true
		}
		if f, ok := asFloat(v); ok && (f == 0 || f == 1) {
			return f == 1, true
		}
		return nil, false
	case string:
		s, ok := v.(string)
		return s, ok
	}
	return asFloat(v)
}

func asFloat(v any) (float64, bool) {
	switch x := v.(type) {
	case float64:
		return x, true
	case float32:
		return float64(x), true
	case int8:
		return float64(x), true
	case int16:
		return float64(x), true
	case int32:
		return float64(x), true
	case int64:
		return float64(x), true
	case uint8:
		return float64(x), true
	case uint16:
		return float64(x), true
	case uint32:
		return float64(x), true
	case uint64:
		return float64(x), true
	case string:
		f, err := strconv.ParseFloat(x, 64)
		return f, err == nil
	}
	return 0, false
}

// write turns a client's Write into the device's command as the person the process acts for.
func (a *Adapter) write(it *item, v any) ua.StatusCode {
	st := a.counted(it.process, true)
	w := adapter.Write{Client: "Write", ProcessID: it.process, Tag: it.tag.Name, DeviceID: it.tag.DeviceID,
		Address: fmt.Sprintf("ns=%d;s=%s", a.ns.idx, it.id), Value: v}
	refuse := func(code ua.StatusCode, why string, refused bool) ua.StatusCode {
		w.Error = fmt.Sprintf("%s - %s", statusName(code), why)
		a.writes.Add(w)
		a.mu.Lock()
		if refused {
			st.Refused++
		} else {
			st.Errors++
		}
		st.LastError = w.Error
		a.mu.Unlock()
		return code
	}
	if !it.writable {
		return refuse(ua.StatusBadNotWritable, "writes are off in the map or the tag is read-only", true)
	}
	if a.values.Down(it.tag.DeviceID) {
		return refuse(ua.StatusBadCommunicationError, "the device does not answer (EdgeX DOWN)", false)
	}
	current, _ := a.value(it.tag.DeviceID)
	value, ok := toDevice(current, v)
	if !ok {
		return refuse(ua.StatusBadTypeMismatch, fmt.Sprintf("%T does not fit the device's value", v), true)
	}
	w.Value = value
	if err := a.api.Command(context.Background(), it.process, it.tag.DeviceID, value); err != nil {
		var se *api.StatusError
		code := ua.StatusBadInternalError
		if errors.As(err, &se) {
			switch se.Status {
			case http.StatusForbidden, http.StatusUnauthorized:
				code = ua.StatusBadUserAccessDenied
			case http.StatusBadRequest:
				code = ua.StatusBadOutOfRange
			case http.StatusConflict:
				code = ua.StatusBadInvalidState
			}
		}
		a.log.Info("a client's OPC UA write refused", "process", it.process, "tag", it.tag.Name, "err", err)
		return refuse(code, err.Error(), code != ua.StatusBadInternalError)
	}
	a.writes.Add(w)
	a.values.Set(it.tag.DeviceID, value)
	a.Notify()
	return ua.StatusOK
}

// statusName is a status code's short name ("BadNotWritable"), not its long description.
func statusName(code ua.StatusCode) string {
	s := code.Error()
	if i := strings.LastIndex(s, "Status"); i >= 0 {
		if j := strings.IndexByte(s[i:], ' '); j > 0 {
			return s[i+len("Status") : i+j]
		}
	}
	return s
}

// MapStatus is one process's part for the Communication -> Interfaces page.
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
}

// Status is the processes' parts and the recent writes.
func (a *Adapter) Status() ([]MapStatus, []adapter.Write) {
	a.mu.RLock()
	defer a.mu.RUnlock()
	var out []MapStatus
	for pid, probs := range a.problems {
		ms := MapStatus{ProcessID: pid, ProcessName: a.names[pid], Problems: append([]string{}, probs...)}
		if root := a.tree.items[processFolderID(pid)]; root != nil {
			ms.Serving, ms.Address = true, fmt.Sprintf("ns=%d;s=%s", a.ns.idx, root.id)
			for _, it := range a.tree.items {
				if it.variable && it.process == pid {
					ms.Tags++
					ms.WritesEnabled = ms.WritesEnabled || it.writable
				}
			}
		}
		if st := a.stats[pid]; st != nil {
			ms.Requests, ms.Writes, ms.Refused, ms.Errors, ms.LastRequestAt = st.Reads+st.Writes, st.Writes, st.Refused, st.Errors, st.LastRequestAt
		}
		out = append(out, ms)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ProcessID < out[j].ProcessID })
	return out, a.writes.Newest()
}

// Report sends each process's metrics and warnings.
func (a *Adapter) Report(ctx context.Context) {
	maps, _ := a.Status()
	for _, m := range maps {
		metrics := map[string]any{"serving": m.Serving, "endpoint": a.endpoint, "node": m.Address, "tags": m.Tags,
			"writesEnabled": m.WritesEnabled, "requests": m.Requests, "writesDone": m.Writes, "refused": m.Refused, "errors": m.Errors}
		if !m.LastRequestAt.IsZero() {
			metrics["lastRequestAt"] = m.LastRequestAt.UTC().Format(time.RFC3339)
		}
		var warnings []api.Message
		for i, p := range m.Problems {
			warnings = append(warnings, api.Message{Code: fmt.Sprintf("map_problem_%d", i), Level: 1, Text: p})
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
