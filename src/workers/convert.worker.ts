/// <reference lib="webworker" />
// Converts one IFC into Fragments (.frag) off the main thread. The IFC stays on the device.
import { IfcImporter } from "@thatopen/fragments";
import * as WEBIFC from "web-ifc";

/** skipTypes: IFC classes left without 3D (light loading, Recarregar 3D); the terrain (IfcSite) is never drawn. */
export interface ConvertJob { id: string; bytes: Uint8Array; wasmPath: string; skipTypes?: string[] }
export type ConvertReply =
  | { kind: "progress"; id: string; pct: number }
  | { kind: "done"; id: string; frag: Uint8Array; ms: number }
  | { kind: "error"; id: string; message: string };

const scope = self as unknown as DedicatedWorkerGlobalScope;
scope.onmessage = async (ev: MessageEvent<ConvertJob>) => {
  const { id, bytes, wasmPath, skipTypes = [] } = ev.data;
  const t0 = performance.now();
  try {
    const importer = new IfcImporter();
    importer.wasm = { absolute: true, path: wasmPath };
    // IfcSite stays in the file (spatial root, kept in the merge) but its terrain is not drawn, as in IFC Merger Online.
    for (const t of ["IFCSITE", ...skipTypes]) { const code = (WEBIFC as unknown as Record<string, number>)[t.toUpperCase()]; if (typeof code === "number") importer.classes.elements.delete(code); }
    let last = -1;
    const frag = await importer.process({
      bytes,
      progressCallback: (p: number) => {
        const pct = Math.round(p * 100);
        if (pct !== last) { last = pct; scope.postMessage({ kind: "progress", id, pct } satisfies ConvertReply); }
      },
    });
    scope.postMessage({ kind: "done", id, frag, ms: performance.now() - t0 } satisfies ConvertReply, [frag.buffer]);
  } catch (e) {
    scope.postMessage({ kind: "error", id, message: e instanceof Error ? e.message : String(e) } satisfies ConvertReply);
  }
};
