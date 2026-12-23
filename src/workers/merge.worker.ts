/// <reference lib="webworker" />
// Runs the STEP merge off the main thread (same merge as IFC Merger Online).
import { mergeIfc, type GeoRef, type Placement } from "../lib/ifc-merge";
import type { TexIfc } from "../lib/texture-ifc";

export interface MergeJob { files: { name: string; bytes: Uint8Array; placement: Placement; excludedIds?: number[]; geoPts?: [number, number, number, number][]; textures?: TexIfc[] }[]; geo?: GeoRef }
export type MergeReply = { ok: true; bytes: Uint8Array; log: string[]; entityCount: number } | { ok: false; message: string };

self.onmessage = (ev: MessageEvent<MergeJob>) => {
  const scope = self as unknown as DedicatedWorkerGlobalScope;
  try {
    const dec = new TextDecoder("latin1");
    const r = mergeIfc(ev.data.files.map((f) => ({ name: f.name, text: dec.decode(f.bytes), placement: f.placement, ...(f.excludedIds?.length ? { excludedIds: new Set(f.excludedIds) } : {}), ...(f.textures?.length ? { textures: f.textures } : {}), ...(f.geoPts?.length ? { geoPts: new Map(f.geoPts.map(([id, la, ln, h]) => [id, [la, ln, h] as [number, number, number]])) } : {}) })), ev.data.geo);
    const bytes = new Uint8Array(r.text.length);
    for (let i = 0; i < r.text.length; i++) bytes[i] = r.text.charCodeAt(i) & 0xff;
    scope.postMessage({ ok: true, bytes, log: r.log, entityCount: r.entityCount } satisfies MergeReply, [bytes.buffer]);
  } catch (e) {
    scope.postMessage({ ok: false, message: e instanceof Error ? e.message : String(e) } satisfies MergeReply);
  }
};
