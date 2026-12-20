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

// A busy link does not push a quiet one's records out - each link has its own
// ring; a filter's limit counts only what it lets through.
func TestFrameLogPerLinkAndFilter(t *testing.T) {
	l := NewFrameLog(3)
	l.Add(FrameRecord{Transport: "modbus", Link: "tcp://quiet:15020", Devices: []string{"meter-x"}})
	for i := 0; i < 10; i++ {
		l.Add(FrameRecord{Transport: "modbus", Link: "tcp://busy:502", Devices: []string{"grid"}})
	}
	all, last := l.Since(0, 0)
	if last != 11 || len(all) != 4 || all[0].Link != "tcp://quiet:15020" {
		t.Fatalf("per-link rings: last %d, %d records, first %+v", last, len(all), all[0])
	}
	for i := 1; i < len(all); i++ {
		if all[i].Seq <= all[i-1].Seq {
			t.Fatalf("not in Seq order: %+v", all)
		}
	}
	quiet, _ := l.SinceMatching(0, 1, FrameFilter{Devices: []string{"meter-x"}})
	if len(quiet) != 1 || quiet[0].Seq != 1 {
		t.Fatalf("device filter: %+v", quiet)
	}
	busy, _ := l.SinceMatching(0, 2, FrameFilter{Transport: "modbus", Link: "tcp://busy:502"})
	if len(busy) != 2 || busy[1].Seq != 11 {
		t.Fatalf("link filter with limit: %+v", busy)
	}
	none, _ := l.SinceMatching(0, 0, FrameFilter{Transport: "can"})
	if len(none) != 0 {
		t.Fatalf("transport filter: %+v", none)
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
