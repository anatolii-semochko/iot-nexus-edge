// Package values is the interface-service's one cache of the exported devices'
// values, shared by every adapter: re-read from the API for the union of the
// devices the adapters export, written through when an outside write is done.
package values

import (
	"context"
	"strconv"
	"sync"

	"github.com/anatolii-semochko/iot-nexus-edge/apps/interface-service/internal/api"
)

// Reader is what the cache needs of the API.
type Reader interface {
	Values(ctx context.Context, ids []int) (map[int]api.Value, error)
}

// Cache holds the last values.
type Cache struct {
	api Reader
	mu  sync.RWMutex
	m   map[int]api.Value
}

// New creates an empty cache over the API.
func New(a Reader) *Cache {
	return &Cache{api: a, m: map[int]api.Value{}}
}

// Refresh re-reads the values of ids (none - nothing asked).
func (c *Cache) Refresh(ctx context.Context, ids []int) error {
	if len(ids) == 0 {
		return nil
	}
	v, err := c.api.Values(ctx, ids)
	if err != nil {
		return err
	}
	c.mu.Lock()
	c.m = v
	c.mu.Unlock()
	return nil
}

// Get is a device's last value.
func (c *Cache) Get(id int) (api.Value, bool) {
	c.mu.RLock()
	defer c.mu.RUnlock()
	v, ok := c.m[id]
	return v, ok
}

// Down tells whether a device does not answer (its EdgeX OperatingState is DOWN).
func (c *Cache) Down(id int) bool {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.m[id].Down
}

// Set records a value written from outside (seen at once, before the next refresh).
func (c *Cache) Set(id int, value any) {
	c.mu.Lock()
	c.m[id] = api.Value{Value: value, Source: "write"}
	c.mu.Unlock()
}

// Number is a device value as a number (a boolean - 1 / 0); ok is false for no value.
func Number(v api.Value) (float64, bool) {
	switch x := v.Value.(type) {
	case float64:
		return x, true
	case bool:
		if x {
			return 1, true
		}
		return 0, true
	case string:
		f, err := strconv.ParseFloat(x, 64)
		return f, err == nil
	}
	return 0, false
}

// Union is the devices of several adapters, each once.
func Union(lists ...[]int) []int {
	seen := map[int]bool{}
	var out []int
	for _, l := range lists {
		for _, id := range l {
			if !seen[id] {
				seen[id] = true
				out = append(out, id)
			}
		}
	}
	return out
}
