# Saan Punta - Commute Route Finder & Fare Calculator

**Saan Punta** is a highly optimized React + Vite point-to-point public transport commute route finder and fare calculator covering **56 major nodes** and **354 legs** across Metro Manila (Valenzuela, Caloocan, Manila, Quezon City, San Juan, Mandaluyong, Makati, Pasig, Marikina, Taguig/BGC, Pasay) and surrounding provinces (Bulacan and Rizal).

It calculates travel paths across multiple transport modes (jeepneys, modern e-jeeps, buses, trains, tricycles, taxis, motorcycle taxis, walking) using an optimized O(V + E) graph traversal algorithm, rendering the route on an interactive OpenStreetMap (Leaflet) map with OSRM street-tracing and detailed step-by-step fare cards.

---

## Important Disclaimer

- **Estimates Only:** All fares displayed are estimates based on published LTFRB rate matrices as of **March 2026** and may not reflect actual fares, driver rounding, locally negotiated rates, or future tariff hikes.
- **Taxis:** Fares are computed via distance formula (`₱45 base + ₱13.50/km`) and are flagged as *regulated but variable by traffic conditions*.
- **Motorcycle Taxis (MoveIt / Angkas):** Prices are represented solely as **wide estimate ranges** (min-max). They are *rough estimates, not sourced from any official rate table*, and surge pricing will apply in real-world scenarios.
- **Curated Dataset:** Routes and locations are manually curated. Only legs defined in `routes.json` are processed. With 56 nodes and 354 routes, it covers all major schools, malls, parks, performance arenas, and transit interchanges in the region.

---

## Data Structure (`routes.json`)

To add, edit, or customize locations (nodes) and transport connections (legs), modify the [routes.json](file:///src/data/routes.json) file located at `src/data/routes.json`. 

#### Build/runtime data pipeline
- **Source of truth:** `src/data/routes.json` — edit only this file. `npm run validate:data` validates the source (shape, ids, references, modes, fare types) and fails the gate on defects.
- **Build time:** a Vite plugin (`vite.config.js`) compacts the source into tuple form (node `[id, name, lat, lng]`; leg `[id, from, to, mode, route_name, distance_km, fare_type, notes, flat_fare, bidirectional]` — see `src/utils/compact-dataset.js`) and emits `dist/assets/dataset.json`. The `_comment` field stays in the source only and is not shipped.
- **Runtime:** the app fetches `/assets/dataset.json` and expands the tuples back into the same node/leg objects before searching. While loading, the search panel shows a placeholder; if the fetch fails, an error card offers a reload.
- **Tests/benchmarks** import the source JSON directly, and the parity goldens are computed from it — the compact asset is a transport encoding only, never a second dataset.

### Nodes (Locations)
Each node represents a named transit hub or destination, requiring unique IDs and exact coordinate bindings for the map rendering.
```json
{
  "id": "plv",
  "name": "Pamantasan ng Lungsod ng Valenzuela (PLV)",
  "lat": 14.6993,
  "lng": 120.9754
}
```

### Legs (Connections)
Legs connect two nodes together and specify the transit mode, route details, distance, and fare model.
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

#### Leg Fields Guide
- `id` *(string)*: Unique identifier for the leg (e.g., `leg-1`, `leg-2`).
- `from` *(string)*: Starting Node ID matching a node in the `nodes` list.
- `to` *(string)*: Destination Node ID matching a node in the `nodes` list.
- `mode` *(string)*: Must be one of: `"jeepney" | "tricycle" | "taxi" | "moto_taxi" | "train" | "walk"`.
- `route_name` *(string/null)*: Jeepney/tricycle line name or train line name (e.g., `"LRT-1"`, `"Malanday - Monumento"`). Set to `null` for taxi, moto_taxi, or walking.
- `distance_km` *(number)*: Actual distance in kilometers.
- `fare_type` *(string/null)*: Must be one of: `"traditional" | "modern" | "tricycle" | "taxi" | "estimate" | null`.
- `flat_fare` *(number)*: (Tricycle mode only) Custom flat fare value.
- `notes` *(string)*: (Optional) Helpful commute advice or transit directions shown in the UI card.

---

## Fare Logic Matrix

| Mode | Base Fare / Formula | Excess Fare / Rate | Special Discount Toggle | Notes / Warning |
| :--- | :--- | :--- | :---: | :--- |
| **Traditional Jeepney** | ₱14.00 (first 4.0 km) | +₱2.00 / km | **Yes (20%)** | Regulated fixed rate |
| **Modern Jeepney** | ₱17.00 (first 4.0 km) | +₱2.40 / km | **Yes (20%)** | Regulated fixed rate (Aircon) |
| **Tricycle** | Custom flat fare | N/A (Flat) | No | Negotiated locally per leg |
| **Taxi** | ₱45.00 (Flagdown) | +₱13.50 / km | No | Regulated, variable by traffic |
| **LRT/MRT Train** | Tier-based: 0-4km = ₱15 \| 4-8km = ₱20 \| 8-12km = ₱25 \| >12km = ₱30 | N/A | **Yes (20%)** | Fixed station-to-station tiers |
| **MoveIt / Angkas** | Min: `₱50 + ₱10/km` \| Max: `₱80 + ₱15/km` | Range | No | Rough estimate range only |

*Note: The **20% discount** for Students, Seniors, and PWDs applies exclusively to Traditional Jeepneys, Modern Jeepneys, and Train fares.*

---

## Getting Started

### Prerequisites
Make sure you have [Node.js](https://nodejs.org/) installed.

### Setup and Development Run
1. Navigate to the root project folder:
   ```bash
   cd saan-punta
   ```
2. Install npm packages:
   ```bash
   npm install
   ```
3. Start the Vite local development server:
   ```bash
   npm run dev
   ```
4. Open the displayed local server link in your browser.
5. (Optional, recommended) Enable the pre-push gate so a red
   `npm run check` blocks the push:
   ```bash
   git config core.hooksPath .githooks
   ```

---

## Offline Use (PWA)

After one visit on a connection, Saan Punta installs as a PWA and keeps
working offline:

- **Works offline:** route search and fares (the route engine runs on your
  device), saved trips, recent searches, preferences, and the map with stop
  markers.
- **Needs a connection:** map tiles and road-following route lines. When
  either is unavailable the map says so and keeps the straight-line route
  between stops.
- **Updates:** a new version downloads in the background and applies on the
  first visit after every tab running the old version is closed. Nothing to
  click, and a half-loaded update is never applied mid-session.
- **Clear saved data:** clear site data for the site in your browser. That
  removes the downloaded app shell, the cached dataset, favorites, recents
  and preferences.

The service worker is generated by `npm run build` and registered only in a
production build, so `npm run dev` never serves a stale cached app. Dev and
preview are different origins, so a preview cannot leave a worker on the dev
origin; the dev session unregisters anyway, in case a production worker was
ever served on the dev port.

---

## Disclaimer: AI-Generated Project

> **Notice:** This project was largely generated using Artificial Intelligence.

* **Generation Tooling**: Built utilizing autonomous AI agents and generative tools.
* **Code & Docs**: Codebase structure, functions, and documentation were machine-generated.


