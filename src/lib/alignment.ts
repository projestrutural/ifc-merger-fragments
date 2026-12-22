// Copied from IFC Merger Online (src/lib/alignment.ts).
/** Column footprints in plan, in metres of the original file (IFC X/Y). sx/sy = bounding-box size along X/Y. */
export interface Footprint { id?: number; x: number; y: number; sx: number; sy: number; z0?: number; z1?: number }
export interface Placement { dx: number; dy: number; angle: number; cx: number; cy: number }
export interface Alignment extends Placement { matched: number; total: number; confidence: number }

const SIZE_TOL = 0.03;

/** p' = c + R(p − c) + d, same convention as placementOrigin in ifc-merge.ts. */
export function applyPlacement(p: { x: number; y: number }, pl: Placement) {
  const r = (pl.angle * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  const ox = p.x - pl.cx, oy = p.y - pl.cy;
  return { x: pl.cx + c * ox - s * oy + pl.dx, y: pl.cy + s * ox + c * oy + pl.dy };
}

/** Columns repeated on several storeys share one footprint. */
export function uniqueFootprints(list: Footprint[]): Footprint[] {
  const map = new Map<string, Footprint>();
  for (const f of list) map.set(`${f.x.toFixed(2)},${f.y.toFixed(2)}`, f);
  return [...map.values()];
}

/** Rotations that map the moving section onto the base section (swapped sides → 90/270). */
export function candidateAngles(moving: Footprint, base: Footprint): number[] {
  const same = Math.abs(moving.sx - base.sx) < SIZE_TOL && Math.abs(moving.sy - base.sy) < SIZE_TOL;
  const swapped = Math.abs(moving.sx - base.sy) < SIZE_TOL && Math.abs(moving.sy - base.sx) < SIZE_TOL;
  const out: number[] = [];
  if (same) out.push(0, 180);
  if (swapped) out.push(90, 270);
  return out;
}

// Fragments version: the base columns are hashed in cells of the tolerance, so each test looks at 9 cells instead of
// every column (same result as IFC Merger Online, but big models no longer take minutes).
const grids = new WeakMap<Footprint[], { tol: number; g: Map<string, Footprint[]> }>();
function gridOf(base: Footprint[], tol: number) {
  let e = grids.get(base);
  if (!e || e.tol !== tol) {
    const g = new Map<string, Footprint[]>();
    for (const b of base) { const k = `${Math.floor(b.x / tol)},${Math.floor(b.y / tol)}`; const l = g.get(k); if (l) l.push(b); else g.set(k, [b]); }
    e = { tol, g }; grids.set(base, e);
  }
  return e.g;
}
function countMatches(moving: Footprint[], base: Footprint[], pl: Placement, tol: number) {
  const g = gridOf(base, tol);
  let n = 0;
  for (const m of moving) {
    const p = applyPlacement(m, pl), ix = Math.floor(p.x / tol), iy = Math.floor(p.y / tol);
    let hit = false;
    for (let a = ix - 1; a <= ix + 1 && !hit; a++) for (let b = iy - 1; b <= iy + 1 && !hit; b++) for (const q of g.get(`${a},${b}`) ?? []) if (Math.hypot(q.x - p.x, q.y - p.y) < tol) { hit = true; break; }
    if (hit) n++;
  }
  return n;
}

function best(pairs: [Footprint, Footprint][], moving: Footprint[], base: Footprint[], tol: number): Alignment | null {
  let top: Alignment | null = null;
  for (const [m, b] of pairs) {
    for (const angle of candidateAngles(m, b)) {
      const pl = { cx: m.x, cy: m.y, angle, dx: b.x - m.x, dy: b.y - m.y };
      const matched = countMatches(moving, base, pl, tol);
      if (!top || matched > top.matched) top = { ...pl, matched, total: moving.length, confidence: moving.length ? matched / moving.length : 0 };
    }
  }
  return top;
}

/** Fit by a pair of elements the user says coincide; the other columns pick the rotation. */
export function alignByPair(movingRef: Footprint, baseRef: Footprint, moving: Footprint[], base: Footprint[], tol = 0.3): Alignment | null {
  return best([[movingRef, baseRef]], uniqueFootprints(moving), uniqueFootprints(base), tol);
}

/** Every same-section column pair is a hypothesis; the one that makes most columns coincide wins. */
export function estimateAlignment(moving: Footprint[], base: Footprint[], tol = 0.3): Alignment | null {
  const mu = uniqueFootprints(moving), bu = uniqueFootprints(base);
  // Fragments version: a dozen moving columns of the rarest sections are enough as anchors (every true fit pairs
  // each of them with its base column), instead of every column against every column.
  const sec = (f: Footprint) => [f.sx, f.sy].map((v) => Math.round(v / 0.03)).sort().join("x");
  const freq = new Map<string, number>(); for (const m of mu) freq.set(sec(m), (freq.get(sec(m)) ?? 0) + 1);
  const anchors = [...mu].sort((a, b) => (freq.get(sec(a)) ?? 0) - (freq.get(sec(b)) ?? 0)).slice(0, 12);
  const pairs: [Footprint, Footprint][] = [];
  for (const m of anchors) for (const b of bu) if (candidateAngles(m, b).length) pairs.push([m, b]);
  return best(pairs, mu, bu, tol);
}
