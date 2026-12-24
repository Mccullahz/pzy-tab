// outbound side of the sync channel: push events we originate to the peer's ingest and pull its changes feed to reconcile (-6.3). every request carries the bearer token and an hmac signature over the raw body -- the same checks we enforce inbound. no-ops entirely when no peer url is configured.
package sync

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"mime"
	"net/http"
	"strconv"
	"time"
)

// httpClient never follows redirects: a 3xx would otherwise re-send our bearer
// token and signature (and, on 307/308, the signed body) to wherever the peer
// -- or anyone in the path -- points it. a redirect surfaces as a non-200.
var httpClient = &http.Client{
	Timeout: 10 * time.Second,
	CheckRedirect: func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	},
}

func (s *Service) canReachPeer() bool {
	return s.cfg.PeerURL != ""
}

// PushEvents delivers events to the peer's ingest endpoint. failures are safe to ignore transiently -- the peer's periodic pull of our /changes feed reconciles anything missed.
func (s *Service) PushEvents(ctx context.Context, events []Event) error {
	if !s.canReachPeer() || len(events) == 0 {
		return nil
	}

	body, err := json.Marshal(map[string]any{"events": events})
	if err != nil {
		return err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, s.cfg.PeerURL+"/sync/fulfillment/events", bytes.NewReader(body))
	if err != nil {
		return err
	}
	s.authorize(req, body)
	req.Header.Set("Content-Type", "application/json")

	resp, err := httpClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("peer ingest returned %q", clip(resp.Status))
	}

	// a 200 is not success on its own: -6.2 reports the fate of each event in the body, and a peer that rejected ours still answers 200. treating the status alone as delivery loses roast progress silently.
	var reply struct {
		Results []struct {
			EventID string `json:"event_id"`
			Outcome string `json:"outcome"`
		} `json:"results"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, maxBodyBytes)).Decode(&reply); err != nil {
		return fmt.Errorf("peer ingest returned an unreadable body: %w", err)
	}
	for _, r := range reply.Results {
		switch r.Outcome {
		case OutcomeApplied, OutcomeDuplicate:
			// both mean the peer holds the event; duplicates are normal (-6.2)
		default:
			// ignored/error: the peer refused it. surfacing this is the whole point -- it's a contract mismatch, not a transient network blip, and retrying the same body won't fix it.
			return fmt.Errorf("peer rejected event %q: outcome=%q", clip(r.EventID), clip(r.Outcome))
		}
	}
	return nil
}

// PullChanges fetches one page of the peer's changes feed and applies it
// locally. returns the cursor to persist once the batch is applied.
//
// the page is checked as a whole before anything is applied, and a page that
// breaks the feed contract (§6.1) is rejected without advancing the cursor:
// at most pullLimit events, each with a seq > since in ascending order, and a
// next_cursor equal to the last seq (or since when empty). the last rule is
// what stops a bogus huge cursor from silently skipping every future order.
// individual events that fail validation or claim a non-store source are
// skipped (and counted) without failing the page.
func (s *Service) PullChanges(ctx context.Context, since int64) (next int64, hasMore bool, err error) {
	if !s.canReachPeer() {
		return since, false, nil
	}

	url := fmt.Sprintf("%s/sync/fulfillment/changes?since=%s&limit=%d", s.cfg.PeerURL, strconv.FormatInt(since, 10), pullLimit)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return since, false, err
	}
	s.authorize(req, nil)

	resp, err := httpClient.Do(req)
	if err != nil {
		return since, false, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return since, false, fmt.Errorf("peer changes returned %q", clip(resp.Status))
	}
	if mt, _, err := mime.ParseMediaType(resp.Header.Get("Content-Type")); err != nil || mt != "application/json" {
		return since, false, errors.New("peer changes returned a non-JSON content type")
	}

	body, err := io.ReadAll(io.LimitReader(resp.Body, maxFeedBytes+1))
	if err != nil {
		return since, false, err
	}
	if len(body) > maxFeedBytes {
		return since, false, fmt.Errorf("peer changes page exceeds %d bytes", maxFeedBytes)
	}

	var page struct {
		Events     []json.RawMessage `json:"events"`
		NextCursor *int64            `json:"next_cursor"`
		HasMore    bool              `json:"has_more"`
	}
	if err := json.Unmarshal(body, &page); err != nil {
		return since, false, fmt.Errorf("peer changes page unreadable: %w", err)
	}
	if page.NextCursor == nil {
		return since, false, errors.New("peer changes page has no next_cursor")
	}
	if len(page.Events) > pullLimit {
		return since, false, fmt.Errorf("peer changes page has %d events, asked for at most %d", len(page.Events), pullLimit)
	}

	last := since
	for _, raw := range page.Events {
		var meta struct {
			Seq *int64 `json:"seq"`
		}
		if err := json.Unmarshal(raw, &meta); err != nil || meta.Seq == nil {
			return since, false, errors.New("peer changes event without a seq")
		}
		if *meta.Seq <= last {
			return since, false, fmt.Errorf("peer changes seq %d not ascending past %d", *meta.Seq, last)
		}
		last = *meta.Seq
	}
	if *page.NextCursor != last {
		return since, false, fmt.Errorf("peer changes next_cursor %d does not match last seq %d", *page.NextCursor, last)
	}

	for _, raw := range page.Events {
		var e Event
		if err := json.Unmarshal(raw, &e); err != nil {
			s.rejected.Add(1)
			log.Printf("sync: skipped unreadable pulled event: %v", err)
			continue
		}
		if !s.admit(&e, "pulled") {
			continue
		}
		if outcome, _ := s.Log.Apply(e); outcome == OutcomeIgnored {
			log.Printf("sync: ignored pulled event %q (type=%q order=%q)", e.EventID, clip(e.Type), e.OrderID)
		}
	}
	return last, page.HasMore, nil
}

func (s *Service) authorize(req *http.Request, body []byte) {
	req.Header.Set("Authorization", "Bearer "+s.cfg.AuthToken)
	req.Header.Set(signatureHeader, sign(s.cfg.SigningSecret, body))
}
