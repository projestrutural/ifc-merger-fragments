// The bridge between IFC Merger and the 3D visit ("Tour virtual"). The SAME file lives in both repositories; change both together.
// The two apps are served from the same address (projestrutural.github.io), so they see the same browser storage:
// the merger leaves the converted models here and opens the visit with ?tour=<id>. Nothing goes through the internet.
// Neither needs the other: without a package the visit opens IFC files by itself, and the merger never reads anything from here.
import type { IfcHints } from "./door-hints";

/** Raised when a package can no longer be read by an older visit. New optional fields do not raise it. */
export const TOUR_VERSION = 1;
export interface TourPlacement { dx: number; dy: number; dz?: number; angle: number; cx?: number; cy?: number }
export interface TourModel {
  name: string; size: number; /** converted by Fragments 3.6 */ frag: Blob; placement: TourPlacement;
  /** what the person switched off in the merger */ filters: { types: string[]; storeys: string[]; families: string[]; ids?: number[]; storeyTypes?: string[] };
  /** how the doors open and where the file says the building is, read from the IFC text */ hints: IfcHints;
}
export interface Tour {
  v: number; id: string; made: number; state: "preparing" | "ready" | "failed"; error?: string;
  title: string; /** address that opens this project in the merger again */ back: string; theme: "light" | "dark"; models: TourModel[];
  /** place set in the merger; it wins over what the files say. `north` = degrees clockwise from the plan's Y axis */ site?: { lat: number; lon: number; north: number; /** point of the merger's plan (m) that sits on the coordinates */ x?: number; y?: number; /** the photorealistic city was fitted by hand in the merger: Z of the models (m) where its ellipsoid height is zero */ zero?: number };
}

function db(): Promise<IDBDatabase> {
  return new Promise((ok, fail) => { const r = indexedDB.open("ifc-tour", 1); r.onupgradeneeded = () => r.result.createObjectStore("tours", { keyPath: "id" }); r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); });
}
async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  return new Promise<T>((ok, fail) => {
    const t = d.transaction("tours", mode), r = fn(t.objectStore("tours")), bad = () => fail(t.error ?? r.error ?? new Error("gravação cancelada"));
    t.oncomplete = () => ok(r.result); t.onabort = bad; t.onerror = bad;
  }).finally(() => d.close());
}
export const putTour = (t: Tour) => tx("readwrite", (s) => s.put(t));
export const getTour = (id: string) => tx<Tour | undefined>("readonly", (s) => s.get(id));
/** Only the package in use is kept: each one holds whole models. */
export async function dropOtherTours(id: string) { for (const k of await tx("readonly", (s) => s.getAllKeys())) if (k !== id) await tx("readwrite", (s) => s.delete(k)); }
