package main

import (
	"net/http"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

type channelEvent struct {
	Type         string       `json:"type"`
	Sessions     any          `json:"sessions,omitempty"`
	Session      *sessionInfo `json:"session,omitempty"`
	ID           string       `json:"id,omitempty"`
	LastOutputAt int64        `json:"lastOutputAt,omitempty"`
	Bell         bool         `json:"bell,omitempty"`
	Directory    string       `json:"directory,omitempty"`
}

type eventHub struct {
	mu      sync.Mutex
	clients map[*websocket.Conn]chan channelEvent
}

func newEventHub() *eventHub {
	return &eventHub{clients: make(map[*websocket.Conn]chan channelEvent)}
}

func (h *eventHub) publish(event channelEvent) {
	if h == nil {
		return
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	for conn, queue := range h.clients {
		select {
		case queue <- event:
		default:
			_ = conn.Close()
			delete(h.clients, conn)
		}
	}
}

func (h *eventHub) close() {
	if h == nil {
		return
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	for conn := range h.clients {
		_ = conn.Close()
		delete(h.clients, conn)
	}
}

func (w *worker) registerChannel(mux *http.ServeMux) {
	mux.HandleFunc("GET /ws/channel", func(out http.ResponseWriter, req *http.Request) {
		conn, err := upgrade.Upgrade(out, req, nil)
		if err != nil {
			return
		}
		defer conn.Close()
		queue := make(chan channelEvent, 128)
		w.events.mu.Lock()
		w.events.clients[conn] = queue
		w.events.mu.Unlock()
		done := make(chan struct{})
		defer func() {
			close(done)
			w.events.mu.Lock()
			delete(w.events.clients, conn)
			w.events.mu.Unlock()
		}()

		queue <- channelEvent{Type: "sessions.snapshot", Sessions: w.terminals.list()}
		if rows, err := w.codexSessions(); err == nil {
			queue <- channelEvent{Type: "history.updated", Sessions: rows}
		}

		go func() {
			ping := time.NewTicker(15 * time.Second)
			defer ping.Stop()
			for {
				select {
				case event := <-queue:
					_ = conn.SetWriteDeadline(time.Now().Add(5 * time.Second))
					if conn.WriteJSON(event) != nil {
						_ = conn.Close()
						return
					}
				case <-ping.C:
					_ = conn.SetWriteDeadline(time.Now().Add(5 * time.Second))
					if conn.WriteMessage(websocket.PingMessage, nil) != nil {
						_ = conn.Close()
						return
					}
				case <-done:
					return
				}
			}
		}()

		conn.SetReadLimit(64 * 1024)
		for {
			if _, _, err := conn.ReadMessage(); err != nil {
				return
			}
		}
	})
}
