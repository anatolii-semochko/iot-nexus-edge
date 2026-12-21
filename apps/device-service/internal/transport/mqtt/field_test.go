package mqtt

import "testing"

// A field value is what the device would publish: a media frame's bytes, a value's text.
func TestFieldPayload(t *testing.T) {
	media := map[string]any{attrPayload: payloadMedia}
	if b, err := fieldPayload(media, "aGVsbG8="); err != nil || string(b) != "hello" {
		t.Fatalf("media: %q %v", b, err)
	}
	if _, err := fieldPayload(media, 3.0); err == nil {
		t.Fatal("a number taken as a frame")
	}
	for value, want := range map[any]string{"ok": "ok", true: "true", 21.5: "21.5"} {
		if b, err := fieldPayload(map[string]any{}, value); err != nil || string(b) != want {
			t.Errorf("%v: %q %v", value, b, err)
		}
	}
}
