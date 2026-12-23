// Site-location helpers for the viewer (ports of IFC Merger Online's ViewApi: pickPoint, setMarks, modelBoxXY,
// insertions, scanInput). Project X/Y = scene IFC metres from the shared origin.
import * as THREE from "three";
import type { FragmentsModel } from "@thatopen/fragments";
import type { XY } from "./geo-fit";

export interface GeoHost { scene: THREE.Scene; camera: THREE.PerspectiveCamera; dom: HTMLCanvasElement; models: () => Map<string, FragmentsModel>; origin: () => THREE.Vector3; satY: () => number | null; /** the same plane, known even with the satellite off */ planeY: () => number | null; sat: () => THREE.Group | null; request: () => void; layer: number }

export class GeoTools {
  private marks = new THREE.Group();
  constructor(readonly h: GeoHost) { this.marks.layers.set(h.layer); h.scene.add(this.marks); }

  private ray(ev: { clientX: number; clientY: number }) {
    const r = this.h.dom.getBoundingClientRect(), rc = new THREE.Raycaster();
    rc.setFromCamera(new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1), this.h.camera);
    return rc;
  }
  /** Project X/Y where a click meets the satellite plane. */
  mapPoint(ev: { clientX: number; clientY: number }): XY | null {
    const y = this.h.satY(); if (y === null) return null;
    const p = this.ray(ev).ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -y), new THREE.Vector3());
    if (!p) return null;
    const o = this.h.origin();
    return { x: p.x - o.x, y: -(p.z - o.z) };
  }
  /** Coloured dots (orange on the model, cyan on the map) drawn uncut on top, at the satellite height. */
  setMarks(list: (XY & { color: string; z?: number })[]) {
    for (const c of [...this.marks.children]) { this.marks.remove(c); const m = c as THREE.Mesh; m.geometry.dispose(); (m.material as THREE.Material).dispose(); }
    const o = this.h.origin(), y = this.h.satY() ?? o.y;
    for (const p of list) {
      const ring = new THREE.Mesh(new THREE.SphereGeometry(0.6, 16, 12), new THREE.MeshBasicMaterial({ color: p.color, depthTest: false }));
      ring.position.set(o.x + p.x, p.z !== undefined ? o.y + p.z : y + 0.3, o.z - p.y);
      ring.renderOrder = 10; ring.layers.set(this.h.layer);
      this.marks.add(ring);
    }
    this.h.request();
  }
  /** Plan box (project X/Y, metres) of the visible models. */
  planBox(): { minX: number; minY: number; maxX: number; maxY: number } | null {
    const box = new THREE.Box3();
    for (const [, m] of this.h.models()) if (m.object.visible) { m.object.updateMatrixWorld(true); box.union(m.box.clone()); }
    if (box.isEmpty()) return null;
    const o = this.h.origin();
    return { minX: box.min.x - o.x, maxX: box.max.x - o.x, minY: -(box.max.z - o.z), maxY: -(box.min.z - o.z) };
  }
  /** Element id → project X, Y and base Z (box centre and bottom), for the lat/long written into the merged IFC. */
  async elementPoints(id: string): Promise<[number, number, number, number][]> {
    const m = this.h.models().get(id); if (!m) return [];
    const ids = await m.getItemsIdsWithGeometry(), boxes = await m.getBoxes(ids);
    m.object.updateMatrixWorld(true);
    const o = this.h.origin(), mw = m.object.matrixWorld, c = new THREE.Vector3();
    return ids.map((x, i) => { const b = boxes[i]!.clone().applyMatrix4(mw); b.getCenter(c); return [x, c.x - o.x, -(c.z - o.z), b.min.y - o.y]; });
  }
  /** Plan points (project X/Y, deduplicated on a 0.5 m grid) of the vertices of the given elements. */
  async itemPoints(sel: Record<string, number[]>): Promise<XY[]> {
    const out: XY[] = [], seen = new Set<string>(), v = new THREE.Vector3(), o = this.h.origin();
    for (const [id, ids] of Object.entries(sel)) {
      const m = this.h.models().get(id); if (!m || !m.object.visible || !ids.length) continue;
      m.object.updateMatrixWorld(true);
      const mw = m.object.matrixWorld;
      for (let k = 0; k < ids.length; k += 200) {
        const geos = await m.getItemsGeometry(ids.slice(k, k + 200));
        for (const meshes of geos) for (const md of meshes) {
          if (!md.positions) continue;
          for (let j = 0; j < md.positions.length; j += 3) {
            v.set(md.positions[j]!, md.positions[j + 1]!, md.positions[j + 2]!).applyMatrix4(md.transform).applyMatrix4(mw);
            const key = `${Math.round(v.x * 2)},${Math.round(v.z * 2)}`;
            if (seen.has(key)) continue; seen.add(key); out.push({ x: v.x - o.x, y: -(v.z - o.z) });
          }
        }
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    return out;
  }
}
