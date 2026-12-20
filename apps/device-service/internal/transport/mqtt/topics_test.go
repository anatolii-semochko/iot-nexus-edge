package mqtt

import "testing"

func TestStatusTopics(t *testing.T) {
	if got := statusSubscription("nexus"); got != "nexus/+/status" {
		t.Fatalf("subscription: %s", got)
	}
	cases := map[string]string{
		"nexus/ai-camera-01/status":       "ai-camera-01",
		"nexus/ai-camera-01/cam/state":    "",
		"other/ai-camera-01/status":       "",
		"nexus/ai-camera-01/status/extra": "",
	}
	for topic, want := range cases {
		if got := nodeOfStatus("nexus", topic); got != want {
			t.Errorf("%s: got %q, want %q", topic, got, want)
		}
	}
}
