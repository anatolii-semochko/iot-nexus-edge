// Package emulator is the device emulator (cmd/device-emulator, iot
// PLAN_SIMULATION.md 2026-12-21): devices that stand in for real ones on their
// real protocol, built from their descriptions - a Library node type's
// node.yaml - so a master (Nexus Edge, or any other tool) can't tell them from
// the real thing. A line is one listener (a Modbus TCP port ...) with the
// devices behind it. The model of the world gives the devices what they
// measure over the emulator's own HTTP channel (the field side), and can make
// one fail (no answer, an exception) the way a real one does.
package emulator

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"gopkg.in/yaml.v3"
)

// Config is the emulator's file (EMULATOR_CONFIG):
//
//	lines:
//	  - name: grid            # the line's name - its URL /lines/grid
//	    modbus:
//	      listen: tcp://0.0.0.0:502
//	      units:
//	        - unit: 1
//	          nodeType: grid-meter   # the map from the Library's node.yaml
//	        - unit: 2
//	          registers:             # or the map itself (node.yaml's shape)
//	            temperature: { table: input, register: 0, rawType: int16, scale: 0.1 }
//	  - name: shop-can
//	    canopen:                     # canopen.go
//	      bus: tcp://can-hub:7000
//	      heartbeatMs: 1000
//	      nmtMaster: true
//	      nodes:
//	        - node: 5
//	          nodeType: air-compressor   # node.yaml canopen.objects
//	  - name: device-broker
//	    mqtt:                        # mqtt.go
//	      broker: tcp://device-mqtt-broker:1883
//	      root: ${DEVICE_MQTT_TOPIC_ROOT}   # ${VAR} - the environment
//	      nodes:
//	        - node: ai-camera-01
//	          devices: [{ name: image-caster }, { name: result-receiver, retained: true }]
type Config struct {
	Lines []LineConfig `yaml:"lines"`
}

// LineConfig is one line; exactly one protocol block.
type LineConfig struct {
	Name    string         `yaml:"name"`
	Modbus  *ModbusConfig  `yaml:"modbus"`
	CANopen *CANopenConfig `yaml:"canopen"`
	MQTT    *MQTTConfig    `yaml:"mqtt"`
}

// ModbusConfig is a Modbus line: its listener (modbus.go - tcp://,
// rtuovertcp://, rtu://<serial port>; a serial port's framing) and its units.
type ModbusConfig struct {
	Listen   string       `yaml:"listen"`
	Baud     int          `yaml:"baud"`
	Parity   string       `yaml:"parity"`
	StopBits int          `yaml:"stopBits"`
	Units    []UnitConfig `yaml:"units"`
}

// UnitConfig is one emulated Modbus device.
type UnitConfig struct {
	Unit      int                       `yaml:"unit"`
	NodeType  string                    `yaml:"nodeType"`
	Registers map[string]map[string]any `yaml:"registers"`
}

var lineName = regexp.MustCompile(`^[a-z0-9][a-z0-9-]*$`)

// LoadConfig reads and checks the file.
func LoadConfig(path string) (Config, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return Config{}, err
	}
	var cfg Config
	// ${VAR} - the stack's environment (a topic root, a broker shared with the services)
	if err := yaml.Unmarshal([]byte(os.ExpandEnv(string(data))), &cfg); err != nil {
		return Config{}, fmt.Errorf("%s: %w", path, err)
	}
	if len(cfg.Lines) == 0 {
		return Config{}, fmt.Errorf("%s: no lines", path)
	}
	seen := map[string]bool{}
	for _, l := range cfg.Lines {
		if !lineName.MatchString(l.Name) {
			return Config{}, fmt.Errorf("%s: line name %q - lower-case letters, digits and dashes", path, l.Name)
		}
		if seen[l.Name] {
			return Config{}, fmt.Errorf("%s: line %q twice", path, l.Name)
		}
		seen[l.Name] = true
		blocks := 0
		for _, set := range []bool{l.Modbus != nil, l.CANopen != nil, l.MQTT != nil} {
			if set {
				blocks++
			}
		}
		if blocks != 1 {
			return Config{}, fmt.Errorf("%s: line %q needs one protocol block (modbus, canopen or mqtt)", path, l.Name)
		}
	}
	return cfg, nil
}

// Library reads node types' descriptions (EMULATOR_LIBRARY - the directory of
// <nodeType>/node.yaml, the core's devices/nodes and a project's own).
type Library struct {
	Dirs []string
}

// nodeDescription is the part of a node.yaml the emulator reads.
type nodeDescription struct {
	Modbus struct {
		Registers map[string]map[string]any `yaml:"registers"`
	} `yaml:"modbus"`
}

// ModbusRegisters is a node type's register map (node.yaml modbus.registers).
func (lib Library) ModbusRegisters(nodeType string) (map[string]map[string]any, error) {
	if strings.ContainsAny(nodeType, `/\`) || nodeType == "" || strings.HasPrefix(nodeType, ".") {
		return nil, fmt.Errorf("node type %q", nodeType)
	}
	for _, dir := range lib.Dirs {
		data, err := os.ReadFile(filepath.Join(dir, nodeType, "node.yaml"))
		if os.IsNotExist(err) {
			continue
		}
		if err != nil {
			return nil, err
		}
		var d nodeDescription
		if err := yaml.Unmarshal(data, &d); err != nil {
			return nil, fmt.Errorf("%s node.yaml: %w", nodeType, err)
		}
		if len(d.Modbus.Registers) == 0 {
			return nil, fmt.Errorf("%s node.yaml has no modbus.registers", nodeType)
		}
		return d.Modbus.Registers, nil
	}
	return nil, fmt.Errorf("node type %s not found in the library (%s)", nodeType, strings.Join(lib.Dirs, ", "))
}

// Line is one emulated line, whatever its protocol.
type Line interface {
	// Field puts what a device measures into it (the protocol's own body)
	Field(body json.RawMessage) error
	// Fault makes a device fail, or clears it
	Fault(body json.RawMessage) error
	// State is the line as its status shows it
	State() any
	// Snapshot - the values to keep (changed - false when nothing changed)
	Snapshot() (data []byte, changed bool, err error)
	// Restore takes kept values back
	Restore(data []byte) error
	Close() error
}
