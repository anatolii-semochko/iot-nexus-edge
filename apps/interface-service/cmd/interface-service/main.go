// The interface-service (iot AGENTS_TO_DO.md 2026-12-18, the Modbus plan's
// stage 2): Nexus Edge seen from outside. A separate service from the
// device-service on purpose - a failing or overloaded outside interface must
// not touch the control loop. Four adapters, each on its own processes' maps
// and one shared cache of the devices' values: the Modbus TCP server
// (modbus-server processes, internal/server), Sparkplug B edge nodes
// (sparkplug-b processes, internal/sparkplug), the OPC UA server
// (opcua-server processes, internal/opcua) and CANopen nodes (canopen-device
// processes, internal/canopen - each on the bus its map names).
package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	mb "github.com/simonvetter/modbus"

	"github.com/anatolii-semochko/iot-nexus-edge/apps/interface-service/internal/api"
	"github.com/anatolii-semochko/iot-nexus-edge/apps/interface-service/internal/canbus"
	"github.com/anatolii-semochko/iot-nexus-edge/apps/interface-service/internal/canopen"
	"github.com/anatolii-semochko/iot-nexus-edge/apps/interface-service/internal/config"
	"github.com/anatolii-semochko/iot-nexus-edge/apps/interface-service/internal/opcua"
	"github.com/anatolii-semochko/iot-nexus-edge/apps/interface-service/internal/server"
	"github.com/anatolii-semochko/iot-nexus-edge/apps/interface-service/internal/sparkplug"
	"github.com/anatolii-semochko/iot-nexus-edge/apps/interface-service/internal/values"
)

func main() {
	log := slog.New(slog.NewTextHandler(os.Stdout, nil))
	cfg, err := config.FromEnv()
	if err != nil {
		log.Error("config", "err", err)
		os.Exit(1)
	}
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	client := api.New(cfg.APIURL, cfg.ServiceToken, cfg.APITimeout)
	cache := values.New(client)

	// the Modbus TCP server
	var srv *server.Server
	if cfg.ModbusListen == "" {
		log.Warn("MODBUS_SERVER_LISTEN is empty - no Modbus TCP server")
	} else {
		srv = server.New(client, cache, log, cfg.RecentWrites)
		mbs, err := mb.NewServer(&mb.ServerConfiguration{URL: cfg.ModbusListen, Timeout: cfg.ModbusIdle, MaxClients: cfg.ModbusMaxClients}, srv)
		if err != nil {
			log.Error("Modbus server", "err", err)
			os.Exit(1)
		}
		if err := mbs.Start(); err != nil {
			log.Error("Modbus server start", "listen", cfg.ModbusListen, "err", err)
			os.Exit(1)
		}
		defer mbs.Stop()
		log.Info("Modbus TCP server listening", "listen", cfg.ModbusListen)
	}

	// the Sparkplug B edge nodes
	var sp *sparkplug.Adapter
	if cfg.SparkplugBroker == "" {
		log.Warn("SPARKPLUG_BROKER_URL is empty - no Sparkplug B edge nodes")
	} else {
		dial := sparkplug.PahoDial(cfg.SparkplugBroker, cfg.SparkplugUsername, cfg.SparkplugPassword, cfg.APITimeout)
		sp = sparkplug.New(client, cache, dial, cfg.SparkplugBroker, cfg.SparkplugClientID, cfg.RecentWrites, log)
		defer sp.Close()
		log.Info("Sparkplug B edge nodes on", "broker", cfg.SparkplugBroker)
	}

	// the OPC UA server
	var ua *opcua.Adapter
	if cfg.OPCUAPort == 0 {
		log.Warn("OPCUA_LISTEN_PORT is empty - no OPC UA server")
	} else {
		ua = opcua.New(client, cache, log, opcua.Options{Port: cfg.OPCUAPort, Advertise: cfg.OPCUAAdvertise, URI: cfg.OPCUANamespaceURI,
			RecentWrites: cfg.RecentWrites, Sampling: cfg.ValuesRefresh})
		if err := ua.Start(ctx); err != nil {
			log.Error("OPC UA server start", "port", cfg.OPCUAPort, "err", err)
			os.Exit(1)
		}
		defer ua.Close()
		log.Info("OPC UA server listening", "endpoint", ua.Endpoint())
	}

	// the CANopen nodes - always on: a process's map names its bus
	co := canopen.New(client, cache, func(bus string) (canbus.Link, error) { return canbus.Open(bus, cfg.APITimeout) },
		cfg.CANopenVendorID, cfg.RecentWrites, log)
	defer co.Close()

	// the state for the Communication -> Interfaces page (the API reads it inside
	// the stack's network; the port is not published)
	if cfg.HTTPListen != "" {
		mux := http.NewServeMux()
		mux.HandleFunc("GET /status", func(w http.ResponseWriter, _ *http.Request) {
			adapters := []map[string]any{}
			if srv != nil {
				maps, clients, writes := srv.Status(cfg.ModbusIdle)
				adapters = append(adapters, map[string]any{"kind": "modbus-tcp", "listen": cfg.ModbusListen, "up": true,
					"maps": nonNil(maps), "clients": nonNil(clients), "writes": nonNil(writes),
					"settings": []setting{{"MODBUS_SERVER_LISTEN", cfg.ModbusListen},
						{"MODBUS_SERVER_MAX_CLIENTS", strconv.Itoa(int(cfg.ModbusMaxClients))},
						{"MODBUS_SERVER_IDLE_MS", strconv.FormatInt(cfg.ModbusIdle.Milliseconds(), 10)}}})
			}
			if sp != nil {
				maps, writes, up := sp.Status()
				adapters = append(adapters, map[string]any{"kind": "sparkplug-b", "listen": cfg.SparkplugBroker, "up": up,
					"maps": nonNil(maps), "clients": []any{}, "writes": nonNil(writes),
					// the broker's password is never shown - only whether a login is set
					"settings": []setting{{"SPARKPLUG_BROKER_URL", cfg.SparkplugBroker},
						{"SPARKPLUG_CLIENT_ID", cfg.SparkplugClientID}, {"SPARKPLUG_USERNAME", cfg.SparkplugUsername}}})
			}
			if ua != nil {
				maps, writes := ua.Status()
				adapters = append(adapters, map[string]any{"kind": "opcua", "listen": ua.Endpoint(), "up": true,
					"maps": nonNil(maps), "clients": []any{}, "writes": nonNil(writes),
					"settings": []setting{{"OPCUA_LISTEN_PORT", strconv.Itoa(cfg.OPCUAPort)},
						{"OPCUA_ADVERTISE_HOSTS", strings.Join(cfg.OPCUAAdvertise, ",")},
						{"OPCUA_NAMESPACE_URI", cfg.OPCUANamespaceURI}}})
			}
			{
				maps, writes, up := co.Status()
				adapters = append(adapters, map[string]any{"kind": "canopen", "listen": "", "up": up,
					"maps": nonNil(maps), "clients": []any{}, "writes": nonNil(writes),
					"settings": []setting{{"CANOPEN_VENDOR_ID", fmt.Sprintf("0x%08X", cfg.CANopenVendorID)}}})
			}
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{"adapters": adapters})
		})
		// a CANopen node's EDS - for a PLC's or a configuration tool's import
		mux.HandleFunc("GET /canopen/eds/{process}", func(w http.ResponseWriter, r *http.Request) {
			pid, err := strconv.Atoi(r.PathValue("process"))
			eds, ok := co.EDS(pid)
			if err != nil || !ok {
				http.NotFound(w, r)
				return
			}
			w.Header().Set("Content-Type", "text/plain; charset=utf-8")
			_, _ = w.Write([]byte(eds))
		})
		hs := &http.Server{Addr: cfg.HTTPListen, Handler: mux, ReadHeaderTimeout: cfg.APITimeout}
		go func() {
			if err := hs.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
				log.Error("status endpoint", "listen", cfg.HTTPListen, "err", err)
			}
		}()
		defer hs.Close()
	}

	// the devices every adapter exports
	deviceIDs := func() []int {
		var lists [][]int
		if srv != nil {
			lists = append(lists, srv.DeviceIDs())
		}
		if sp != nil {
			lists = append(lists, sp.DeviceIDs())
		}
		if ua != nil {
			lists = append(lists, ua.DeviceIDs())
		}
		lists = append(lists, co.DeviceIDs())
		return values.Union(lists...)
	}
	refreshValues := func() {
		if err := cache.Refresh(ctx, deviceIDs()); err != nil {
			log.Warn("reading the values", "err", err)
			return
		}
		if sp != nil {
			sp.Sync()
		}
		if ua != nil {
			ua.Notify()
		}
	}

	// the maps first (then their values at once - not a round of "no value"
	// first), then the values and the reports, each on its own clock; an API
	// that is not up yet is retried on the next round
	every(ctx, cfg.ConfigRefresh, func() {
		ok := true
		if srv != nil {
			if err := srv.RefreshMaps(ctx); err != nil {
				log.Warn("reading the Modbus export maps", "err", err)
				ok = false
			}
		}
		if sp != nil {
			if err := sp.RefreshMaps(ctx); err != nil {
				log.Warn("reading the Sparkplug maps", "err", err)
				ok = false
			}
		}
		if ua != nil {
			if err := ua.RefreshMaps(ctx); err != nil {
				log.Warn("reading the OPC UA maps", "err", err)
				ok = false
			}
		}
		if err := co.RefreshMaps(ctx); err != nil {
			log.Warn("reading the CANopen maps", "err", err)
			ok = false
		}
		if ok {
			refreshValues()
		}
	})
	every(ctx, cfg.ValuesRefresh, refreshValues)
	every(ctx, cfg.ReportEvery, func() {
		if srv != nil {
			srv.Report(ctx)
		}
		if sp != nil {
			sp.Report(ctx)
		}
		if ua != nil {
			ua.Report(ctx)
		}
		co.Report(ctx)
	})
	<-ctx.Done()
	log.Info("stopping")
}

// every runs f now and then every d until ctx ends, in its own goroutine.
func every(ctx context.Context, d time.Duration, f func()) {
	go func() {
		t := time.NewTicker(d)
		defer t.Stop()
		for {
			f()
			select {
			case <-ctx.Done():
				return
			case <-t.C:
			}
		}
	}()
}

// nonNil is an empty list instead of nil (JSON [] rather than null).
func nonNil[T any](v []T) []T {
	if v == nil {
		return []T{}
	}
	return v
}

// setting is one of the service's own settings (env), shown read-only on the
// Interfaces page: a port, a broker, an identity - set where the stack is
// deployed, not in the UI (opening a port outside is that person's decision).
type setting struct {
	Env   string `json:"env"`
	Value string `json:"value"`
}
