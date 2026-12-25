// Section box whose six faces can each be turned (IFC axes, scene metres from the shared origin).
// Each face keeps a pivot at the centre of its original position and is turned about two axes lying in it:
// side faces (X and Y) turn in plan (about the vertical) and tilt; the bottom and top tilt about X and about Y.
export type V3 = [number, number, number];
/** tilt[i]: degrees of face i (FACES order: X mín, X máx, Y mín, Y máx, Z mín, Z máx) about its two axes. */
export interface SectionBox { min: V3; max: V3; tilt?: ([number, number] | null)[] }
export interface HalfSpace { n: V3; d: number } // kept where n·p + d ≥ 0

export const FACE_NAMES = ["X mín.", "X máx.", "Y mín.", "Y máx.", "Base (Z mín.)", "Topo (Z máx.)"];
/** The two axes each face turns about: the first is the one the 3D ring turns. */
const TURN_AXES: [number, number][] = [[2, 1], [2, 1], [2, 0], [2, 0], [0, 1], [0, 1]];
export const ANGLE_NAMES = (i: number): [string, string] => (i < 4 ? ["Girar em planta", "Inclinar"] : ["Inclinar em Y", "Inclinar em X"]);
export const MAX_TILT = 80;

const unit = (k: number): V3 => [k === 0 ? 1 : 0, k === 1 ? 1 : 0, k === 2 ? 1 : 0];
const dot = (a: readonly number[], b: readonly number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
const cross = (a: readonly number[], b: readonly number[]): V3 => [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];
/** Rodrigues: v turned by deg degrees about the unit axis u. */
export function turn(v: readonly number[], u: readonly number[], deg: number): V3 {
  if (!deg) return [v[0]!, v[1]!, v[2]!];
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), k = cross(u, v), d = dot(u, v);
  return [0, 1, 2].map((i) => v[i]! * c + k[i]! * s + u[i]! * d * (1 - c)) as V3;
}
export const turnAxis = (i: number): V3 => unit(TURN_AXES[i]![0]);
export const tiltOf = (b: SectionBox, i: number): [number, number] => b.tilt?.[i] ?? [0, 0];
export const hasTilt = (b: SectionBox) => !!b.tilt?.some((t) => t && (t[0] || t[1]));

/** Pivot of face i: centre of the box face as if it were not turned. */
export function pivot(b: SectionBox, i: number): V3 {
  const k = i >> 1, p = [0, 1, 2].map((j) => (b.min[j]! + b.max[j]!) / 2) as V3;
  p[k] = i & 1 ? b.max[k] : b.min[k];
  return p;
}
/** Inward normal of face i, turned. */
export function normal(b: SectionBox, i: number): V3 {
  const k = i >> 1, n0 = unit(k).map((x) => (i & 1 ? -x : x)) as V3, [a, t] = tiltOf(b, i), [u1, u2] = TURN_AXES[i]!;
  return turn(turn(n0, unit(u2), t), unit(u1), a);
}
export function halfSpaces(b: SectionBox): HalfSpace[] {
  return [0, 1, 2, 3, 4, 5].map((i) => { const n = normal(b, i); return { n, d: -dot(n, pivot(b, i)) }; });
}
export function inside(b: SectionBox, p: readonly number[], eps = 1e-6): boolean {
  return halfSpaces(b).every((h) => dot(h.n, p) + h.d >= -eps);
}
/** Edges of the cut region (two faces meeting, trimmed by the other four), for the outline. */
export function edges(b: SectionBox): [V3, V3][] {
  const hs = halfSpaces(b), out: [V3, V3][] = [];
  for (let i = 0; i < 6; i++) for (let j = i + 1; j < 6; j++) {
    const a = hs[i]!, c = hs[j]!, dir = cross(a.n, c.n), l2 = dot(dir, dir);
    if (l2 < 1e-10) continue;
    // Point on both planes: p = (d2 (n1×dir) ... ) — closed form for the line of two planes.
    const p0 = cross(dir, a.n).map((x) => x * -c.d).map((x, k) => (x + cross(c.n, dir)[k]! * -a.d) / l2) as V3;
    let lo = -1e5, hi = 1e5;
    for (let k = 0; k < 6 && lo <= hi; k++) {
      if (k === i || k === j) continue;
      const h = hs[k]!, s = dot(h.n, dir), v = dot(h.n, p0) + h.d;
      if (Math.abs(s) < 1e-12) { if (v < -1e-9) hi = lo - 1; continue; }
      const t = -v / s;
      if (s > 0) lo = Math.max(lo, t); else hi = Math.min(hi, t);
    }
    if (hi - lo > 1e-9 && lo > -1e5 && hi < 1e5) out.push([p0.map((x, k) => x + dir[k]! * lo) as V3, p0.map((x, k) => x + dir[k]! * hi) as V3]);
  }
  return out;
}
/** Moves face i along its axis; it never crosses the opposite face (keeps 5 cm). */
export function moveFace(b: SectionBox, f: { axis: 0 | 1 | 2; side: "min" | "max" }, value: number): SectionBox {
  if (!Number.isFinite(value)) return b;
  const min = [...b.min] as V3, max = [...b.max] as V3;
  if (f.side === "min") min[f.axis] = Math.min(value, max[f.axis] - 0.05);
  else max[f.axis] = Math.max(value, min[f.axis] + 0.05);
  return { ...b, min, max };
}
/** Sets the angles of face i (each limited to ±80°). */
export function tiltFace(b: SectionBox, i: number, angles: [number, number]): SectionBox {
  const c = (x: number) => (Number.isFinite(x) ? Math.round(Math.max(-MAX_TILT, Math.min(MAX_TILT, x)) * 10) / 10 : 0);
  const tilt = [0, 1, 2, 3, 4, 5].map((k) => (k === i ? [c(angles[0]), c(angles[1])] as [number, number] : b.tilt?.[k] ?? null));
  return { ...b, tilt: tilt.some((t) => t && (t[0] || t[1])) ? tilt.map((t) => (t && (t[0] || t[1]) ? t : null)) : undefined };
}
