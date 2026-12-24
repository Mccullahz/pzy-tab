// input limits for events arriving from the peer (push or pull). auth proves a
// request came from the paired peer; these bound what that peer can make us
// store, and keep the tablet's board to the fields the roast floor needs.
package sync

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"unicode/utf8"
)

const (
	maxBatchEvents = 500      // events per inbound push
	maxFieldBytes  = 1 << 10  // free-text fields: note, actor, reason, tracking...
	maxItemsBytes  = 64 << 10 // items array (and the nested payload)
	maxFeedBytes   = 4 << 20  // one page of the peer's changes feed
	maxEventIDLen  = 64       // event ids are UUIDs (§5)
	maxOrderIDLen  = 128      // order ids are UUIDs; leave headroom
	maxTypeLen     = 64       // event type names
	maxLogField    = 64       // peer strings are clipped to this in logs

	pullLimit     = 100 // events we request per page of the peer's feed
	defQueryLimit = 100 // our /changes ?limit default
	maxQueryLimit = 500 // our /changes ?limit upper bound
)

// idPattern is "UUID-ish": the contract mints UUID v4s, but we accept any short
// token of URL-safe characters so test fixtures and other peers still work.
var idPattern = regexp.MustCompile(`^[0-9A-Za-z][0-9A-Za-z_-]*$`)

func validID(s string, maxLen int) bool {
	return len(s) <= maxLen && idPattern.MatchString(s)
}

// validateEvent checks an inbound event against the limits above. it may
// normalize e (a literal `null` items array becomes absent).
func validateEvent(e *Event) error {
	if !validID(e.EventID, maxEventIDLen) {
		return errors.New("invalid event_id")
	}
	if !validID(e.OrderID, maxOrderIDLen) {
		return errors.New("invalid order_id")
	}
	if len(e.Type) > maxTypeLen {
		return errors.New("type too long")
	}
	for name, v := range map[string]string{
		"to_status": e.ToStatus, "source": e.Source, "actor": e.Actor, "note": e.Note,
		"occurred_at": e.OccurredAt, "contract_version": e.ContractVersion, "placed_at": e.PlacedAt,
		"hold_reason": e.HoldReason, "reason": e.Reason, "tracking_number": e.TrackingNumber,
		"carrier": e.Carrier,
	} {
		if len(v) > maxFieldBytes || !utf8.ValidString(v) {
			return fmt.Errorf("%s too long or not UTF-8", name)
		}
	}
	if bytes.Equal(bytes.TrimSpace(e.Items), []byte("null")) {
		e.Items = nil
	}
	if len(e.Items) > 0 {
		if len(e.Items) > maxItemsBytes {
			return errors.New("items too large")
		}
		trimmed := bytes.TrimSpace(e.Items)
		if len(trimmed) == 0 || trimmed[0] != '[' || !json.Valid(trimmed) {
			return errors.New("items must be a JSON array")
		}
	}
	if len(e.Payload) > maxItemsBytes {
		return errors.New("payload too large")
	}
	return nil
}

// boardItemFields are the line-item fields the roast floor uses (§7.3, and
// what app/src/pages/Orders.tsx renders). prices and anything else the store
// snapshots stay off the tablet.
var boardItemFields = []string{"product_id", "name", "roast", "quantity", "net_weight_grams", "kind"}

// boardItems reduces an items array to boardItemFields. entries that aren't
// objects are dropped; an unreadable array yields no items.
func boardItems(raw json.RawMessage) json.RawMessage {
	if len(raw) == 0 {
		return nil
	}
	var entries []json.RawMessage
	if err := json.Unmarshal(raw, &entries); err != nil {
		return nil
	}
	out := make([]map[string]json.RawMessage, 0, len(entries))
	for _, entry := range entries {
		var item map[string]json.RawMessage
		if err := json.Unmarshal(entry, &item); err != nil || item == nil {
			continue
		}
		kept := make(map[string]json.RawMessage, len(boardItemFields))
		for _, k := range boardItemFields {
			if v, ok := item[k]; ok {
				kept[k] = v
			}
		}
		out = append(out, kept)
	}
	b, err := json.Marshal(out)
	if err != nil {
		return nil
	}
	return b
}

// clip shortens a peer-supplied string for logging; always log it with %q.
func clip(s string) string {
	if len(s) <= maxLogField {
		return s
	}
	return s[:maxLogField] + "..."
}
