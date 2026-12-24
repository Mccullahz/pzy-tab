package sync

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

const (
	testTok = "tok"
	testSec = "sec"
)

// ingest posts a signed body to the service's peer-facing ingest route.
func ingest(t *testing.T, s *Service, body []byte) *httptest.ResponseRecorder {
	t.Helper()
	mux := http.NewServeMux()
	s.Register(mux)
	req := httptest.NewRequest(http.MethodPost, "/sync/fulfillment/events", bytes.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+testTok)
	req.Header.Set(signatureHeader, sign(testSec, body))
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	return rec
}

func outcomes(t *testing.T, rec *httptest.ResponseRecorder) []string {
	t.Helper()
	var resp struct {
		Results []struct {
			Outcome string `json:"outcome"`
		} `json:"results"`
	}
	if err := json.NewDecoder(rec.Body).Decode(&resp); err != nil {
		t.Fatalf("decode results (status %d): %v", rec.Code, err)
	}
	out := make([]string, len(resp.Results))
	for i, r := range resp.Results {
		out[i] = r.Outcome
	}
	return out
}

func batchBody(events ...Event) []byte {
	b, _ := json.Marshal(map[string]any{"events": events})
	return b
}

// R1: the store may not deliver events claiming to be ours.
func TestIngestRejectsNonStoreSource(t *testing.T) {
	s := NewService(Config{AuthToken: testTok, SigningSecret: testSec})
	s.Log.Apply(created("e1", "o1"))

	forged := event("e2", "o1", "fulfillment.transition", "roasted", SourceTab)
	rec := ingest(t, s, batchBody(forged, created("e3", "o2")))
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d", rec.Code)
	}
	got := outcomes(t, rec)
	if got[0] != OutcomeIgnored || got[1] != OutcomeApplied {
		t.Fatalf("outcomes %v, want [ignored applied]", got)
	}
	if st := s.Log.snapshotOf("o1"); st.Status != "new" {
		t.Fatalf("forged pzy-tab event applied: %s", st.Status)
	}
	if s.RejectedEvents() != 1 {
		t.Fatalf("rejected count %d, want 1", s.RejectedEvents())
	}
}

func TestPullSkipsNonStoreSource(t *testing.T) {
	srv, _ := storeStub(t, []Event{
		created("s1", "o1"),
		event("s2", "o1", "fulfillment.transition", "roasted", SourceTab),
	}, 100)
	s := NewService(Config{AuthToken: testTok, SigningSecret: testSec, PeerURL: srv.URL})
	s.reconcileOnce(context.Background())

	if st := s.Log.snapshotOf("o1"); st == nil || st.Status != "new" {
		t.Fatalf("pulled pzy-tab event applied: %+v", st)
	}
	if s.cursor != 2 || s.RejectedEvents() != 1 {
		t.Fatalf("cursor %d rejected %d, want 2 and 1", s.cursor, s.RejectedEvents())
	}
}

// R2
func TestValidatePeerURL(t *testing.T) {
	ok := []string{
		"https://store.example.com", "https://store.example.com/api/", "http://localhost:8080",
		"http://127.0.0.1:8080", "http://[::1]:8080", "http://host.docker.internal:8080",
		"http://192.168.1.10:8080", "http://10.0.0.5", "http://172.16.0.2", "http://169.254.1.1",
	}
	for _, u := range ok {
		if _, err := validatePeerURL(u, false); err != nil {
			t.Errorf("%s rejected: %v", u, err)
		}
	}
	bad := []string{
		"http://store.example.com", "http://8.8.8.8", "ftp://store.example.com", "store.example.com",
		"https://user:pass@store.example.com", "https://store.example.com/?x=1", "https://store.example.com/#f",
		"https://", "javascript:alert(1)", "http://localhost.evil.com",
	}
	for _, u := range bad {
		if _, err := validatePeerURL(u, false); err == nil {
			t.Errorf("%s accepted", u)
		}
	}
	if _, err := validatePeerURL("http://store.example.com", true); err != nil {
		t.Errorf("SYNC_ALLOW_INSECURE did not allow http: %v", err)
	}
	if _, err := validatePeerURL("https://u@store.example.com", true); err == nil {
		t.Error("SYNC_ALLOW_INSECURE allowed userinfo")
	}
	if got, _ := validatePeerURL("https://store.example.com/api/", false); got != "https://store.example.com/api" {
		t.Errorf("trailing slash kept: %q", got)
	}
}

func TestClientDoesNotFollowRedirects(t *testing.T) {
	var hit atomic.Bool
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hit.Store(true)
	}))
	defer target.Close()
	redirector := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, target.URL+r.URL.Path, http.StatusTemporaryRedirect)
	}))
	defer redirector.Close()

	s := NewService(Config{AuthToken: testTok, SigningSecret: testSec, PeerURL: redirector.URL})
	if err := s.PushEvents(context.Background(), []Event{created("e1", "o1")}); err == nil {
		t.Fatal("redirected push reported success")
	}
	if _, _, err := s.PullChanges(context.Background(), 0); err == nil {
		t.Fatal("redirected pull reported success")
	}
	if hit.Load() {
		t.Fatal("client followed the redirect (credentials and signed body re-sent)")
	}
}

// R5 + R2 via the environment.
func TestLoadConfig(t *testing.T) {
	good := strings.Repeat("a", 32)
	other := strings.Repeat("b", 40)
	clear := func() {
		for _, k := range []string{"SYNC_AUTH_TOKEN", "SYNC_AUTH_TOKEN_FILE", "SYNC_SIGNING_SECRET",
			"SYNC_SIGNING_SECRET_FILE", "SYNC_PEER_URL", "SYNC_ALLOW_INSECURE"} {
			t.Setenv(k, "")
		}
	}

	clear()
	if cfg, err := LoadConfig(); err != nil || cfg.Enabled() {
		t.Fatalf("unconfigured: cfg=%v err=%v", cfg.Enabled(), err)
	}

	clear()
	t.Setenv("SYNC_AUTH_TOKEN", good)
	t.Setenv("SYNC_SIGNING_SECRET", other)
	t.Setenv("SYNC_PEER_URL", "https://store.example.com/")
	cfg, err := LoadConfig()
	if err != nil || !cfg.Enabled() || cfg.PeerURL != "https://store.example.com" {
		t.Fatalf("valid config: %+v %v", cfg.PeerURL, err)
	}

	cases := map[string]func(){
		"short token":     func() { t.Setenv("SYNC_AUTH_TOKEN", "short") },
		"short secret":    func() { t.Setenv("SYNC_SIGNING_SECRET", strings.Repeat("c", 31)) },
		"token=secret":    func() { t.Setenv("SYNC_SIGNING_SECRET", good) },
		"one missing":     func() { t.Setenv("SYNC_SIGNING_SECRET", "") },
		"http peer":       func() { t.Setenv("SYNC_PEER_URL", "http://store.example.com") },
		"peer userinfo":   func() { t.Setenv("SYNC_PEER_URL", "https://a:b@store.example.com") },
		"unreadable file": func() { t.Setenv("SYNC_AUTH_TOKEN_FILE", filepath.Join(t.TempDir(), "missing")) },
	}
	for name, mutate := range cases {
		clear()
		t.Setenv("SYNC_AUTH_TOKEN", good)
		t.Setenv("SYNC_SIGNING_SECRET", other)
		mutate()
		cfg, err := LoadConfig()
		if err == nil {
			t.Errorf("%s: accepted (enabled=%v)", name, cfg.Enabled())
			continue
		}
		if strings.Contains(err.Error(), good) || strings.Contains(err.Error(), other) {
			t.Errorf("%s: error leaks a secret: %v", name, err)
		}
	}

	clear()
	t.Setenv("SYNC_AUTH_TOKEN", good)
	t.Setenv("SYNC_SIGNING_SECRET", other)
	t.Setenv("SYNC_PEER_URL", "http://store.example.com")
	t.Setenv("SYNC_ALLOW_INSECURE", "1")
	if _, err := LoadConfig(); err != nil {
		t.Errorf("SYNC_ALLOW_INSECURE=1: %v", err)
	}

	// a readable *_FILE wins over the plain variable.
	clear()
	f := filepath.Join(t.TempDir(), "tok")
	os.WriteFile(f, []byte(strings.Repeat("f", 33)+"\n"), 0o600)
	t.Setenv("SYNC_AUTH_TOKEN_FILE", f)
	t.Setenv("SYNC_AUTH_TOKEN", good)
	t.Setenv("SYNC_SIGNING_SECRET", other)
	if cfg, err := LoadConfig(); err != nil || cfg.AuthToken != strings.Repeat("f", 33) {
		t.Errorf("file secret: %v", err)
	}
}

// R3
func TestIgnoredEventsAreNotRetained(t *testing.T) {
	l := NewLog()
	early := event("e2", "o1", "fulfillment.transition", "shipped", SourceStore)
	if out, _ := l.Apply(early); out != OutcomeIgnored {
		t.Fatalf("unknown order: %s", out)
	}
	if out, _ := l.Apply(event("e9", "o1", "bogus.type", "", SourceStore)); out != OutcomeIgnored {
		t.Fatalf("unknown type: %s", out)
	}
	if evs, _, _ := l.Changes(0, 100); len(evs) != 0 {
		t.Fatalf("ignored events retained in the log: %d", len(evs))
	}
	if l.IgnoredCount() != 2 {
		t.Fatalf("ignored count %d", l.IgnoredCount())
	}
	// once the order is backfilled, the same event id applies.
	l.Apply(created("e1", "o1"))
	if out, st := l.Apply(early); out != OutcomeApplied || st.Status != "shipped" {
		t.Fatalf("re-delivery after backfill: %s", out)
	}
}

func TestIngestLimits(t *testing.T) {
	s := NewService(Config{AuthToken: testTok, SigningSecret: testSec})

	many := make([]Event, maxBatchEvents+1)
	for i := range many {
		many[i] = created(fmt.Sprintf("b%d", i), fmt.Sprintf("o%d", i))
	}
	if rec := ingest(t, s, batchBody(many...)); rec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("oversized batch: got %d, want 413", rec.Code)
	}
	if len(s.Log.Orders()) != 0 {
		t.Fatal("oversized batch partially applied")
	}

	longNote := created("n1", "o1")
	longNote.Note = strings.Repeat("x", maxFieldBytes+1)
	badID := created("../../etc", "o2")
	longID := created(strings.Repeat("a", maxEventIDLen+1), "o3")
	objItems := created("i1", "o4")
	objItems.Items = json.RawMessage(`{"name":"not an array"}`)
	bigItems := created("i2", "o5")
	bigItems.Items = json.RawMessage(`[` + strings.Repeat(`{"name":"x"},`, maxItemsBytes/12) + `{}]`)
	okItems := created("i3", "o6")
	okItems.Items = json.RawMessage(`[{"name":"ok"}]`)

	rec := ingest(t, s, batchBody(longNote, badID, longID, objItems, bigItems, okItems))
	got := outcomes(t, rec)
	want := []string{OutcomeIgnored, OutcomeIgnored, OutcomeIgnored, OutcomeIgnored, OutcomeIgnored, OutcomeApplied}
	if fmt.Sprint(got) != fmt.Sprint(want) {
		t.Fatalf("outcomes %v, want %v", got, want)
	}
	if len(s.Log.Orders()) != 1 {
		t.Fatalf("invalid events created orders: %d", len(s.Log.Orders()))
	}
}

func TestChangesQueryValidation(t *testing.T) {
	s := NewService(Config{AuthToken: testTok, SigningSecret: testSec})
	for i := 0; i < 600; i++ {
		s.Log.Apply(created(fmt.Sprintf("c%d", i), fmt.Sprintf("o%d", i)))
	}
	mux := http.NewServeMux()
	s.Register(mux)
	get := func(q string) (int, int) {
		req := httptest.NewRequest(http.MethodGet, "/sync/fulfillment/changes"+q, nil)
		req.Header.Set("Authorization", "Bearer "+testTok)
		req.Header.Set(signatureHeader, sign(testSec, nil))
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		var page struct {
			Events []json.RawMessage `json:"events"`
		}
		json.NewDecoder(rec.Body).Decode(&page)
		return rec.Code, len(page.Events)
	}
	for q, want := range map[string][2]int{
		"":                     {200, 100},
		"?limit=1000":          {200, 500},
		"?since=595&limit=100": {200, 5},
		"?since=-1":            {400, 0},
		"?since=abc":           {400, 0},
		"?limit=0":             {400, 0},
		"?limit=-5":            {400, 0},
		"?limit=x":             {400, 0},
	} {
		code, n := get(q)
		if code != want[0] || n != want[1] {
			t.Errorf("%q: got %d/%d events, want %d/%d", q, code, n, want[0], want[1])
		}
	}
}

func TestChangesBinarySearchPaging(t *testing.T) {
	l := NewLog()
	for i := 0; i < 1000; i++ {
		l.Apply(created(fmt.Sprintf("c%d", i), fmt.Sprintf("o%d", i)))
	}
	var cursor int64
	total := 0
	for {
		evs, next, more := l.Changes(cursor, 137)
		for i, e := range evs {
			if e.Seq != cursor+int64(i)+1 {
				t.Fatalf("gap at seq %d", e.Seq)
			}
		}
		total += len(evs)
		cursor = next
		if !more {
			break
		}
	}
	if total != 1000 || cursor != 1000 {
		t.Fatalf("paged %d events to cursor %d", total, cursor)
	}
}

// R4
func feedServer(t *testing.T, ct string, body string) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", ct)
		w.Write([]byte(body))
	}))
	t.Cleanup(srv.Close)
	return srv
}

func TestPullRejectsBadPages(t *testing.T) {
	ev := func(seq int, id string) string {
		return fmt.Sprintf(`{"seq":%d,"event_id":%q,"order_id":"o-%s","type":"order.created","source":"store","contract_version":"0.1.0"}`, seq, id, id)
	}
	hundredOne := make([]string, pullLimit+1)
	for i := range hundredOne {
		hundredOne[i] = ev(11+i, fmt.Sprintf("m%d", i))
	}

	cases := map[string]struct{ ct, body string }{
		"huge cursor":           {"application/json", `{"events":[` + ev(11, "a") + `],"next_cursor":9223372036854775807,"has_more":false}`},
		"empty, cursor > since": {"application/json", `{"events":[],"next_cursor":99,"has_more":false}`},
		"seq <= since":          {"application/json", `{"events":[` + ev(10, "a") + `],"next_cursor":10,"has_more":false}`},
		"not ascending":         {"application/json", `{"events":[` + ev(12, "a") + `,` + ev(11, "b") + `],"next_cursor":12,"has_more":false}`},
		"missing seq":           {"application/json", `{"events":[{"event_id":"a","order_id":"o","type":"order.created","source":"store","contract_version":"0.1.0"}],"next_cursor":11,"has_more":false}`},
		"missing cursor":        {"application/json", `{"events":[],"has_more":false}`},
		"too many events":       {"application/json", `{"events":[` + strings.Join(hundredOne, ",") + `],"next_cursor":111,"has_more":false}`},
		"wrong type":            {"text/html", `{"events":[],"next_cursor":10,"has_more":false}`},
		"oversized":             {"application/json", `{"events":[],"pad":"` + strings.Repeat("x", maxFeedBytes) + `","next_cursor":10}`},
	}
	for name, c := range cases {
		srv := feedServer(t, c.ct, c.body)
		s := NewService(Config{AuthToken: testTok, SigningSecret: testSec, PeerURL: srv.URL})
		s.cursor = 10
		if ok := s.reconcileOnce(context.Background()); ok {
			t.Errorf("%s: page accepted", name)
		}
		if s.cursor != 10 || len(s.Log.Orders()) != 0 {
			t.Errorf("%s: cursor moved to %d / %d orders applied", name, s.cursor, len(s.Log.Orders()))
		}
	}

	// a well-formed page advances.
	srv := feedServer(t, "application/json; charset=utf-8", `{"events":[`+ev(11, "a")+`,`+ev(15, "b")+`],"next_cursor":15,"has_more":false}`)
	s := NewService(Config{AuthToken: testTok, SigningSecret: testSec, PeerURL: srv.URL})
	s.cursor = 10
	if !s.reconcileOnce(context.Background()) || s.cursor != 15 || len(s.Log.Orders()) != 2 {
		t.Fatalf("good page: cursor %d orders %d", s.cursor, len(s.Log.Orders()))
	}
}

func TestReconcileBackoff(t *testing.T) {
	base := DefaultReconcileInterval
	want := []time.Duration{base, 2 * base, 4 * base, 8 * base, 16 * base, maxReconcileBackoff, maxReconcileBackoff}
	for failures, w := range want {
		if got := reconcileDelay(base, failures); got != w {
			t.Errorf("failures=%d: delay %v, want %v", failures, got, w)
		}
	}
	if got := reconcileDelay(base, 1000); got != maxReconcileBackoff {
		t.Errorf("many failures: %v", got)
	}
}

// R6
func TestBoardItemsAreTrimmed(t *testing.T) {
	l := NewLog()
	e := created("e1", "o1")
	e.Items = json.RawMessage(`[{"product_id":"p1","name":"Kanzu","roast":2,"quantity":2,"net_weight_grams":340,
		"unit_cents":1800,"kind":"product","lot":"L-7","farm":"Kanzu","price":18},"junk",{"name":"Two"}]`)
	l.Apply(e)

	var items []map[string]any
	if err := json.Unmarshal(l.Orders()[0].Items, &items); err != nil {
		t.Fatal(err)
	}
	if len(items) != 2 {
		t.Fatalf("items %v", items)
	}
	for _, k := range []string{"unit_cents", "lot", "farm", "price"} {
		if _, ok := items[0][k]; ok {
			t.Errorf("board exposes %q", k)
		}
	}
	for _, k := range boardItemFields {
		if _, ok := items[0][k]; !ok {
			t.Errorf("board lost %q", k)
		}
	}
	// the feed keeps the original event for the peer.
	evs, _, _ := l.Changes(0, 1)
	if !strings.Contains(string(evs[0].Items), "unit_cents") {
		t.Error("log event lost its original items")
	}
}

func TestSelectBodyRules(t *testing.T) {
	s := newTestService()
	s.Log.Apply(created("e1", "o1"))
	post := func(body string) int {
		rec := httptest.NewRecorder()
		s.handleSelect(rec, httptest.NewRequest("POST", "/orders/select", strings.NewReader(body)))
		return rec.Code
	}
	for body, want := range map[string]int{
		`{}`:                       400,
		`{"order_id":"   "}`:       400,
		`{"order_id":null}`:        400,
		`{"order_id":"o1"}garbage`: 400,
		`{"order_id":"o1","x":1}`:  400,
		`{"order_id":"o1\n"}`:      400,
	} {
		if got := post(body); got != want {
			t.Errorf("%s: got %d, want %d", body, got, want)
		}
	}
	if s.ActiveOrder() != "" {
		t.Fatal("a rejected select claimed an order")
	}
	if got := post(`{"order_id":"o1"}`); got != 200 || s.ActiveOrder() != "o1" {
		t.Fatalf("claim: %d %q", got, s.ActiveOrder())
	}
	// the app's release path.
	if got := post(`{"order_id":""}`); got != 200 || s.ActiveOrder() != "" {
		t.Fatalf("release: %d %q", got, s.ActiveOrder())
	}
}
