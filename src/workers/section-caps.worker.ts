// Copied from IFC Merger Online: slices the triangles of the cut items by each plane of the section box.
/// <reference lib="webworker" />
import { capsForPlane, type CapPlane } from "../lib/section-caps";

export interface CapsRequest { id: number; planes: { plane: CapPlane; shells: number[] }[]; shells: Float32Array[] }
export interface CapsReply { id: number; caps: { positions: Float32Array; uvs: Float32Array }[] }

self.onmessage = (e: MessageEvent<CapsRequest>) => {
  const { id, planes, shells } = e.data;
  const caps = planes.map((p) => capsForPlane(p.shells.map((i) => shells[i]!), p.plane));
  (self as unknown as Worker).postMessage({ id, caps } satisfies CapsReply, caps.flatMap((c) => [c.positions.buffer, c.uvs.buffer]));
};
