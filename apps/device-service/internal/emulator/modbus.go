package emulator

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"strings"
	"sync"
	"time"

	"github.com/goburrow/serial"
	mb "github.com/simonvetter/modbus"

	"github.com/anatolii-semochko/iot-nexus-edge/apps/device-service/internal/transport/modbus"
)

// ModbusOptions are the Modbus listeners' limits (the emulator's env).
type ModbusOptions struct {
	MaxClients uint
	Idle       time.Duration
	// SilentHold - how long a silent device keeps a Modbus TCP request unanswered
	SilentHold time.Duration
	// Log reports a line that stopped serving (a serial port lost)
	Log *slog.Logger
}

// A Modbus line listens as one of:
//
//	tcp://0.0.0.0:502          Modbus TCP (MBAP)
//	rtuovertcp://0.0.0.0:5021  RTU frames over TCP - what a serial device server
//	                           (an Ethernet - RS-485 converter) passes on
//	rtu:///dev/ttyUSB1         RTU on a serial port (a bench: a USB - RS-485
//	                           adapter wired to the master's) - baud, parity, stopBits
const (
	schemeTCP        = "tcp://"
	schemeRTUOverTCP = "rtuovertcp://"
	schemeRTU        = "rtu://"
)

// serialPollTimeout is a serial read's wait: the resynchronization's "silence"
// (longer than 3.5 characters at 9600 baud - ~4 ms).
const serialPollTimeout = 10 * time.Millisecond

// modbusLine is a Modbus listener and its units.
type modbusLine struct {
	listen string
	line   *modbus.EmulatedLine
	close  func() error
}

// NewModbusLine builds the units from their maps (the library's or the
// config's own) and starts listening.
func NewModbusLine(cfg ModbusConfig, lib Library, opt ModbusOptions) (Line, error) {
	units := map[uint8]*modbus.EmulatedUnit{}
	for _, u := range cfg.Units {
		if u.Unit < 1 || u.Unit > 247 {
			return nil, fmt.Errorf("unit %d: 1..247", u.Unit)
		}
		if _, dup := units[uint8(u.Unit)]; dup {
			return nil, fmt.Errorf("unit %d twice", u.Unit)
		}
		regs := u.Registers
		if u.NodeType != "" {
			if regs != nil {
				return nil, fmt.Errorf("unit %d: nodeType or registers, not both", u.Unit)
			}
			var err error
			if regs, err = lib.ModbusRegisters(u.NodeType); err != nil {
				return nil, fmt.Errorf("unit %d: %w", u.Unit, err)
			}
		}
		if len(regs) == 0 {
			return nil, fmt.Errorf("unit %d: no register map (nodeType or registers)", u.Unit)
		}
		eu, err := modbus.NewEmulatedUnit(regs)
		if err != nil {
			return nil, fmt.Errorf("unit %d: %w", u.Unit, err)
		}
		units[uint8(u.Unit)] = eu
	}
	if len(units) == 0 {
		return nil, fmt.Errorf("no units")
	}
	line := modbus.NewEmulatedLine(units, opt.SilentHold)
	l := &modbusLine{listen: cfg.Listen, line: line}
	var err error
	switch {
	case strings.HasPrefix(cfg.Listen, schemeTCP):
		srv, serr := mb.NewServer(&mb.ServerConfiguration{URL: cfg.Listen, Timeout: opt.Idle, MaxClients: opt.MaxClients}, line)
		if serr != nil {
			return nil, serr
		}
		err = srv.Start()
		l.close = srv.Stop
	case strings.HasPrefix(cfg.Listen, schemeRTUOverTCP):
		l.close, err = serveRTUOverTCP(strings.TrimPrefix(cfg.Listen, schemeRTUOverTCP), line, opt)
	case strings.HasPrefix(cfg.Listen, schemeRTU):
		l.close, err = serveRTUSerial(strings.TrimPrefix(cfg.Listen, schemeRTU), cfg, line, opt.Log)
	default:
		return nil, fmt.Errorf("listen %q: tcp://, rtuovertcp:// or rtu://", cfg.Listen)
	}
	if err != nil {
		return nil, err
	}
	return l, nil
}

// idleConn closes a connection silent for longer than idle (its read deadline).
type idleConn struct {
	net.Conn
	idle time.Duration
}

func (c idleConn) Read(b []byte) (int, error) {
	if c.idle > 0 {
		_ = c.Conn.SetReadDeadline(time.Now().Add(c.idle))
	}
	return c.Conn.Read(b)
}

// serveRTUOverTCP accepts masters (up to MaxClients at once), each a stream of
// RTU frames; a garbled frame ends its connection (a stream has no silences to
// resynchronize by).
func serveRTUOverTCP(addr string, line *modbus.EmulatedLine, opt ModbusOptions) (func() error, error) {
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		return nil, err
	}
	slots := make(chan struct{}, max(int(opt.MaxClients), 1))
	var wg sync.WaitGroup
	go func() {
		for {
			conn, err := ln.Accept()
			if err != nil {
				return
			}
			select {
			case slots <- struct{}{}:
			default:
				_ = conn.Close()
				continue
			}
			wg.Add(1)
			go func() {
				defer wg.Done()
				defer func() { <-slots }()
				defer conn.Close()
				_ = line.ServeRTU(idleConn{Conn: conn, idle: opt.Idle}, nil)
			}()
		}
	}()
	return ln.Close, nil
}

// serialStream blocks a read until bytes come (the port's reads time out to
// let the resynchronization see the silences).
type serialStream struct{ port serial.Port }

func (s serialStream) Read(b []byte) (int, error) {
	for {
		n, err := s.port.Read(b)
		if errors.Is(err, serial.ErrTimeout) && n == 0 {
			continue
		}
		return n, err
	}
}

func (s serialStream) Write(b []byte) (int, error) { return s.port.Write(b) }

// serveRTUSerial answers on a serial port; a garbled frame is dropped with
// what follows it until the line is silent (the next frame starts after).
func serveRTUSerial(device string, cfg ModbusConfig, line *modbus.EmulatedLine, log *slog.Logger) (func() error, error) {
	parity := strings.ToUpper(cfg.Parity)
	if parity == "" {
		parity = "N"
	}
	if parity != "N" && parity != "E" && parity != "O" {
		return nil, fmt.Errorf("parity %q: N, E or O", cfg.Parity)
	}
	if cfg.Baud <= 0 {
		return nil, fmt.Errorf("a serial line needs its baud")
	}
	stop := cfg.StopBits
	if stop == 0 {
		stop = 1
	}
	port, err := serial.Open(&serial.Config{Address: device, BaudRate: cfg.Baud, DataBits: 8, Parity: parity, StopBits: stop, Timeout: serialPollTimeout})
	if err != nil {
		return nil, err
	}
	resync := func(r *bufio.Reader) {
		_, _ = r.Discard(r.Buffered())
		buf := make([]byte, 256)
		for {
			if n, err := port.Read(buf); n == 0 || err != nil {
				return
			}
		}
	}
	go func() {
		if err := line.ServeRTU(serialStream{port: port}, resync); err != nil && !errors.Is(err, io.EOF) && log != nil {
			log.Error("serial line stopped", "port", device, "error", err)
		}
	}()
	return port.Close, nil
}

func (l *modbusLine) Field(body json.RawMessage) error {
	var v modbus.FieldValue
	if err := json.Unmarshal(body, &v); err != nil {
		return err
	}
	return l.line.Field(v)
}

func (l *modbusLine) Fault(body json.RawMessage) error {
	var req struct {
		Unit uint8 `json:"unit"`
		modbus.Fault
	}
	if err := json.Unmarshal(body, &req); err != nil {
		return err
	}
	return l.line.SetFault(req.Unit, req.Fault)
}

func (l *modbusLine) State() any {
	return map[string]any{"protocol": "modbus", "listen": l.listen, "units": l.line.State()}
}

func (l *modbusLine) Snapshot() ([]byte, bool, error) { return l.line.Snapshot() }

func (l *modbusLine) Restore(data []byte) error { return l.line.Restore(data) }

func (l *modbusLine) Close() error { return l.close() }
