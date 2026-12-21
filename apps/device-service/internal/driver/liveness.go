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

// The liveness watch (PLAN_LIVENESS.md, stages 2-4): a device whose transport
// proves it alive by a repeated frame (transport.HeartbeatSource - CiA 301's
// heartbeat, a node's own heartbeat frame) is set DOWN in EdgeX when that
// frame falls silent longer than its timeout and UP when it comes back; one
// whose node announces itself (transport.PresenceSource - MQTT's Last Will)
// follows that announcement -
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
	// a LOCKED registration is not in use (the API locks the ones no device names) - not watched,
	// so a bus that isn't there is not knocked on every second
	if dev.AdminState == models.Locked {
		return false
	}
	b, err := backendFor(dev.Protocols)
	if err != nil || b.Mode != modePhysical {
		return false
	}
	t, ok := d.transports[b.TransportName]
	if !ok {
		return false
	}
	props := dev.Protocols[protocolTransport]
	want := models.OperatingState(models.Down)
	reason := ""
	if src, ok := t.(transport.PresenceSource); ok {
		// a node that announces itself (MQTT Last Will) - its own word, as soon as the broker passes it
		alive, known := src.Presence(dev.Name, props)
		if !known {
			return false
		}
		if alive {
			want = models.OperatingState(models.Up)
		}
		reason = "its node's status is offline (Last Will)"
	} else if src, ok := t.(transport.HeartbeatSource); ok {
		last, timeout, watched, err := src.Heartbeat(dev.Name, props)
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
		if transport.HeartbeatAlive(now, since[dev.Name], last, timeout) {
			want = models.OperatingState(models.Up)
		}
		reason = fmt.Sprintf("no heartbeat for %s", timeout)
	} else {
		return false
	}
	if dev.OperatingState == want {
		return true
	}
	if err := d.sdk.UpdateDeviceOperatingState(dev.Name, want); err != nil {
		d.lc.Errorf("device %s: setting OperatingState %s: %s", dev.Name, want, err.Error())
		return true
	}
	if want == models.OperatingState(models.Down) {
		d.lc.Warnf("device %s: %s - DOWN", dev.Name, reason)
	} else {
		d.lc.Infof("device %s: alive again - UP", dev.Name)
	}
	return true
}
