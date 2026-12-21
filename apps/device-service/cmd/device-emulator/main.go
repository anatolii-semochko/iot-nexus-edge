// Command device-emulator stands in for real field devices on their real
// protocols (internal/emulator; iot PLAN_SIMULATION.md, 2026-12-21) - the
// demo's and a test bench's "plant behind the bus". Each line of its config is
// a listener with devices built from their descriptions; the model of the world
// fills what they measure over its HTTP field side (the device-service sends it
// for a bus record whose `emulator` is a line's URL).
//
// Env: EMULATOR_CONFIG (the lines - required), EMULATOR_LIBRARY (directories of
// <nodeType>/node.yaml, ":"-separated), EMULATOR_HTTP_LISTEN (the field side,
// e.g. :8090), EMULATOR_STATE_DIR (optional - the values kept across restarts,
// a file per line) with EMULATOR_SAVE_SECONDS, EMULATOR_MODBUS_MAX_CLIENTS,
// EMULATOR_MODBUS_IDLE_SECONDS, EMULATOR_SILENT_HOLD_MS (how long a "silent"
// device holds a request).
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/anatolii-semochko/iot-nexus-edge/apps/device-service/internal/emulator"
)

func envInt(name string, fallback int) (int, error) {
	raw := strings.TrimSpace(os.Getenv(name))
	if raw == "" {
		return fallback, nil
	}
	n, err := strconv.Atoi(raw)
	if err != nil || n <= 0 {
		return 0, fmt.Errorf("%s must be a positive integer, got %q", name, raw)
	}
	return n, nil
}

// Fallbacks for an unset env - a demo's sizes.
const (
	fallbackMaxClients = 8
	fallbackIdleS      = 300
	fallbackSaveS      = 60
	fallbackSilentMs   = 30000
)

func main() {
	log := slog.New(slog.NewTextHandler(os.Stdout, nil))
	if err := run(log); err != nil {
		log.Error("device-emulator", "error", err)
		os.Exit(1)
	}
}

func run(log *slog.Logger) error {
	cfgPath := strings.TrimSpace(os.Getenv("EMULATOR_CONFIG"))
	listen := strings.TrimSpace(os.Getenv("EMULATOR_HTTP_LISTEN"))
	if cfgPath == "" || listen == "" {
		return errors.New("EMULATOR_CONFIG and EMULATOR_HTTP_LISTEN are required")
	}
	cfg, err := emulator.LoadConfig(cfgPath)
	if err != nil {
		return err
	}
	var lib emulator.Library
	for _, d := range strings.Split(os.Getenv("EMULATOR_LIBRARY"), ":") {
		if d = strings.TrimSpace(d); d != "" {
			lib.Dirs = append(lib.Dirs, d)
		}
	}
	maxClients, err := envInt("EMULATOR_MODBUS_MAX_CLIENTS", fallbackMaxClients)
	if err != nil {
		return err
	}
	idle, err := envInt("EMULATOR_MODBUS_IDLE_SECONDS", fallbackIdleS)
	if err != nil {
		return err
	}
	silent, err := envInt("EMULATOR_SILENT_HOLD_MS", fallbackSilentMs)
	if err != nil {
		return err
	}
	saveS, err := envInt("EMULATOR_SAVE_SECONDS", fallbackSaveS)
	if err != nil {
		return err
	}
	stateDir := strings.TrimSpace(os.Getenv("EMULATOR_STATE_DIR"))
	opt := emulator.ModbusOptions{MaxClients: uint(maxClients), Idle: time.Duration(idle) * time.Second, SilentHold: time.Duration(silent) * time.Millisecond, Log: log}

	lines := map[string]emulator.Line{}
	defer func() {
		for _, l := range lines {
			_ = l.Close()
		}
	}()
	for _, lc := range cfg.Lines {
		var l emulator.Line
		var err error
		switch {
		case lc.Modbus != nil:
			l, err = emulator.NewModbusLine(*lc.Modbus, lib, opt)
		case lc.CANopen != nil:
			l, err = emulator.NewCANopenLine(*lc.CANopen, lib, log)
		default:
			l, err = emulator.NewMQTTLine(*lc.MQTT, log)
		}
		if err != nil {
			return fmt.Errorf("line %s: %w", lc.Name, err)
		}
		lines[lc.Name] = l
		if stateDir != "" {
			if data, err := os.ReadFile(statePath(stateDir, lc.Name)); err == nil {
				if err := l.Restore(data); err != nil {
					log.Warn("kept values not restored", "line", lc.Name, "error", err)
				}
			}
		}
		log.Info("line up", "line", lc.Name)
	}

	srv := &http.Server{Addr: listen, Handler: emulator.Handler(lines), ReadHeaderTimeout: 5 * time.Second}
	go func() {
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Error("field side", "error", err)
			os.Exit(1)
		}
	}()
	log.Info("field side up", "listen", listen)

	save := func() {
		if stateDir == "" {
			return
		}
		for name, l := range lines {
			data, changed, err := l.Snapshot()
			if err == nil && changed {
				err = writeAtomic(statePath(stateDir, name), data)
			}
			if err != nil {
				log.Warn("values not kept", "line", name, "error", err)
			}
		}
	}
	stop := make(chan os.Signal, 1)
	signal.Notify(stop, syscall.SIGINT, syscall.SIGTERM)
	tick := time.NewTicker(time.Duration(saveS) * time.Second)
	defer tick.Stop()
	for {
		select {
		case <-tick.C:
			save()
		case <-stop:
			save()
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			return srv.Shutdown(ctx)
		}
	}
}

func statePath(dir, line string) string { return filepath.Join(dir, line+".json") }

func writeAtomic(path string, data []byte) error {
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}
