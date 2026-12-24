# Security

This file covers the security audit from December 2026: the threat model, what
was fixed, and what is still open. The audit had three parts: roasterd's
HTTP/LAN surface, the storefront sync channel, and the client, dependencies
and deployment. No PII is handled today. The main risk is **physical**:
roasterd drives a heater.

## Threat model

| Actor | Can reach | Worst case before the audit |
| --- | --- | --- |
| Any website a person on the shop LAN visits | roasterd through the browser: cross-site requests, DNS rebinding | Start the roast, set max ROR with no airflow, read the order board (a plain `GET /start-roast` worked, and CORS was `*`) |
| Any device on the shop Wi-Fi | roasterd `:8081`, the Vite dev server `:8000` | All of the above, plus remote code execution on the Vite dev server (vite 7.2.7) and running roasterd out of memory |
| Someone standing at the kiosk | Settings | Point the tablet at their own server and show a fake "idle" status while the heater runs |
| A malicious or compromised marketplace host | Imported profiles | Overwrite the running program, or freeze every client with a profile billions of seconds long |
| Anyone who captures one sync request, or a hostile peer | `/sync/*` on both sides | Replay or forge fulfillment events (see the coffeeco section) |

## Fixed in this repo

### roasterd: control surface (`internal/api/guard.go`, `cmd/roasterd/main.go`)
- One top-level **guard** in front of every browser-facing route:
  - **Host allowlist (421).** Accepts IP literals, `localhost`, `roaster-go`, `*.local|.lan|.home|.internal`, and `ROASTERD_ALLOWED_HOSTS`. This blocks DNS rebinding.
  - **Origin check (403).** The Origin must be same-origin or on the allowlist: `capacitor://localhost`, `https://localhost`, and `ROASTERD_ALLOWED_ORIGINS`. Allowed origins are echoed back. CORS is never `*`.
  - **Every write must be `application/json` (415).** That forces a CORS preflight and blocks form and text/plain cross-site requests.
  - **64 KiB body cap (413).**
  - **Optional bearer token on writes** (`ROASTERD_CONTROL_TOKEN`, minimum 16 characters, 401). The app has a matching **Settings → Control token** field.
  - Adds `nosniff`, `no-referrer` and `X-Frame-Options: DENY` headers.
- **Routes are restricted by method** (`POST /start-roast`, ...). `GET /start-roast` now returns 405. Trailing data after the JSON body is rejected (400). `/mock` is removed.
- **Server hardening:**
  - Read, write, header and idle timeouts, plus a cap on header size.
  - SIGINT/SIGTERM triggers a graceful shutdown that **stops the roast before exiting**.
  - Listen errors are fatal.
  - A `-healthcheck` flag for Docker.

### roasterd: safety envelope (`internal/data/validate.go`, `roast.go`)
- **Profiles are rejected, not silently clamped**, when out of range:
  - name 1–64 characters
  - 1–32 steps, each 1–1800 s, total ≤ 1800 s
  - ROR −50..60
  - fan 20–100 %, drum 20–200 rpm
  - at most 200 profiles stored
- **409 while a roast is running** for:
  - Start (no restarting a live roast)
  - Load profile
  - Saving or deleting the *active* profile
- **Overrides are clamped** to fan ≥ 20 % and drum ≥ 20 rpm, so there is always airflow and rotation while heating. NaN and Inf are rejected. An unknown clear-override parameter returns 400.
- **Software interlocks:**
  - Stops the roast at ≥ 245 °C and latches `fault: "over_temperature"`.
  - Stops it after 2400 s with `fault: "max_duration"`.
  - Neither counts as a completed roast for sync.
  - The app shows a banner for both.

### roasterd: sync channel (`internal/sync/*`, details in [SYNC.md](./SYNC.md))
- **Source check.** Inbound and pulled events must come from the store. An event the roaster itself originates can no longer be replayed back into it.
- **Transport.**
  - `SYNC_PEER_URL` must be `https` unless the host is loopback, `host.docker.internal`, a private IP, or `SYNC_ALLOW_INSECURE=1` is set.
  - URLs with credentials or a query are rejected.
  - Redirects are never followed.
- **Keys.**
  - Sync is not enabled when a `*_FILE` secret can't be read; it no longer falls back to the plain variable.
  - Secrets must be ≥ 32 bytes, and the token must differ from the signing secret.
- **Limits.**
  - At most 500 events per push.
  - Event-id format is checked.
  - Text fields are capped at 1 KiB.
  - `items` must be a JSON array of at most 64 KiB.
  - Ignored events are no longer kept in memory.
  - `/changes` uses binary search and its `limit`/`since` are checked.
- **Puller.**
  - Responses capped at 4 MiB, with Content-Type, sequence order and `next_cursor` checked.
  - A bad page is rejected without moving the cursor.
  - Failures back off exponentially, up to 10 minutes.
- **Board.** `/orders` sits behind the guard, and order items are trimmed to the fields the roast floor shows (no prices).

### App (`app/`)
- **vite 7.2.7 → 7.3.8** (dev-server RCE and file-read advisories); **react-router 7.10 → 7.18**. `npm audit --omit=dev` now reports 0.
- **No third-party code or fonts at runtime.**
  - Removed the unused, unpinned unpkg ionicons script.
  - Fonts are bundled (`@fontsource-variable/*`), so the kiosk works offline.
- **Vite proxy.**
  - `changeOrigin: false`, so roasterd's same-origin check sees the real Host.
  - `/api/sync/**` returns 404, including encoded and `..` forms.
  - Security headers on the dev and preview servers.
- **Settings.**
  - URLs must be relative or http(s), with no credentials.
  - Changing the backend needs a confirm step.
  - Stored settings are checked field by field.
  - A badge shows when the kiosk controls a non-default roaster.
- **Remote data.**
  - Responses are type-checked and capped at the API boundary.
  - Plan-curve math is bounded.
  - Marketplace imports are rebuilt field by field and show the server's error message.
- **Error boundary.** A render crash shows a crash screen with an **emergency STOP**, not a blank kiosk.

### Deployment
- **roasterd image.** Multi-stage `golang:1.27` build into a distroless, nonroot, static binary with a healthcheck. The old image used Go 1.25.7, which had 28 reachable stdlib vulnerabilities.
- **App image.** `npm ci`, running as `USER node`.
- **Compose.**
  - The source volume is gone.
  - roasterd is published on `127.0.0.1` only.
  - `read_only` for roasterd.
  - `cap_drop: ALL` and `no-new-privileges` on both services.
- **`.dockerignore`** excludes `.env*`. **`.env.example`** documents the new variables and uses `https://` in the remote-peer example.

## Still open in this repo

| Item | Why it's deferred |
| --- | --- |
| **The Vite dev server is still the production web server** | Replace it with roasterd serving `app/dist` plus a strict CSP (roadmap step 7). Proposed CSP: `default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'` |
| Per-client pairing tokens with revocation, tied to the paired roaster's origin | Needs persistence (roadmap step 5). The shared control token covers the gap until then. |
| Kiosk settings lock (PIN, or URL fixed at build time) | Belongs with the Capacitor kiosk build (step 6) |
| Capacitor specifics | Native HTTP or pinned TLS rather than mixed content; Keychain/Keystore token storage (today it's localStorage); cleartext allowed only for `.local`; verified links for pairing |
| Signed marketplace catalogs, and an import endpoint that records where a profile came from | The marketplace service doesn't exist yet |
| WebSocket status stream | Needs Origin checks when it's added |
| Rate limiting changes to ROR/heat; an audit log of control commands (source, client) | Wanted before real hardware |
| Pin base images by digest; Renovate/Dependabot | Housekeeping |
| Durable sync dedup | Needs SQLite, or K1 below |

## Required in coffeeco (specified here, not changed)

| ID | Severity | Fix |
| --- | --- | --- |
| C1 | **Critical** | `RequireSyncAuth` checks only the bearer token, and ingest trusts the `source` the sender claims. Anyone holding the token can mark any order shipped or refunded, trigger customer emails with tracking text they chose, and spread forged "store" events to every roaster. **Fix:** accept only `source == pzy-tab` on ingest; add store-ownership checks for canceled, refunded and shipment events, and guards on refunds; verify the HMAC on both sync routes (constant time); use `strings.CutPrefix` for the bearer header. |
| C2 | Medium | Ingest silently truncates bodies at 4 MB, has no limit on batch size, field length or request rate, and `/sync/*` sits behind the CORS layer. **Fix:** `MaxBytesReader` 1 MiB with a 413; ≤ 500 events per batch; UUID check; field caps; a rate limit; take `/sync` out of the CORS layer. |
| C3 | Medium | The feed sends more than the roaster needs: `unit_cents`, `lot_code`/`farm`, admin user UUIDs, free-text notes. **Fix:** build the feed payload from an allowlist of fields. |
| C4 | Low | The store's poller has no response-size limit, follows redirects, accepts `http://` for any host, and doesn't check `next_cursor`. **Fix:** mirror the roasterd puller's hardening. |

## Contract changes (both sides, in lockstep)

- **K1 – Signature v2 (high).**
  - Today the HMAC covers only the body. A GET's signature is a constant that never changes, and it is the same in both directions.
  - Proposal: add new headers (the existing ones stay) `X-Pzy-Timestamp`, `X-Pzy-Key-Id` and `X-Pzy-Signature-V2 = HMAC(k, "v2\n" + ts + "\n" + METHOD + "\n" + path + "\n" + sorted query + "\n" + audience + "\n" + hex(sha256(body)))`, with a ±300 s window and ideally a separate key for each direction.
  - Rollout:
    1. coffeeco verifies v1 (this closes C1).
    2. Both sides send v1 and v2.
    3. Verifiers prefer v2, with fallback controlled by `SYNC_REQUIRE_V2=false`.
    4. Set `SYNC_REQUIRE_V2=true` on both sides.
    5. Stop sending v1.
- **K2 – Key rotation.** Verifiers accept a list of key ids; senders sign with the current one.
- **K3 – Replay.** The contract's "replays are inert" claim only holds until roasterd restarts. Either K1's timestamp window or durable dedup makes it true.
- **K4 – Shared limits.** Put body size, batch size, page size, field lengths, the `items` schema and the payload field allowlist into §6/§9 of the contract, so both sides enforce the same numbers.

## Device link (roasterd ↔ embedded controller)

These go into `api/device-protocol.md` once it's written.

- **Firmware owns the safety chain:**
  - A heartbeat every 250–500 ms, with heat cut after about 2 s of silence.
  - A hardware over-temperature cutoff, set above roasterd's 245 °C software limit.
  - Heater off at power-on.
  - Heat allowed only while fan and drum feedback show they are moving.
- **roasterd:**
  - Stops on telemetry loss or implausible readings.
  - Limits how fast heat commands can change.
  - Never replays a stale command after reconnecting.
  - Only the engine writes to the `Driver`.
- **On a network transport:** mutually authenticated commands (a per-device HMAC key plus a monotonic counter, or mTLS) on a dedicated interface or VLAN, never on the shop Wi-Fi.
