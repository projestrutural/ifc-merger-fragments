/** Turning the map's north into a model rotation, and lat/lng helpers for elements. */
import type { Placement } from "./ifc-merge";

/** Placement after rotating the whole placed model by `deg` (CCW) about world point G; centre kept. */
export function rotatePlacement<T extends Placement>(p: T, deg: number, G: { x: number; y: number }): T {
  const r = (deg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  const cx = p.cx ?? 0, cy = p.cy ?? 0;
  // world = R(a)(P − C) + C + D  →  R(Δ)(world − G) + G, keeping C.
  const ux = cx + p.dx - G.x, uy = cy + p.dy - G.y;
  const dx = c * ux - s * uy + G.x - cx, dy = s * ux + c * uy + G.y - cy;
  let a = p.angle + deg; a = ((a % 360) + 540) % 360 - 180;
  return { ...p, dx: +dx.toFixed(4), dy: +dy.toFixed(4), angle: +a.toFixed(4) };
}

/** IFC compound plane angle (deg, min, sec, millionths) for decimal degrees. */
export function degToDms(v: number): [number, number, number, number] {
  const sign = v < 0 ? -1 : 1;
  let micro = Math.round(Math.abs(v) * 3.6e9);
  const d = Math.floor(micro / 3.6e9); micro -= d * 3.6e9;
  const m = Math.floor(micro / 6e7); micro -= m * 6e7;
  const s = Math.floor(micro / 1e6); micro -= s * 1e6;
  return [sign * d, sign * m, sign * s, sign * micro];
}

/** WGS84 → UTM (metres), standard series. */
export function toUtm(lat: number, lng: number): { e: number; n: number; zone: number; south: boolean } {
  const a = 6378137, f = 1 / 298.257223563, k0 = 0.9996, e2 = f * (2 - f), ep2 = e2 / (1 - e2);
  const zone = Math.floor((lng + 180) / 6) + 1;
  const l0 = ((zone - 1) * 6 - 180 + 3) * Math.PI / 180;
  const phi = lat * Math.PI / 180, lam = lng * Math.PI / 180;
  const N = a / Math.sqrt(1 - e2 * Math.sin(phi) ** 2), T = Math.tan(phi) ** 2, C = ep2 * Math.cos(phi) ** 2, A = Math.cos(phi) * (lam - l0);
  const M = a * ((1 - e2 / 4 - 3 * e2 ** 2 / 64 - 5 * e2 ** 3 / 256) * phi - (3 * e2 / 8 + 3 * e2 ** 2 / 32 + 45 * e2 ** 3 / 1024) * Math.sin(2 * phi) + (15 * e2 ** 2 / 256 + 45 * e2 ** 3 / 1024) * Math.sin(4 * phi) - (35 * e2 ** 3 / 3072) * Math.sin(6 * phi));
  const e = k0 * N * (A + (1 - T + C) * A ** 3 / 6 + (5 - 18 * T + T * T + 72 * C - 58 * ep2) * A ** 5 / 120) + 500000;
  let n = k0 * (M + N * Math.tan(phi) * (A * A / 2 + (5 - T + 9 * C + 4 * C * C) * A ** 4 / 24 + (61 - 58 * T + T * T + 600 * C - 330 * ep2) * A ** 6 / 720));
  if (lat < 0) n += 10000000;
  return { e, n, zone, south: lat < 0 };
}
