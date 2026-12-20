// Package api is the interface-service's client of the Nexus Edge API: the
// export maps (the modbus-server processes), the devices' values, a device's
// command as the person a process acts for, and the process's own reports.
package api

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"time"
)

// Client talks to the API as an internal service (X-Service-Token).
type Client struct {
	base  string
	token string
	http  *http.Client
}

// New creates a client of the API at base.
func New(base, token string, timeout time.Duration) *Client {
	return &Client{base: base, token: token, http: &http.Client{Timeout: timeout}}
}

// Process is one process as GET /processes lists it (the fields used here).
type Process struct {
	ID     int             `json:"id"`
	Name   string          `json:"name"`
	Kind   string          `json:"kind"`
	Config json.RawMessage `json:"config"`
}

// Value is one device's value as POST /devices/values answers it.
type Value struct {
	Value  any    `json:"value"`
	At     *int64 `json:"at"`
	Source string `json:"source"`
	// Down - the device's EdgeX OperatingState is DOWN (it does not answer - iot PLAN_LIVENESS.md);
	// each interface says so in its own standard
	Down bool `json:"down,omitempty"`
}

// StatusError is an API answer other than 2xx.
type StatusError struct {
	Status int
	Body   string
}

func (e *StatusError) Error() string {
	return fmt.Sprintf("API answered %d: %s", e.Status, e.Body)
}

// Processes is every process of `kind`.
func (c *Client) Processes(ctx context.Context, kind string) ([]Process, error) {
	var all []Process
	if err := c.do(ctx, http.MethodGet, "/processes", 0, nil, &all); err != nil {
		return nil, err
	}
	out := all[:0]
	for _, p := range all {
		if p.Kind == kind {
			out = append(out, p)
		}
	}
	return out, nil
}

// Values is the current value of each device of ids (unknown ids left out).
func (c *Client) Values(ctx context.Context, ids []int) (map[int]Value, error) {
	var res struct {
		Values map[string]Value `json:"values"`
	}
	if err := c.do(ctx, http.MethodPost, "/devices/values", 0, map[string]any{"ids": ids}, &res); err != nil {
		return nil, err
	}
	out := make(map[int]Value, len(res.Values))
	for k, v := range res.Values {
		id, err := strconv.Atoi(k)
		if err == nil {
			out[id] = v
		}
	}
	return out, nil
}

// Command writes a device's value the way a person's command does (PUT
// /devices/:id - the rights, the command log, the interlocks), as the person
// the process `actingProcess` acts for.
func (c *Client) Command(ctx context.Context, actingProcess, deviceID int, value any) error {
	return c.do(ctx, http.MethodPut, fmt.Sprintf("/devices/%d", deviceID), actingProcess, map[string]any{"value": value}, nil)
}

// Metrics reports a process's metrics (its panel).
func (c *Client) Metrics(ctx context.Context, processID int, metrics map[string]any) error {
	return c.do(ctx, http.MethodPost, fmt.Sprintf("/processes/%d/metrics", processID), 0, metrics, nil)
}

// Warning sets or clears a process's warning flag.
func (c *Client) Warning(ctx context.Context, processID int, warning bool) error {
	return c.do(ctx, http.MethodPost, fmt.Sprintf("/processes/%d/warning", processID), 0, map[string]any{"warning": warning}, nil)
}

// Message is one active warning of a process (WEM).
type Message struct {
	Code  string `json:"code"`
	Level int    `json:"level"`
	Text  string `json:"text"`
}

// Warnings sets the complete list of a process's active warnings.
func (c *Client) Warnings(ctx context.Context, processID int, entries []Message) error {
	if entries == nil {
		entries = []Message{}
	}
	return c.do(ctx, http.MethodPost, fmt.Sprintf("/processes/%d/messages", processID), 0, map[string]any{"type": "warning", "entries": entries}, nil)
}

func (c *Client) do(ctx context.Context, method, path string, actingProcess int, body, out any) error {
	var rd io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return err
		}
		rd = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.base+path, rd)
	if err != nil {
		return err
	}
	req.Header.Set("X-Service-Token", c.token)
	if actingProcess > 0 {
		req.Header.Set("X-Acting-Process", strconv.Itoa(actingProcess))
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	res, err := c.http.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	data, _ := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if res.StatusCode < 200 || res.StatusCode > 299 {
		return &StatusError{Status: res.StatusCode, Body: string(data)}
	}
	if out == nil {
		return nil
	}
	return json.Unmarshal(data, out)
}
