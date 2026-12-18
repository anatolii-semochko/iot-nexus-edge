package sparkplug

import (
	"encoding/json"
	"fmt"
	"sort"
	"strings"
)

// Tag is one exported metric (devices/processes/sparkplug-b/api.ts).
type Tag struct {
	// Name - the metric's name ("Grid/Power"); unique within its device
	Name     string `json:"name"`
	DeviceID int    `json:"deviceId"`
	// Device - the Sparkplug device it is published under; empty - a metric of the edge node itself
	Device      string `json:"device"`
	Write       bool   `json:"write"`
	Description string `json:"description"`
}

// Config is one edge node: the process's config.
type Config struct {
	ProcessID   int
	ProcessName string
	GroupID     string `json:"groupId"`
	EdgeNodeID  string `json:"edgeNodeId"`
	// Commands - the master switch for a host's NCMD / DCMD writes
	Commands bool  `json:"commands"`
	Tags     []Tag `json:"tags"`
}

// Devices is the Sparkplug devices of the node's tags, sorted.
func (c *Config) Devices() []string {
	seen := map[string]bool{}
	var out []string
	for _, t := range c.Tags {
		if t.Device != "" && !seen[t.Device] {
			seen[t.Device] = true
			out = append(out, t.Device)
		}
	}
	sort.Strings(out)
	return out
}

// DeviceIDs is the Nexus Edge devices the node exports.
func (c *Config) DeviceIDs() []int {
	out := make([]int, 0, len(c.Tags))
	for _, t := range c.Tags {
		out = append(out, t.DeviceID)
	}
	return out
}

// same tells whether two configs publish the same births (else a rebirth).
func (c *Config) same(o *Config) bool {
	a, _ := json.Marshal(c)
	b, _ := json.Marshal(o)
	return string(a) == string(b)
}

// reserved metric names of the edge node itself
const (
	metricBdSeq   = "bdSeq"
	metricRebirth = "Node Control/Rebirth"
)

func validID(s string) bool {
	return s != "" && !strings.ContainsAny(s, "+/#")
}

// Parse builds an edge node's config; problems - what was left out and why.
func Parse(processID int, name string, raw json.RawMessage) (*Config, []string) {
	c := &Config{}
	if len(raw) > 0 {
		if err := json.Unmarshal(raw, c); err != nil {
			return nil, []string{fmt.Sprintf("the config is not a Sparkplug map: %s", err)}
		}
	}
	c.ProcessID, c.ProcessName = processID, name
	if !validID(c.GroupID) || !validID(c.EdgeNodeID) {
		return nil, []string{"groupId and edgeNodeId are required, without + / #"}
	}
	var problems []string
	tags := c.Tags[:0]
	seen := map[string]bool{}
	for _, t := range c.Tags {
		key := t.Device + "\x00" + t.Name
		switch {
		case t.Name == "" || t.DeviceID <= 0:
			problems = append(problems, fmt.Sprintf("tag %q: no name or device", t.Name))
		case t.Device != "" && !validID(t.Device):
			problems = append(problems, fmt.Sprintf("tag %q: device %q has + / #", t.Name, t.Device))
		case t.Device == "" && (t.Name == metricBdSeq || strings.HasPrefix(t.Name, "Node Control/")):
			problems = append(problems, fmt.Sprintf("tag %q: the name is the edge node's own", t.Name))
		case seen[key]:
			problems = append(problems, fmt.Sprintf("tag %q: the name is used twice", t.Name))
		default:
			seen[key] = true
			tags = append(tags, t)
		}
	}
	c.Tags = tags
	return c, problems
}
