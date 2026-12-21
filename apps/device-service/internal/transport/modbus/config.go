package modbus

import (
	"fmt"
	"net"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/edgexfoundry/go-mod-core-contracts/v4/models"
	mb "github.com/simonvetter/modbus"
)

// Environment variables tuning every Modbus connection this transport opens.
// Values come from the project's .env via docker-compose; unset - the
// fallbacks below, which suit a LAN Modbus TCP device and a 9600-baud RTU bus.
const (
	// envTimeout bounds one request (send + answer), in milliseconds.
	envTimeout = "MODBUS_TIMEOUT_MS"
	// envRetries is how many times a failed request is repeated (0 - never).
	// A timeout or a dropped connection is retried; a Modbus exception (the
	// device answered "illegal address") is not - it would only repeat.
	envRetries = "MODBUS_RETRIES"

	fallbackTimeout = 1000 * time.Millisecond
	fallbackRetries = 1
)

// serviceConfig is what every device on this transport shares.
type serviceConfig struct {
	Timeout time.Duration
	Retries int
}

func serviceConfigFromEnv() (serviceConfig, error) {
	cfg := serviceConfig{Timeout: fallbackTimeout, Retries: fallbackRetries}
	if raw := strings.TrimSpace(os.Getenv(envTimeout)); raw != "" {
		ms, err := strconv.Atoi(raw)
		if err != nil || ms <= 0 {
			return serviceConfig{}, fmt.Errorf("%s must be a positive integer, got %q", envTimeout, raw)
		}
		cfg.Timeout = time.Duration(ms) * time.Millisecond
	}
	if raw := strings.TrimSpace(os.Getenv(envRetries)); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 0 {
			return serviceConfig{}, fmt.Errorf("%s must be a non-negative integer, got %q", envRetries, raw)
		}
		cfg.Retries = n
	}
	return cfg, nil
}

// Link modes - how the device is reached.
const (
	modeTCP = "tcp"
	modeRTU = "rtu"
	// modeRTUOverTCP - an RS-485 line behind a serial device server (an
	// Ethernet - RS-485 converter in its transparent mode): the RTU frames, CRC
	// and all, over a TCP connection - the line's speed is the converter's
	modeRTUOverTCP = "rtuovertcp"
)

// deviceConfig is one device's Modbus transport properties -
// `protocols.transport` for a device whose `transport.type` is "modbus":
//
//	transport:
//	  type: modbus
//	  mode: tcp            # or rtu, or rtuovertcp (an RS-485 line behind a converter)
//	  host: 192.168.1.50   # tcp, rtuovertcp
//	  port: "502"          # tcp, optional - 502
//	  serial: /dev/ttyUSB0 # rtu
//	  baud: "9600"         # rtu, optional - 9600
//	  parity: N            # rtu, N / E / O, optional - N
//	  stopBits: "1"        # rtu, optional - 1
//	  unitId: "1"          # optional - 1
//	  register: "12"       # the value's place - any key of mapping.go's
//	  rawType: float32     # attributes, overriding the profile's
//
// The place keys serve the same purpose as CAN's device-level canId: every
// NexusEdge device is atomic on one shared profile (NexusEdge-Power, ...),
// and its node's register map (node.yaml `modbus.registers`) says where each
// device's value lives on this particular meter or inverter.
type deviceConfig struct {
	Mode     string
	Host     string
	Port     int
	Serial   string
	Baud     int
	Parity   string
	StopBits int
	UnitID   uint8
	// Place is the device-level mapping keys (mapping.go), over the profile's
	Place map[string]any
}

// Modbus defaults set by the standard and by common practice - not tunables.
const (
	defaultTCPPort  = 502
	defaultBaud     = 9600
	defaultParity   = "N"
	defaultStopBits = 1
	defaultUnitID   = 1
)

func configFrom(props models.ProtocolProperties) (deviceConfig, error) {
	cfg := deviceConfig{
		Mode:     strings.ToLower(str(props, "mode")),
		Port:     defaultTCPPort,
		Baud:     defaultBaud,
		Parity:   defaultParity,
		StopBits: defaultStopBits,
		UnitID:   defaultUnitID,
	}
	if cfg.Mode == "" {
		cfg.Mode = modeTCP
	}

	var err error
	switch cfg.Mode {
	case modeTCP, modeRTUOverTCP:
		cfg.Host = str(props, "host")
		if cfg.Host == "" {
			return deviceConfig{}, fmt.Errorf("Modbus %s transport is missing required %q property", cfg.Mode, "host")
		}
		if cfg.Port, err = intProp(props, "port", cfg.Port, 1, 65535); err != nil {
			return deviceConfig{}, err
		}
	case modeRTU:
		cfg.Serial = str(props, "serial")
		if cfg.Serial == "" {
			return deviceConfig{}, fmt.Errorf("Modbus RTU transport is missing required %q property", "serial")
		}
		if cfg.Baud, err = intProp(props, "baud", cfg.Baud, 300, 1000000); err != nil {
			return deviceConfig{}, err
		}
		if p := strings.ToUpper(str(props, "parity")); p != "" {
			if p != "N" && p != "E" && p != "O" {
				return deviceConfig{}, fmt.Errorf("invalid %q property %q: N, E or O", "parity", p)
			}
			cfg.Parity = p
		}
		if cfg.StopBits, err = intProp(props, "stopBits", cfg.StopBits, 1, 2); err != nil {
			return deviceConfig{}, err
		}
	default:
		return deviceConfig{}, fmt.Errorf("invalid Modbus %q property %q: tcp, rtu or rtuovertcp", "mode", cfg.Mode)
	}

	// 0 is the TCP "this device" id, 248-255 are reserved
	unit, err := intProp(props, "unitId", int(cfg.UnitID), 0, 247)
	if err != nil {
		return deviceConfig{}, err
	}
	cfg.UnitID = uint8(unit)

	for _, key := range placeKeys {
		if v := str(props, key); v != "" {
			if cfg.Place == nil {
				cfg.Place = map[string]any{}
			}
			cfg.Place[key] = v
		}
	}
	return cfg, nil
}

// lineConf is the physical link of a device: a TCP host:port or a serial
// line with its speed and framing - what every device behind it shares.
type lineConf struct {
	Mode     string
	Host     string
	Port     int
	Serial   string
	Baud     int
	Parity   string
	StopBits int
}

func (c deviceConfig) line() lineConf {
	return lineConf{Mode: c.Mode, Host: c.Host, Port: c.Port, Serial: c.Serial, Baud: c.Baud, Parity: c.Parity, StopBits: c.StopBits}
}

// key is the link's name: a TCP host:port, or a serial port - one port is one
// line, whatever speed its devices ask for (the bus record's name for it too).
func (l lineConf) key() string {
	if l.Mode == modeTCP || l.Mode == modeRTUOverTCP {
		return l.Mode + "://" + net.JoinHostPort(l.Host, strconv.Itoa(l.Port))
	}
	return "rtu://" + l.Serial
}

// text is a serial line's speed and framing ("9600 8N1"); empty for TCP.
func (l lineConf) text() string {
	if l.Mode != modeRTU {
		return ""
	}
	return fmt.Sprintf("%d 8%s%d", l.Baud, l.Parity, l.StopBits)
}

// clientConfig is the library's connection configuration for this link.
func (l lineConf) clientConfig(timeout time.Duration) *mb.ClientConfiguration {
	if l.Mode == modeTCP || l.Mode == modeRTUOverTCP {
		return &mb.ClientConfiguration{URL: l.Mode + "://" + net.JoinHostPort(l.Host, strconv.Itoa(l.Port)), Timeout: timeout}
	}
	parity := mb.PARITY_NONE
	switch l.Parity {
	case "E":
		parity = mb.PARITY_EVEN
	case "O":
		parity = mb.PARITY_ODD
	}
	return &mb.ClientConfiguration{
		URL:      "rtu://" + l.Serial,
		Speed:    uint(l.Baud),
		DataBits: 8,
		Parity:   parity,
		StopBits: uint(l.StopBits),
		Timeout:  timeout,
	}
}

func str(props models.ProtocolProperties, key string) string {
	raw, ok := props[key]
	if !ok || raw == nil {
		return ""
	}
	return strings.TrimSpace(fmt.Sprintf("%v", raw))
}

func intProp(props models.ProtocolProperties, key string, fallback, min, max int) (int, error) {
	raw := str(props, key)
	if raw == "" {
		return fallback, nil
	}
	n, err := strconv.Atoi(raw)
	if err != nil || n < min || n > max {
		return 0, fmt.Errorf("invalid %q property %q: an integer %d..%d", key, raw, min, max)
	}
	return n, nil
}

// parseRegister reads a 0-based protocol address, decimal or 0x hex
// ("30001"-style reference numbers are not accepted - they are ambiguous
// between vendors; a register map's offset is written as the protocol sends it).
func parseRegister(raw string) (uint16, error) {
	n, err := strconv.ParseUint(strings.TrimSpace(raw), 0, 16)
	if err != nil {
		return 0, fmt.Errorf("invalid register address %q: 0..65535, decimal or 0x hex", raw)
	}
	return uint16(n), nil
}
