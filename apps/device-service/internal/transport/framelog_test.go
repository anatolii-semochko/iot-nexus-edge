package transport

import "testing"

func TestFrameLogSinceAndWrap(t *testing.T) {
	l := NewFrameLog(3)
	for i := 0; i < 5; i++ {
		l.Add(FrameRecord{Transport: "can", Address: "0x310"})
	}
	all, last := l.Since(0, 0)
	if last != 5 || len(all) != 3 || all[0].Seq != 3 || all[2].Seq != 5 {
		t.Fatalf("wrapped ring: last %d, %d records from seq %d", last, len(all), all[0].Seq)
	}
	after, _ := l.Since(4, 0)
	if len(after) != 1 || after[0].Seq != 5 {
		t.Fatalf("after 4: %+v", after)
	}
	newest, _ := l.Since(0, 2)
	if len(newest) != 2 || newest[0].Seq != 4 {
		t.Fatalf("limit 2: %+v", newest)
	}
}

func TestFrameLogOff(t *testing.T) {
	var nilLog *FrameLog
	nilLog.Add(FrameRecord{})
	if r, last := nilLog.Since(0, 0); len(r) != 0 || last != 0 {
		t.Fatal("a nil log keeps nothing")
	}
	off := NewFrameLog(0)
	off.Add(FrameRecord{})
	if r, _ := off.Since(0, 0); len(r) != 0 {
		t.Fatal("a zero-size log keeps nothing")
	}
}

func TestHex(t *testing.T) {
	if got := HexBytes([]byte{1, 0xA2, 0xFF}); got != "01 A2 FF" {
		t.Fatal(got)
	}
	if got := HexWords([]uint16{0x42, 0xF79A}); got != "0042 F79A" {
		t.Fatal(got)
	}
}
