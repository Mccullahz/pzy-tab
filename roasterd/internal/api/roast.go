// handlers for the roast control + profile endpoints. these read/write the
// in-memory session held in the data package. every route is method-scoped
// (see Register) and sits behind Guard, which has already enforced the
// content type, body size and control token for state-changing requests.
package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"

	"github.com/mccullahz/pzy-tab/roasterd/internal/data"
	"github.com/mccullahz/pzy-tab/roasterd/internal/httpx"
)

// Register mounts the roaster's browser-facing routes on mux.
func Register(mux *http.ServeMux, syncEnabled bool) {
	mux.HandleFunc("GET /health", HealthHandler)
	mux.HandleFunc("GET /status", StatusHandler)
	mux.HandleFunc("POST /start-roast", StartRoastHandler)
	mux.HandleFunc("POST /stop-roast", StopRoastHandler)
	mux.HandleFunc("GET /profiles", ListProfilesHandler)
	mux.HandleFunc("POST /profiles", SaveProfileHandler)
	mux.HandleFunc("DELETE /profiles", DeleteProfileHandler)
	mux.HandleFunc("POST /load-profile", LoadProfileHandler)
	mux.HandleFunc("POST /override", SetOverrideHandler)
	mux.HandleFunc("DELETE /override", ClearOverrideHandler)
	mux.HandleFunc("GET /marketplace", MarketplaceHandler)

	// lets the tablet know whether to show the order queue at all. always
	// registered: a standalone install answers honestly rather than 404ing.
	mux.HandleFunc("GET /capabilities", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprintf(w, `{"sync_enabled":%t}`, syncEnabled)
	})
}

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(v)
}

// writeDataError maps a data-layer error to a short plain-text response.
func writeDataError(w http.ResponseWriter, err error) {
	var de *data.Error
	if !errors.As(err, &de) {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	code := http.StatusBadRequest
	switch de.Kind {
	case data.KindConflict:
		code = http.StatusConflict
	case data.KindNotFound:
		code = http.StatusNotFound
	}
	http.Error(w, de.Msg, code)
}

// HealthHandler is the liveness probe (GET /health).
func HealthHandler(w http.ResponseWriter, r *http.Request) {
	w.Write([]byte("ok"))
}

// StatusHandler returns the live roast snapshot (GET /status).
func StatusHandler(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, data.Snapshot())
}

// StartRoastHandler begins a new roast (POST /start-roast). 409 if one is
// already running.
func StartRoastHandler(w http.ResponseWriter, r *http.Request) {
	st, err := data.Start()
	if err != nil {
		writeDataError(w, err)
		return
	}
	writeJSON(w, st)
}

// StopRoastHandler halts the current roast (POST /stop-roast).
func StopRoastHandler(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, data.Stop())
}

// ListProfilesHandler lists stored profiles (GET /profiles).
func ListProfilesHandler(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, data.Profiles())
}

// SaveProfileHandler inserts or overwrites a profile (POST /profiles). Unknown
// fields are tolerated: the marketplace import posts catalog entries as-is.
func SaveProfileHandler(w http.ResponseWriter, r *http.Request) {
	var p data.Profile
	if err := httpx.DecodeJSON(r.Body, &p, false); err != nil {
		httpx.WriteDecodeError(w, err, "invalid profile")
		return
	}
	profiles, err := data.SaveProfile(p)
	if err != nil {
		writeDataError(w, err)
		return
	}
	writeJSON(w, profiles)
}

// DeleteProfileHandler removes a profile (DELETE /profiles?name=).
func DeleteProfileHandler(w http.ResponseWriter, r *http.Request) {
	name := strings.TrimSpace(r.URL.Query().Get("name"))
	if name == "" {
		http.Error(w, "missing name", http.StatusBadRequest)
		return
	}
	profiles, err := data.DeleteProfile(name)
	if err != nil {
		writeDataError(w, err)
		return
	}
	writeJSON(w, profiles)
}

// SetOverrideHandler sets operator overrides (POST /override).
func SetOverrideHandler(w http.ResponseWriter, r *http.Request) {
	var o data.Overrides
	if err := httpx.DecodeJSON(r.Body, &o, true); err != nil {
		httpx.WriteDecodeError(w, err, "invalid override")
		return
	}
	st, err := data.SetOverride(o)
	if err != nil {
		writeDataError(w, err)
		return
	}
	writeJSON(w, st)
}

// ClearOverrideHandler clears overrides (DELETE
// /override?param=ror|fan_speed|drum_rpm|all; omit param to clear all).
func ClearOverrideHandler(w http.ResponseWriter, r *http.Request) {
	st, err := data.ClearOverride(strings.TrimSpace(r.URL.Query().Get("param")))
	if err != nil {
		writeDataError(w, err)
		return
	}
	writeJSON(w, st)
}

// MarketplaceHandler returns the stub profile catalog (GET /marketplace).
func MarketplaceHandler(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, data.Marketplace())
}

// LoadProfileHandler selects a profile as active (POST /load-profile {name}).
// 409 while a roast is running, 404 for an unknown name.
func LoadProfileHandler(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name string `json:"name"`
	}
	if err := httpx.DecodeJSON(r.Body, &body, true); err != nil {
		httpx.WriteDecodeError(w, err, "invalid request")
		return
	}
	name := strings.TrimSpace(body.Name)
	if name == "" {
		http.Error(w, "missing name", http.StatusBadRequest)
		return
	}
	st, err := data.LoadProfile(name)
	if err != nil {
		writeDataError(w, err)
		return
	}
	writeJSON(w, st)
}
