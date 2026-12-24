// roasterd: the roaster control daemon (port 8080). the apps (kiosk tablet, web, mobile) are its clients.
// exposes the roast control + profile endpoints and a live /status snapshot,
// backed by an in-memory session that a background ticker advances once a second.
//
// every browser-facing route sits behind api.Guard (host/origin allowlists,
// JSON-only + size-capped bodies, optional control token). the /sync/* peer
// surface bypasses the guard and carries its own bearer + HMAC auth.
package main

import (
	"context"
	"errors"
	"flag"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/mccullahz/pzy-tab/roasterd/internal/api"
	"github.com/mccullahz/pzy-tab/roasterd/internal/data"
	"github.com/mccullahz/pzy-tab/roasterd/internal/sync"
)

const shutdownTimeout = 10 * time.Second

func main() {
	healthcheck := flag.Bool("healthcheck", false, "probe http://127.0.0.1:$PORT/health and exit 0 if healthy, 1 otherwise")
	flag.Parse()

	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}

	// used as the container HEALTHCHECK in the distroless image (no curl).
	if *healthcheck {
		os.Exit(runHealthcheck(port))
	}

	guardCfg, err := api.GuardConfigFromEnv()
	if err != nil {
		log.Fatalf("roasterd: %v", err)
	}
	if guardCfg.ControlToken == "" {
		log.Print("roasterd: WARNING: ROASTERD_CONTROL_TOKEN is not set; control endpoints (start/stop roast, profiles, overrides) are unauthenticated to anyone on this network")
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	// advance the roast simulation once per second until shutdown.
	tickDone := make(chan struct{})
	go func() {
		defer close(tickDone)
		ticker := time.NewTicker(time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				data.Tick()
			}
		}
	}()

	mux := http.NewServeMux()

	// fulfillment sync is opt-in: without configured credentials the /sync
	// routes are never registered and no outbound calls happen (docs/SYNC.md).
	// a misconfiguration fails closed: sync stays off and we say why.
	syncEnabled := false
	switch cfg, err := sync.LoadConfig(); {
	case err != nil:
		log.Printf("fulfillment sync: disabled: %v", err)
	case !cfg.Enabled():
		log.Print("fulfillment sync: disabled (no credentials configured)")
	default:
		syncEnabled = true
		svc := sync.NewService(cfg)

		// peer-facing ingest + changes feed. service-to-service only, never
		// called from the browser (contract §9); the guard passes it through.
		svc.Register(mux)

		// tablet-facing order board: behind the guard like every other
		// browser route.
		svc.RegisterBrowser(mux)

		// roast-floor actions become fulfillment events. the data package
		// doesn't know sync exists; it just announces and we translate.
		data.OnRoastEvent(func(e data.RoastEvent) {
			svc.HandleRoastEvent(string(e.Kind), e.Profile)
		})

		// pull the peer's feed on a timer. this is how orders reach the board:
		// without it a roaster only ever learns what it was pushed, and the
		// backfill the contract calls for (§6.3) has nothing to trigger it.
		svc.StartReconcile(ctx, sync.DefaultReconcileInterval)

		log.Print("fulfillment sync: enabled")
	}

	api.Register(mux, syncEnabled)

	srv := &http.Server{
		Addr:              ":" + port,
		Handler:           api.Guard(guardCfg, mux),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      15 * time.Second,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    16 << 10,
	}

	serveErr := make(chan error, 1)
	go func() {
		log.Printf("roasterd: listening on %s", srv.Addr)
		serveErr <- srv.ListenAndServe()
	}()

	select {
	case err := <-serveErr:
		if !errors.Is(err, http.ErrServerClosed) {
			data.Stop()
			log.Fatalf("roasterd: server failed: %v", err)
		}
	case <-ctx.Done():
		log.Print("roasterd: shutting down")
		shutdownCtx, cancel := context.WithTimeout(context.Background(), shutdownTimeout)
		if err := srv.Shutdown(shutdownCtx); err != nil {
			log.Printf("roasterd: shutdown: %v", err)
		}
		cancel()
	}

	// heater off before exit, whatever state the roast was in.
	stop()
	<-tickDone
	data.Stop()
	log.Print("roasterd: roast stopped, exiting")
}

// runHealthcheck GETs the local /health endpoint and returns the exit code.
func runHealthcheck(port string) int {
	client := &http.Client{Timeout: 2 * time.Second}
	resp, err := client.Get("http://127.0.0.1:" + port + "/health")
	if err != nil {
		return 1
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return 1
	}
	return 0
}
