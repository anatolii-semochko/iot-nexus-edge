package modbus

import "testing"

// The CRC of the specification's example (Modbus over serial line V1.02):
// read 2 holding registers from 0x006B of unit 0x11 - CRC 0x8776, sent 76 87.
func TestCRC16(t *testing.T) {
	frame := withCRC([]byte{0x11, 0x03, 0x00, 0x6B, 0x00, 0x03})
	if got := frame[len(frame)-2:]; got[0] != 0x76 || got[1] != 0x87 {
		t.Fatalf("crc % X", got)
	}
}
