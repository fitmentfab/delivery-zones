// Static (no-server) version of the zone store, geometry and geocoding.
// Zones live in this browser's localStorage, so every visitor gets their own sandbox.
window.DZ = (() => {
  const KEY = 'dz-zones-v1';
  const rect = (w, s, e, n) => ({ type: 'Polygon', coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] });
  const poly = pts => ({ type: 'Polygon', coordinates: [[...pts, pts[0]]] });

  // Example zones so the demo isn't empty on first visit.
  const SEED = [
    { id: 'kona', name: 'Kailua-Kona town', fee: 10, color: '#2f7d4f', geometry: rect(-156.00, 19.56, -155.94, 19.68) },
    { id: 'hilo', name: 'Hilo town', fee: 15, color: '#1f6fb2', geometry: rect(-155.16, 19.64, -155.02, 19.77) },
    { id: 'waimea', name: 'Waimea', fee: 20, color: '#8a3ab9', geometry: rect(-155.72, 19.98, -155.60, 20.06) },
    { id: 'west', name: 'Kona–Kohala coast', fee: 25, color: '#c2571a', geometry: poly([
      [-156.06, 19.40], [-155.85, 19.40], [-155.80, 19.80], [-155.78, 20.05], [-155.90, 20.05], [-156.08, 19.75]]) },
    { id: 'island', name: 'Rest of island', fee: 60, color: '#5d6d7e', geometry: poly([
      [-155.90, 20.28], [-155.72, 20.32], [-155.05, 19.78], [-154.76, 19.52], [-155.00, 19.28],
      [-155.66, 18.86], [-155.96, 19.04], [-156.10, 19.70]]) },
  ];

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) return JSON.parse(raw);
    } catch {}
    return structuredClone(SEED);
  }
  function save(zones) {
    try { localStorage.setItem(KEY, JSON.stringify(zones)); } catch {}
  }
  function reset() {
    try { localStorage.removeItem(KEY); } catch {}
  }

  // ---- geometry ----
  function ringContains(ring, [x, y]) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  const polys = g => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates);
  const contains = (g, pt) => polys(g).some(r => ringContains(r[0], pt) && !r.slice(1).some(h => ringContains(h, pt)));
  function ringArea(ring) {
    let a = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const k = Math.cos((ring[i][1] * Math.PI) / 180);
      a += (ring[j][0] * k - ring[i][0] * k) * (ring[j][1] + ring[i][1]);
    }
    return Math.abs(a / 2);
  }
  const area = g => polys(g).reduce((s, r) => s + ringArea(r[0]), 0);

  // Overlapping zones: the smallest one wins.
  function findZone(zones, lng, lat) {
    return zones.filter(z => contains(z.geometry, [lng, lat]))
      .sort((a, b) => area(a.geometry) - area(b.geometry))[0] || null;
  }

  // ---- geocoding (OpenStreetMap Nominatim, max 1 request/sec) ----
  const cache = new Map();
  let last = 0;
  async function geocode(address) {
    const key = address.trim().toLowerCase();
    if (cache.has(key)) return cache.get(key);
    const wait = last + 1100 - Date.now();
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    last = Date.now();
    const url = 'https://nominatim.openstreetmap.org/search?' + new URLSearchParams({
      q: /hawai/i.test(address) ? address : `${address}, Hawaii`,
      format: 'jsonv2', limit: '1', countrycodes: 'us', viewbox: '-156.15,20.35,-154.75,18.85', bounded: '1',
    });
    const res = await fetch(url);
    if (!res.ok) throw new Error('geocoder error');
    const [hit] = await res.json();
    const result = hit ? { lat: Number(hit.lat), lng: Number(hit.lon), label: hit.display_name } : null;
    cache.set(key, result);
    return result;
  }

  return { load, save, reset, findZone, geocode, KEY };
})();
