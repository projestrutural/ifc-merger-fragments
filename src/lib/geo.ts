// Copied from IFC Merger Online (src/lib/geo.ts).
/** Site location for the satellite floor (scene data: travels with links and projects). */
export interface Geo {
  lat: number; lng: number;
  /** IFC world point (metres, after DX/DY/rotation) that sits on lat/lng. */
  x: number; y: number;
  /** True north, degrees counter-clockwise from the model's +Y axis. */
  north: number;
  /** Half-size (metres) of the imagery square around the point. */
  radius: number;
  /** Optional half-width/half-height (metres, world X/Y) of a rectangular imagery area; absent = radius square. */
  rx?: number; ry?: number;
  show: boolean;
  /** Terrain elevation (m) that model Z = 0 corresponds to; the satellite sits at Z = terrain − zeroAt. */
  zeroAt?: number;
  /** Terrain elevation (m) measured at the first fitted point. */
  terrain?: number;
  /** Manual satellite height in model world Z (m); overrides the terrain calculation. */
  mapZ?: number;
}

const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
export function parseGeo(v: unknown): Geo | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const lat = num(o["lat"], NaN), lng = num(o["lng"], NaN);
  if (!validLatLng(lat, lng)) return null;
  return { lat, lng, x: num(o["x"], 0), y: num(o["y"], 0), north: num(o["north"], 0), radius: Math.min(2000, Math.max(50, num(o["radius"], 300))), ...(typeof o["rx"] === "number" && typeof o["ry"] === "number" ? { rx: Math.min(2000, Math.max(20, o["rx"])), ry: Math.min(2000, Math.max(20, o["ry"])) } : {}), show: o["show"] !== false, ...(typeof o["mapZ"] === "number" && Number.isFinite(o["mapZ"]) ? { mapZ: o["mapZ"] } : {}), ...(typeof o["zeroAt"] === "number" && Number.isFinite(o["zeroAt"]) ? { zeroAt: o["zeroAt"] } : {}), ...(typeof o["terrain"] === "number" && Number.isFinite(o["terrain"]) ? { terrain: o["terrain"] } : {}) };
}
export const validLatLng = (lat: number, lng: number) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 85 && Math.abs(lng) <= 180;

/** IFC compound plane angle (deg, min, sec, millionths; each carries the sign) → decimal degrees. */
export const dmsToDeg = (p: number[]) => (p[0] ?? 0) + (p[1] ?? 0) / 60 + (p[2] ?? 0) / 3600 + (p[3] ?? 0) / 3.6e9;

const SITE = [...new TextEncoder().encode("IFCSITE(")];
/** Reads RefLatitude/RefLongitude of the first IfcSite that has them; scans bytes, no full decode. */
export function readSiteLatLng(bytes: Uint8Array): { lat: number; lng: number } | null {
  const dec = new TextDecoder();
  const first = SITE[0]!;
  for (let i = bytes.indexOf(first); i >= 0 && i < bytes.length; i = bytes.indexOf(first, i + 1)) {
    let ok = true;
    for (let k = 1; k < SITE.length; k++) if (bytes[i + k] !== SITE[k]) { ok = false; break; }
    if (!ok || (i > 0 && /[A-Z]/.test(String.fromCharCode(bytes[i - 1]!)))) continue;
    const line = dec.decode(bytes.subarray(i, Math.min(bytes.length, i + 4000))).split(";")[0] ?? "";
    const tuples = [...line.matchAll(/\((\s*-?\d+\s*(?:,\s*-?\d+\s*){2,3})\)/g)].map((m) => (m[1] ?? "").split(",").map(Number));
    const [a, b] = tuples;
    if (a && b) { const lat = dmsToDeg(a), lng = dmsToDeg(b); if (validLatLng(lat, lng) && !(lat === 0 && lng === 0)) return { lat, lng }; }
  }
  return null;
}

/** World Z (m) of the satellite plane, or null to keep it at the model base. */
export const groundZOf = (g: Pick<Geo, "zeroAt" | "terrain" | "mapZ">) => g.mapZ ?? (g.zeroAt !== undefined && g.terrain !== undefined ? g.terrain - g.zeroAt : null);

/** RefElevation (metres; SI length prefix read from the file start) of the first IfcSite with a non-zero value; null when absent. */
export function readSiteElevation(bytes: Uint8Array): number | null {
  const dec = new TextDecoder();
  const first = SITE[0]!;
  for (let i = bytes.indexOf(first); i >= 0 && i < bytes.length; i = bytes.indexOf(first, i + 1)) {
    let ok = true;
    for (let k = 1; k < SITE.length; k++) if (bytes[i + k] !== SITE[k]) { ok = false; break; }
    if (!ok || (i > 0 && /[A-Z]/.test(String.fromCharCode(bytes[i - 1]!)))) continue;
    const line = dec.decode(bytes.subarray(i + SITE.length, Math.min(bytes.length, i + 4000))).split(";")[0] ?? "";
    const a: string[] = []; let d = 0, cur = "";
    for (const ch of line) { if (ch === "(") d++; if (ch === ")") { if (d === 0) break; d--; } if (ch === "," && d === 0) { a.push(cur); cur = ""; } else cur += ch; }
    a.push(cur);
    const v = Number((a[11] ?? "").trim());
    if (Number.isFinite(v) && v !== 0 && (a[11] ?? "").trim() !== "$") {
      const u = /IFCSIUNIT\(\*,\.LENGTHUNIT\.,(\$|\.(\w+)\.),\.METRE\.\)/.exec(new TextDecoder("latin1").decode(bytes.subarray(0, Math.min(bytes.length, 4_000_000))));
      const pre = u?.[2];
      return v * (pre === "MILLI" ? 0.001 : pre === "CENTI" ? 0.01 : pre === "DECI" ? 0.1 : 1);
    }
  }
  return null;
}

/** Coordinates from a pasted Google Maps link ("@lat,lng", "q=lat,lng", "!3dLAT!4dLNG") or plain "lat, lng". */
export function parseLatLngText(t: string): { lat: number; lng: number } | null {
  const pats = [/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/, /@(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/, /[?&](?:q|query|ll|center)=(-?\d+(?:\.\d+)?)(?:,|%2C)\s*(-?\d+(?:\.\d+)?)/i, /^\s*(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)\s*$/];
  for (const p of pats) {
    const m = t.match(p);
    if (m) { const lat = Number(m[1]), lng = Number(m[2]); if (validLatLng(lat, lng)) return { lat, lng }; }
  }
  return null;
}

const R = 6378137;
/** Local east/north metres of lat/lng around the reference (equirectangular; fine within a few km). */
export function toLocalEN(g: Pick<Geo, "lat" | "lng">, lat: number, lng: number) {
  const k = Math.PI / 180;
  return { e: (lng - g.lng) * k * R * Math.cos(g.lat * k), n: (lat - g.lat) * k * R };
}
/** East/north metres → IFC world X/Y, honouring true north. */
export function enToWorld(g: Geo, e: number, n: number) {
  const t = (g.north * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t);
  // east = (cos t, sin t), north = (-sin t, cos t)
  return { x: g.x + e * c - n * s, y: g.y + e * s + n * c };
}
export function worldToLatLng(g: Geo, x: number, y: number) {
  const t = (g.north * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t);
  const dx = x - g.x, dy = y - g.y;
  const e = dx * c + dy * s, n = -dx * s + dy * c, k = 180 / Math.PI;
  return { lat: g.lat + (n / R) * k, lng: g.lng + (e / (R * Math.cos((g.lat * Math.PI) / 180))) * k };
}

const tileXf = (lng: number, z: number) => ((lng + 180) / 360) * 2 ** z;
const tileYf = (lat: number, z: number) => { const r = (lat * Math.PI) / 180; return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z; };
const lngOf = (x: number, z: number) => (x / 2 ** z) * 360 - 180;
const latOf = (y: number, z: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) * 180) / Math.PI;

export interface GeoTile { z: number; x: number; y: number; /** IFC world corners: NW, NE, SE, SW. */ corners: { x: number; y: number }[]; /** Texture window [u0, v0, u1, v1] after cropping to the imagery rectangle. */ uv: [number, number, number, number]; /** Uncropped tile corners (the image covers these). */ full: { x: number; y: number }[] }
export const MAX_TILES = 64;
/** Fixed grid of satellite tiles covering the radius square, at a zoom that keeps it within MAX_TILES. */
export type MapQuality = "low" | "medium" | "high";
export const QUALITY_TILES: Record<MapQuality, number> = { low: 16, medium: 36, high: MAX_TILES };
export const halfSize = (g: Geo) => ({ rx: g.rx ?? g.radius, ry: g.ry ?? g.radius });
export function tilesFor(g: Geo, max = MAX_TILES): GeoTile[] {
  const { rx, ry } = halfSize(g);
  const span = (2 * rx) / (R * Math.cos((g.lat * Math.PI) / 180) * (Math.PI / 180)); // degrees of longitude
  let z = 20, x0 = 0, x1 = 0, y0 = 0, y1 = 0;
  const dLat = (ry / R) * (180 / Math.PI);
  for (; z >= 10; z--) {
    x0 = Math.floor(tileXf(g.lng - span / 2, z)); x1 = Math.floor(tileXf(g.lng + span / 2, z));
    y0 = Math.floor(tileYf(g.lat + dLat, z)); y1 = Math.floor(tileYf(g.lat - dLat, z));
    if ((x1 - x0 + 1) * (y1 - y0 + 1) <= max) break;
  }
  const out: GeoTile[] = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
    const pt = (tx: number, ty: number) => { const l = toLocalEN(g, latOf(ty, z), lngOf(tx, z)); return enToWorld(g, l.e, l.n); };
    const c = [pt(x, y), pt(x + 1, y), pt(x + 1, y + 1), pt(x, y + 1)];
    if (Math.abs(g.north) > 1e-9) { out.push({ z, x, y, corners: c, uv: [0, 0, 1, 1], full: c }); continue; }
    // North-up: crop the tile to the imagery rectangle so nothing shows beyond the margin.
    const X0 = Math.min(...c.map((p) => p.x)), X1 = Math.max(...c.map((p) => p.x)), Y0 = Math.min(...c.map((p) => p.y)), Y1 = Math.max(...c.map((p) => p.y));
    const a0 = Math.max(X0, g.x - rx), a1 = Math.min(X1, g.x + rx), b0 = Math.max(Y0, g.y - ry), b1 = Math.min(Y1, g.y + ry);
    if (a1 <= a0 || b1 <= b0) continue;
    out.push({ z, x, y, corners: [{ x: a0, y: b1 }, { x: a1, y: b1 }, { x: a1, y: b0 }, { x: a0, y: b0 }], uv: [(a0 - X0) / (X1 - X0), (b0 - Y0) / (Y1 - Y0), (a1 - X0) / (X1 - X0), (b1 - Y0) / (Y1 - Y0)], full: c });
  }
  return out;
}
export const mapsLink = (lat: number, lng: number) => `https://www.google.com/maps/@${lat.toFixed(6)},${lng.toFixed(6)},250m/data=!3m1!1e3`;

/** Same world↔map relation, re-anchored on the centre of a world XY box, with a rectangle covering it plus `margin` metres (20–2000 m per half side). */
export function recenterGeo(g: Geo, box: { minX: number; minY: number; maxX: number; maxY: number }, margin = 30): { geo: Geo; clipped: boolean } {
  const cx = (box.minX + box.maxX) / 2, cy = (box.minY + box.maxY) / 2;
  const ll = worldToLatLng(g, cx, cy);
  const nx = (box.maxX - box.minX) / 2 + margin, ny = (box.maxY - box.minY) / 2 + margin;
  const cl = (v: number) => Math.round(Math.min(2000, Math.max(20, v)));
  const rx = cl(nx), ry = cl(ny);
  return { geo: { ...g, lat: ll.lat, lng: ll.lng, x: cx, y: cy, rx, ry, radius: Math.max(50, rx, ry) }, clipped: Math.max(nx, ny) > 2000 };
}
