// top-level request guard for every browser-facing route.
//
// roasterd drives a heater, so a request that reaches a control handler must
// have come from somewhere we meant to accept. the guard, in order:
//
//   - lets /sync/* straight through: that surface is service-to-service with
//     its own bearer + HMAC auth (internal/sync) and gets no CORS headers;
//   - checks Host against an allowlist (DNS-rebinding defence) -> 421;
//   - checks Origin, when present, is same-origin or allowlisted -> 403, and
//     reflects allowed origins for CORS (never "*");
//   - answers CORS preflights itself, so method-scoped routes don't 405 them;
//   - for anything that isn't GET/HEAD: requires the control token when one is
//     configured (401), requires Content-Type: application/json (415) -- which
//     forces a preflight and kills form/text-plain CSRF -- and caps the body
//     at 64 KiB (413 via httpx.DecodeStatus).
package api

import (
	"crypto/subtle"
	"fmt"
	"mime"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"path"
	"strings"
)

const (
	maxControlBody     = 64 << 10
	minControlTokenLen = 16
)

// default allowlists. the host suffixes match the Vite dev server's
// allowedHosts; roaster-go is the compose service name.
var (
	defaultHosts        = []string{"localhost", "roaster-go"}
	defaultHostSuffixes = []string{".local", ".lan", ".home", ".internal"}
	defaultOrigins      = []string{"capacitor://localhost", "https://localhost"}
)

// GuardConfig is the guard's policy. Build it with GuardConfigFromEnv.
type GuardConfig struct {
	// AllowedHosts are extra exact hostnames (no port) beyond the defaults.
	AllowedHosts []string
	// AllowedOrigins are extra exact origins (scheme://host[:port]) beyond the defaults.
	AllowedOrigins []string
	// ControlToken, when non-empty, is required as a bearer token on every
	// non-GET/HEAD request.
	ControlToken string
}

// GuardConfigFromEnv reads ROASTERD_ALLOWED_HOSTS, ROASTERD_ALLOWED_ORIGINS
// (comma lists) and ROASTERD_CONTROL_TOKEN. A control token shorter than 16
// characters is an error: the daemon should refuse to start rather than run
// with a guessable token.
func GuardConfigFromEnv() (GuardConfig, error) {
	cfg := GuardConfig{
		AllowedHosts:   splitList(os.Getenv("ROASTERD_ALLOWED_HOSTS")),
		AllowedOrigins: splitList(os.Getenv("ROASTERD_ALLOWED_ORIGINS")),
		ControlToken:   strings.TrimSpace(os.Getenv("ROASTERD_CONTROL_TOKEN")),
	}
	if cfg.ControlToken != "" && len(cfg.ControlToken) < minControlTokenLen {
		return cfg, fmt.Errorf("ROASTERD_CONTROL_TOKEN must be at least %d characters", minControlTokenLen)
	}
	return cfg, nil
}

func splitList(s string) []string {
	var out []string
	for _, v := range strings.Split(s, ",") {
		if v = strings.TrimSpace(v); v != "" {
			out = append(out, v)
		}
	}
	return out
}

type guard struct {
	next    http.Handler
	hosts   map[string]bool
	origins map[string]bool
	token   []byte
}

// Guard wraps the whole mux. See the file comment for the policy.
func Guard(cfg GuardConfig, next http.Handler) http.Handler {
	g := &guard{next: next, hosts: map[string]bool{}, origins: map[string]bool{}}
	for _, h := range append(append([]string(nil), defaultHosts...), cfg.AllowedHosts...) {
		g.hosts[hostOnly(h)] = true
	}
	for _, o := range append(append([]string(nil), defaultOrigins...), cfg.AllowedOrigins...) {
		g.origins[canonOrigin(o)] = true
	}
	if cfg.ControlToken != "" {
		g.token = []byte(cfg.ControlToken)
	}
	return g
}

func (g *guard) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if isSyncPath(r) {
		g.next.ServeHTTP(w, r)
		return
	}

	h := w.Header()
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("X-Frame-Options", "DENY")
	h.Add("Vary", "Origin")

	if !g.hostAllowed(r.Host) {
		http.Error(w, "misdirected request", http.StatusMisdirectedRequest)
		return
	}

	if origin := r.Header.Get("Origin"); origin != "" {
		if !g.originAllowed(origin, r.Host) {
			http.Error(w, "origin not allowed", http.StatusForbidden)
			return
		}
		h.Set("Access-Control-Allow-Origin", origin)
	}

	switch r.Method {
	case http.MethodOptions:
		h.Set("Allow", "GET, POST, DELETE, OPTIONS")
		h.Set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
		h.Set("Access-Control-Allow-Headers", "Content-Type, Authorization")
		h.Set("Access-Control-Max-Age", "600")
		w.WriteHeader(http.StatusNoContent)
		return
	case http.MethodGet, http.MethodHead:
		// read-only status stays open on the LAN.
	default:
		if g.token != nil {
			tok, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
			if !ok || subtle.ConstantTimeCompare([]byte(tok), g.token) != 1 {
				h.Set("WWW-Authenticate", "Bearer")
				http.Error(w, "unauthorized", http.StatusUnauthorized)
				return
			}
		}
		mt, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
		if err != nil || mt != "application/json" {
			http.Error(w, "content type must be application/json", http.StatusUnsupportedMediaType)
			return
		}
		if r.ContentLength > maxControlBody {
			http.Error(w, "request body too large", http.StatusRequestEntityTooLarge)
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, maxControlBody)
	}

	g.next.ServeHTTP(w, r)
}

// isSyncPath reports whether r targets the peer-facing /sync/* surface. only a
// clean, unescaped path qualifies, so "/sync/../start-roast" and friends are
// guarded like anything else.
func isSyncPath(r *http.Request) bool {
	p := r.URL.Path
	return strings.HasPrefix(p, "/sync/") && path.Clean(p) == p && r.URL.RawPath == ""
}

func (g *guard) hostAllowed(hostport string) bool {
	host := hostOnly(hostport)
	if host == "" {
		return false
	}
	if _, err := netip.ParseAddr(host); err == nil {
		return true
	}
	if g.hosts[host] {
		return true
	}
	for _, suf := range defaultHostSuffixes {
		if strings.HasSuffix(host, suf) && len(host) > len(suf) {
			return true
		}
	}
	return false
}

func (g *guard) originAllowed(origin, reqHost string) bool {
	o := canonOrigin(origin)
	if g.origins[o] {
		return true
	}
	u, err := url.Parse(o)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" ||
		u.User != nil || (u.Path != "" && u.Path != "/") || u.RawQuery != "" || u.Fragment != "" {
		return false
	}
	return u.Host == strings.ToLower(reqHost)
}

// hostOnly strips any port and brackets, lowercases, and drops a trailing dot.
func hostOnly(hostport string) string {
	host := strings.TrimSpace(hostport)
	if h, _, err := net.SplitHostPort(host); err == nil {
		host = h
	} else {
		host = strings.TrimSuffix(strings.TrimPrefix(host, "["), "]")
	}
	return strings.TrimSuffix(strings.ToLower(host), ".")
}

func canonOrigin(o string) string {
	return strings.TrimSuffix(strings.ToLower(strings.TrimSpace(o)), "/")
}
