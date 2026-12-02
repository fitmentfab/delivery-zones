// Delivery zone calculator — zero-dependency Node server.
//   GET  /                      demo shell with Admin / Customer tabs
//   GET  /admin                 admin zone editor
//   GET  /customer              customer fee lookup
//   GET  /api/zones             all zones
//   PUT  /api/zones             save zones (no auth — demo only)
//   GET  /api/quote?address=…   geocode + fee lookup
//   GET  /api/quote?lat=…&lng=… fee lookup for a point
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA_FILE = path.join(ROOT, 'data', 'zones.json');
const PORT = Number(process.env.PORT) || 4400;

// Big Island bounding box (west, north, east, south) for geocoding.
const VIEWBOX = '-156.15,20.35,-154.75,18.85';

// ---------- zone storage ----------
async function loadZones() {
  try {
    return JSON.parse(await fs.readFile(DATA_FILE, 'utf8'));
  } catch {
    return { zones: [] };
  }
}
async function saveZones(data) {
  await fs.mkdir(path.dirname(DATA_FILE), { recursive: true });
  const tmp = DATA_FILE + '.tmp';
  await fs.writeFile(tmp, JSON.stringify(data, null, 2));
  await fs.rename(tmp, DATA_FILE);
}

function validateZones(body) {
  if (!body || !Array.isArray(body.zones)) throw new Error('zones must be an array');
  return {
    zones: body.zones.map((z, i) => {
      const g = z.geometry;
      if (!g || !['Polygon', 'MultiPolygon'].includes(g.type)) throw new Error(`zone ${i + 1}: bad geometry`);
      const fee = Number(z.fee);
      if (!Number.isFinite(fee) || fee < 0) throw new Error(`zone ${i + 1}: fee must be a number ≥ 0`);
      return {
        id: String(z.id || crypto.randomUUID()),
        name: String(z.name || `Zone ${i + 1}`).slice(0, 80),
        fee: Math.round(fee * 100) / 100,
        color: /^#[0-9a-f]{6}$/i.test(z.color) ? z.color : '#2f7d4f',
        geometry: g,
      };
    }),
  };
}

// ---------- geometry ----------
function ringContains(ring, [x, y]) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const polygonContains = (rings, pt) => ringContains(rings[0], pt) && !rings.slice(1).some(h => ringContains(h, pt));
const polys = g => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates);
const geomContains = (g, pt) => polys(g).some(p => polygonContains(p, pt));

// Approximate area (fine for ranking zones by size).
function ringArea(ring) {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const k = Math.cos((ring[i][1] * Math.PI) / 180);
    a += (ring[j][0] * k - ring[i][0] * k) * (ring[j][1] + ring[i][1]);
  }
  return Math.abs(a / 2);
}
const geomArea = g => polys(g).reduce((s, p) => s + ringArea(p[0]), 0);

// When zones overlap, the smallest one wins — so you can draw a
// small "in town" zone on top of a big "island-wide" zone.
function findZone(zones, lng, lat) {
  const hits = zones.filter(z => geomContains(z.geometry, [lng, lat]));
  hits.sort((a, b) => geomArea(a.geometry) - geomArea(b.geometry));
  return hits[0] || null;
}

// ---------- geocoding (OpenStreetMap Nominatim, 1 req/sec, cached) ----------
const geoCache = new Map();
let geoQueue = Promise.resolve();
function geocode(address) {
  const key = address.trim().toLowerCase();
  if (geoCache.has(key)) return Promise.resolve(geoCache.get(key));
  const job = geoQueue.then(async () => {
    const url = new URL('https://nominatim.openstreetmap.org/search');
    url.search = new URLSearchParams({
      q: /hawai/i.test(address) ? address : `${address}, Hawaii`,
      format: 'jsonv2', limit: '1', countrycodes: 'us', viewbox: VIEWBOX, bounded: '1',
    });
    const res = await fetch(url, { headers: { 'User-Agent': 'delivery-zone-calculator/1.0' } });
    if (!res.ok) throw new Error(`geocoder error ${res.status}`);
    const [hit] = await res.json();
    const result = hit ? { lat: Number(hit.lat), lng: Number(hit.lon), label: hit.display_name } : null;
    geoCache.set(key, result);
    return result;
  });
  geoQueue = job.catch(() => {}).then(() => new Promise(r => setTimeout(r, 1100)));
  return job;
}

// ---------- http ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };

function send(res, status, body, type = 'application/json') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}

async function readBody(req, limit = 5_000_000) {
  let size = 0, chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new Error('body too large');
    chunks.push(c);
  }
  return JSON.parse(Buffer.concat(chunks).toString() || '{}');
}

async function serveFile(res, file) {
  try {
    send(res, 200, await fs.readFile(file), MIME[path.extname(file)] || 'application/octet-stream');
  } catch {
    send(res, 404, 'Not found', 'text/plain');
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  try {
    if (req.method === 'GET' && p === '/') return serveFile(res, path.join(ROOT, 'public', 'index.html'));
    if (req.method === 'GET' && p === '/admin') return serveFile(res, path.join(ROOT, 'public', 'admin.html'));
    if (req.method === 'GET' && p === '/customer') return serveFile(res, path.join(ROOT, 'public', 'customer.html'));

    if (p === '/api/zones' && req.method === 'GET') return send(res, 200, await loadZones());
    if (p === '/api/zones' && req.method === 'PUT') {
      const data = validateZones(await readBody(req));
      await saveZones(data);
      return send(res, 200, data);
    }

    if (p === '/api/quote' && req.method === 'GET') {
      let lat = Number(url.searchParams.get('lat')), lng = Number(url.searchParams.get('lng'));
      let label = null;
      const address = (url.searchParams.get('address') || '').trim();
      if (address) {
        const g = await geocode(address);
        if (!g) return send(res, 404, { error: "We couldn't find that address. Try adding the town, or tap your spot on the map." });
        ({ lat, lng, label } = g);
      } else if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        return send(res, 400, { error: 'Enter an address' });
      }
      const { zones } = await loadZones();
      const z = findZone(zones, lng, lat);
      return send(res, 200, {
        lat, lng, label,
        deliverable: !!z,
        zone: z ? { id: z.id, name: z.name, fee: z.fee } : null,
      });
    }

    if (req.method === 'GET' && p.startsWith('/static/')) {
      const file = path.join(ROOT, 'public', path.normalize(p.slice(8)).replace(/^(\.\.[/\\])+/, ''));
      return serveFile(res, file);
    }
    send(res, 404, { error: 'Not found' });
  } catch (err) {
    send(res, 400, { error: err.message });
  }
});

server.listen(PORT, () => console.log(`Delivery zones running → http://localhost:${PORT}  (admin: /admin)`));
