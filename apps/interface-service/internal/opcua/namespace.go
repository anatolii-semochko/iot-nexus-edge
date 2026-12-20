package opcua

import (
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/gopcua/opcua/id"
	"github.com/gopcua/opcua/server"
	"github.com/gopcua/opcua/server/attrs"
	"github.com/gopcua/opcua/ua"
)

// item is one node of the namespace: a process's folder, a folder of its tag
// names, or a tag's variable.
type item struct {
	id       string // the string node id
	name     string
	variable bool
	children []string // ids, in order
	tag      Tag      // a variable's
	process  int
	writable bool // a variable a client may write (the map's writes and the tag's write)
}

// tree is one snapshot of the address space, swapped whole on a map change.
type tree struct {
	items map[string]*item
	top   []string // the processes' folders, under the namespace's Objects
}

func processFolderID(pid int) string { return fmt.Sprintf("p%d", pid) }

// build makes the address space of the maps (in process order).
func build(maps []*Map) *tree {
	t := &tree{items: map[string]*item{}}
	sort.Slice(maps, func(i, j int) bool { return maps[i].ProcessID < maps[j].ProcessID })
	for _, m := range maps {
		root := &item{id: processFolderID(m.ProcessID), name: m.Folder, process: m.ProcessID}
		t.items[root.id] = root
		t.top = append(t.top, root.id)
		for _, tag := range m.Tags {
			parts := strings.Split(tag.Name, "/")
			parent := root
			for i := 0; i < len(parts)-1; i++ {
				fid := root.id + "/" + strings.Join(parts[:i+1], "/")
				f, ok := t.items[fid]
				if !ok {
					f = &item{id: fid, name: parts[i], process: m.ProcessID}
					t.items[fid] = f
					parent.children = append(parent.children, fid)
				}
				parent = f
			}
			v := &item{id: root.id + "/" + tag.Name, name: parts[len(parts)-1], variable: true, tag: tag, process: m.ProcessID,
				writable: m.Writes && tag.Write}
			t.items[v.id] = v
			parent.children = append(parent.children, v.id)
		}
	}
	return t
}

// namespace is the server's "Nexus Edge" namespace (server.NameSpace).
type namespace struct {
	srv *server.Server
	uri string
	idx uint16
	a   *Adapter
}

func (ns *namespace) Name() string                        { return ns.uri }
func (ns *namespace) ID() uint16                          { return ns.idx }
func (ns *namespace) SetID(i uint16)                      { ns.idx = i }
func (ns *namespace) AddNode(n *server.Node) *server.Node { return n }
func (ns *namespace) Node(*ua.NodeID) *server.Node        { return nil }

// Objects is the namespace's Objects folder, referenced from the server's own.
func (ns *namespace) Objects() *server.Node {
	return server.NewNode(ua.NewNumericNodeID(ns.idx, id.ObjectsFolder), map[ua.AttributeID]*ua.DataValue{
		ua.AttributeIDNodeClass:     server.DataValueFromValue(uint32(ua.NodeClassObject)),
		ua.AttributeIDBrowseName:    server.DataValueFromValue(&ua.QualifiedName{NamespaceIndex: ns.idx, Name: "NexusEdge"}),
		ua.AttributeIDDisplayName:   server.DataValueFromValue(attrs.DisplayName("Nexus Edge", "")),
		ua.AttributeIDDescription:   server.DataValueFromValue(attrs.DisplayName("Nexus Edge - the exported device values", "")),
		ua.AttributeIDEventNotifier: server.DataValueFromValue(int16(0)),
	}, nil, nil)
}

func (ns *namespace) Root() *server.Node { return ns.Objects() }

func good(v any) *ua.DataValue {
	return &ua.DataValue{EncodingMask: ua.DataValueValue | ua.DataValueServerTimestamp | ua.DataValueStatusCode,
		Value: ua.MustVariant(v), ServerTimestamp: time.Now(), Status: ua.StatusOK}
}

func bad(code ua.StatusCode) *ua.DataValue {
	return &ua.DataValue{EncodingMask: ua.DataValueServerTimestamp | ua.DataValueStatusCode, ServerTimestamp: time.Now(), Status: code}
}

// dataType is the OPC UA type of a device value: a number - Double, a switch - Boolean, text - String.
func dataType(v any) *ua.NodeID {
	switch v.(type) {
	case bool:
		return ua.NewNumericNodeID(0, id.Boolean)
	case string:
		return ua.NewNumericNodeID(0, id.String)
	}
	return ua.NewNumericNodeID(0, id.Double)
}

// Attribute implements server.NameSpace.
func (ns *namespace) Attribute(n *ua.NodeID, a ua.AttributeID) *ua.DataValue {
	if n.Type() != ua.NodeIDTypeString {
		if n.IntID() == id.ObjectsFolder {
			if av, err := ns.Objects().Attribute(a); err == nil {
				return av.Value
			}
			if a == ua.AttributeIDNodeID {
				return good(n)
			}
			return bad(ua.StatusBadAttributeIDInvalid)
		}
		return bad(ua.StatusBadNodeIDUnknown)
	}
	it := ns.a.item(n.StringID())
	if it == nil {
		return bad(ua.StatusBadNodeIDUnknown)
	}
	switch a {
	case ua.AttributeIDNodeID:
		return good(n)
	case ua.AttributeIDNodeClass:
		if it.variable {
			return good(int32(ua.NodeClassVariable))
		}
		return good(int32(ua.NodeClassObject))
	case ua.AttributeIDBrowseName:
		return good(&ua.QualifiedName{NamespaceIndex: ns.idx, Name: it.name})
	case ua.AttributeIDDisplayName:
		return good(attrs.DisplayName(it.name, ""))
	case ua.AttributeIDDescription:
		text := it.tag.Description
		if it.variable && it.tag.Unit != "" {
			text = strings.TrimSpace(text + " [" + it.tag.Unit + "]")
		}
		return good(attrs.DisplayName(text, ""))
	case ua.AttributeIDWriteMask, ua.AttributeIDUserWriteMask:
		return good(uint32(0))
	case ua.AttributeIDEventNotifier:
		if it.variable {
			return bad(ua.StatusBadAttributeIDInvalid)
		}
		return good(byte(0))
	}
	if !it.variable {
		return bad(ua.StatusBadAttributeIDInvalid)
	}
	switch a {
	case ua.AttributeIDValue:
		// a device that does not answer (EdgeX DOWN - iot PLAN_LIVENESS.md): OPC UA's own word for it
		if ns.a.values.Down(it.tag.DeviceID) {
			return bad(ua.StatusBadCommunicationError)
		}
		v, ok := ns.a.value(it.tag.DeviceID)
		if !ok {
			return bad(ua.StatusBadWaitingForInitialData)
		}
		ns.a.counted(it.process, false)
		return good(v)
	case ua.AttributeIDDataType:
		v, _ := ns.a.value(it.tag.DeviceID)
		return good(dataType(v))
	case ua.AttributeIDValueRank:
		return good(int32(-1))
	case ua.AttributeIDArrayDimensions:
		return good([]uint32{})
	case ua.AttributeIDAccessLevel, ua.AttributeIDUserAccessLevel:
		level := byte(ua.AccessLevelTypeCurrentRead)
		if it.writable {
			level |= byte(ua.AccessLevelTypeCurrentWrite)
		}
		return good(level)
	case ua.AttributeIDMinimumSamplingInterval:
		return good(float64(ns.a.sampling.Milliseconds()))
	case ua.AttributeIDHistorizing:
		return good(false)
	}
	return bad(ua.StatusBadAttributeIDInvalid)
}

// SetAttribute implements server.NameSpace: a client's write of a value - the device's command.
func (ns *namespace) SetAttribute(n *ua.NodeID, a ua.AttributeID, val *ua.DataValue) ua.StatusCode {
	if n.Type() != ua.NodeIDTypeString {
		return ua.StatusBadNotWritable
	}
	it := ns.a.item(n.StringID())
	if it == nil {
		return ua.StatusBadNodeIDUnknown
	}
	if !it.variable || a != ua.AttributeIDValue {
		return ua.StatusBadNotWritable
	}
	var v any
	if val != nil && val.Value != nil {
		v = val.Value.Value()
	}
	return ns.a.write(it, v)
}

func ref(refType uint32, target *ua.NodeID, browse *ua.QualifiedName, display string, class ua.NodeClass, typeDef uint32) *ua.ReferenceDescription {
	return &ua.ReferenceDescription{
		ReferenceTypeID: ua.NewNumericNodeID(0, refType),
		IsForward:       true,
		NodeID:          ua.NewExpandedNodeID(target, "", 0),
		BrowseName:      browse,
		DisplayName:     attrs.DisplayName(display, ""),
		NodeClass:       class,
		TypeDefinition:  ua.NewNumericExpandedNodeID(0, typeDef),
	}
}

// Browse implements server.NameSpace: the forward references of a node.
func (ns *namespace) Browse(bd *ua.BrowseDescription) *ua.BrowseResult {
	if bd.BrowseDirection == ua.BrowseDirectionInverse {
		return &ua.BrowseResult{StatusCode: ua.StatusGood, References: []*ua.ReferenceDescription{}}
	}
	var children []string
	refType := uint32(id.HasComponent)
	if bd.NodeID.Type() != ua.NodeIDTypeString {
		if bd.NodeID.IntID() != id.ObjectsFolder {
			return &ua.BrowseResult{StatusCode: ua.StatusBadNodeIDUnknown}
		}
		children, refType = ns.a.top(), id.Organizes
	} else {
		it := ns.a.item(bd.NodeID.StringID())
		if it == nil {
			return &ua.BrowseResult{StatusCode: ua.StatusBadNodeIDUnknown}
		}
		children = it.children
	}
	refs := make([]*ua.ReferenceDescription, 0, len(children))
	for _, cid := range children {
		c := ns.a.item(cid)
		if c == nil {
			continue
		}
		class, typeDef := ua.NodeClassObject, uint32(id.FolderType)
		if c.variable {
			class, typeDef = ua.NodeClassVariable, id.BaseDataVariableType
		}
		refs = append(refs, ref(refType, ua.NewStringNodeID(ns.idx, c.id), &ua.QualifiedName{NamespaceIndex: ns.idx, Name: c.name}, c.name, class, typeDef))
	}
	return &ua.BrowseResult{StatusCode: ua.StatusGood, References: refs}
}
