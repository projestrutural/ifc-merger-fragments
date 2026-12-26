// Projects saved in this browser (IndexedDB): the original IFC (for the merge) and its converted .frag (for the view).
export interface StoredModel { /** saved from a share link, without the IFC */ lean?: import("./lean").LeanInfo; size?: number; /** the length unit of the file was looked at by the user (unit-check.ts) */ unitSet?: "kept" | "fixed"; id: string; name: string; ifc: Blob; frag: Blob; placement: Placement; hiddenCats: string[]; color: string; visible: boolean; opacity?: number; filters?: ElementFilters; ghost?: number[]; light?: boolean; skipTypes?: string[]; meta?: import("./ifc-categories").ElementMeta[] }
export interface StoredProject { id: string; title: string; updated: number; created?: number; models: StoredModel[]; theme?: "light" | "dark"; section?: { box: { min: [number, number, number]; max: [number, number, number] }; show: boolean; fill: boolean; hatch: boolean }; sketches?: import("./sketch").Sketch[]; groundLevel?: number | null; reviews?: unknown; geo?: unknown }
import type { Placement } from "./ifc-merge";
import type { ElementFilters } from "./ifc-categories";
import { copyProjectTextures, deleteProjectTextures } from "./texture-store";

const DB = "ifc-merger-fragments", STORE = "projects";
function db(): Promise<IDBDatabase> {
  return new Promise((ok, fail) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: "id" });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });
}
// Resolves only when the transaction commits: a quota error shows up as an abort after the request itself succeeded.
async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  return new Promise((ok, fail) => {
    const t = d.transaction(STORE, mode);
    const r = fn(t.objectStore(STORE));
    t.oncomplete = () => ok(r.result);
    t.onabort = () => fail(t.error ?? r.error ?? new Error("gravação cancelada"));
    t.onerror = () => fail(t.error ?? r.error);
  });
}
/** Asks the browser to keep the saved projects (not cleared under storage pressure) and reports free space. */
export async function storageInfo(): Promise<{ persisted: boolean; usedMB: number; quotaMB: number }> {
  const persisted = (await navigator.storage?.persist?.().catch(() => false)) ?? false;
  const e = (await navigator.storage?.estimate?.().catch(() => ({}))) ?? {};
  return { persisted, usedMB: Math.round(((e as StorageEstimate).usage ?? 0) / 1e6), quotaMB: Math.round(((e as StorageEstimate).quota ?? 0) / 1e6) };
}
export const saveProject = (p: StoredProject) => tx("readwrite", (s) => s.put(p));
export const loadProject = (id: string) => tx<StoredProject | undefined>("readonly", (s) => s.get(id));
export const listProjects = () => tx<StoredProject[]>("readonly", (s) => s.getAll());
export const deleteProject = async (id: string) => { await tx("readwrite", (s) => s.delete(id)); await deleteProjectTextures(id); };

/** What the Projects window lists: no file contents are read. */
export interface ProjectSummary { id: string; title: string; created: number; updated: number; models: number; bytes: number }
export async function projectSummaries(): Promise<ProjectSummary[]> {
  const all = await listProjects();
  return all.map((p) => ({ id: p.id, title: p.title, created: p.created ?? p.updated, updated: p.updated, models: p.models.length, bytes: p.models.reduce((a, m) => a + m.ifc.size + m.frag.size, 0) }))
    .sort((a, b) => b.updated - a.updated);
}
export async function renameProject(id: string, title: string) {
  const p = await loadProject(id);
  if (p) await saveProject({ ...p, title, updated: Date.now() });
}
export async function duplicateProject(id: string) {
  const p = await loadProject(id);
  if (!p) return;
  const t = Date.now();
  const nid = newProjectId();
  await saveProject({ ...p, id: nid, title: `${p.title} (cópia)`, created: t, updated: t });
  await copyProjectTextures(p.id, nid);
}
export const newProjectId = () => `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
