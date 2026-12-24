# Pzy Tab
This project aims to create the Tablet interface for the Pzy Roaster. In creating this interface, my goal is to have a simple, intuitive web based interface that will be compatible with a variety of hardware options but targetting a touch screen "tablet" form factor. My testing device is a Lenovo Tab M11 4GB model. 

PZY-Tab is the **control layer** for the roaster: it sends start/stop, heat, fan and drum-rotation commands to the roaster's embedded controller (which runs its own firmware, kept in a separate source), runs roast profiles, and shows what the drum is doing. The primary target is a kiosk tablet mounted on the roaster. The same codebase is the source for the web, Android and iOS apps.

See **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)** for the runtime design, the contracts between pieces, and the roadmap.

| Path | What it is |
| --- | --- |
| [`app/`](app) | React + TypeScript + Tailwind UI, the one client for kiosk, web and mobile |
| [`roasterd/`](roasterd) | Go control daemon: profile engine, roaster API, storefront sync. The only thing that talks to the hardware (simulated until the device protocol lands) |
| [`docs/`](docs) | Architecture, sync contract, redesign references |

## Running it

```sh
docker compose up
```

The app is served on port **8000** and roasterd on host port **8081** (8080 inside the
container), both bound to all interfaces, so any device on the same network can open the app at
`http://<host-ip>:8000` — a tablet, a phone, another laptop. No per-device setup:
the dev server proxies `/api` through to the backend, so whichever host served the
page also serves the API. The Backend URL field in Settings stays available for
pointing a device at a roaster somewhere else on the network.

## Storefront sync (optional)

PZY-Tab can optionally sync orders and roast status with a storefront implementing the contract in [docs/ORDER_FULFILLMENT.md](docs/ORDER_FULFILLMENT.md). This is **off by default** — the software is fully functional standalone, and the `/sync` endpoints only exist when a deployment is explicitly configured with credentials issued by the storefront it pairs with. See [docs/SYNC.md](docs/SYNC.md) for configuration and the security model.

