// Copied from IFC Merger Online (src/lib/plan-match.ts).
import { applyPlacement, type Footprint, type Placement } from "./alignment";

/** Beam or wall axis in plan (metres of the original file); w = thickness. */
export interface PlanSeg { id?: number; kind: "beam" | "wall"; x1: number; y1: number; x2: number; y2: number; w: number; z0?: number; z1?: number }
export interface GeoAlignment extends Placement { method: "geometry"; matchedLen: number; totalLen: number; columnsIn: number; columns: number; confidence: number }

const len = (s: PlanSeg) => Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
const dirDeg = (s: PlanSeg) => (((Math.atan2(s.y2 - s.y1, s.x2 - s.x1) * 180) / Math.PI) % 180 + 180) % 180;

/** Main grid direction modulo 90°, length-weighted (1° bins, then circular mean inside the peak). */
export function dominantAngle(segs: PlanSeg[]): number {
  const bins = new Array<number>(90).fill(0);
  for (const s of segs) { const b = Math.floor(dirDeg(s) % 90) % 90; bins[b] = (bins[b] ?? 0) + len(s); }
  let top = 0;
  bins.forEach((v, i) => { if (v > (bins[top] ?? 0)) top = i; });
  let sx = 0, sy = 0;
  for (const s of segs) {
    const a = dirDeg(s) % 90;
    let d = a - (top + 0.5); d = ((d + 45) % 90 + 90) % 90 - 45;
    if (Math.abs(d) > 2) continue;
    const r = (a * 4 * Math.PI) / 180; sx += Math.cos(r) * len(s); sy += Math.sin(r) * len(s);
  }
  const m = ((Math.atan2(sy, sx) * 180) / Math.PI / 4 + 90) % 90;
  return Number.isFinite(m) ? m : top + 0.5;
}

const CELL = 2;
interface Indexed { s: PlanSeg; ux: number; uy: number; L: number; ang: number }
function buildIndex(segs: PlanSeg[]) {
  const map = new Map<string, Indexed[]>();
  for (const s of segs) {
    const L = len(s); if (L < 1e-6) continue;
    const e: Indexed = { s, ux: (s.x2 - s.x1) / L, uy: (s.y2 - s.y1) / L, L, ang: dirDeg(s) };
    const pad = s.w / 2 + 0.2;
    const x0 = Math.floor((Math.min(s.x1, s.x2) - pad) / CELL), x1 = Math.floor((Math.max(s.x1, s.x2) + pad) / CELL);
    const y0 = Math.floor((Math.min(s.y1, s.y2) - pad) / CELL), y1 = Math.floor((Math.max(s.y1, s.y2) + pad) / CELL);
    for (let i = x0; i <= x1; i++) for (let j = y0; j <= y1; j++) { const k = `${i},${j}`; const l = map.get(k); if (l) l.push(e); else map.set(k, [e]); }
  }
  return (x: number, y: number, ang: number | null): number => {
    let q = 0;
    for (const e of map.get(`${Math.floor(x / CELL)},${Math.floor(y / CELL)}`) ?? []) {
      if (ang !== null) { const d = Math.abs(e.ang - ang) % 180; if (Math.min(d, 180 - d) > 5) continue; }
      const px = x - e.s.x1, py = y - e.s.y1, t = px * e.ux + py * e.uy, n = Math.abs(px * e.uy - py * e.ux);
      const tol = e.s.w / 2 + 0.1;
      // Centred points score higher, so the fine search settles on the axis instead of the band edge.
      if (t >= -0.1 && t <= e.L + 0.1 && n <= tol) q = Math.max(q, 1 - 0.5 * (n / tol));
    }
    return q;
  };
}

const moveSeg = (s: PlanSeg, pl: Placement, angle: number): { x1: number; y1: number; x2: number; y2: number; ang: number } => {
  const a = applyPlacement({ x: s.x1, y: s.y1 }, pl), b = applyPlacement({ x: s.x2, y: s.y2 }, pl);
  return { x1: a.x, y1: a.y, x2: b.x, y2: b.y, ang: ((dirDeg(s) + angle) % 180 + 180) % 180 };
};

/**
 * Fit the moving plan (beams/walls + columns) onto the base plan by geometry:
 * rotation from the dominant grid directions (+0/90/180/270), offset by voting endpoint pairs,
 * score = moving segment length lying inside a parallel base segment band, plus columns inside base walls/columns.
 */
export function estimateByGeometry(mSegs: PlanSeg[], mCols: Footprint[], bSegs: PlanSeg[], bCols: Footprint[]): GeoAlignment | null {
  const ms = mSegs.filter((s) => len(s) > 0.3).sort((a, b) => len(b) - len(a)).slice(0, 600);
  const bs = bSegs.filter((s) => len(s) > 0.3);
  if (ms.length < 3 || bs.length < 3) return null;
  const inBase = buildIndex(bs);
  const totalLen = ms.reduce((t, s) => t + len(s), 0);
  const samples = ms.flatMap((s) => { const L = len(s), n = Math.max(1, Math.round(L / 0.5)); return Array.from({ length: n }, (_, i) => ({ s, t: (i + 0.5) / n, w: L / n })); });
  const cx = ms.reduce((t, s) => t + (s.x1 + s.x2) * len(s), 0) / (2 * totalLen);
  const cy = ms.reduce((t, s) => t + (s.y1 + s.y2) * len(s), 0) / (2 * totalLen);
  const colIdx = (x: number, y: number) => bCols.some((c) => Math.hypot(c.x - x, c.y - y) < 0.3) || inBase(x, y, null) > 0;

  const score = (pl: Placement) => {
    let m = 0, v = 0;
    for (const p of samples) {
      const g = moveSeg(p.s, pl, pl.angle);
      const q = inBase(g.x1 + (g.x2 - g.x1) * p.t, g.y1 + (g.y2 - g.y1) * p.t, g.ang);
      if (q > 0) { m += p.w; v += p.w * q; }
    }
    let c = 0;
    for (const col of mCols) { const q = applyPlacement(col, pl); if (colIdx(q.x, q.y)) c++; }
    return { m, c, v: v + c * 0.5 };
  };

  const ends = (l: PlanSeg[]) => l.slice(0, 400).flatMap((s) => [{ x: s.x1, y: s.y1 }, { x: s.x2, y: s.y2 }]);
  const mEnds = ends(ms), bEnds = ends([...bs].sort((a, b) => len(b) - len(a)));
  const base0 = dominantAngle(bs) - dominantAngle(ms);
  let best: (Placement & { m: number; c: number; v: number }) | null = null;
  for (let k = 0; k < 4; k++) {
    const angle = Math.round((((base0 + k * 90) % 360 + 360) % 360) * 1000) / 1000;
    const votes = new Map<string, number>();
    const rot = { cx, cy, angle, dx: 0, dy: 0 };
    for (const p of mEnds) {
      const q = applyPlacement(p, rot);
      for (const b of bEnds) { const key = `${Math.round((b.x - q.x) / 0.1)},${Math.round((b.y - q.y) / 0.1)}`; votes.set(key, (votes.get(key) ?? 0) + 1); }
    }
    const top = [...votes.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25);
    for (const [key] of top) {
      const [i, j] = key.split(",").map(Number);
      const pl = { cx, cy, angle, dx: (i ?? 0) * 0.1, dy: (j ?? 0) * 0.1 };
      const s = score(pl);
      if (!best || s.v > best.v) best = { ...pl, ...s };
    }
  }
  if (!best) return null;
  let top: Placement & { m: number; c: number; v: number } = best;
  for (const [range, step] of [[0.2, 0.05], [0.05, 0.01]] as const) {
    const c0 = { ...top };
    for (let x = -range; x <= range + 1e-9; x += step) for (let y = -range; y <= range + 1e-9; y += step) {
      const pl = { cx, cy, angle: c0.angle, dx: c0.dx + x, dy: c0.dy + y };
      const s = score(pl);
      if (s.v > top.v) top = { ...pl, ...s };
    }
  }
  best = top;
  return { cx, cy, angle: best.angle, dx: best.dx, dy: best.dy, method: "geometry", matchedLen: best.m, totalLen, columnsIn: best.c, columns: mCols.length, confidence: best.m / totalLen };
}
