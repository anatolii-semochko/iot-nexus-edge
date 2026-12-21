package emulator

import (
	"encoding/json"
	"io"
	"net/http"
	"sort"
)

// maxBody bounds a field / fault request's body.
const maxBody = 64 << 10

// Handler is the emulator's field side over HTTP, reached only inside the
// stack's network (never published):
//
//	GET  /lines                  every line's state
//	GET  /lines/{name}           one line's
//	POST /lines/{name}/field     what a device measures (the protocol's body - the device-service sends it)
//	POST /lines/{name}/fault     a device fails or recovers ({unit, mode: none | silent | exception, code})
//	GET  /health
func Handler(lines map[string]Line) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})
	mux.HandleFunc("GET /lines", func(w http.ResponseWriter, _ *http.Request) {
		names := make([]string, 0, len(lines))
		for n := range lines {
			names = append(names, n)
		}
		sort.Strings(names)
		out := make([]any, 0, len(names))
		for _, n := range names {
			out = append(out, map[string]any{"name": n, "state": lines[n].State()})
		}
		writeJSON(w, http.StatusOK, map[string]any{"lines": out})
	})
	mux.HandleFunc("GET /lines/{name}", func(w http.ResponseWriter, r *http.Request) {
		l, ok := lines[r.PathValue("name")]
		if !ok {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "no such line"})
			return
		}
		writeJSON(w, http.StatusOK, l.State())
	})
	post := func(apply func(Line, json.RawMessage) error) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			l, ok := lines[r.PathValue("name")]
			if !ok {
				writeJSON(w, http.StatusNotFound, map[string]string{"error": "no such line"})
				return
			}
			body, err := io.ReadAll(io.LimitReader(r.Body, maxBody))
			if err != nil {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
				return
			}
			if err := apply(l, body); err != nil {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
				return
			}
			w.WriteHeader(http.StatusNoContent)
		}
	}
	mux.HandleFunc("POST /lines/{name}/field", post(Line.Field))
	mux.HandleFunc("POST /lines/{name}/fault", post(Line.Fault))
	return mux
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}
