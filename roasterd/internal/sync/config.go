// sync configuration. the fulfillment sync channel is OFF unless this deployment
// is explicitly given credentials -- open-source installs run standalone and
// never talk to anyone's storefront. see docs/SYNC.md.
//
// misconfiguration fails closed: LoadConfig returns an error and the caller
// leaves sync disabled, rather than limping along with a half-trusted setup.
package sync

import (
	"errors"
	"fmt"
	"net/netip"
	"net/url"
	"os"
	"strings"
)

// minSecretLen is the minimum length, in bytes after trimming, of both the
// bearer token and the signing secret (`openssl rand -hex 32` gives 64).
const minSecretLen = 32

type Config struct {
	// AuthToken is the shared bearer token peers must present (and we present outbound).
	AuthToken string
	// SigningSecret keys the HMAC-SHA256 signature over raw request bodies.
	SigningSecret string
	// PeerURL is the base URL of the peer's sync API. optional: without it we
	// accept inbound sync but never make outbound requests.
	PeerURL string
}

// Enabled reports whether sync should be wired up at all. both credentials are
// required; there is no partially-authenticated mode.
func (c Config) Enabled() bool {
	return c.AuthToken != "" && c.SigningSecret != ""
}

// LoadConfig reads sync settings from the environment. *_FILE variants point at
// a mounted secret file and win over the plain variable; a *_FILE that is set
// but unreadable is an error, never a silent fallback. A zero Config with a nil
// error means sync simply isn't configured. Error messages never contain
// secret values.
func LoadConfig() (Config, error) {
	token, err := secretFromEnv("SYNC_AUTH_TOKEN")
	if err != nil {
		return Config{}, err
	}
	secret, err := secretFromEnv("SYNC_SIGNING_SECRET")
	if err != nil {
		return Config{}, err
	}
	peer := strings.TrimSpace(os.Getenv("SYNC_PEER_URL"))

	if token == "" && secret == "" {
		if peer != "" {
			return Config{}, errors.New("SYNC_PEER_URL is set but SYNC_AUTH_TOKEN and SYNC_SIGNING_SECRET are not")
		}
		return Config{}, nil
	}
	if token == "" || secret == "" {
		return Config{}, errors.New("both SYNC_AUTH_TOKEN and SYNC_SIGNING_SECRET are required")
	}
	if len(token) < minSecretLen {
		return Config{}, fmt.Errorf("SYNC_AUTH_TOKEN must be at least %d bytes", minSecretLen)
	}
	if len(secret) < minSecretLen {
		return Config{}, fmt.Errorf("SYNC_SIGNING_SECRET must be at least %d bytes", minSecretLen)
	}
	if token == secret {
		return Config{}, errors.New("SYNC_AUTH_TOKEN and SYNC_SIGNING_SECRET must be different secrets")
	}

	if peer != "" {
		peer, err = validatePeerURL(peer, os.Getenv("SYNC_ALLOW_INSECURE") == "1")
		if err != nil {
			return Config{}, err
		}
	}
	return Config{AuthToken: token, SigningSecret: secret, PeerURL: peer}, nil
}

func secretFromEnv(name string) (string, error) {
	if path := os.Getenv(name + "_FILE"); path != "" {
		b, err := os.ReadFile(path)
		if err != nil {
			return "", fmt.Errorf("%s_FILE is set but could not be read: %v", name, err)
		}
		return strings.TrimSpace(string(b)), nil
	}
	return strings.TrimSpace(os.Getenv(name)), nil
}

// validatePeerURL requires https, except that plain http is allowed to a
// loopback, private-range or link-local address, to host.docker.internal, or
// anywhere when allowInsecure (SYNC_ALLOW_INSECURE=1). Credentials, queries and
// fragments are refused: the URL is a base that paths are appended to.
func validatePeerURL(raw string, allowInsecure bool) (string, error) {
	u, err := url.Parse(raw)
	if err != nil {
		return "", errors.New("SYNC_PEER_URL is not a valid URL")
	}
	if u.User != nil {
		return "", errors.New("SYNC_PEER_URL must not contain credentials")
	}
	if strings.ContainsAny(raw, "?#") || u.Opaque != "" {
		return "", errors.New("SYNC_PEER_URL must not contain a query or fragment")
	}
	if u.Host == "" || u.Hostname() == "" {
		return "", errors.New("SYNC_PEER_URL must include a host")
	}
	switch u.Scheme {
	case "https":
	case "http":
		if !allowInsecure && !insecureHostOK(u.Hostname()) {
			return "", errors.New("SYNC_PEER_URL must use https (plain http is only allowed to loopback, private or link-local addresses and host.docker.internal, or with SYNC_ALLOW_INSECURE=1)")
		}
	default:
		return "", errors.New("SYNC_PEER_URL must be an https:// URL")
	}
	return strings.TrimRight(raw, "/"), nil
}

func insecureHostOK(host string) bool {
	host = strings.ToLower(host)
	if host == "localhost" || host == "host.docker.internal" {
		return true
	}
	ip, err := netip.ParseAddr(host)
	if err != nil {
		return false
	}
	return ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast()
}
