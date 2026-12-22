// Copied from IFC Merger Online (src/lib/mesh-volume.ts).
export interface MeshStats { volume: number; side: number; bottom: number }

/** Volume (divergence theorem) and side/bottom face areas of a triangle mesh; `up` is the vertical axis index. */
export function meshStats(pos: ArrayLike<number>, index: ArrayLike<number>, up: 0 | 1 | 2 = 2): MeshStats {
  let vol = 0, side = 0, bottom = 0;
  const p = (i: number, k: number) => pos[i * 3 + k] ?? 0;
  for (let t = 0; t + 2 < index.length; t += 3) {
    const a = index[t] ?? 0, b = index[t + 1] ?? 0, c = index[t + 2] ?? 0;
    const ax = p(a, 0), ay = p(a, 1), az = p(a, 2), bx = p(b, 0), by = p(b, 1), bz = p(b, 2), cx = p(c, 0), cy = p(c, 1), cz = p(c, 2);
    vol += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
    const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx] as const;
    const len = Math.hypot(n[0], n[1], n[2]);
    if (!len) continue;
    const area = len / 2, nz = (n[up] ?? 0) / len;
    if (Math.abs(nz) < 0.3) side += area;
    else if (nz < -0.7) bottom += area;
  }
  return { volume: vol, side, bottom };
}
