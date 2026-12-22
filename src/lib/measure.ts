// Volume, side and bottom areas and box size of elements, read from a Fragments model for the bill of materials
// (IFC Merger Online computes the same from its own meshes while loading).
import * as THREE from "three";
import type { FragmentsModel } from "@thatopen/fragments";
import { meshStats } from "./mesh-volume";

export interface Measure { volume: number; side: number; bottom: number; dims: [number, number, number]; /** Box centre, IFC axes, metres of the model's own file. */ center?: [number, number, number] }

/** ids are measured in small batches, yielding between them so the page stays responsive. */
export async function measureItems(m: FragmentsModel, ids: number[], onProgress?: (done: number) => void, off?: THREE.Vector3): Promise<Map<number, Measure>> {
  const out = new Map<number, Measure>();
  if (!ids.length) return out;
  const boxes = await m.getBoxes(ids);
  const v = new THREE.Vector3();
  for (let k = 0; k < ids.length; k += 150) {
    await new Promise((r) => setTimeout(r, 0));
    const part = ids.slice(k, k + 150);
    const geos = await m.getItemsGeometry(part);
    geos.forEach((meshes, i) => {
      const id = part[i]!, b = boxes[k + i];
      let volume = 0, side = 0, bottom = 0;
      for (const md of meshes) {
        if (!md.positions || !md.indices) continue;
        const pos = new Float32Array(md.positions.length);
        for (let j = 0; j < md.positions.length; j += 3) { v.set(md.positions[j]!, md.positions[j + 1]!, md.positions[j + 2]!).applyMatrix4(md.transform); pos[j] = v.x; pos[j + 1] = v.y; pos[j + 2] = v.z; }
        const st = meshStats(pos, md.indices, 1); // three Y is up
        volume += st.volume; side += st.side; bottom += st.bottom;
      }
      const dims: [number, number, number] = b && !b.isEmpty() ? [b.max.x - b.min.x, b.max.z - b.min.z, b.max.y - b.min.y] : [0, 0, 0];
      const center: [number, number, number] | undefined = b && !b.isEmpty() && off ? [(b.min.x + b.max.x) / 2 - off.x, -((b.min.z + b.max.z) / 2 - off.z), (b.min.y + b.max.y) / 2 - off.y] : undefined;
      out.set(id, { volume: Math.abs(volume), side, bottom, dims, ...(center ? { center } : {}) });
    });
    onProgress?.(Math.min(k + 150, ids.length));
  }
  return out;
}
