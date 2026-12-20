package transport

import (
	"testing"
	"time"
)

func TestHeartbeatAlive(t *testing.T) {
	start := time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)
	timeout := 3 * time.Second
	cases := []struct {
		name string
		now  time.Time
		last time.Time
		want bool
	}{
		{"none yet, within the first timeout", start.Add(2 * time.Second), time.Time{}, true},
		{"none yet, the first timeout passed", start.Add(4 * time.Second), time.Time{}, false},
		{"a fresh frame", start.Add(10 * time.Second), start.Add(9 * time.Second), true},
		{"silent longer than the timeout", start.Add(10 * time.Second), start.Add(6 * time.Second), false},
		{"exactly the timeout", start.Add(10 * time.Second), start.Add(7 * time.Second), true},
	}
	for _, c := range cases {
		if got := HeartbeatAlive(c.now, start, c.last, timeout); got != c.want {
			t.Errorf("%s: got %v, want %v", c.name, got, c.want)
		}
	}
}
