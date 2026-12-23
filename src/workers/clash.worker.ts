// Clash detection, off the page's thread.
// "pairs": boxes of group A and group B (6 floats each: min xyz, max xyz) → pairs whose boxes overlap by more than the
// tolerance on every axis (sort and sweep along X). "tris": triangles of the elements in those pairs (world metres,
// 9 floats per triangle) → pairs whose surfaces really cross, with a point where they cross.
type PairsMsg = { kind: "pairs"; a: Float32Array; b: Float32Array; same: boolean; tol: number };
type TrisMsg = { kind: "tris"; tris: Record<string, Float32Array>; pairs: [string, string][]; tol: number };

function pairs({ a, b, same, tol }: PairsMsg): [number, number, number][] {
  const na = a.length / 6, nb = b.length / 6, out: [number, number, number][] = [];
  const ev: { x: number; side: 0 | 1; i: number }[] = [];
  for (let i = 0; i < na; i++) ev.push({ x: a[i * 6]!, side: 0, i });
  if (!same) for (let i = 0; i < nb; i++) ev.push({ x: b[i * 6]!, side: 1, i });
  ev.sort((p, q) => p.x - q.x);
  const actA: number[] = [], actB: number[] = [];
  const over = (p: Float32Array, i: number, q: Float32Array, j: number) => {
    let d = Infinity;
    for (let k = 0; k < 3; k++) { const o = Math.min(p[i * 6 + 3 + k]!, q[j * 6 + 3 + k]!) - Math.max(p[i * 6 + k]!, q[j * 6 + k]!); if (o <= tol) return -1; d = Math.min(d, o); }
    return d;
  };
  for (const e of ev) {
    const P = e.side === 0 ? a : b, Q = same ? a : e.side === 0 ? b : a, other = same ? actA : e.side === 0 ? actB : actA, mine = e.side === 0 ? actA : actB;
    const x = P[e.i * 6]!;
    for (let k = other.length - 1; k >= 0; k--) if (Q[other[k]! * 6 + 3]! < x) other.splice(k, 1); // ended before this one starts
    if (same) for (let k = mine.length - 1; k >= 0; k--) if (P[mine[k]! * 6 + 3]! < x) mine.splice(k, 1);
    for (const j of other) {
      if (same && j === e.i) continue;
      const d = over(P, e.i, Q, j); if (d < 0) continue;
      out.push(e.side === 0 && !same ? [e.i, j, d] : same ? [Math.min(e.i, j), Math.max(e.i, j), d] : [j, e.i, d]);
      if (out.length > 200000) return out;
    }
    mine.push(e.i);
  }
  return out;
}

// Segment p→q against triangle (a, b, c) (Möller–Trumbore); writes the crossing into `hit`.
function segTri(t: Float32Array, s: number, p: number[], q: number[], hit: number[]): boolean {
  const ax = t[s]!, ay = t[s + 1]!, az = t[s + 2]!;
  const e1x = t[s + 3]! - ax, e1y = t[s + 4]! - ay, e1z = t[s + 5]! - az, e2x = t[s + 6]! - ax, e2y = t[s + 7]! - ay, e2z = t[s + 8]! - az;
  const dx = q[0]! - p[0]!, dy = q[1]! - p[1]!, dz = q[2]! - p[2]!;
  const hx = dy * e2z - dz * e2y, hy = dz * e2x - dx * e2z, hz = dx * e2y - dy * e2x, det = e1x * hx + e1y * hy + e1z * hz;
  if (Math.abs(det) < 1e-12) return false; // parallel or in the same plane: touching faces are not a clash
  const f = 1 / det, sx = p[0]! - ax, sy = p[1]! - ay, sz = p[2]! - az, u = f * (sx * hx + sy * hy + sz * hz);
  if (u < 0 || u > 1) return false;
  const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x, v = f * (dx * qx + dy * qy + dz * qz);
  if (v < 0 || u + v > 1) return false;
  const k = f * (e2x * qx + e2y * qy + e2z * qz);
  if (k <= 1e-6 || k >= 1 - 1e-6) return false;
  hit[0] = p[0]! + dx * k; hit[1] = p[1]! + dy * k; hit[2] = p[2]! + dz * k; return true;
}
function triBox(t: Float32Array, s: number) {
  return [Math.min(t[s]!, t[s + 3]!, t[s + 6]!), Math.min(t[s + 1]!, t[s + 4]!, t[s + 7]!), Math.min(t[s + 2]!, t[s + 5]!, t[s + 8]!), Math.max(t[s]!, t[s + 3]!, t[s + 6]!), Math.max(t[s + 1]!, t[s + 4]!, t[s + 7]!), Math.max(t[s + 2]!, t[s + 5]!, t[s + 8]!)];
}
function boxOf(t: Float32Array) {
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let i = 0; i < t.length; i += 3) for (let k = 0; k < 3; k++) { b[k] = Math.min(b[k]!, t[i + k]!); b[k + 3] = Math.max(b[k + 3]!, t[i + k]!); }
  return b;
}
/** Triangles of t whose box meets box z (indices of their first float). */
function near(t: Float32Array, z: number[]) {
  const out: number[] = [];
  for (let s = 0; s < t.length; s += 9) { const b = triBox(t, s); if (b[3]! >= z[0]! && b[0]! <= z[3]! && b[4]! >= z[1]! && b[1]! <= z[4]! && b[5]! >= z[2]! && b[2]! <= z[5]!) out.push(s); }
  return out;
}
function cross(A: Float32Array, B: Float32Array, tol: number): { at: number[]; n: number } | null {
  const ba = boxOf(A), bb = boxOf(B), z = [0, 1, 2].map((k) => Math.max(ba[k]!, bb[k]!) - 1e-4).concat([0, 1, 2].map((k) => Math.min(ba[k + 3]!, bb[k + 3]!) + 1e-4));
  if ([0, 1, 2].some((k) => z[k + 3]! - z[k]! <= tol)) return null;
  const ta = near(A, z), tb = near(B, z); if (!ta.length || !tb.length) return null;
  if (ta.length * tb.length > 4e6) return { at: [(z[0]! + z[3]!) / 2, (z[1]! + z[4]!) / 2, (z[2]! + z[5]!) / 2], n: 1 }; // too fine to test: the boxes already cross
  const sum = [0, 0, 0], hit = [0, 0, 0]; let n = 0;
  const edges = (T: Float32Array, s: number, O: Float32Array, o: number) => {
    for (let e = 0; e < 3; e++) {
      const i = s + e * 3, j = s + ((e + 1) % 3) * 3;
      if (segTri(O, o, [T[i]!, T[i + 1]!, T[i + 2]!], [T[j]!, T[j + 1]!, T[j + 2]!], hit)) { sum[0]! += hit[0]!; sum[1]! += hit[1]!; sum[2]! += hit[2]!; n++; }
    }
  };
  for (const s of ta) {
    const b1 = triBox(A, s);
    for (const o of tb) {
      const b2 = triBox(B, o);
      if (b1[3]! < b2[0]! || b2[3]! < b1[0]! || b1[4]! < b2[1]! || b2[4]! < b1[1]! || b1[5]! < b2[2]! || b2[5]! < b1[2]!) continue;
      edges(A, s, B, o); edges(B, o, A, s);
      if (n >= 24) break;
    }
    if (n >= 24) break;
  }
  return n ? { at: sum.map((v) => v / n), n } : null;
}

self.onmessage = (e: MessageEvent<PairsMsg | TrisMsg>) => {
  const m = e.data;
  try {
    if (m.kind === "pairs") { (self as unknown as Worker).postMessage({ kind: "pairs", pairs: pairs(m) }); return; }
    const out: { a: string; b: string; at: number[] }[] = [];
    m.pairs.forEach(([a, b], i) => {
      const A = m.tris[a], B = m.tris[b];
      if (A?.length && B?.length) { const c = cross(A, B, m.tol); if (c) out.push({ a, b, at: c.at }); }
      if (i % 50 === 0) (self as unknown as Worker).postMessage({ kind: "progress", done: i, total: m.pairs.length });
    });
    (self as unknown as Worker).postMessage({ kind: "tris", hits: out });
  } catch (err) { (self as unknown as Worker).postMessage({ kind: "error", error: String(err) }); }
};
