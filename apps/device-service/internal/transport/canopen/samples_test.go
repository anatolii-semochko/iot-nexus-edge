package canopen

import (
	"encoding/binary"
	"io"
	"log/slog"
	"net"
	"testing"
	"time"

	"github.com/edgexfoundry/go-mod-core-contracts/v4/clients/logger"
	"github.com/edgexfoundry/go-mod-core-contracts/v4/models"

	"github.com/anatolii-semochko/rasbora/apps/device-service/internal/canhub"
	"github.com/anatolii-semochko/rasbora/apps/device-service/internal/transport/can"
)

func TestSampleTrack(t *testing.T) {
	at := time.Unix(1000, 0)
	s := &sampleTrack{}
	rx := func(boot, seq uint32) {
		at = at.Add(time.Second)
		s.receive(can.Frame{Data: binary.LittleEndian.AppendUint32(binary.LittleEndian.AppendUint32(nil, boot), seq)}, at)
	}
	want := func(step string, n int, kind string, missed uint32) {
		t.Helper()
		if len(s.gaps) != n {
			t.Fatalf("%s: %d gaps, want %d: %+v", step, len(s.gaps), n, s.gaps)
		}
		if n > 0 && (s.gaps[n-1].Kind != kind || s.gaps[n-1].Missed != missed) {
			t.Fatalf("%s: %+v, want %s %d", step, s.gaps[n-1], kind, missed)
		}
	}
	rx(7, 40)
	rx(7, 41)
	want("in order", 0, "", 0)
	rx(7, 45)
	want("a jump", 1, "gap", 3)
	rx(7, 45)
	rx(7, 44)
	want("a repeated and a late one", 1, "gap", 3)
	rx(7, 46)
	want("in order again", 1, "gap", 3)
	rx(9, 1)
	want("a restart heard from its first sample", 2, "restart", 0)
	rx(11, 60) // a restart whose number is above the last one
	want("a restart, its first 59 not heard", 3, "restart", 59)
	rx(11, 0xFFFFFFFF)
	rx(11, 0xFFFFFFFF)
	n := len(s.gaps)
	s.last.Seq = 0xFFFFFFFF
	rx(11, 0)
	rx(11, 2)
	want("the counter wraps", n+1, "gap", 1)
	s.receive(can.Frame{Data: []byte{1, 2}}, at)
	want("a short frame", n+1, "gap", 1)
}

// An emulated node over the software bus: a cut cable - the same boot and the
// number of the samples missed; a lost power - another boot.
func TestSamplesOverTheBus(t *testing.T) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	go canhub.New(slog.New(slog.NewTextHandler(io.Discard, nil)), 4).Serve(l)
	bus := "tcp://" + l.Addr().String()
	link, err := can.OpenLink(bus)
	if err != nil {
		t.Fatal(err)
	}
	defer link.Close()
	node := NewServer(link, 5, 20*time.Millisecond, 0, 1)
	boot, seq := MapEntry{Index: 0x2004, Size: 4}, MapEntry{Index: 0x2005, Size: 4}
	const period = 20 * time.Millisecond
	if err := node.AddTPDO(TPDO{Number: 1, CobID: 0x185, Event: period, Map: []MapEntry{boot, seq}, Boot: &boot, Samples: &seq}); err != nil {
		t.Fatal(err)
	}
	lc := logger.NewMockClient()
	ct := can.New(lc)
	defer ct.Close()
	tr, err := New(lc, ct)
	if err != nil {
		t.Fatal(err)
	}
	props := models.ProtocolProperties{"bus": bus, "nodeId": "5", "heartbeatTimeoutMs": "3000", "samplesPdo": "1"}
	check := func() {
		if _, _, _, err := tr.Heartbeat("d1", props); err != nil {
			t.Fatal(err)
		}
	}
	check()
	go node.Run()
	until := func(what string, ok func() bool) {
		t.Helper()
		for end := time.Now().Add(3 * time.Second); time.Now().Before(end); time.Sleep(period) {
			check()
			if ok() {
				return
			}
		}
		t.Fatalf("%s: %+v", what, tr.Samples())
	}
	gaps := func() int {
		if s := tr.Samples(); len(s) == 1 {
			return len(s[0].Gaps)
		}
		return -1
	}
	until("the node is heard", func() bool { return gaps() >= 0 && tr.Samples()[0].Last.Seq > 3 })
	before := tr.Samples()[0]
	if before.Devices[0] != "d1" || len(before.Gaps) != 0 {
		t.Fatalf("%+v", before)
	}
	_ = node.SetFault(Fault{Mode: FaultCut})
	time.Sleep(10 * period)
	_ = node.SetFault(Fault{Mode: FaultNone})
	until("a gap", func() bool { return gaps() == 1 })
	g := tr.Samples()[0]
	if g.Gaps[0].Kind != "gap" || g.Gaps[0].Missed < 5 || g.Last.BootID != before.Last.BootID {
		t.Fatalf("a cut cable: %+v", g)
	}
	_ = node.SetFault(Fault{Mode: FaultSilent})
	time.Sleep(5 * period)
	_ = node.SetFault(Fault{Mode: FaultNone})
	until("a restart", func() bool { return gaps() == 2 })
	g = tr.Samples()[0]
	if g.Gaps[1].Kind != "restart" || g.Last.BootID == before.Last.BootID {
		t.Fatalf("a lost power: %+v", g)
	}
}
