// Copied from IFC Merger Online (src/lib/section-caps.ts).
import { ShapeUtils, Vector2 } from "three";

/** Plane in scene coordinates: points with n·p + c ≥ 0 are kept (three.js clipping convention). */
export interface CapPlane { n: [number, number, number]; c: number }
export interface CapResult { positions: Float32Array; uvs: Float32Array }

const WELD = 1e-4; // 0.1 mm

/** Two in-plane axes for a plane normal. */
function basisOf(n: [number, number, number]): [[number, number, number], [number, number, number]] {
  const a: [number, number, number] = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const u: [number, number, number] = [n[1] * a[2] - n[2] * a[1], n[2] * a[0] - n[0] * a[2], n[0] * a[1] - n[1] * a[0]];
  const l = Math.hypot(...u); u[0] /= l; u[1] /= l; u[2] /= l;
  const v: [number, number, number] = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
  return [u, v];
}

function area(p: Vector2[]): number { let s = 0; for (let i = 0, j = p.length - 1; i < p.length; j = i++) s += (p[j]!.x - p[i]!.x) * (p[j]!.y + p[i]!.y); return s / 2; }
function inside(pt: Vector2, poly: Vector2[]): boolean {
  let r = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!, b = poly[j]!;
    if ((a.y > pt.y) !== (b.y > pt.y) && pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y) + a.x) r = !r;
  }
  return r;
}

/** Closed 2D loops where the plane cuts one closed triangle shell (non-indexed positions). Open chains are dropped. */
export function sectionLoops(tri: Float32Array, plane: CapPlane, u: number[], v: number[]): Vector2[][] {
  const { n, c } = plane;
  const keyOf = (x: number, y: number) => `${Math.round(x / WELD)},${Math.round(y / WELD)}`;
  const pts = new Map<string, Vector2>();
  const adj = new Map<string, string[]>();
  const add = (k: string, o: string) => { const l = adj.get(k); if (l) l.push(o); else adj.set(k, [o]); };
  const d = [0, 0, 0];
  for (let t = 0; t + 8 < tri.length; t += 9) {
    for (let k = 0; k < 3; k++) d[k] = n[0] * tri[t + 3 * k]! + n[1] * tri[t + 3 * k + 1]! + n[2] * tri[t + 3 * k + 2]! + c;
    if ((d[0]! > 0 && d[1]! > 0 && d[2]! > 0) || (d[0]! < 0 && d[1]! < 0 && d[2]! < 0)) continue;
    const hit: string[] = [];
    for (let k = 0; k < 3; k++) {
      const k2 = (k + 1) % 3, da = d[k]!, db = d[k2]!;
      if ((da > 0) === (db > 0) || da === db) continue;
      const s = da / (da - db), o = t + 3 * k, o2 = t + 3 * k2;
      const x = tri[o]! + s * (tri[o2]! - tri[o]!), y = tri[o + 1]! + s * (tri[o2 + 1]! - tri[o + 1]!), z = tri[o + 2]! + s * (tri[o2 + 2]! - tri[o + 2]!);
      const px = x * u[0]! + y * u[1]! + z * u[2]!, py = x * v[0]! + y * v[1]! + z * v[2]!;
      const key = keyOf(px, py);
      if (!pts.has(key)) pts.set(key, new Vector2(px, py));
      if (!hit.includes(key)) hit.push(key);
    }
    if (hit.length === 2) { add(hit[0]!, hit[1]!); add(hit[1]!, hit[0]!); }
  }
  const used = new Set<string>(), loops: Vector2[][] = [];
  for (const start of adj.keys()) {
    if (used.has(start)) continue;
    const loop = [start]; used.add(start);
    let prev = "", cur = start, closed = false;
    for (;;) {
      const next = (adj.get(cur) ?? []).find((k) => k !== prev && (!used.has(k) || (k === start && loop.length > 2)));
      if (!next) break;
      if (next === start) { closed = true; break; }
      used.add(next); loop.push(next); prev = cur; cur = next;
    }
    if (closed && loop.length >= 3) loops.push(loop.map((k) => pts.get(k)!));
  }
  return loops;
}

/** Flat cap triangles (scene coordinates) for many shells on one plane; uv in metres / 0.4 for the hatch. */
export function capsForPlane(shells: Float32Array[], plane: CapPlane): CapResult {
  const [u, v] = basisOf(plane.n);
  const pos: number[] = [], uv: number[] = [];
  for (const sh of shells) {
    const loops = sectionLoops(sh, plane, u, v).filter((l) => Math.abs(area(l)) > 1e-8);
    loops.sort((a, b) => Math.abs(area(b)) - Math.abs(area(a)));
    const depth = loops.map((l, i) => loops.slice(0, i).filter((p) => inside(l[0]!, p)).length);
    loops.forEach((outer, i) => {
      if (depth[i]! % 2) return;
      const holes = loops.filter((h, j) => j > i && depth[j] === depth[i]! + 1 && inside(h[0]!, outer));
      const ccw = (l: Vector2[], want: boolean) => (ShapeUtils.isClockWise(l) === want ? l.slice().reverse() : l);
      const ol = ccw(outer, true), hl = holes.map((h) => ccw(h, false));
      const all = [...ol, ...hl.flat()];
      for (const f of ShapeUtils.triangulateShape(ol, hl)) for (const k of f) {
        const p = all[k]!;
        pos.push(p.x * u[0] + p.y * v[0] - plane.n[0] * plane.c, p.x * u[1] + p.y * v[1] - plane.n[1] * plane.c, p.x * u[2] + p.y * v[2] - plane.n[2] * plane.c);
        uv.push(p.x / 0.4, p.y / 0.4);
      }
    });
  }
  return { positions: new Float32Array(pos), uvs: new Float32Array(uv) };
}
