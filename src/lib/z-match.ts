// Copied from IFC Merger Online (src/lib/z-match.ts).
import { applyPlacement, type Footprint, type Placement } from "./alignment";
import type { PlanSeg } from "./plan-match";

/** Vertical offset estimate: after the plan fit, elements that coincide in plan vote base↔base and top↔top level differences. */
export interface ZFit { dz: number; agree: number; total: number; source: "storeys" | "elements"; storeys: number; storeyStep?: number; alt?: number }
export interface Storey { name: string; elev: number }

/** "030 - TERREO", "Térreo", "2º PAVIMENTO", "2 PAVIMENTO" → comparable keys. */
export function normStoreyName(n: string): string {
  return n.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[º°ª]/g, "")
    .replace(/^\s*\d{2,3}\s*[-–_.]\s*/, "").replace(/[^A-Z0-9]+/g, " ").trim();
}

/** Level differences (b − m) for storeys with the same normalized name. */
export function storeyVotes(m: Storey[], b: Storey[]): number[] {
  const bm = new Map(b.map((s) => [normStoreyName(s.name), s.elev]));
  const out: number[] = [];
  for (const s of m) { const e = bm.get(normStoreyName(s.name)); if (e !== undefined && normStoreyName(s.name)) out.push(e - s.elev); }
  return out;
}

/** Median spacing between consecutive distinct storey levels (≥ 2 m). */
export function storeyStep(ss: Storey[]): number | undefined {
  const z = [...new Set(ss.map((s) => Math.round(s.elev * 100)))].sort((a, b) => a - b);
  const d: number[] = [];
  for (let i = 1; i < z.length; i++) { const v = (z[i]! - z[i - 1]!) / 100; if (v >= 2) d.push(v); }
  if (!d.length) return undefined;
  d.sort((a, b) => a - b);
  return d[Math.floor(d.length / 2)];
}

/** Storeys and their elevations (metres) read straight from the STEP text header area. */
export function parseStoreys(bytes: Uint8Array): Storey[] {
  const txt = new TextDecoder("latin1").decode(bytes.subarray(0, Math.min(bytes.length, 4_000_000)));
  const u = /IFCSIUNIT\(\*,\.LENGTHUNIT\.,(\$|\.(\w+)\.),\.METRE\.\)/.exec(txt);
  const pre = u?.[2]; const f = pre === "MILLI" ? 0.001 : pre === "CENTI" ? 0.01 : pre === "DECI" ? 0.1 : 1;
  const out: Storey[] = [];
  const re = /IFCBUILDINGSTOREY\('[^']*',[^,]*,'((?:[^']|'')*)'.*?,\.\w+\.,([-\d.E+]+)\)/g;
  for (let m; (m = re.exec(txt)); ) {
    const e = parseFloat(m[2]!); if (!isFinite(e)) continue;
    out.push({ name: m[1]!.replace(/\\X\\([0-9A-F]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16))), elev: e * f });
  }
  return out;
}

interface Item { x: number; y: number; z0: number; z1: number; seg?: [number, number, number, number]; reach: number }

const fromCols = (cs: Footprint[]): Item[] =>
  cs.filter((c) => c.z0 !== undefined && c.z1 !== undefined).map((c) => ({ x: c.x, y: c.y, z0: c.z0!, z1: c.z1!, reach: Math.max(0.3, Math.max(c.sx, c.sy) / 2) }));
const fromSegs = (ss: PlanSeg[]): Item[] =>
  ss.filter((g) => g.z0 !== undefined && g.z1 !== undefined && isFinite(g.z0) && isFinite(g.z1)).map((g) => ({
    x: (g.x1 + g.x2) / 2, y: (g.y1 + g.y2) / 2, z0: g.z0!, z1: g.z1!, seg: [g.x1, g.y1, g.x2, g.y2], reach: Math.max(0.3, g.w / 2 + 0.1),
  }));

function planDist(px: number, py: number, b: Item): number {
  if (!b.seg) return Math.hypot(px - b.x, py - b.y);
  const [x1, y1, x2, y2] = b.seg, dx = x2 - x1, dy = y2 - y1, L = dx * dx + dy * dy;
  const t = L ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / L)) : 0;
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

/**
 * moving* are in the moving file's metres; base* already placed in the scene (plan) with baseDz added to their levels by the caller.
 * Returns null when no element coincides in plan.
 */
export function estimateDz(mCols: Footprint[], mSegs: PlanSeg[], bCols: Footprint[], bSegs: PlanSeg[], p: Placement, baseDz = 0, mStoreys: Storey[] = [], bStoreys: Storey[] = []): ZFit | null {
  const moving = [...fromCols(mCols), ...fromSegs(mSegs)];
  const base = [...fromCols(bCols), ...fromSegs(bSegs)].map((b) => ({ ...b, z0: b.z0 + baseDz, z1: b.z1 + baseDz }));
  if (!moving.length || !base.length) return null;
  const votes = new Map<number, number>();
  const perItem: number[][] = [];
  const pairs: [Item, Item][] = [];
  for (const m of moving) {
    const q = applyPlacement(m, p);
    const ds: number[] = [];
    for (const b of base) {
      if (planDist(q.x, q.y, b) > b.reach + m.reach) continue;
      ds.push(b.z0 - m.z0, b.z1 - m.z1);
      pairs.push([m, b]);
    }
    if (!ds.length) continue;
    perItem.push(ds);
    for (const d of ds) { const k = Math.round(d * 100); votes.set(k, (votes.get(k) ?? 0) + 1 / ds.length); }
  }
  if (!perItem.length) return null;
  const peak = (k: number) => (votes.get(k - 1) ?? 0) + (votes.get(k) ?? 0) + (votes.get(k + 1) ?? 0);
  // Top 3 separated peaks of the element histogram.
  const keys = [...votes.keys()].sort((a, b) => peak(b) - peak(a) || Math.abs(a) - Math.abs(b));
  const cands: number[] = [];
  for (const k of keys) { if (cands.every((c) => Math.abs(c - k) > 20)) cands.push(k); if (cands.length === 3) break; }
  // Storeys with the same name: the agreeing difference (±5 cm), when 2+ agree.
  const sv = storeyVotes(mStoreys, bStoreys).map((d) => d + baseDz);
  let sDz: number | undefined, sN = 0;
  for (const d of sv) { const n = sv.filter((e) => Math.abs(e - d) <= 0.05).length; if (n > sN) { sN = n; sDz = d; } }
  if (sN < 2) sDz = undefined;
  if (sDz !== undefined) { const k = Math.round(sDz * 100); if (cands.every((c) => Math.abs(c - k) > 5)) cands.push(k); }
  // Score: pairs whose heights overlap ≥ 50 % of the shorter one, plus a storey bonus.
  const overlap = (dz: number) => {
    let n = 0;
    for (const [m, b] of pairs) {
      const lo = Math.max(m.z0 + dz, b.z0), hi = Math.min(m.z1 + dz, b.z1), short = Math.min(m.z1 - m.z0, b.z1 - b.z0);
      if (short > 0.01 ? hi - lo >= 0.5 * short : Math.abs(m.z0 + dz - b.z0) <= 0.05) n++;
    }
    return n;
  };
  const bonus = Math.max(1, pairs.length * 0.25);
  const scored = cands.map((k) => {
    const dz = sDz !== undefined && Math.abs(k / 100 - sDz) <= 0.05 ? sDz : k / 100;
    const named = sDz !== undefined && Math.abs(dz - sDz) <= 0.05;
    return { dz, named, s: overlap(dz) + (named ? bonus * sN : 0) };
  }).sort((a, b) => b.s - a.s);
  const top = scored[0]!;
  const dz = Math.round(top.dz * 100) / 100;
  const agree = perItem.filter((ds) => ds.some((d) => Math.abs(d - dz) <= 0.02)).length;
  const second = scored[1];
  const step = storeyStep(mStoreys) ?? storeyStep(bStoreys);
  return {
    dz, agree, total: perItem.length, source: top.named ? "storeys" : "elements", storeys: top.named ? sN : 0,
    ...(step ? { storeyStep: Math.round(step * 100) / 100 } : {}),
    ...(second && second.s >= 0.6 * top.s ? { alt: Math.round(second.dz * 100) / 100 } : {}),
  };
}
