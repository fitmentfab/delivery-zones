# Delivery Zones — Big Island

**Live demo:** https://fitmentfab.github.io/delivery-zones/ — a static copy in `docs/` (served by GitHub Pages)
where zones are saved in each visitor's browser and addresses are looked up straight from the browser.
Preview it locally with `node scripts/serve-docs.js`.

## Full version (Node server)

Map-based delivery fee calculator. No npm dependencies (Node ≥ 22.9).

```
npm start   # http://localhost:4400
```

**Passwordless demo** — anyone can edit zones. Add auth before putting it on the internet.

- `/` — demo shell with two tabs: **Admin** and **Customer-facing view**
- `/admin` — draw polygons/rectangles, name them, set fees (autosaves)
- `/customer` — enter address (or tap map / use location) → fee
- Zones live in `data/zones.json`
- Overlapping zones: the **smallest** zone wins (draw a small "in town" zone on top of a big one)
- `GET /api/quote?address=…` or `?lat=…&lng=…` → `{ deliverable, zone: { name, fee } }` — use this from a checkout
- The customer page also `postMessage`s the quote to its parent when embedded in an iframe

Geocoding uses free OpenStreetMap Nominatim, which misses many rural Big Island
addresses (Puna, Ka'ū, Ocean View). For production, swap `geocode()` in
`server.js` for Google or Mapbox.
