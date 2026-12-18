package can

import (
	"io"
	"log/slog"
	"net"
	"testing"
	"time"

	"github.com/edgexfoundry/go-mod-core-contracts/v4/clients/logger"

	"github.com/anatolii-semochko/iot-nexus-edge/apps/device-service/internal/canhub"
)

// Two nodes on the software bus: a request from one, the answer from the
// other (Transport.Exchange), the sender never hearing itself.
func TestExchangeOverTheHub(t *testing.T) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	go canhub.New(slog.New(slog.NewTextHandler(io.Discard, nil)), 4).Serve(l)
	bus := "tcp://" + l.Addr().String()

	// the other node: answers 0x601 with 0x581, echoing the first byte + 1
	peer, err := dialHub(l.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer peer.Close()
	go func() {
		for {
			f, err := peer.Receive()
			if err != nil {
				return
			}
			if f.ID == 0x601 {
				_ = peer.Send(Frame{ID: 0x581, Data: []byte{f.Data[0] + 1, 0, 0, 0, 0, 0, 0, 0}})
			}
		}
	}()

	tr := New(logger.NewMockClient())
	defer tr.Close()
	time.Sleep(50 * time.Millisecond) // both joined
	ans, err := tr.Exchange(bus, "drive", Frame{ID: 0x601, Data: []byte{0x40, 0, 0x10, 0, 0, 0, 0, 0}}, 0x581, time.Second)
	if err != nil || ans.Data[0] != 0x41 {
		t.Fatalf("answer %+v %v", ans, err)
	}
	if _, err := tr.Exchange(bus, "drive", Frame{ID: 0x602, Data: []byte{1}}, 0x582, 100*time.Millisecond); err == nil {
		t.Error("no one answers 0x602 - expected a timeout")
	}
	st := tr.Links()
	if len(st) != 1 || st[0].Link != bus || st[0].Sent != 2 || st[0].Received != 1 || st[0].Errors != 1 {
		t.Errorf("stats %+v", st)
	}
}
