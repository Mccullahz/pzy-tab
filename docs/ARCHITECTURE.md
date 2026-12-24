# PZY-Tab Architecture

PZY-Tab is the **control layer** for the PZY roaster. It turns operator intent
(start, stop, heat, fan, drum rotation, roast profiles) into commands for the
roaster's embedded controller, shows what the drum is doing, and optionally
syncs orders and roast status with pzy.coffee.

This repository is the single source for every way of operating the roaster:
the kiosk tablet mounted on the machine, a browser on the shop network, and
Android / iOS apps.

The embedded controller runs its **own firmware from a separate source**. This
repo does not contain firmware. It talks to it through the device protocol
described below.

---

## Runtime picture

```mermaid
flowchart LR
    subgraph roaster["On the roaster"]
        fw["Embedded controller<br/>(own firmware)<br/>sensors · heater · fan · drum"]
        d["roasterd (Go)<br/>profile engine · logs · API<br/>serves the web UI"]
        k["Kiosk tablet<br/>(app, Android, mounted)"]
    end
    w["Browser on LAN"]
    m["Android / iOS app"]
    s["pzy.coffee"]

    d <-- "device protocol<br/>commands ↓ telemetry ↑" --> fw
    k <-- "HTTP + WebSocket" --> d
    w <-- "HTTP + WebSocket" --> d
    m <-- "HTTP + WebSocket" --> d
    d <-- "fulfillment sync (HTTPS)" --> s
```

There are three runtime pieces and one rule: **only `roasterd` talks to the
hardware.** Every UI, including the kiosk tablet, is a client of `roasterd`.

### Why the UI never drives the hardware directly

- **iOS can't host it.** An iPhone/iPad can't talk to a generic embedded
  controller over USB serial, so anything iOS-facing has to be a client.
  Making *every* UI a client keeps web, Android and iOS identical.
- **Tablets sleep, update, and get their apps killed.** A roast must keep
  following its profile, and the heater must stay controlled, no matter what
  the screen is doing. `roasterd` runs as an always-on service. The firmware's
  watchdog (below) covers `roasterd` itself.
- **One place does the safety checks, logging and sync,** however many screens
  are open.

**Open decision:** what `roasterd` runs on. It can be a small always-on Linux
box beside the controller (Pi-class), or the embedded controller itself if that
board runs Linux. It must *not* run inside the tablet app. The choice changes
only the device transport (serial vs. network), not anything above the
`hardware.Driver` interface.

---

## Responsibilities

| Concern | Embedded firmware | roasterd | App (all clients) |
| --- | --- | --- | --- |
| Read sensors, drive heater / fan / drum motor | ✅ | | |
| **Hard safety limits:** over-temp cutoff, heat off if `roasterd` goes silent (watchdog), motor faults | ✅ | | |
| Execute roast profiles (step timing, target ROR, fan, drum) | | ✅ | |
| Close the ROR loop: measured temp → heat output | | ✅ | |
| Operator overrides (ROR, heat, fan, drum) and soft limits | | ✅ | sends them |
| Roast logs, profile storage | | ✅ | |
| Storefront sync (optional) | | ✅ | shows the order board |
| Display, charts, profile editing, settings | | | ✅ |

The app holds **no roast state**, only operator preferences (theme, units,
which roaster to connect to).

---

## The three contracts

Every boundary in the picture has exactly one written contract. Change a
contract and its implementations **in the same commit**.

| Boundary | Contract | Status |
| --- | --- | --- |
| app ↔ roasterd | `api/openapi.yaml`, with TypeScript types generated into the app | **to add.** Today the types are kept in sync by hand in `app/src/lib/api.ts`. |
| roasterd ↔ embedded controller | `api/device-protocol.md` | **to add,** agreed with the firmware side |
| roasterd ↔ pzy.coffee | [`ORDER_FULFILLMENT.md`](./ORDER_FULFILLMENT.md) + [`SYNC.md`](./SYNC.md) | in place, mirrored in the coffeeco repo |

### Device protocol: what roasterd sends and expects

The firmware side has to agree to the actual wire format (framing, baud /
transport, encoding). The **command set** this repo needs is:

| Command | Payload | Notes |
| --- | --- | --- |
| `start` | – | Arms the machine: drum + fan on, heater enabled |
| `stop` | – | Heater off at once; fan/drum continue for cooling per firmware policy |
| `set_heat` | 0–100 % | Written by roasterd's ROR controller, or by a manual heat override |
| `set_fan` | 0–100 % | |
| `set_drum` | rpm | Drum rotation |
| `heartbeat` | – | Sent at a fixed interval. Firmware cuts heat if it stops arriving |

| Telemetry (≥ 1 Hz) | Notes |
| --- | --- |
| bean / drum temperature | °C. ROR is derived from this in roasterd, smoothed over a window |
| applied heat, fan, drum rpm | What the hardware is *actually* doing, which can differ from what was commanded |
| state + fault flags | running / idle / cooling, over-temp, motor fault, watchdog trip |

In Go this becomes the seam between the roast engine and the hardware:

```go
// internal/hardware
type Command struct {
	Heat    float64 // % 0-100
	Fan     int     // % 0-100
	DrumRPM int
}

type Telemetry struct {
	Temperature float64 // °C
	Heat        float64
	Fan         int
	DrumRPM     int
	Faults      []string
}

type Driver interface {
	Start(ctx context.Context) error
	Stop(ctx context.Context) error
	Apply(ctx context.Context, c Command) error
	Read(ctx context.Context) (Telemetry, error)
}
```

Implementations: `hardware/sim` (today's simulator, so everything works with no
hardware attached) and `hardware/serial` or `hardware/net` once the protocol is
fixed. The roast engine depends only on the interface.

---

## Repository layout

```
pzy-tab/
├── app/                        React + Vite + Tailwind: the one UI for web, Android, iOS
│   ├── src/
│   │   ├── api/                (target) REST + WebSocket client, generated types
│   │   ├── platform/           (target) storage, roaster discovery, keep-awake: web vs native
│   │   ├── features/           (target) control/, profiles/, orders/, settings/
│   │   ├── components/         shared UI
│   │   ├── hooks/  lib/  pages/   (current; folds into features/ + api/)
│   ├── android/  ios/          (target) Capacitor native projects, committed
│   └── capacitor.config.ts     (target)
├── roasterd/                   Go control daemon
│   ├── cmd/roasterd/main.go    entry point, wiring
│   └── internal/
│       ├── api/                HTTP handlers (target: + WebSocket, CORS allowlist, device pairing)
│       ├── data/               (current) profile engine + simulator in one; splits into ↓
│       ├── roast/              (target) profile engine, overrides, ROR controller, roast events
│       ├── hardware/           (target) Driver interface; sim/, serial/ or net/
│       ├── store/              (target) profiles + roast logs, SQLite
│       └── sync/               storefront fulfillment sync
├── api/                        (target) openapi.yaml, device-protocol.md, shared test fixtures
├── deploy/                     (target) production: systemd unit / image for the roasterd host
├── docs/                       this file, SYNC, ORDER_FULFILLMENT, redesign PDFs
└── docker-compose.yml          local dev: roasterd :8081, app :8000
```

`(target)` marks where things go as the roadmap below lands. Don't create
empty folders ahead of the code that fills them.

No `packages/` or npm workspaces yet. There is one TypeScript consumer of the
API. Split out a shared package only when a second one exists.

---

## Clients

One codebase, three targets, wrapped with **Capacitor** for the native apps.
The existing React/Tailwind/SVG-chart UI runs unchanged in its web view, and
there's nothing to gain from rewriting it in React Native for a utility panel.

| Target | How it's delivered | How it finds roasterd |
| --- | --- | --- |
| **Kiosk tablet** (mounted on the roaster) | Android app (Capacitor) in lock-task / screen-pinned mode, keep-awake, immersive | Paired once at install (mDNS + manual fallback), then fixed |
| **Browser** | Served by roasterd itself (built `app/dist`). Nothing to install: open `http://<roaster>.local` | Same origin, `/api` |
| **Android / iOS** | Capacitor builds of the same app | mDNS discovery (`_pzy-roaster._tcp`) with manual entry |

Things the native targets need that the browser doesn't:

- **The address can't be same-origin.** Today the app reaches the backend at
  `/api` on whatever host served it. That's only true in the Vite dev server,
  and when roasterd serves the build. Native apps must store an explicit
  roaster URL. `settings.backendUrl` already exists for this.
- **Plain HTTP on the LAN.** Android needs a network-security config that
  allows cleartext to local hosts. iOS needs ATS local-networking exceptions,
  `NSLocalNetworkUsageDescription` and `NSBonjourServices`.
- **CORS.** roasterd currently answers `Access-Control-Allow-Origin: *`. Replace
  that with an allowlist: same origin plus the Capacitor origins
  (`capacitor://localhost`, `https://localhost`).
- **Live data over WebSocket**, not 1 Hz polling of `/status`. Phones on Wi-Fi
  and a kiosk running all day both benefit.
- **Auth for control.** Anyone on the LAN can currently start the heater. Each
  client should get a pairing token, which roasterd checks on every control
  endpoint.

The audit status of these items and the rest of the threat model is in
[SECURITY.md](./SECURITY.md).

Platform differences live behind small adapters in `app/src/platform/`
(storage: `localStorage` vs Capacitor Preferences; discovery; keep-awake), so
feature code never branches on platform.

---

## Roadmap

Each step leaves everything working.

1. ✅ **Hygiene:** stop tracking `node_modules`, `dist` and the compiled binary;
   fix `.gitignore`; remove unused dependencies.
2. ✅ **Layout:** `frontend/ → app/`, `backend/ → roasterd/` with `cmd/roasterd`
   + `internal/`; Go module `github.com/mccullahz/pzy-tab/roasterd`.
3. **Hardware seam:** add `internal/hardware.Driver`; move the simulator into
   `hardware/sim`; the engine in `internal/roast` controls heat to hit the
   target ROR and reads temperature back. Add a manual heat override next to
   ROR / fan / drum.
4. **Contracts:** `api/openapi.yaml` with generated TS types; a WebSocket
   status stream; shared JSON fixtures that both `roast` (Go) and
   `app/src/lib/profile.ts` are tested against, so the predicted curve can't
   drift from the engine.
5. **Persistence:** `internal/store` on SQLite for profiles and roast logs
   (both in memory today).
6. **Capacitor:** Android + iOS projects, `platform/` adapters, discovery and
   pairing, kiosk mode on the mounted tablet, the permission settings above,
   and the CORS allowlist.
7. **Production serving:** roasterd embeds `app/dist`; a `deploy/` systemd
   unit for the roasterd host.
8. **Real device:** `api/device-protocol.md` agreed with the firmware side,
   then `hardware/serial` (or `net`) implements it. Nothing above the driver
   changes.

---

## Working in the repo

```sh
docker compose up                         # roasterd on :8081 (host), app on :8000, LAN-reachable

cd roasterd && go test ./...              # engine, sync
cd roasterd && go run ./cmd/roasterd      # bare, on :8080

cd app && npm install && npm run dev      # proxies /api → localhost:8080
cd app && npm run build && npm run lint
```
