package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/mccullahz/pzy-tab/roasterd/internal/data"
)

const testToken = "0123456789abcdef-token"

func newHandler(cfg GuardConfig) http.Handler {
	mux := http.NewServeMux()
	Register(mux, false)
	mux.HandleFunc("POST /sync/fulfillment/events", func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte("sync"))
	})
	return Guard(cfg, mux)
}

type req struct {
	method, path, body string
	header             map[string]string
}

func do(h http.Handler, rq req) *httptest.ResponseRecorder {
	r := httptest.NewRequest(rq.method, rq.path, strings.NewReader(rq.body))
	r.Host = "localhost:8080"
	for k, v := range rq.header {
		if k == "Host" {
			r.Host = v
			continue
		}
		r.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, r)
	return rec
}

var jsonCT = map[string]string{"Content-Type": "application/json"}

func with(h map[string]string, kv ...string) map[string]string {
	out := map[string]string{}
	for k, v := range h {
		out[k] = v
	}
	for i := 0; i+1 < len(kv); i += 2 {
		out[kv[i]] = kv[i+1]
	}
	return out
}

func TestGuardMethodScoping(t *testing.T) {
	data.Stop()
	defer data.Stop()
	h := newHandler(GuardConfig{})

	if rec := do(h, req{method: "GET", path: "/start-roast"}); rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("GET /start-roast: got %d, want 405", rec.Code)
	}
	if data.Snapshot().Running {
		t.Fatal("GET /start-roast started the roast")
	}
	if rec := do(h, req{method: "GET", path: "/mock"}); rec.Code != http.StatusNotFound {
		t.Fatalf("/mock still served: %d", rec.Code)
	}
	if rec := do(h, req{method: "POST", path: "/start-roast", header: jsonCT}); rec.Code != http.StatusOK {
		t.Fatalf("POST /start-roast: got %d", rec.Code)
	}
	if rec := do(h, req{method: "POST", path: "/start-roast", header: jsonCT}); rec.Code != http.StatusConflict {
		t.Fatalf("second POST /start-roast: got %d, want 409", rec.Code)
	}
}

func TestGuardContentTypeAndBodyLimit(t *testing.T) {
	data.Stop()
	h := newHandler(GuardConfig{})

	for _, ct := range []string{"", "text/plain", "application/x-www-form-urlencoded", "multipart/form-data; boundary=x"} {
		rec := do(h, req{method: "POST", path: "/stop-roast", header: map[string]string{"Content-Type": ct}})
		if rec.Code != http.StatusUnsupportedMediaType {
			t.Errorf("content type %q: got %d, want 415", ct, rec.Code)
		}
	}
	if rec := do(h, req{method: "POST", path: "/stop-roast", header: map[string]string{"Content-Type": "application/json; charset=utf-8"}}); rec.Code != http.StatusOK {
		t.Errorf("json with charset: got %d", rec.Code)
	}

	big := `{"name":"` + strings.Repeat("x", 70<<10) + `"}`
	if rec := do(h, req{method: "POST", path: "/profiles", body: big, header: jsonCT}); rec.Code != http.StatusRequestEntityTooLarge {
		t.Errorf("oversized body: got %d, want 413", rec.Code)
	}
	// chunked (no Content-Length) still hits the MaxBytesReader.
	r := httptest.NewRequest("POST", "/profiles", strings.NewReader(big))
	r.ContentLength = -1
	r.Host = "localhost"
	r.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, r)
	if rec.Code != http.StatusRequestEntityTooLarge {
		t.Errorf("oversized chunked body: got %d, want 413", rec.Code)
	}
}

func TestGuardHostAllowlist(t *testing.T) {
	h := newHandler(GuardConfig{AllowedHosts: []string{"roaster.example.com"}})
	ok := []string{"localhost", "localhost:5173", "127.0.0.1:8080", "192.168.1.20", "[::1]:8080",
		"[fe80::1%25eth0]:80", "roaster-go:8080", "kiosk.local", "roaster.lan:8081", "pi.home",
		"host.docker.internal", "ROASTER.EXAMPLE.COM:443", "kiosk.local."}
	for _, host := range ok {
		if rec := do(h, req{method: "GET", path: "/health", header: map[string]string{"Host": host}}); rec.Code != http.StatusOK {
			t.Errorf("host %q: got %d, want 200", host, rec.Code)
		}
	}
	bad := []string{"attacker.example", "evil.com:8080", "local", "localhost.evil.com", ".local", ""}
	for _, host := range bad {
		if rec := do(h, req{method: "GET", path: "/health", header: map[string]string{"Host": host}}); rec.Code != http.StatusMisdirectedRequest {
			t.Errorf("host %q: got %d, want 421", host, rec.Code)
		}
	}
}

func TestGuardOrigin(t *testing.T) {
	data.Stop()
	h := newHandler(GuardConfig{AllowedOrigins: []string{"https://tablet.example"}})

	rec := do(h, req{method: "POST", path: "/stop-roast", header: with(jsonCT, "Origin", "http://evil.example")})
	if rec.Code != http.StatusForbidden {
		t.Fatalf("foreign origin: got %d, want 403", rec.Code)
	}
	if rec := do(h, req{method: "GET", path: "/status", header: map[string]string{"Origin": "http://evil.example"}}); rec.Code != http.StatusForbidden {
		t.Fatalf("foreign origin GET: got %d, want 403", rec.Code)
	}
	if rec := do(h, req{method: "GET", path: "/status", header: map[string]string{"Origin": "null"}}); rec.Code != http.StatusForbidden {
		t.Fatalf("null origin: got %d, want 403", rec.Code)
	}

	for _, origin := range []string{"http://localhost:8080", "capacitor://localhost", "https://localhost", "https://tablet.example"} {
		rec := do(h, req{method: "POST", path: "/stop-roast", header: with(jsonCT, "Origin", origin)})
		if rec.Code != http.StatusOK {
			t.Errorf("origin %q: got %d, want 200", origin, rec.Code)
		}
		if got := rec.Header().Get("Access-Control-Allow-Origin"); got != origin {
			t.Errorf("origin %q: ACAO = %q", origin, got)
		}
		if rec.Header().Get("Vary") != "Origin" {
			t.Errorf("origin %q: missing Vary: Origin", origin)
		}
	}
	// same host, different port is a different origin.
	if rec := do(h, req{method: "GET", path: "/status", header: map[string]string{"Origin": "http://localhost:9999"}}); rec.Code != http.StatusForbidden {
		t.Errorf("cross-port origin: got %d, want 403", rec.Code)
	}
}

func TestGuardPreflight(t *testing.T) {
	h := newHandler(GuardConfig{})
	rec := do(h, req{method: "OPTIONS", path: "/start-roast", header: map[string]string{
		"Origin": "capacitor://localhost", "Access-Control-Request-Method": "POST",
	}})
	if rec.Code != http.StatusNoContent {
		t.Fatalf("preflight: got %d, want 204", rec.Code)
	}
	hd := rec.Header()
	if hd.Get("Access-Control-Allow-Origin") != "capacitor://localhost" ||
		hd.Get("Access-Control-Allow-Methods") != "GET, POST, DELETE, OPTIONS" ||
		hd.Get("Access-Control-Allow-Headers") != "Content-Type, Authorization" ||
		hd.Get("Access-Control-Max-Age") != "600" {
		t.Fatalf("preflight headers: %v", hd)
	}
	if rec := do(h, req{method: "OPTIONS", path: "/start-roast", header: map[string]string{"Origin": "http://evil.example"}}); rec.Code != http.StatusForbidden {
		t.Fatalf("foreign preflight: got %d, want 403", rec.Code)
	}
}

func TestGuardControlToken(t *testing.T) {
	data.Stop()
	h := newHandler(GuardConfig{ControlToken: testToken})

	if rec := do(h, req{method: "POST", path: "/stop-roast", header: jsonCT}); rec.Code != http.StatusUnauthorized {
		t.Fatalf("no token: got %d, want 401", rec.Code)
	}
	if rec := do(h, req{method: "POST", path: "/stop-roast", header: with(jsonCT, "Authorization", "Bearer wrong")}); rec.Code != http.StatusUnauthorized {
		t.Fatalf("wrong token: got %d, want 401", rec.Code)
	}
	if rec := do(h, req{method: "DELETE", path: "/override", header: with(jsonCT, "Authorization", "Bearer "+testToken)}); rec.Code != http.StatusOK {
		t.Fatalf("right token: got %d", rec.Code)
	}
	if rec := do(h, req{method: "GET", path: "/status"}); rec.Code != http.StatusOK {
		t.Fatalf("GET without token: got %d, want 200", rec.Code)
	}
	if rec := do(h, req{method: "OPTIONS", path: "/stop-roast", header: map[string]string{"Origin": "capacitor://localhost"}}); rec.Code != http.StatusNoContent {
		t.Fatalf("preflight without token: got %d, want 204", rec.Code)
	}
}

func TestGuardConfigFromEnvRejectsShortToken(t *testing.T) {
	t.Setenv("ROASTERD_CONTROL_TOKEN", "short")
	if _, err := GuardConfigFromEnv(); err == nil {
		t.Fatal("short control token accepted")
	}
	t.Setenv("ROASTERD_CONTROL_TOKEN", testToken)
	t.Setenv("ROASTERD_ALLOWED_HOSTS", " a.example , b.example ")
	cfg, err := GuardConfigFromEnv()
	if err != nil || cfg.ControlToken != testToken || len(cfg.AllowedHosts) != 2 {
		t.Fatalf("cfg=%+v err=%v", cfg, err)
	}
}

func TestGuardSecurityHeaders(t *testing.T) {
	h := newHandler(GuardConfig{})
	for _, rq := range []req{
		{method: "GET", path: "/health"},
		{method: "GET", path: "/health", header: map[string]string{"Host": "attacker.example"}},
	} {
		hd := do(h, rq).Header()
		if hd.Get("X-Content-Type-Options") != "nosniff" || hd.Get("Referrer-Policy") != "no-referrer" || hd.Get("X-Frame-Options") != "DENY" {
			t.Errorf("%+v: missing security headers: %v", rq, hd)
		}
	}
}

func TestSyncBypassesGuard(t *testing.T) {
	h := newHandler(GuardConfig{ControlToken: testToken})
	rec := do(h, req{method: "POST", path: "/sync/fulfillment/events", header: map[string]string{
		"Host": "store.example.com", "Content-Type": "text/plain", "Origin": "http://evil.example",
	}})
	if rec.Code != http.StatusOK || rec.Body.String() != "sync" {
		t.Fatalf("sync path: got %d %q", rec.Code, rec.Body.String())
	}
	if rec.Header().Get("Access-Control-Allow-Origin") != "" {
		t.Fatal("sync path got CORS headers")
	}
	// a dot-segment path into the control surface is not a sync path.
	rec = do(h, req{method: "POST", path: "/sync/../start-roast", header: map[string]string{"Host": "attacker.example"}})
	if rec.Code != http.StatusMisdirectedRequest {
		t.Fatalf("dot-segment path bypassed the guard: %d", rec.Code)
	}
}

func TestHandlersStrictJSON(t *testing.T) {
	data.Stop()
	h := newHandler(GuardConfig{})

	cases := []struct {
		path, body string
		want       int
	}{
		{"/load-profile", `{"name":"Brazil Cerrado"}garbage`, 400},
		{"/load-profile", `{"name":"Brazil Cerrado","x":1}`, 400},
		{"/load-profile", `{"name":"nope"}`, 404},
		{"/override", `{"fan_speed":50}{"fan_speed":0}`, 400},
		{"/override", `{"fan":50}`, 400},
		{"/profiles", `{"name":"x","steps":[{"duration_sec":60,"mode":"hold","ror":10,"fan_speed":0,"drum_rpm":50}]}`, 400},
		{"/profiles", `{"name":"Imported","author":"someone","downloads":3,"steps":[{"duration_sec":60,"mode":"hold","ror":10,"fan_speed":50,"drum_rpm":50}]}`, 200},
		{"/load-profile", `{"name":"Brazil Cerrado"}`, 200},
	}
	for _, c := range cases {
		rec := do(h, req{method: "POST", path: c.path, body: c.body, header: jsonCT})
		if rec.Code != c.want {
			t.Errorf("POST %s %s: got %d (%s), want %d", c.path, c.body, rec.Code, strings.TrimSpace(rec.Body.String()), c.want)
		}
	}
	if rec := do(h, req{method: "DELETE", path: "/override?param=typo", header: jsonCT}); rec.Code != 400 {
		t.Errorf("DELETE /override?param=typo: got %d, want 400", rec.Code)
	}
}

func TestStatusShapeUnchanged(t *testing.T) {
	data.Stop()
	h := newHandler(GuardConfig{})
	rec := do(h, req{method: "GET", path: "/status"})
	var st map[string]any
	if err := json.NewDecoder(rec.Body).Decode(&st); err != nil {
		t.Fatal(err)
	}
	if _, ok := st["running"]; !ok {
		t.Fatalf("status shape changed: %v", st)
	}
}
