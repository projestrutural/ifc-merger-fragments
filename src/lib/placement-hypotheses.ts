// Copied from IFC Merger Online (src/lib/placement-hypotheses.ts).
/** Placement hypotheses for a model added after others were moved (manual DX/DY/DZ or map fit). */
import { applyPlacement, type Footprint, type Placement } from "./alignment";
import type { PlanSeg } from "./plan-match";

export interface FullPlacement extends Placement { dz: number }
export interface Hypothesis { label: string; p: FullPlacement }
export interface Scored extends Hypothesis { score: number; cols: number; colsOk: number; segLen: number; segOk: number }

const r3 = (n: number) => Math.round(n * 1e4) / 1e4;
const keyOf = (p: FullPlacement) => [p.dx, p.dy, p.dz, p.angle, p.cx, p.cy].map((v) => r3(v)).join(",");

/** b ∘ a: first a, then b; keeps a's centre. Same convention as applyPlacement. */
export function composePlacement(a: FullPlacement, b: FullPlacement): FullPlacement {
  const c = { x: a.cx, y: a.cy };
  const q = applyPlacement({ x: c.x + a.dx, y: c.y + a.dy }, b);
  let ang = a.angle + b.angle; ang = ((ang % 360) + 540) % 360 - 180;
  return { cx: a.cx, cy: a.cy, angle: r3(ang), dx: r3(q.x - c.x), dy: r3(q.y - c.y), dz: r3(a.dz + b.dz) };
}

/** Unique candidates: original position first, then every placement already used. */
export function hypotheses(current: Hypothesis[], history: Hypothesis[]): Hypothesis[] {
  const seen = new Set<string>(), out: Hypothesis[] = [];
  const zero: FullPlacement = { dx: 0, dy: 0, dz: 0, angle: 0, cx: 0, cy: 0 };
  for (const h of [{ label: "posição original", p: zero }, ...current, ...history]) {
    const k = keyOf(h.p);
    if (seen.has(k)) continue;
    seen.add(k); out.push(h);
  }
  return out;
}

const segLen = (s: PlanSeg) => Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
const moveSeg = (s: PlanSeg, p: Placement): PlanSeg => { const a = applyPlacement({ x: s.x1, y: s.y1 }, p), b = applyPlacement({ x: s.x2, y: s.y2 }, p); return { ...s, x1: a.x, y1: a.y, x2: b.x, y2: b.y }; };
/** Point near a parallel base axis (within half thickness + 15 cm). */
function onSeg(x: number, y: number, ux: number, uy: number, b: PlanSeg) {
  const L = segLen(b); if (L < 1e-6) return false;
  const vx = (b.x2 - b.x1) / L, vy = (b.y2 - b.y1) / L;
  if (Math.abs(ux * vy - uy * vx) > 0.05) return false;
  const t = (x - b.x1) * vx + (y - b.y1) * vy;
  if (t < -0.1 || t > L + 0.1) return false;
  return Math.abs((x - b.x1) * vy - (y - b.y1) * vx) <= b.w / 2 + 0.15;
}

/** Share of moving columns and beam/wall length that land on the base, both already placed. */
export function scorePlacement(mCols: Footprint[], mSegs: PlanSeg[], bCols: Footprint[], bSegs: PlanSeg[], p: Placement, base: Placement): Omit<Scored, "label" | "p"> {
  const bc = bCols.map((f) => applyPlacement(f, base));
  let colsOk = 0;
  for (const f of mCols) { const q = applyPlacement(f, p); if (bc.some((b) => Math.hypot(b.x - q.x, b.y - q.y) < 0.3)) colsOk++; }
  const bs = bSegs.filter((s) => segLen(s) > 0.3).map((s) => moveSeg(s, base));
  const ms = mSegs.filter((s) => segLen(s) > 0.3).sort((a, b) => segLen(b) - segLen(a)).slice(0, 400).map((s) => moveSeg(s, p));
  let total = 0, ok = 0;
  for (const s of ms) {
    const L = segLen(s), ux = (s.x2 - s.x1) / L, uy = (s.y2 - s.y1) / L, n = Math.max(1, Math.round(L / 1));
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n, x = s.x1 + (s.x2 - s.x1) * t, y = s.y1 + (s.y2 - s.y1) * t;
      total += L / n;
      if (bs.some((b) => onSeg(x, y, ux, uy, b))) ok += L / n;
    }
  }
  const cs = mCols.length ? colsOk / mCols.length : -1, ss = total ? ok / total : -1;
  const score = cs >= 0 && ss >= 0 ? Math.max(cs, ss) : Math.max(cs, ss, 0);
  return { score, cols: mCols.length, colsOk, segLen: total, segOk: ok };
}

/** Scores every hypothesis; best first. */
export function rankHypotheses(hs: Hypothesis[], mCols: Footprint[], mSegs: PlanSeg[], bCols: Footprint[], bSegs: PlanSeg[], base: Placement): Scored[] {
  return hs.map((h) => ({ ...h, ...scorePlacement(mCols, mSegs, bCols, bSegs, h.p, base) })).sort((a, b) => b.score - a.score);
}
