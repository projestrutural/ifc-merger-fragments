// Copied from IFC Merger Online (src/lib/geo-fit.ts).
/** Model ↔ satellite fitting. Model points are IFC world XY (m); map points are east/north (m)
 *  around the Geo reference. A rigid fit gives EN = R(phi)·P + t, which maps to Geo as
 *  north = -phi and model point (x, y) = -R(-phi)·t sitting on the reference lat/lng. */
import type { Geo } from "./geo";

export interface XY { x: number; y: number }
export interface RigidFit { phi: number; tx: number; ty: number; /** Scale a similarity fit would need (diagnostic only: Geo keeps 1). */ scale: number; residuals: number[]; rms: number }

const rot = (phi: number, p: XY): XY => { const c = Math.cos(phi), s = Math.sin(phi); return { x: c * p.x - s * p.y, y: s * p.x + c * p.y }; };

/** World XY → EN under g (inverse of enToWorld). */
export function worldToEN(g: Geo, p: XY): XY {
  return rot((-g.north * Math.PI) / 180, { x: p.x - g.x, y: p.y - g.y });
}

/** Least-squares rotation + translation (2D Procrustes) taking model points P onto map points Q. */
export function fitRigid(P: XY[], Q: XY[]): RigidFit | null {
  const n = Math.min(P.length, Q.length);
  if (n < 2) return null;
  let px = 0, py = 0, qx = 0, qy = 0;
  for (let i = 0; i < n; i++) { px += P[i]!.x; py += P[i]!.y; qx += Q[i]!.x; qy += Q[i]!.y; }
  px /= n; py /= n; qx /= n; qy /= n;
  let a = 0, b = 0, sp = 0, sq = 0;
  for (let i = 0; i < n; i++) {
    const ux = P[i]!.x - px, uy = P[i]!.y - py, vx = Q[i]!.x - qx, vy = Q[i]!.y - qy;
    a += ux * vx + uy * vy; b += ux * vy - uy * vx; sp += ux * ux + uy * uy; sq += vx * vx + vy * vy;
  }
  if (sp < 1e-9) return null;
  const phi = Math.atan2(b, a);
  const rc = rot(phi, { x: px, y: py });
  const tx = qx - rc.x, ty = qy - rc.y;
  const residuals: number[] = [];
  for (let i = 0; i < n; i++) { const r = rot(phi, P[i]!); residuals.push(Math.hypot(r.x + tx - Q[i]!.x, r.y + ty - Q[i]!.y)); }
  const rms = Math.sqrt(residuals.reduce((s, r) => s + r * r, 0) / n);
  return { phi, tx, ty, scale: Math.sqrt(sq / sp), residuals, rms };
}

const norm360 = (d: number) => { const v = ((d % 360) + 360) % 360; return v > 180 ? v - 360 : v; };
/** Geo whose reference lat/lng stays, with north and model point from EN = R(phi)·P + t. */
export function geoFromRigid(base: Geo, phi: number, tx: number, ty: number): Geo {
  const g0 = rot(-phi, { x: -tx, y: -ty });
  return { ...base, north: +norm360((-phi * 180) / Math.PI).toFixed(3), x: +g0.x.toFixed(3), y: +g0.y.toFixed(3) };
}

// ---------- automatic scan (satellite edges vs site reference elements) ----------

export interface Grid { w: number; h: number; /** metres per pixel */ res: number; /** EN of pixel (0,0) centre */ e0: number; n0: number }

/** Sobel magnitude → binary edges (top `keep` fraction) → chamfer distance in pixels, capped. */
export function edgeDistance(gray: Float32Array, w: number, h: number, keep = 0.12, cap = 12): Float32Array {
  const mag = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x, g = (dx: number, dy: number) => gray[i + dy * w + dx]!;
    const gx = g(1, -1) + 2 * g(1, 0) + g(1, 1) - g(-1, -1) - 2 * g(-1, 0) - g(-1, 1);
    const gy = g(-1, 1) + 2 * g(0, 1) + g(1, 1) - g(-1, -1) - 2 * g(0, -1) - g(1, -1);
    mag[i] = Math.hypot(gx, gy);
  }
  const sorted = Float32Array.from(mag).sort();
  const thr = sorted[Math.floor(sorted.length * (1 - keep))] ?? 0;
  const d = new Float32Array(w * h);
  for (let i = 0; i < d.length; i++) d[i] = mag[i]! > thr || (thr === 0 && mag[i]! > 0) ? 0 : cap;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x; let v = d[i]!;
    if (x > 0) v = Math.min(v, d[i - 1]! + 1);
    if (y > 0) { v = Math.min(v, d[i - w]! + 1); if (x > 0) v = Math.min(v, d[i - w - 1]! + 1.4142); if (x < w - 1) v = Math.min(v, d[i - w + 1]! + 1.4142); }
    d[i] = v;
  }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
    const i = y * w + x; let v = d[i]!;
    if (x < w - 1) v = Math.min(v, d[i + 1]! + 1);
    if (y < h - 1) { v = Math.min(v, d[i + w]! + 1); if (x < w - 1) v = Math.min(v, d[i + w + 1]! + 1.4142); if (x > 0) v = Math.min(v, d[i + w - 1]! + 1.4142); }
    d[i] = v;
  }
  return d;
}

/** Downsample a distance map by min-pooling (keeps edges), distances rescaled to new pixels. */
export function poolDistance(d: Float32Array, g: Grid, k: number): { d: Float32Array; g: Grid } {
  const w = Math.ceil(g.w / k), h = Math.ceil(g.h / k), o = new Float32Array(w * h).fill(Infinity);
  for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) { const j = Math.floor(y / k) * w + Math.floor(x / k); o[j] = Math.min(o[j]!, d[y * g.w + x]! / k); }
  return { d: o, g: { w, h, res: g.res * k, e0: g.e0 + (k - 1) * g.res / 2, n0: g.n0 - (k - 1) * g.res / 2 } };
}

export interface ScanHit { phi: number; tx: number; ty: number; /** mean distance to nearest edge, metres */ cost: number; confidence: number }

function costAt(pts: XY[], d: Float32Array, g: Grid, cap: number, phi: number, cx: number, cy: number) {
  const c = Math.cos(phi), s = Math.sin(phi);
  let sum = 0;
  for (const p of pts) {
    const e = c * p.x - s * p.y + cx, n = s * p.x + c * p.y + cy;
    const i = Math.round((e - g.e0) / g.res), j = Math.round((g.n0 - n) / g.res);
    sum += i < 0 || j < 0 || i >= g.w || j >= g.h ? cap : Math.min(cap, d[j * g.w + i]!);
  }
  return sum / pts.length;
}

/** Searches rotation (all directions) and where the points' centroid lands (within `half` m of
 *  `centre`, EN) so the model points sit on satellite edges. Returns up to 3 distinct candidates. */
export function scanRigid(model: XY[], d: Float32Array, g: Grid, centre: XY, half: number): ScanHit[] {
  if (model.length < 3) return [];
  const mx = model.reduce((s, p) => s + p.x, 0) / model.length, my = model.reduce((s, p) => s + p.y, 0) / model.length;
  const all = model.map((p) => ({ x: p.x - mx, y: p.y - my }));
  const stride = (n: number) => all.filter((_, i) => i % Math.max(1, Math.ceil(all.length / n)) === 0);
  const coarsePts = stride(200), finePts = stride(1500);
  const k = Math.max(1, Math.ceil(3 / g.res));
  const C = poolDistance(d, g, k);
  const capC = 12 / k;
  const step = Math.max(C.g.res, half / 40);
  const nT = Math.ceil(half / step);
  const perAngle: { phi: number; cx: number; cy: number; cost: number }[] = [];
  for (let a = 0; a < 360; a += 3) {
    const phi = (a * Math.PI) / 180;
    let best = { phi, cx: 0, cy: 0, cost: Infinity };
    for (let iy = -nT; iy <= nT; iy++) for (let ix = -nT; ix <= nT; ix++) {
      const cx = centre.x + ix * step, cy = centre.y + iy * step;
      const v = costAt(coarsePts, C.d, C.g, capC, phi, cx, cy);
      if (v < best.cost) best = { phi, cx, cy, cost: v };
    }
    perAngle.push(best);
  }
  const median = [...perAngle].map((p) => p.cost).sort((a, b) => a - b)[perAngle.length >> 1] ?? 1;
  perAngle.sort((a, b) => a.cost - b.cost);
  const picks: typeof perAngle = [];
  for (const p of perAngle) {
    if (picks.length >= 3) break;
    if (picks.some((q) => Math.abs(norm360(((p.phi - q.phi) * 180) / Math.PI)) < 10 && Math.hypot(p.cx - q.cx, p.cy - q.cy) < 15)) continue;
    picks.push(p);
  }
  const cap = 12;
  return picks.map((p) => {
    let b = { ...p, cost: costAt(finePts, d, g, cap, p.phi, p.cx, p.cy) };
    for (const [da, dt, rng] of [[1, step / 2, 2], [0.25, step / 4, 2], [0.1, g.res, 2]] as const) {
      const seed = { ...b };
      for (let ia = -4; ia <= 4; ia++) for (let iy = -rng * 2; iy <= rng * 2; iy++) for (let ix = -rng * 2; ix <= rng * 2; ix++) {
        const phi = seed.phi + (ia * da * Math.PI) / 180, cx = seed.cx + ix * dt / 2, cy = seed.cy + iy * dt / 2;
        const v = costAt(finePts, d, g, cap, phi, cx, cy);
        if (v < b.cost) b = { phi, cx, cy, cost: v };
      }
    }
    // centroid lands at (cx,cy): EN = R(phi)(P - m) + c → t = c - R(phi)m
    const rm = rot(b.phi, { x: mx, y: my });
    return { phi: b.phi, tx: b.cx - rm.x, ty: b.cy - rm.y, cost: b.cost * g.res, confidence: Math.max(0, Math.min(1, (median * k - b.cost) / (median * k))) };
  });
}

/** Site reference keys: names/types that usually exist before the building (streets, kerbs, existing buildings). */
const SITE_WORDS = /(rua|via|avenida|cal[cç]ad|passeio|meio[- ]?fio|guia|sarjeta|pavimenta|asfalt|estaciona|terreno|lote|divisa|muro|existente|a manter|implanta|road|street|kerb|curb|sidewalk|parking|existing|site|topo)/i;
const SITE_TYPES = new Set(["IFCSITE", "IFCROAD", "IFCCIVILELEMENT", "IFCGEOGRAPHICELEMENT", "IFCPAVEMENT", "IFCKERB", "IFCCOURSE"]);
export function isSiteRef(type: string, label: string): boolean {
  return SITE_TYPES.has(type.toUpperCase()) || SITE_WORDS.test(label);
}
