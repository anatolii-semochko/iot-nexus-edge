// Package transport defines the boundary every physical bus/protocol
// backend must implement. CAN (package transport/can), Modbus TCP / RTU
// (package transport/modbus) and MQTT (package transport/mqtt) implement it;
// the next bus satisfies the same interface without touching internal/driver.
package transport

import (
	"sort"
	"time"

	"github.com/edgexfoundry/go-mod-core-contracts/v4/models"

	sdkModels "github.com/edgexfoundry/device-sdk-go/v4/pkg/models"
)

// PhysicalTransport is one physical bus/protocol a device can be bound to.
// A device names which transport serves it via its `transport.type`
// protocol property (see internal/driver/backend.go); the remaining
// properties in that same block (e.g. CAN's `bus`) are opaque to the driver
// core and interpreted only by the matching PhysicalTransport - each
// transport owns its own resource-to-wire addressing scheme (CAN:
// arbitration ID + byte offset; Modbus: register address; MQTT: topic;
// ...), which cannot be meaningfully unified beyond this Read/Write
// boundary.
type PhysicalTransport interface {
	// Name is the `transport.type` value that selects this transport,
	// e.g. "can".
	Name() string

	// Read and Write serve one device's commands. props is the device's
	// `transport` protocol properties block.
	Read(deviceName string, props models.ProtocolProperties, reqs []sdkModels.CommandRequest) ([]*sdkModels.CommandValue, error)
	Write(deviceName string, props models.ProtocolProperties, reqs []sdkModels.CommandRequest, params []*sdkModels.CommandValue) error

	// Close releases any resources (e.g. open bus connections) shared
	// across every device bound to this transport.
	Close() error
}

// PushTag is the EdgeX event tag every pushed (not polled) reading carries,
// so the Device API's EdgeX-bus bridge (AGENTS.md section 80) can tell a
// device's own push apart from the events EdgeX also emits for every
// ordinary core-command read/write - those already reach the Device API
// through its own read path and must not be processed twice.
const PushTag = "nexusPush"

// Pusher is implemented by a transport whose devices publish values on
// their own (MQTT today), rather than only answering Read. The driver
// keeps each transport's bindings in step with EdgeX's device list, and
// hands it a sink that forwards pushed values to the SDK as async readings
// (AGENTS.md section 80).
type Pusher interface {
	// Bind (re)associates an EdgeX device with its transport properties and
	// the one resource its pushes map to (every Rasbora device is atomic),
	// including that resource's profile attributes (transport-specific
	// options, e.g. MQTT's `mqttPayload: media`).
	Bind(deviceName string, props models.ProtocolProperties, resourceName, valueType string, attributes map[string]any) error
	// Unbind forgets a device - removed, or no longer physical on this transport.
	Unbind(deviceName string)
	// SetPushSink sets where pushed values go. Called once, before any Bind.
	SetPushSink(sink func(*sdkModels.AsyncValues))
}

// LinkStats is one physical link's traffic - a CAN interface, a Modbus TCP
// host, a serial line - for the Communication -> Buses page (served by the
// driver's /api/v3/nexus/buses route).
type LinkStats struct {
	Transport string `json:"transport"`
	Link      string `json:"link"`
	// Up - the link is open now (a CAN interface read, a Modbus connection held)
	Up bool `json:"up"`
	// Received / Sent - CAN frames; Modbus answers / requests
	Received uint64 `json:"received"`
	Sent     uint64 `json:"sent"`
	Errors   uint64 `json:"errors"`
	// Counters - the transport's own (Modbus: timeouts, exceptions, reconnects)
	Counters      map[string]uint64 `json:"counters,omitempty"`
	LastLatencyMs float64           `json:"lastLatencyMs,omitempty"`
	LastActivity  *time.Time        `json:"lastActivity,omitempty"`
	LastError     string            `json:"lastError,omitempty"`
	LastErrorAt   *time.Time        `json:"lastErrorAt,omitempty"`
	// Devices - the EdgeX devices served over the link so far
	Devices []string `json:"devices"`
	// Line - a serial line's speed and framing as the link runs it ("9600 8N1")
	Line string `json:"line,omitempty"`
	// Conflicts - the devices whose own properties ask for another line
	Conflicts []LinkConflict `json:"conflicts,omitempty"`
}

// StatsReporter is implemented by a transport that counts its links' traffic.
type StatsReporter interface {
	Links() []LinkStats
}

// TimePtr is t, or nil for the zero time (never happened).
func TimePtr(t time.Time) *time.Time {
	if t.IsZero() {
		return nil
	}
	return &t
}

// SortedKeys is a set's members in order.
func SortedKeys(set map[string]struct{}) []string {
	out := make([]string, 0, len(set))
	for k := range set {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

// Validator is implemented by a transport that can check a device's own
// properties before EdgeX accepts the device (the driver's ValidateDevice -
// a new device or a changed binding), instead of the first read failing.
// attributes / valueType are its profile's single resource's; nil when the
// profile is not at hand - then only the transport properties are checked.
type Validator interface {
	Validate(deviceName string, props models.ProtocolProperties, valueType string, attributes map[string]any) error
}

// HeartbeatSource is implemented by a transport whose devices prove they are
// alive by a frame they repeat on their own - CiA 301's heartbeat (CANopen
// 0x700+node) or a node's own heartbeat frame - instead of by answering a
// request (PLAN_LIVENESS.md, stage 2). For a device whose properties name such
// a frame it returns when that frame last arrived (zero - not since the bus
// opened) and how long a silence may last (the consumer heartbeat time, CiA
// 301 object 0x1016); watched false - the device names none.
type HeartbeatSource interface {
	Heartbeat(deviceName string, props models.ProtocolProperties) (last time.Time, timeout time.Duration, watched bool, err error)
}

// HeartbeatAlive decides a watched device's liveness: its frame came within
// `timeout`; none yet - alive while the watch itself is younger than `timeout`
// (a node is given one period to be heard after a start, not marked DOWN at once).
func HeartbeatAlive(now, watchedSince, last time.Time, timeout time.Duration) bool {
	if last.IsZero() {
		return now.Sub(watchedSince) <= timeout
	}
	return now.Sub(last) <= timeout
}

// PresenceSource is implemented by a transport whose nodes announce their own
// presence - MQTT's Last Will: a node publishes `online` (retained) on
// connect and registers `offline` as its will, which the broker publishes
// when the node vanishes (Keep Alive). known false - the device's node never
// announced (no status topic): not watched this way.
type PresenceSource interface {
	Presence(deviceName string, props models.ProtocolProperties) (alive bool, known bool)
}

// SampleGap is a break in a node's sample numbers: `missed` samples the node took
// and nobody received (kind gap - the same boot), or the node's restart (kind
// restart: `missed` - the new boot's samples before the first one received; how
// many the old boot took after the last received one can't be known).
type SampleGap struct {
	ID     uint64    `json:"id"`
	Kind   string    `json:"kind"`
	From   time.Time `json:"from"`
	To     time.Time `json:"to"`
	Missed uint32    `json:"missed"`
}

// SamplePoint is one received sample number: the node's boot, the number, when.
type SamplePoint struct {
	BootID uint32    `json:"bootId"`
	Seq    uint32    `json:"seq"`
	At     time.Time `json:"at"`
}

// NodeSamples is what a node's sample numbers say since this service started.
// First - what its client compares with the last one it kept from before.
type NodeSamples struct {
	Transport string      `json:"transport"`
	Bus       string      `json:"bus"`
	Node      string      `json:"node"`
	Devices   []string    `json:"devices"`
	First     SamplePoint `json:"first"`
	Last      SamplePoint `json:"last"`
	Gaps      []SampleGap `json:"gaps"`
}

// SamplesReporter is implemented by a transport whose nodes number their samples.
type SamplesReporter interface {
	Samples() []NodeSamples
}
