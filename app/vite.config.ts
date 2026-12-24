import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import type { IncomingMessage } from 'node:http'

// the roaster backend, as reachable from wherever the dev server runs. under
// docker compose this is the service name; bare `npm run dev` falls back to the
// published port on localhost.
const backend = process.env.BACKEND_ORIGIN ?? 'http://localhost:8080'

const stripApi = (path: string) => path.replace(/^\/api/, '')

// /sync/* is the storefront peer's machine-to-machine API (docs/SYNC.md), never
// something a browser on the LAN should reach through this proxy. resolve the
// path the way the backend will see it -- percent-decoded, duplicate slashes and
// dot segments collapsed -- so `/api//sync`, `/api/./sync` or `/api/%73ync`
// can't sneak past a plain prefix check. unparseable paths are refused too.
function isPeerOnly(req: IncomingMessage): boolean {
  let path = stripApi((req.url ?? '').split(/[?#]/, 1)[0])
  try {
    path = decodeURIComponent(path)
  } catch {
    return true
  }
  const segments: string[] = []
  for (const seg of path.replace(/\\/g, '/').split('/')) {
    if (seg === '' || seg === '.') continue
    if (seg === '..') {
      if (segments.length === 0) return true
      segments.pop()
    } else {
      segments.push(seg)
    }
  }
  return segments[0]?.toLowerCase() === 'sync'
}

// baseline hardening headers for everything the dev/preview server serves.
// deliberately NO Content-Security-Policy here: vite's HMR client needs inline
// scripts and a websocket. the strict CSP belongs on the production build once
// roasterd serves it (docs/ARCHITECTURE.md roadmap), roughly:
//   default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:;
//   font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none';
//   frame-ancestors 'none'; form-action 'none'
// (plus any configured backend/marketplace origins in connect-src).
const securityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
  ],
  server: {
    // bind all interfaces so tablets and phones on the LAN can load the app.
    host: true,
    port: 8000,
    strictPort: true,
    // vite's DNS-rebinding guard already allows bare IPs; this additionally
    // permits the mDNS/router hostnames a LAN device might be reached by.
    allowedHosts: ['.local', '.lan', '.home', '.internal'],
    headers: securityHeaders,
    // the app calls the backend at /api on its own origin, and we forward that
    // here. this is what makes LAN access work without every device having to
    // be told the roaster's IP: whatever host served the page also serves /api.
    proxy: {
      '/api': {
        target: backend,
        // keep the browser's Host header: roasterd checks Origin against Host
        // (same-origin), which only lines up if the proxy doesn't rewrite it.
        changeOrigin: false,
        ws: true,
        rewrite: stripApi,
        // false -> vite answers 404 itself; the request never reaches roasterd.
        bypass: (req) => (isPeerOnly(req) ? false : undefined),
      },
    },
  },
  // `vite preview` reuses server.proxy; give it the same headers.
  preview: {
    headers: securityHeaders,
  },
})
