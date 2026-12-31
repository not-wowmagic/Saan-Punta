# Saan Punta - Commute Route Finder & Fare Calculator

**Saan Punta** is a point-to-point public transport route finder and fare
calculator covering **56 nodes** and **354 legs** across Metro Manila
(Valenzuela, Caloocan, Manila, Quezon City, San Juan, Mandaluyong, Makati,
Pasig, Marikina, Taguig/BGC, Pasay) and surrounding provinces (Bulacan and
Rizal).

It searches a weighted directed graph for the best routes under seven named
routing profiles, prices every leg from a per-mode fare table, and renders the
selected route on a static OpenStreetMap tile map with OSRM street-tracing,
nearby Wikimedia Commons photos and a step-by-step fare card. Everything -
dataset, routing engine, fares - runs in the browser, and the installed PWA
keeps working offline.

---

## Features

**Search and results**

- Origin/destination search over all 56 nodes, case- and accent-insensitive,
  ranked exact > prefix > word-start > substring.
- Swap the endpoints in one click.
- Up to 15 meaningfully-different alternatives per search (the app asks the
  engine for 15; Yen's algorithm bounds the search) de-duplicated by the
  ordered sequence of lines and modes.
- Route cards with fare, distance, transfer count, walk distance and ETA;
  collapsed badges and an expanded step-by-step guide.
- Route selection: pick a card, the map and the share link follow.

**Costing**

- Seven routing profiles: Recommended, Pinakamura, Pinakamabilis, Kaunting
  Sakay, Kaunting Lakad, Pinakamadali, No Taxi / No Moto-Taxi.
- Concessionary discount toggle (students, seniors, PWDs).
- Fare preferences: shared vs special tricycle, aircon vs ordinary bus, SVC/
  Beep vs Single Journey Ticket train.
- Hard ceilings: maximum total fare and maximum total walk.
- Per-mode exclusion toggles.

**Memory and sharing**

- Recent searches (5, newest first, with per-chip removal and clear-all).
- Saved trips (10, refused past the cap instead of silently evicting).
- Share links carrying every input plus the selected route.
- Copy-itinerary to the clipboard, and a print layout.

**Map and platform**

- Static route map: a fixed 3x3 OpenStreetMap tile mosaic (dark-filtered to
  match the theme, `© OpenStreetMap contributors` attribution), an SVG overlay
  tracing OSRM road geometry with mode-colored legs and A/B/T markers, and a
  clean schematic fallback when tiles or routing are unavailable.
- Nearby location photos for the route's key stops from Wikimedia Commons
  geosearch (free-licensed photographs only, with author + license attribution
  and a link to each file page). Hidden when offline or when no photos exist.
- "Use my location": one platform fix, snapped to the nearest stop within
  500 m; outside that radius it names the true nearest stop instead.
- Offline PWA: app shell, dataset, saved trips and preferences cached; search
  and fares keep working with no connection.

---

## Important Disclaimer

- **Estimates Only:** All fares displayed are estimates based on published
  LTFRB rate matrices and may not reflect actual fares, driver rounding,
  locally negotiated rates, or future tariff hikes. Road fares are
  **effective 28 September 2026**, rounded to the nearest 25 centavos; rail
  fares are **as of December 2026** (LRT-1 effective 2 April 2025; LRT-2 and
  MRT-3 on the 50% across-the-board discount since 23 March 2026).
- **Taxis:** Fares are computed via distance formula (₱65 provisional
  flagdown + ₱13.50/km; the ₱2/min travel-time charge is not in the dataset)
  and are flagged as *regulated but variable by traffic conditions*.
- **Tricycles:** LGU-regulated; varies by city/zone - estimate.
- **Motorcycle Taxis (MoveIt / Angkas):** Prices are represented solely as
  **estimate ranges** (min-max) from the Metro Manila 2020 pilot matrix
  (₱50 first 2 km, ₱10/km to 7 km, ₱15/km beyond, up to 1.5x surge). There is
  no official 2026 rate; the actual fare is the in-app quote.
- **Curated Dataset:** Routes and locations are manually curated. Only legs
  defined in `routes.json` are processed.

---

## Fares

| Mode | Base fare / formula | Excess | Concession |
| :--- | :--- | :--- | :---: |
| Traditional jeepney | ₱14.00 (first 4.0 km) | +₱2.00 / km | 20% |
| Modern jeepney | ₱17.00 (first 4.0 km) | +₱2.40 / km | 20% |
| Aircon bus | ₱18.00 (first 5.0 km) | +₱2.98 / km | 20% |
| Ordinary bus | ₱15.00 (first 5.0 km) | +₱2.49 / km | 20% |
| Tricycle (shared) | ₱10.00 (first 1.0 km) | +₱2.50 / km | No |
| Tricycle (special/solo) | negotiated flat fare from the leg, else ₱50 + ₱15/km over 2 km | - | No |
| Taxi | ₱65.00 provisional flagdown | +₱13.50 / km | 20% |
| LRT-1 (SVC/Beep or Single Journey Ticket) | LRMC station-pair matrix (effective 2 Apr 2025) | - | 50% (separate) |
| LRT-2 (SVC/Beep or Single Journey Ticket) | LRTA 50% discounted station-pair matrix (since 23 Mar 2026) | - | same half fare (no stack) |
| MRT-3 (SVC/Beep or Single Journey Ticket) | DOTr-MRT3 50% discounted station-pair matrix (same both tickets) | - | same half fare (no stack) |
| MoveIt / Angkas | estimate range from 2020 pilot matrix up to 1.5x surge, whole pesos | - | No |
| Walking | free | - | - |

All road fares above (PUJ, bus, taxi) are rounded to the nearest 25 centavos
as the LTFRB guides print them. The single source of truth is the per-mode
rule table and rail station-pair tables in `src/utils/fares.js`; every train
leg in the dataset resolves through the published station-pair matrix (the
LRT-1 distance formula is only a fallback for station-less legs). Known quirks
are intentional and asserted as-is: a leg with `fare_type: null` is free, an
unrecognized jeepney fare type falls back to modern pricing, and a special
tricycle leg with `flat_fare: 0` falls back to the distance estimate.

---

## Getting started

Requires Node.js 22 or newer. npm only.

```bash
npm install
npm run dev
```

`npm run dev` serves the app with the dataset available as a live asset; the
service worker is never registered in dev, so an edit can never be masked by a
cached shell.

### Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Vite dev server |
| `npm run build` | Production build into `dist/` (dataset asset + service worker included) |
| `npm run preview` | Serve the built `dist/` |
| `npm run check` | Quick gate: validate → lint → typecheck → unit → parity → build → bundle |
| `npm run check:full` | `check` plus Playwright e2e; writes `PR_CHECK_REPORT.md` |
| `npm run validate:data` | Schema and integrity validation of `src/data/routes.json` |
| `npm run lint` | oxlint (React hooks rules enabled) |
| `npm run typecheck` | `tsc --noEmit`, strict `checkJs` over the whole app surface |
| `npm test` | Unit/regression suite (Vitest, single run) |
| `npm run test:parity` | All-pairs golden parity harness |
| `npm run test:e2e` | Playwright suite against the production build |
| `npm run bench:routing` | Routing benchmarks (informational) |
| `npm run check:bundle-size` | Bundle-size gate over `dist/` (run after `npm run build`) |

### Enable the pre-push gate

`npm run check` is the same quick gate CI runs first, and the repository ships
a hook that runs it before every push:

```bash
git config core.hooksPath .githooks
```

One command per clone; a red `npm run check` then blocks the push.

See [TESTING.md](TESTING.md) for what each gate proves.

---

## The dataset

### Pipeline: source JSON → compact build asset → expanded at runtime

1. **Source of truth:** `src/data/routes.json`. Edit only this file.
   `npm run validate:data` validates shape, ids, references, modes and fare
   types, and fails the gate on defects.
2. **Build time:** a Vite plugin (`vite.config.js` →
   `src/utils/compact-dataset.js`) compacts the source into tuple form and
   emits `dist/assets/dataset.json`. Node: `[id, name, lat, lng]`. Leg:
   `[id, from, to, mode, route_name, distance_km, fare_type, notes,
   flat_fare, bidirectional]`. The source-only `_comment` field is not
   shipped.
3. **Runtime:** the app fetches `/assets/dataset.json` and expands the tuples
   back into the same node/leg objects before searching. While loading, the
   search panel shows a placeholder; if the fetch fails, an error card offers
   a reload.

Tests and benchmarks import the source JSON directly, and the parity goldens
are computed from it: the compact asset is a transport encoding, never a
second dataset.

### Nodes

Each node is a named transit hub or destination with a unique id and exact
coordinates.

```json
{
  "id": "plv",
  "name": "Pamantasan ng Lungsod ng Valenzuela (PLV)",
  "lat": 14.6993,
  "lng": 120.9754
}
```

### Legs

```json
{
  "id": "leg-1",
  "from": "plv",
  "to": "val_city_hall",
  "mode": "jeepney",
  "route_name": "Malanday - Monumento",
  "distance_km": 2.2,
  "fare_type": "traditional",
  "notes": "Traditional jeepney ride along McArthur Highway."
}
```

- `id` - unique leg identifier (`leg-1`, `leg-2`, …).
- `from` / `to` - node ids on the same leg; adding the reverse leg is the
  normal way to make a corridor two-way.
- `mode` - one of `jeepney | bus | tricycle | taxi | moto_taxi | train | walk`.
- `route_name` - line name for jeepney/tricycle/bus/train, `null` for
  taxi/moto_taxi/walk.
- `distance_km` - positive distance in kilometers.
- `fare_type` - `traditional | modern | ordinary | aircon | tricycle | taxi |
  estimate`, or `null` for a free leg.
- `flat_fare` - flat fare for a special/solo tricycle leg.
- `notes` - optional advice rendered in the step-by-step card.
- `bidirectional` - omit for the default two-way leg; set `false` to make a
  leg one-way (the engine then emits only the forward edge).

---

## Bundle budget

The gate enforces three things on every build
(`scripts/check-bundle-size.mjs`, Node zlib `gzipSync`, default level):

| Gate | Budget | Current | Verdict |
| --- | ---: | ---: | --- |
| CSS gzip total | 15,360 B | 6,773 B | **PASS** (hard fail) |
| Initial `index` JS chunk | 102,400 B | 92,090 B gzip | **PASS** (hard fail) |
| JS gzip total (lazy chunks included) | 102,400 B (100 KB) | 99,017 B | **PASS** (hard fail) |
| `dataset.json` (fetched separately) | must exist | 8,492 B gzip | **PASS**, reported |

All three byte budgets are hard fails. PR-19 removed Leaflet (the lazy map
chunk dropped from 47,711 B to 6,927 B gzip) and replaced the interactive map
with a static tile + SVG map, closing the PR-15 §6 waiver that had covered the
JS total. The build fails if any budget is exceeded or the dataset asset is
missing; the measured numbers live in `scripts/check-bundle-size.mjs` and
[DECISIONS.md](DECISIONS.md).

---

## Project layout

```
src/
  App.jsx                 dataset load, hydration, URL sync, layout
  components/             RouteSearch, RouteList, RouteMap, SearchableDropdown, ...
  data/routes.json        the dataset (source of truth)
  styles/                 tokens, base, layout, components, map, modal, print
  utils/                  routing engine, fares, persistence, URL, PWA helpers
  utils/__tests__/        unit/regression suite + parity harness and goldens
e2e/                      Playwright specs (mocked network)
scripts/                  data validation, bundle gate, bench compare, gate runner, SW build
benchmarks/               routing benchmarks + the PR-01 baseline JSON
```

The routing engine is described in [TESTING.md](TESTING.md#routing-engine):
one Dijkstra search loop for every variant, Yen's algorithm for alternatives,
optional A*, and a test-only legacy DFS oracle for parity.

---

## Offline use (PWA)

After one visit on a connection, Saan Punta installs as a PWA and keeps
working offline:

- **Works offline:** route search and fares (the route engine runs on your
  device), saved trips, recent searches, preferences, and the map's stop
  markers plus a schematic route drawn from coordinates.
- **Needs a connection:** map tiles, road-following route lines and nearby
  location photos. When tiles or routing are unavailable the map shows a
  stylized schematic with a notice and keeps the straight-line route between
  stops; the photo strip hides quietly.
- **Updates:** a new version downloads in the background and applies on the
  first visit after every tab running the old version is closed. Nothing to
  click, and a half-loaded update is never applied mid-session.
- **Clear saved data:** clear site data for the site in your browser. That
  removes the downloaded app shell, the cached dataset, favorites, recents and
  preferences.

The service worker is generated by `npm run build` and registered only in a
production build, so `npm run dev` never serves a stale cached app. Dev and
preview are different origins, so a preview cannot leave a worker on the dev
origin; the dev session unregisters anyway, in case a production worker was
ever served on the dev port.

---

## Disclaimer: AI-generated project

> **Notice:** This project was largely generated using Artificial Intelligence.

- **Generation tooling**: Built utilizing autonomous AI agents and generative
  tools.
- **Code & docs**: Codebase structure, functions, and documentation were
  machine-generated.
