// Package config reads the interface-service's settings from the environment
// (the project's .env via docker-compose); unset - the documented fallback.
package config

import (
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"
)

// Config is the service's settings.
type Config struct {
	// APIURL is the Nexus Edge API's base URL inside the stack (http://api:8080)
	APIURL string
	// ServiceToken is SERVICE_API_TOKEN - the API's internal-service credential
	ServiceToken string
	// APITimeout bounds one API request
	APITimeout time.Duration

	// ModbusListen is where the Modbus TCP server listens ("tcp://0.0.0.0:502"); empty - no Modbus server
	ModbusListen string
	// ModbusMaxClients - the most clients connected at once
	ModbusMaxClients uint
	// ModbusIdle - a client silent that long is disconnected
	ModbusIdle time.Duration

	// ConfigRefresh - how often the export maps (the modbus-server processes) are re-read
	ConfigRefresh time.Duration
	// ValuesRefresh - how often the exported devices' values are re-read
	ValuesRefresh time.Duration
	// ReportEvery - how often each process's metrics and warnings are reported
	ReportEvery time.Duration

	// HTTPListen is the status endpoint's address inside the stack (":8080"); empty - none
	HTTPListen string
	// RecentWrites - how many writes from outside the status keeps
	RecentWrites int

	// SparkplugBroker is the MQTT broker the Sparkplug B edge nodes publish to; empty - no Sparkplug adapter
	SparkplugBroker string
	// SparkplugClientID prefixes each edge node's MQTT client id ("<prefix>-<process id>")
	SparkplugClientID string
	// SparkplugUsername / SparkplugPassword - empty for an anonymous broker
	SparkplugUsername, SparkplugPassword string

	// OPCUAPort is the OPC UA server's port in the container; 0 - no OPC UA server
	OPCUAPort int
	// OPCUAAdvertise - the host names the server tells clients to use (its endpoints)
	OPCUAAdvertise []string
	// OPCUANamespaceURI - the namespace of the exported variables
	OPCUANamespaceURI string

	// CANopenVendorID - the CANopen nodes' identity (0x1018:1); 0 - none assigned
	CANopenVendorID uint32
}

// FromEnv reads the settings; a malformed value is an error (never silently a default).
func FromEnv() (Config, error) {
	c := Config{
		APIURL:       strings.TrimRight(strings.TrimSpace(os.Getenv("INTERFACE_API_URL")), "/"),
		ServiceToken: strings.TrimSpace(os.Getenv("SERVICE_API_TOKEN")),
		ModbusListen: strings.TrimSpace(os.Getenv("MODBUS_SERVER_LISTEN")),
		HTTPListen:   strings.TrimSpace(os.Getenv("INTERFACE_HTTP_LISTEN")),

		SparkplugBroker:   strings.TrimSpace(os.Getenv("SPARKPLUG_BROKER_URL")),
		SparkplugClientID: strings.TrimSpace(os.Getenv("SPARKPLUG_CLIENT_ID")),
		SparkplugUsername: strings.TrimSpace(os.Getenv("SPARKPLUG_USERNAME")),
		SparkplugPassword: os.Getenv("SPARKPLUG_PASSWORD"),
	}
	if c.SparkplugClientID == "" {
		c.SparkplugClientID = "nexus-edge"
	}
	if raw := strings.TrimSpace(os.Getenv("OPCUA_LISTEN_PORT")); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n <= 0 || n > 65535 {
			return c, fmt.Errorf("OPCUA_LISTEN_PORT must be a port number, got %q", raw)
		}
		c.OPCUAPort = n
	}
	for _, h := range strings.Split(os.Getenv("OPCUA_ADVERTISE_HOSTS"), ",") {
		if h = strings.TrimSpace(h); h != "" {
			c.OPCUAAdvertise = append(c.OPCUAAdvertise, h)
		}
	}
	if raw := strings.TrimSpace(os.Getenv("CANOPEN_VENDOR_ID")); raw != "" {
		v, err := strconv.ParseUint(strings.TrimPrefix(strings.ToLower(raw), "0x"), 16, 32)
		if err != nil {
			return c, fmt.Errorf("CANOPEN_VENDOR_ID must be a 32-bit hex number, got %q", raw)
		}
		c.CANopenVendorID = uint32(v)
	}
	c.OPCUANamespaceURI = strings.TrimSpace(os.Getenv("OPCUA_NAMESPACE_URI"))
	if c.OPCUANamespaceURI == "" {
		c.OPCUANamespaceURI = "urn:nexus-edge"
	}
	if c.APIURL == "" {
		return c, fmt.Errorf("INTERFACE_API_URL is required")
	}
	if c.ServiceToken == "" {
		return c, fmt.Errorf("SERVICE_API_TOKEN is required")
	}
	var err error
	if c.APITimeout, err = millis("INTERFACE_API_TIMEOUT_MS", 5000); err != nil {
		return c, err
	}
	if c.ConfigRefresh, err = millis("INTERFACE_CONFIG_REFRESH_MS", 10000); err != nil {
		return c, err
	}
	if c.ValuesRefresh, err = millis("INTERFACE_VALUES_REFRESH_MS", 1000); err != nil {
		return c, err
	}
	if c.ReportEvery, err = millis("INTERFACE_REPORT_MS", 5000); err != nil {
		return c, err
	}
	if c.ModbusIdle, err = millis("MODBUS_SERVER_IDLE_MS", 120000); err != nil {
		return c, err
	}
	n, err := positive("MODBUS_SERVER_MAX_CLIENTS", 10)
	if err != nil {
		return c, err
	}
	c.ModbusMaxClients = uint(n)
	if c.RecentWrites, err = positive("INTERFACE_RECENT_WRITES", 50); err != nil {
		return c, err
	}
	return c, nil
}

func positive(key string, fallback int) (int, error) {
	raw := strings.TrimSpace(os.Getenv(key))
	if raw == "" {
		return fallback, nil
	}
	n, err := strconv.Atoi(raw)
	if err != nil || n <= 0 {
		return 0, fmt.Errorf("%s must be a positive integer, got %q", key, raw)
	}
	return n, nil
}

func millis(key string, fallback int) (time.Duration, error) {
	n, err := positive(key, fallback)
	return time.Duration(n) * time.Millisecond, err
}
