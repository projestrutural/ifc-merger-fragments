// Plan data for the placement estimates (translated from IFC Merger Online's IfcViewer), read from a Fragments model:
// column footprints and beam/wall axes, in metres of the model's own file (IFC axes).
import * as THREE from "three";
import type { FragmentsModel } from "@thatopen/fragments";
import type { Footprint } from "./alignment";
import type { PlanSeg } from "./plan-match";

export async function planDataOf(m: FragmentsModel, off: THREE.Vector3, colIds: number[], segIds: { id: number; kind: "beam" | "wall" }[]): Promise<{ cols: Footprint[]; segs: PlanSeg[] }> {
    const cols: Footprint[] = [];
    if (colIds.length) {
      const boxes = await m.getBoxes(colIds);
      boxes.forEach((b, i) => {
        if (!b || b.isEmpty()) return;
        const lo = b.min.clone().sub(off), hi = b.max.clone().sub(off); // file coords, three axes
        cols.push({ id: colIds[i]!, x: (lo.x + hi.x) / 2, y: -(lo.z + hi.z) / 2, sx: hi.x - lo.x, sy: hi.z - lo.z, z0: lo.y, z1: hi.y });
      });
    }
    const segs: PlanSeg[] = [], v = new THREE.Vector3();
    // Most beams and walls run along X or Y: their box already gives the axis. Only the skewed ones (box not
    // clearly longer one way) need their vertices, read in small batches so the page stays responsive.
    const skew: { id: number; kind: "beam" | "wall" }[] = [];
    if (segIds.length) {
      const boxes = await m.getBoxes(segIds.map((x) => x.id));
      boxes.forEach((b, i) => {
        const it = segIds[i]!;
        if (!b || b.isEmpty()) return;
        const lo = b.min.clone().sub(off), hi = b.max.clone().sub(off);
        const sx = hi.x - lo.x, sy = hi.z - lo.z, cx = (lo.x + hi.x) / 2, cy = -(lo.z + hi.z) / 2;
        if (sx >= 3 * sy) segs.push({ id: it.id, kind: it.kind, x1: lo.x, y1: cy, x2: hi.x, y2: cy, w: sy, z0: lo.y, z1: hi.y });
        else if (sy >= 3 * sx) segs.push({ id: it.id, kind: it.kind, x1: cx, y1: -hi.z, x2: cx, y2: -lo.z, w: sx, z0: lo.y, z1: hi.y });
        else if (Math.max(sx, sy) > 0.5) skew.push(it);
      });
    }
    for (let k = 0; k < skew.length; k += 100) {
      await new Promise((r) => setTimeout(r, 0));
      const part = skew.slice(k, k + 100);
      const geos = await m.getItemsGeometry(part.map((x) => x.id));
      geos.forEach((meshes, i) => {
        const xs: number[] = [], ys: number[] = [];
        let z0 = Infinity, z1 = -Infinity;
        for (const md of meshes) {
          const pos = md.positions; if (!pos) continue;
          const count = pos.length / 3, stepN = Math.max(1, Math.floor(count / 400));
          for (let j = 0; j < count; j += stepN) {
            v.set(pos[j * 3]!, pos[j * 3 + 1]!, pos[j * 3 + 2]!).applyMatrix4(md.transform).sub(off);
            xs.push(v.x); ys.push(-v.z); z0 = Math.min(z0, v.y); z1 = Math.max(z1, v.y);
          }
        }
        const n = xs.length; if (n < 2) return;
        let mx = 0, my = 0; for (let j = 0; j < n; j++) { mx += xs[j]!; my += ys[j]!; } mx /= n; my /= n;
        let sxx = 0, syy = 0, sxy = 0;
        for (let j = 0; j < n; j++) { const dx = xs[j]! - mx, dy = ys[j]! - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
        const th = 0.5 * Math.atan2(2 * sxy, sxx - syy), ux = Math.cos(th), uy = Math.sin(th);
        let t0 = Infinity, t1 = -Infinity, w0 = Infinity, w1 = -Infinity;
        for (let j = 0; j < n; j++) { const dx = xs[j]! - mx, dy = ys[j]! - my, t = dx * ux + dy * uy, w = -dx * uy + dy * ux; t0 = Math.min(t0, t); t1 = Math.max(t1, t); w0 = Math.min(w0, w); w1 = Math.max(w1, w); }
        const oc = (w0 + w1) / 2, ox = mx - uy * oc, oy = my + ux * oc;
        if (t1 - t0 < w1 - w0) return;
        segs.push({ id: part[i]!.id, kind: part[i]!.kind, x1: ox + ux * t0, y1: oy + uy * t0, x2: ox + ux * t1, y2: oy + uy * t1, w: w1 - w0, z0, z1 });
      });
    }
    return { cols, segs };
  }
