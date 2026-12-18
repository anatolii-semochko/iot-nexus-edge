// Package canhub is a software CAN bus (2026-12-18, the CANopen step): a TCP
// server whose clients are the bus's nodes - every frame one client sends (the
// 16 bytes of a SocketCAN can_frame) goes to every other client, as on a bus,
// in the order it came. For a stack without a CAN interface or the right to
// create a virtual one (vcan needs root): the demo on a server.
package canhub

import (
	"io"
	"log/slog"
	"net"
	"sync"
)

// FrameSize is one frame on the wire (SocketCAN's can_frame).
const FrameSize = 16

// Hub is the bus: its clients and the frames between them.
type Hub struct {
	log        *slog.Logger
	maxClients int

	mu      sync.Mutex
	clients map[*client]struct{}
}

type client struct {
	conn net.Conn
	wmu  sync.Mutex
}

// New creates a hub of at most maxClients nodes.
func New(log *slog.Logger, maxClients int) *Hub {
	return &Hub{log: log, maxClients: maxClients, clients: map[*client]struct{}{}}
}

// Serve accepts nodes on l until it is closed.
func (h *Hub) Serve(l net.Listener) error {
	for {
		conn, err := l.Accept()
		if err != nil {
			return err
		}
		h.mu.Lock()
		full := len(h.clients) >= h.maxClients
		c := &client{conn: conn}
		if !full {
			h.clients[c] = struct{}{}
		}
		h.mu.Unlock()
		if full {
			h.log.Warn("the CAN hub is full - a node refused", "from", conn.RemoteAddr())
			_ = conn.Close()
			continue
		}
		h.log.Info("a node joined the bus", "from", conn.RemoteAddr())
		go h.read(c)
	}
}

// read passes each frame of one node to all the others; a node that can't take
// a frame is dropped (a real bus doesn't wait for a dead node either).
func (h *Hub) read(c *client) {
	defer h.drop(c)
	buf := make([]byte, FrameSize)
	for {
		if _, err := io.ReadFull(c.conn, buf); err != nil {
			return
		}
		h.mu.Lock()
		others := make([]*client, 0, len(h.clients))
		for o := range h.clients {
			if o != c {
				others = append(others, o)
			}
		}
		h.mu.Unlock()
		for _, o := range others {
			o.wmu.Lock()
			_, err := o.conn.Write(buf)
			o.wmu.Unlock()
			if err != nil {
				h.drop(o)
			}
		}
	}
}

func (h *Hub) drop(c *client) {
	h.mu.Lock()
	_, ok := h.clients[c]
	delete(h.clients, c)
	h.mu.Unlock()
	if ok {
		_ = c.conn.Close()
		h.log.Info("a node left the bus", "from", c.conn.RemoteAddr())
	}
}

// Nodes is how many nodes are on the bus now.
func (h *Hub) Nodes() int {
	h.mu.Lock()
	defer h.mu.Unlock()
	return len(h.clients)
}
