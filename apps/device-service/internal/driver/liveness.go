package driver

import (
	"context"
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/edgexfoundry/go-mod-core-contracts/v4/models"

	"github.com/anatolii-semochko/iot-nexus-edge/apps/device-service/internal/transport"
)

// The liveness watch (PLAN_LIVENESS.md, stage 2): a device whose transport
// proves it alive by a repeated frame (transport.HeartbeatSource - CiA 301's
// heartbeat, a node's own heartbeat frame) is set DOWN in EdgeX when that
// frame falls silent longer than its timeout and UP when it comes back -
// EdgeX's own OperatingState, the same one the SDK sets for a device that
// stops answering requests (AllowedFails). Nothing of NexusEdge's own: the
// state lives in core-metadata, its change reaches the API as core-metadata's
// system event.

// envLivenessCheck is how often the watch looks at the heartbeats, ms.
const envLivenessCheck = "LIVENESS_CHECK_MS"

// defaultLivenessCheck - when LIVENESS_CHECK_MS is unset.
const defaultLivenessCheck = 1000

func livenessCheckEvery() (time.Duration, error) {
	raw := strings.TrimSpace(os.Getenv(envLivenessCheck))
	if raw == "" {
		return defaultLivenessCheck * time.Millisecond, nil
	}
	ms, err := strconv.Atoi(raw)
	if err != nil || ms <= 0 {
		return 0, fmt.Errorf("%s must be a positive integer, got %q", envLivenessCheck, raw)
	}
	return time.Duration(ms) * time.Millisecond, nil
}

// watchLiveness runs until ctx ends.
func (d *NexusDriver) watchLiveness(ctx context.Context, every time.Duration) {
	since := map[string]time.Time{} // device -> when its watch began (a node gets one timeout to be heard)
	ticker := time.NewTicker(every)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case now := <-ticker.C:
			seen := map[string]bool{}
			for _, dev := range d.sdk.Devices() {
				if d.checkHeartbeat(dev, now, since) {
					seen[dev.Name] = true
				}
			}
			for name := range since {
				if !seen[name] {
					delete(since, name)
				}
			}
		}
	}
}

// checkHeartbeat sets one device's OperatingState from its heartbeat; false - not watched.
func (d *NexusDriver) checkHeartbeat(dev models.Device, now time.Time, since map[string]time.Time) bool {
	b, err := backendFor(dev.Protocols)
	if err != nil || b.Mode != modePhysical {
		return false
	}
	t, ok := d.transports[b.TransportName]
	if !ok {
		return false
	}
	src, ok := t.(transport.HeartbeatSource)
	if !ok {
		return false
	}
	last, timeout, watched, err := src.Heartbeat(dev.Name, dev.Protocols[protocolTransport])
	if !watched {
		return false
	}
	if err != nil {
		d.lc.Debugf("device %s: heartbeat: %s", dev.Name, err.Error())
		return true
	}
	if _, ok := since[dev.Name]; !ok {
		since[dev.Name] = now
	}
	want := models.OperatingState(models.Down)
	if transport.HeartbeatAlive(now, since[dev.Name], last, timeout) {
		want = models.OperatingState(models.Up)
	}
	if dev.OperatingState == want {
		return true
	}
	if err := d.sdk.UpdateDeviceOperatingState(dev.Name, want); err != nil {
		d.lc.Errorf("device %s: setting OperatingState %s: %s", dev.Name, want, err.Error())
		return true
	}
	if want == models.OperatingState(models.Down) {
		d.lc.Warnf("device %s: no heartbeat for %s - DOWN", dev.Name, timeout)
	} else {
		d.lc.Infof("device %s: heartbeat back - UP", dev.Name)
	}
	return true
}
