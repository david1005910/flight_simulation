# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm start   # node server.mjs → http://localhost:5173/  (PORT env overrides)
npm test    # node test/parser.test.mjs — checks the built-in chat parser (parseLocal)
```

- There is no build step, bundler, linter or package dependency. Browser code is plain ES modules. `three`, `@mapbox/vector-tile` and `pbf` come from CDNs through the importmap in `index.html`.
- The test is a single table of `[input sentence, expected action subset]` cases in `test/parser.test.mjs`. To check one case, comment out the others or call `parseLocal('…')` from a quick `node -e` import. Only the first returned action is compared, and only on the keys you list.
- Open a specific location with a URL hash: `http://localhost:5173/#lat,lon,size_m`.

## Architecture

A browser 3D map: a square region (200–3000 m) of real terrain, ground imagery and extruded buildings, rendered with three.js. It has a left settings panel, a center 3D view and a right chat panel ("asset assistant"). UI text, comments and README are in Korean.

**Server (`server.mjs`)** is a dependency-free Node HTTP server. It does three jobs:
1. Serves static files. Dotfiles and `data/` are blocked.
2. Proxies public APIs whose keys must stay server-side. Keys are read from `.env`; see `.env.example`: V-World, data.go.kr, Seoul bus/subway, Naver. Routes are `GET /api/<name>?…`, dispatched through the `api` object. Special cases are `/api/vwtile/...` (WMTS tiles), `/api/nvstatic` (Naver static map), `POST /api/feedback` and `/api/visitors` (writes `data/visitors.json`). `upstream()` adds an in-memory cache and a per-bucket daily call limit. Nominatim calls are throttled to 1/s.
3. `/api/status` reports which keys exist. **Every key-dependent feature must degrade to public/OSM data when its key is missing.** The client reads `serverStatus()` (`js/data.js`) and disables options such as the V-World map source.

**Client data layer (`js/data.js`)** wraps `/api/*` plus direct public endpoints (Photon, Overpass, Wikipedia, Wikimedia photos). Put new server-backed calls here, not inline in UI code.

**Rendering pipeline (`js/main.js`, ~2.4k lines, the hub)** holds a single `state` object (location, size, ground, toggles, sun). A region rebuild works like this:
- `geo.js` `Frame`: converts lat/lon ↔ Web Mercator ↔ local meters for the current region.
- `terrain.js`: Terrarium DEM heights.
- `ground.js`: stitches ground tiles into a texture (Esri / CARTO / V-World / Naver depending on `state.mapSource` and `state.ground`).
- `vector.js`: OpenFreeMap z14 vector tiles → `BuildingLayer` (merged building mesh with per-building paint/selection), labels, plus detailed OSM outlines from `data.js`.
- Overlays and layers: `overlay.js` (screen labels), `pois.js`, `subway.js`, `busroute.js`, `route.js` (directions), `memos.js` (pins), `streetview.js`, `flight.js` (plane/drone flight mode), `sun.js` (sun position/shadows), `pdf.js` and GLB/PNG export.
- `categories.js`: building usage codes, POI categories and paint colors. `i18n.js`: `t()` strings and `applyI18n` for `data-i18n` elements.

**Assets (`js/assets.js`, `js/types.js`)**: procedural 3D asset types (`ASSET_TYPES`) and `AssetManager`. Placed assets are stored by lat/lon in localStorage, so they survive region changes.

**Chat → actions (`js/chat.js` → `execute()` in `main.js`)** is the core design, adapted from 3dmap.kr's `/api/ai`. Natural language becomes a list of `{cmd, ...}` actions, and the client runs them.
- `parseLocal(text)` is the rule-based Korean/English parser (default, no key needed).
- `ClaudeClient` (optional) calls `api.anthropic.com` directly from the browser. The user's key lives in localStorage. Its tool schema constrains `cmd` to the `CMDS` enum and `type` to `ASSET_TYPES` keys, and `SYSTEM_PROMPT` describes the commands. If the call fails, it falls back to `parseLocal`.
- **Adding or changing a command touches several places:** the `CMDS` list, the JSON schema fields and `SYSTEM_PROMPT` in `chat.js`, the `parseLocal` rules, a `case` in `execute()` in `main.js`, and a test case in `test/parser.test.mjs`.

**Service worker (`sw.js`)** caches the app shell network-first. When adding or renaming a JS module, update its `SHELL` list and bump `CACHE`.

## Notes

- The README's data-source and API-terms notes apply: tile and search providers have usage policies, so avoid bulk automated requests, especially to Nominatim.
- Never send `.env` contents to the browser. Only `/api/status` booleans and the public `naverClientId` are exposed.
