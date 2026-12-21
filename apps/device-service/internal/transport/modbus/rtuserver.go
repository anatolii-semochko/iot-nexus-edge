package modbus

import (
	"bufio"
	"encoding/binary"
	"errors"
	"io"

	mb "github.com/simonvetter/modbus"
)

// An emulated line as Modbus RTU (iot PLAN_SIMULATION.md stage 2): the RS-485
// bus's own framing - unit id, function, data, CRC-16 - over a byte stream (an
// RTU-over-TCP connection, as a serial device server passes it on; or a serial
// port). On a shared bus only the addressed device answers: a unit nobody
// emulates, a bad CRC, a silent device and a broadcast (unit 0, writes only)
// get no answer - the master times out, as on a real line.

// Function codes the emulated devices serve.
const (
	fnReadCoils          = 0x01
	fnReadDiscrete       = 0x02
	fnReadHolding        = 0x03
	fnReadInput          = 0x04
	fnWriteCoil          = 0x05
	fnWriteRegister      = 0x06
	fnWriteCoils         = 0x0F
	fnWriteRegisters     = 0x10
	maxReadBits          = 2000
	maxReadRegisters     = 125
	maxWriteBits         = 1968
	maxWriteRegisters    = 123
	exIllegalFunction    = 0x01
	exIllegalDataValue   = 0x03
	exServerDeviceFailure = 0x04
)

// errFraming - the stream lost its frame boundaries (a garbled or unknown request).
var errFraming = errors.New("rtu framing lost")

// crc16 is Modbus's CRC (polynomial 0xA001 reflected, initial 0xFFFF), sent low byte first.
func crc16(data []byte) uint16 {
	crc := uint16(0xFFFF)
	for _, b := range data {
		crc ^= uint16(b)
		for i := 0; i < 8; i++ {
			if crc&1 != 0 {
				crc = crc>>1 ^ 0xA001
			} else {
				crc >>= 1
			}
		}
	}
	return crc
}

func withCRC(frame []byte) []byte {
	c := crc16(frame)
	return append(frame, byte(c), byte(c>>8))
}

// readRTURequest reads one request frame: its length follows from the function
// code (and a write's byte count). A bad CRC or an unknown function loses the
// frame boundaries - errFraming (the caller resynchronizes).
func readRTURequest(r *bufio.Reader) ([]byte, error) {
	head := make([]byte, 2)
	if _, err := io.ReadFull(r, head); err != nil {
		return nil, err
	}
	var rest int
	switch head[1] {
	case fnReadCoils, fnReadDiscrete, fnReadHolding, fnReadInput, fnWriteCoil, fnWriteRegister:
		rest = 4
	case fnWriteCoils, fnWriteRegisters:
		fixed := make([]byte, 5)
		if _, err := io.ReadFull(r, fixed); err != nil {
			return nil, err
		}
		head = append(head, fixed...)
		rest = int(fixed[4])
	default:
		return nil, errFraming
	}
	body := make([]byte, rest+2)
	if _, err := io.ReadFull(r, body); err != nil {
		return nil, err
	}
	frame := append(head, body...)
	n := len(frame) - 2
	if crc16(frame[:n]) != binary.LittleEndian.Uint16(frame[n:]) {
		return nil, errFraming
	}
	return frame[:n], nil
}

func exceptionCode(err error) uint8 {
	for code, e := range exceptionErrors {
		if errors.Is(err, e) {
			return code
		}
	}
	return exServerDeviceFailure
}

// rtuUnit is whether the line answers a unit, and its fault.
func (l *EmulatedLine) rtuUnit(unit uint8) (bool, Fault) {
	l.mu.Lock()
	defer l.mu.Unlock()
	_, ok := l.units[unit]
	return ok, l.faults[unit]
}

// answerRTU is the response PDU to a request PDU (unit, function, data), or nil - no answer.
func (l *EmulatedLine) answerRTU(req []byte) []byte {
	unit, fn, data := req[0], req[1], req[2:]
	if unit == 0 {
		// a broadcast: every unit takes a write, nobody answers
		if fn == fnWriteCoil || fn == fnWriteRegister || fn == fnWriteCoils || fn == fnWriteRegisters {
			l.mu.Lock()
			ids := make([]uint8, 0, len(l.units))
			for id := range l.units {
				ids = append(ids, id)
			}
			l.mu.Unlock()
			for _, id := range ids {
				l.executeRTU(id, fn, data)
			}
		}
		return nil
	}
	known, fault := l.rtuUnit(unit)
	if !known || fault.Mode == FaultSilent {
		return nil
	}
	if fault.Mode == FaultException {
		return []byte{unit, fn | 0x80, fault.Code}
	}
	out, err := l.executeRTU(unit, fn, data)
	if err != nil {
		return []byte{unit, fn | 0x80, exceptionCode(err)}
	}
	return append([]byte{unit, fn}, out...)
}

// executeRTU runs one function for a unit: the response's data, or a Modbus error.
func (l *EmulatedLine) executeRTU(unit, fn uint8, data []byte) ([]byte, error) {
	if len(data) < 4 {
		return nil, mb.ErrIllegalDataValue
	}
	addr := binary.BigEndian.Uint16(data[0:2])
	qty := binary.BigEndian.Uint16(data[2:4])
	switch fn {
	case fnReadCoils, fnReadDiscrete:
		if qty < 1 || qty > maxReadBits {
			return nil, mb.ErrIllegalDataValue
		}
		table := map[uint8]string{fnReadCoils: tableCoil, fnReadDiscrete: tableDiscrete}[fn]
		bits, err := l.bitsOf(table, unit, addr, qty, false, nil)
		if err != nil {
			return nil, err
		}
		packed := make([]byte, (len(bits)+7)/8)
		for i, b := range bits {
			if b {
				packed[i/8] |= 1 << (i % 8)
			}
		}
		return append([]byte{byte(len(packed))}, packed...), nil
	case fnReadHolding, fnReadInput:
		if qty < 1 || qty > maxReadRegisters {
			return nil, mb.ErrIllegalDataValue
		}
		table := map[uint8]string{fnReadHolding: tableHolding, fnReadInput: tableInput}[fn]
		regs, err := l.registers(table, unit, addr, qty, false, nil)
		if err != nil {
			return nil, err
		}
		out := []byte{byte(2 * len(regs))}
		for _, r := range regs {
			out = binary.BigEndian.AppendUint16(out, r)
		}
		return out, nil
	case fnWriteCoil:
		// the value is 0xFF00 (on) or 0x0000 (off) - nothing else
		if qty != 0xFF00 && qty != 0 {
			return nil, mb.ErrIllegalDataValue
		}
		if _, err := l.bitsOf(tableCoil, unit, addr, 1, true, []bool{qty == 0xFF00}); err != nil {
			return nil, err
		}
		return data[:4], nil
	case fnWriteRegister:
		if _, err := l.registers(tableHolding, unit, addr, 1, true, []uint16{qty}); err != nil {
			return nil, err
		}
		return data[:4], nil
	case fnWriteCoils:
		if qty < 1 || qty > maxWriteBits || len(data) < 5 || int(data[4]) != (int(qty)+7)/8 || len(data) != 5+int(data[4]) {
			return nil, mb.ErrIllegalDataValue
		}
		bits := make([]bool, qty)
		for i := range bits {
			bits[i] = data[5+i/8]&(1<<(i%8)) != 0
		}
		if _, err := l.bitsOf(tableCoil, unit, addr, qty, true, bits); err != nil {
			return nil, err
		}
		return data[:4], nil
	case fnWriteRegisters:
		if qty < 1 || qty > maxWriteRegisters || len(data) < 5 || int(data[4]) != 2*int(qty) || len(data) != 5+int(data[4]) {
			return nil, mb.ErrIllegalDataValue
		}
		regs := make([]uint16, qty)
		for i := range regs {
			regs[i] = binary.BigEndian.Uint16(data[5+2*i:])
		}
		if _, err := l.registers(tableHolding, unit, addr, qty, true, regs); err != nil {
			return nil, err
		}
		return data[:4], nil
	}
	return nil, mb.ErrIllegalFunction
}

// ServeRTU answers RTU requests on a byte stream until it ends. resync is
// called when the frame boundaries are lost: nil - the stream is given up (a
// TCP connection, closed by the caller); a serial line discards until silence.
func (l *EmulatedLine) ServeRTU(stream io.ReadWriter, resync func(*bufio.Reader)) error {
	r := bufio.NewReader(stream)
	for {
		req, err := readRTURequest(r)
		if errors.Is(err, errFraming) {
			if resync == nil {
				return err
			}
			resync(r)
			continue
		}
		if err != nil {
			return err
		}
		if res := l.answerRTU(req); res != nil {
			if _, err := stream.Write(withCRC(res)); err != nil {
				return err
			}
		}
	}
}
