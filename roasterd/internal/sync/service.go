// http surface of the sync channel (contract §6): an ingest endpoint the peer
// pushes to and a changes feed the peer pulls. registered only when credentials
// are configured -- a standalone install has no /sync routes at all.
package sync

import (
	"encoding/json"
	"io"
	"log"
	"net/http"
	"strconv"
	"sync"
	"sync/atomic"
)

type Service struct {
	cfg Config
	Log *Log

	// mu guards activeOrder (the order this roaster has claimed, which the
	// roast lifecycle attaches its events to -- see orders.go) and cursor (how
	// far we've read the peer's changes feed -- see reconcile.go).
	mu          sync.Mutex
	activeOrder string
	cursor      int64

	// rejected counts inbound events refused before application: claimed a
	// source other than the store, or failed validation (validate.go).
	rejected atomic.Int64
}

// RejectedEvents is how many inbound events were refused before application.
func (s *Service) RejectedEvents() int64 { return s.rejected.Load() }

// admit decides whether an inbound event from the peer may be applied. the peer
// is the store: it may only deliver events it originated (§3), so anything
// claiming another source -- in particular our own "pzy-tab" -- is refused
// rather than trusted on its say-so. how is how it arrived, for the log.
func (s *Service) admit(e *Event, how string) bool {
	if err := validateEvent(e); err != nil {
		s.rejected.Add(1)
		log.Printf("sync: rejected %s event %q: %v", how, clip(e.EventID), err)
		return false
	}
	if e.Source != SourceStore {
		s.rejected.Add(1)
		log.Printf("sync: rejected %s event %q: source %q is not %q", how, clip(e.EventID), clip(e.Source), SourceStore)
		return false
	}
	return true
}

func NewService(cfg Config) *Service {
	return &Service{cfg: cfg, Log: NewLog()}
}

func (s *Service) Register(mux *http.ServeMux) {
	mux.HandleFunc("POST /sync/fulfillment/events", s.requireAuth(s.handleIngest))
	mux.HandleFunc("GET /sync/fulfillment/changes", s.requireAuth(s.handleChanges))
}

type ingestResult struct {
	EventID string      `json:"event_id"`
	Outcome string      `json:"outcome"`
	Order   *OrderState `json:"order,omitempty"`
}

// handleIngest accepts a single event or {"events": [...]} (§6.2). idempotent
// on event_id; duplicates are the normal case and never 4xx.
func (s *Service) handleIngest(w http.ResponseWriter, r *http.Request) {
	body, err := io.ReadAll(r.Body)
	if err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}

	var batch struct {
		Events []Event `json:"events"`
	}
	if err := json.Unmarshal(body, &batch); err != nil || len(batch.Events) == 0 {
		// not a batch envelope -- try as a single event
		var single Event
		if err := json.Unmarshal(body, &single); err != nil || single.EventID == "" {
			http.Error(w, "malformed event", http.StatusBadRequest)
			return
		}
		batch.Events = []Event{single}
	}

	if len(batch.Events) > maxBatchEvents {
		http.Error(w, "too many events in batch", http.StatusRequestEntityTooLarge)
		return
	}

	results := make([]ingestResult, 0, len(batch.Events))
	for _, e := range batch.Events {
		if !s.admit(&e, "pushed") {
			// generic answer: the peer learns the event was not applied, not why.
			id := e.EventID
			if !validID(id, maxEventIDLen) {
				id = ""
			}
			results = append(results, ingestResult{EventID: id, Outcome: OutcomeIgnored})
			continue
		}
		outcome, order := s.Log.Apply(e)
		if outcome == OutcomeIgnored {
			log.Printf("sync: ignored event %q (type=%q order=%q)", e.EventID, clip(e.Type), e.OrderID)
		}
		results = append(results, ingestResult{EventID: e.EventID, Outcome: outcome, Order: order})
	}

	writeJSON(w, map[string]any{"results": results})
}

// handleChanges serves the pull/reconcile feed (§6.1).
func (s *Service) handleChanges(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	var since int64
	if v := q.Get("since"); v != "" {
		n, err := strconv.ParseInt(v, 10, 64)
		if err != nil || n < 0 {
			http.Error(w, "invalid since", http.StatusBadRequest)
			return
		}
		since = n
	}
	limit := defQueryLimit
	if v := q.Get("limit"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 {
			http.Error(w, "invalid limit", http.StatusBadRequest)
			return
		}
		limit = min(n, maxQueryLimit)
	}

	events, next, hasMore := s.Log.Changes(since, limit)
	if events == nil {
		events = []StoredEvent{}
	}
	writeJSON(w, map[string]any{"events": events, "next_cursor": next, "has_more": hasMore})
}

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(v)
}
