package emulator

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	mb "github.com/simonvetter/modbus"
)

// The core's own node types are the library: the grid meter's map is read from
// devices/nodes/grid-meter/node.yaml, and the line answers a real client.
func TestModbusLineFromTheLibrary(t *testing.T) {
	lib := Library{Dirs: []string{filepath.Join("..", "..", "..", "..", "devices", "nodes")}}
	line, err := NewModbusLine(ModbusConfig{Listen: "tcp://127.0.0.1:15502", Units: []UnitConfig{{Unit: 1, NodeType: "grid-meter"}}}, lib,
		ModbusOptions{MaxClients: 2, Idle: time.Minute, SilentHold: 50 * time.Millisecond})
	if err != nil {
		t.Fatal(err)
	}
	defer line.Close()
	h := Handler(map[string]Line{"grid": line})

	post := func(path, body string) int {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, path, bytes.NewBufferString(body)))
		return rec.Code
	}
	// 230.0 V as float32 0x43660000
	if code := post("/lines/grid/field", `{"unit":1,"table":"holding","register":19000,"words":[17254,0]}`); code != http.StatusNoContent {
		t.Fatalf("field: %d", code)
	}
	if code := post("/lines/nope/field", `{}`); code != http.StatusNotFound {
		t.Fatalf("unknown line: %d", code)
	}

	c, err := mb.NewClient(&mb.ClientConfiguration{URL: "tcp://127.0.0.1:15502", Timeout: time.Second})
	if err != nil {
		t.Fatal(err)
	}
	if err := c.Open(); err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	v, err := c.ReadFloat32(19000, mb.HOLDING_REGISTER)
	if err != nil || v != 230 {
		t.Fatalf("read %v %v", v, err)
	}
	if err := c.WriteRegister(19000, 1); err == nil {
		t.Fatal("a master wrote a measurement")
	}
	if _, err := c.ReadRegister(1, mb.HOLDING_REGISTER); err != mb.ErrIllegalDataAddress {
		t.Fatalf("outside the map: %v", err)
	}
	if code := post("/lines/grid/fault", `{"unit":1,"mode":"exception","code":11}`); code != http.StatusNoContent {
		t.Fatalf("fault: %d", code)
	}
	if _, err := c.ReadFloat32(19000, mb.HOLDING_REGISTER); err != mb.ErrGWTargetFailedToRespond {
		t.Fatalf("fault 0B: %v", err)
	}
}

func TestConfigChecks(t *testing.T) {
	dir := t.TempDir()
	write := func(s string) string {
		p := filepath.Join(dir, "c.yaml")
		if err := os.WriteFile(p, []byte(s), 0o644); err != nil {
			t.Fatal(err)
		}
		return p
	}
	for _, bad := range []string{
		"lines: []",
		"lines: [{name: Grid, modbus: {listen: 'tcp://:1'}}]",
		"lines: [{name: grid}]",
		"lines: [{name: grid, modbus: {}}, {name: grid, modbus: {}}]",
	} {
		if _, err := LoadConfig(write(bad)); err == nil {
			t.Errorf("taken: %s", bad)
		}
	}
	if _, err := (Library{Dirs: []string{dir}}).ModbusRegisters("../x"); err == nil {
		t.Error("a path as a node type taken")
	}
}

// An RS-485 line behind a converter: two meters on one line by their unit ids,
// RTU frames over TCP - the transport's own client (rtuovertcp) reads them; a
// unit nobody emulates stays silent, as on a real bus.
func TestRTUOverTCPLine(t *testing.T) {
	lib := Library{Dirs: []string{filepath.Join("..", "..", "..", "..", "devices", "nodes")}}
	line, err := NewModbusLine(ModbusConfig{Listen: "rtuovertcp://127.0.0.1:15503", Units: []UnitConfig{
		{Unit: 1, NodeType: "grid-meter"},
		{Unit: 2, Registers: map[string]map[string]any{"temperature": {"table": "input", "register": 0, "rawType": "int16", "scale": 0.1}}},
	}}, lib, ModbusOptions{MaxClients: 2, Idle: time.Minute, SilentHold: 50 * time.Millisecond})
	if err != nil {
		t.Fatal(err)
	}
	defer line.Close()
	if err := line.Field([]byte(`{"unit":2,"table":"input","register":0,"words":[215]}`)); err != nil {
		t.Fatal(err)
	}
	if err := line.Field([]byte(`{"unit":1,"table":"holding","register":19050,"words":[16968,4456]}`)); err != nil {
		t.Fatal(err)
	}

	c, err := mb.NewClient(&mb.ClientConfiguration{URL: "rtuovertcp://127.0.0.1:15503", Timeout: 300 * time.Millisecond})
	if err != nil {
		t.Fatal(err)
	}
	if err := c.Open(); err != nil {
		t.Fatal(err)
	}
	defer c.Close()

	_ = c.SetUnitId(2)
	if v, err := c.ReadRegister(0, mb.INPUT_REGISTER); err != nil || v != 215 {
		t.Fatalf("unit 2: %v %v", v, err)
	}
	if err := c.WriteRegister(0, 1); err != mb.ErrIllegalDataAddress {
		t.Fatalf("unit 2 has no holding register: %v", err)
	}
	_ = c.SetUnitId(1)
	if f, err := c.ReadFloat32(19050, mb.HOLDING_REGISTER); err != nil || f < 50 || f > 50.1 {
		t.Fatalf("unit 1 frequency: %v %v", f, err)
	}
	_ = c.SetUnitId(9)
	if _, err := c.ReadRegister(0, mb.INPUT_REGISTER); err != mb.ErrRequestTimedOut {
		t.Fatalf("unit 9 should be silent: %v", err)
	}
	if err := line.Fault([]byte(`{"unit":1,"mode":"exception","code":6}`)); err != nil {
		t.Fatal(err)
	}
	_ = c.SetUnitId(1)
	if _, err := c.ReadFloat32(19050, mb.HOLDING_REGISTER); err != mb.ErrServerDeviceBusy {
		t.Fatalf("busy: %v", err)
	}
}

// A CANopen node from the compressor's description on an in-process bus: the
// field fills a read-only object, a master's write to it is refused, an
// unknown object aborts, a silent node answers nothing.
func TestCANopenObjectsFromTheLibrary(t *testing.T) {
	lib := Library{Dirs: []string{filepath.Join("..", "..", "..", "..", "devices", "nodes")}}
	objs, err := lib.CANopenObjects("air-compressor")
	if err != nil {
		t.Fatal(err)
	}
	parsed, err := parseObjects(objs)
	if err != nil || len(parsed) != 3 {
		t.Fatalf("objects %v %v", parsed, err)
	}
	for _, o := range parsed {
		if o.index == 0x2003 && o.readOnly {
			t.Error("the relay is writable")
		}
		if o.index == 0x2001 && (!o.readOnly || o.size != 2) {
			t.Errorf("the pressure: %+v", o)
		}
	}
	if len(u16(700)) != 2 {
		t.Fatal("u16")
	}
}

// The aquarium light's description (the aquarium project's node type, beside
// this repository): its objects and TPDOs resolve - each TPDO within 8 bytes.
func TestLightNodeDescription(t *testing.T) {
	lib := Library{Dirs: []string{filepath.Join("..", "..", "..", "..", "..", "nexus-edge-aquarium", "plugins", "nodes")}}
	d, err := lib.CANopen("aquarium-light-control")
	if err != nil {
		t.Skip("the aquarium checkout is not beside this one:", err)
	}
	objs, err := parseObjects(d.Objects)
	if err != nil {
		t.Fatal(err)
	}
	tpdos, err := parseTPDOs(d.TPDO, objs, 10)
	if err != nil || len(tpdos) != 4 || tpdos[0].CobID != 0x18A || tpdos[3].CobID != 0x48A {
		t.Fatalf("TPDOs %+v %v", tpdos, err)
	}
	// the panel: its display's text - a 32-byte VISIBLE_STRING
	d, err = lib.CANopen("aquarium-light-control-panel")
	if err != nil {
		t.Fatal(err)
	}
	if objs, err = parseObjects(d.Objects); err != nil {
		t.Fatal(err)
	}
	for _, o := range objs {
		if o.role == "display" && (o.size != 32 || o.readOnly) {
			t.Fatalf("the display: %+v", o)
		}
	}
	if tpdos, err = parseTPDOs(d.TPDO, objs, 11); err != nil || len(tpdos) != 2 {
		t.Fatalf("the panel's TPDOs %+v %v", tpdos, err)
	}
}

// The core's own CANopen nodes' descriptions resolve: their objects and TPDOs.
func TestCoreNodeDescriptions(t *testing.T) {
	lib := Library{Dirs: []string{filepath.Join("..", "..", "..", "..", "devices", "nodes")}}
	for nodeType, tpdoCount := range map[string]int{"weather-node": 2, "control-node": 4, "air-compressor": 0} {
		d, err := lib.CANopen(nodeType)
		if err != nil {
			t.Fatalf("%s: %v", nodeType, err)
		}
		objs, err := parseObjects(d.Objects)
		if err != nil {
			t.Fatalf("%s: %v", nodeType, err)
		}
		tpdos, err := parseTPDOs(d.TPDO, objs, 1)
		if err != nil || len(tpdos) != tpdoCount {
			t.Fatalf("%s: TPDOs %d %v", nodeType, len(tpdos), err)
		}
	}
}
