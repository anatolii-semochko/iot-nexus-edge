// Package opcua is the interface-service's OPC UA adapter: every opcua-server
// process is a folder of the server's "Nexus Edge" namespace - its tags as
// variables (a "/" in a name makes folders), their values from the shared
// cache, a client's Write turned into the device's command as the person the
// process acts for. The server - gopcua's (github.com/gopcua/opcua/server),
// security None with anonymous sessions: keep the port on the machine or a
// trusted network.
package opcua

import (
	"encoding/json"
	"fmt"
	"strings"
)

// Tag is one exported variable (devices/processes/opcua-server/api.ts).
type Tag struct {
	// Name - the variable's path under the process's folder ("GridMeter/Power")
	Name        string `json:"name"`
	DeviceID    int    `json:"deviceId"`
	Write       bool   `json:"write"`
	Unit        string `json:"unit"`
	Description string `json:"description"`
}

// Map is one process's part of the address space.
type Map struct {
	ProcessID   int
	ProcessName string
	// Folder - the process's folder's name (default - the process's name)
	Folder string `json:"folder"`
	Writes bool   `json:"writes"`
	Tags   []Tag  `json:"tags"`
}

// DeviceIDs is the devices the map exports.
func (m *Map) DeviceIDs() []int {
	out := make([]int, 0, len(m.Tags))
	for _, t := range m.Tags {
		out = append(out, t.DeviceID)
	}
	return out
}

// Parse builds a process's map; problems - the tags left out and why.
func Parse(processID int, name string, raw json.RawMessage) (*Map, []string) {
	m := &Map{}
	if len(raw) > 0 {
		if err := json.Unmarshal(raw, m); err != nil {
			return nil, []string{fmt.Sprintf("the config is not an OPC UA map: %s", err)}
		}
	}
	m.ProcessID, m.ProcessName = processID, name
	if strings.TrimSpace(m.Folder) == "" {
		m.Folder = name
	}
	var problems []string
	tags := m.Tags[:0]
	paths := map[string]bool{}   // every variable's path
	folders := map[string]bool{} // every folder's path
	for _, t := range m.Tags {
		parts := strings.Split(t.Name, "/")
		bad := t.DeviceID <= 0
		for _, p := range parts {
			bad = bad || strings.TrimSpace(p) == ""
		}
		if bad {
			problems = append(problems, fmt.Sprintf("tag %q: no device, or an empty part of the name", t.Name))
			continue
		}
		clash := paths[t.Name] || folders[t.Name]
		for i := 1; i < len(parts) && !clash; i++ {
			clash = paths[strings.Join(parts[:i], "/")]
		}
		if clash {
			problems = append(problems, fmt.Sprintf("tag %q: the name is taken by another tag or folder", t.Name))
			continue
		}
		paths[t.Name] = true
		for i := 1; i < len(parts); i++ {
			folders[strings.Join(parts[:i], "/")] = true
		}
		tags = append(tags, t)
	}
	m.Tags = tags
	return m, problems
}
