// Copied from IFC Merger Online (src/lib/diff-view.ts).
// View rules of the revision comparison: which model shows what, and the before/after table of one element.
import type { DiffInfo, DiffRow, DiffStatus } from "./model-diff";
import { cm, dimsCm, m3, sectionCm2 } from "./units";

export type CompareShow = "old" | "new" | "both";
export type FocusView = "old" | "new" | "overlay";
export const COLORS: Record<Exclude<DiffStatus, "same">, string> = { added: "#22c55e", removed: "#ef4444", changed: "#f59e0b" };
export const rowKey = (r: DiffRow) => `${r.oldId ?? ""}-${r.newId ?? ""}`;

export interface CompareView { hide: Record<string, Set<number>>; gh: Record<string, Set<number>>; col: Record<string, Map<number, string>> }

/** Hidden, see-through and coloured ids per model for the chosen side, equal mode and focused element. */
export function compareView(rows: DiffRow[], oldId: string, newId: string, show: CompareShow, equal: "ghost" | "hide", focus?: { row: DiffRow; view: FocusView }): CompareView {
  const hide = { [oldId]: new Set<number>(), [newId]: new Set<number>() };
  const gh = { [oldId]: new Set<number>(), [newId]: new Set<number>() };
  const col = { [oldId]: new Map<number, string>(), [newId]: new Map<number, string>() };
  const H = (m: string, id: number) => hide[m]!.add(id), G = (m: string, id: number) => gh[m]!.add(id);
  const fk = focus ? rowKey(focus.row) : null;
  for (const r of rows) {
    const { oldId: o, newId: n } = r;
    if (fk && rowKey(r) === fk) {
      const v = focus!.view;
      if (o !== undefined) { col[oldId]!.set(o, COLORS.removed); if (v === "new" && n !== undefined) H(oldId, o); else if (v === "overlay" && n !== undefined) G(oldId, o); }
      if (n !== undefined) { col[newId]!.set(n, r.status === "added" ? COLORS.added : COLORS.changed); if (v === "old" && o !== undefined) H(newId, n); }
      continue;
    }
    // Everything else: the old model shows only in "old"/"both"; equal pairs show once (from the side in view).
    const oldSide = show === "old";
    if (o !== undefined) {
      if (show === "new") H(oldId, o);
      else if (r.status === "same") { if (show === "both") H(oldId, o); else if (equal === "hide") H(oldId, o); else G(oldId, o); }
      else if (r.status === "removed") col[oldId]!.set(o, COLORS.removed);
      else if (show === "both") { col[oldId]!.set(o, COLORS.removed); G(oldId, o); }
      else col[oldId]!.set(o, COLORS.changed);
    }
    if (n !== undefined) {
      if (oldSide) H(newId, n);
      else if (r.status === "same") (equal === "hide" ? H : G)(newId, n);
      else col[newId]!.set(n, r.status === "added" ? COLORS.added : COLORS.changed);
    }
    if (fk) { if (o !== undefined && !hide[oldId]!.has(o)) G(oldId, o); if (n !== undefined && !hide[newId]!.has(n)) G(newId, n); }
  }
  return { hide, gh, col };
}

export interface BeforeAfter { key: string; before: string; after: string; diff: boolean; ignored: boolean }

/** Property table of one element: geometry first, then IFC properties; `all` keeps equal rows. */
export function beforeAfter(r: DiffRow, oldInfo: DiffInfo | undefined, newInfo: DiffInfo | undefined, ignored: string[], all: boolean): BeforeAfter[] {
  const out: BeforeAfter[] = [];
  const add = (key: string, before: string, after: string, ign = false) => {
    const diff = before !== after;
    if (diff || all) out.push({ key, before, after, diff, ignored: ign });
  };
  const has = (side: "old" | "new") => (side === "old" ? r.oldId : r.newId) !== undefined;
  const val = (side: "old" | "new", v: string) => (has(side) ? v : "—");
  add("Nome", val("old", r.name), val("new", r.name));
  add("Tag", val("old", oldInfo?.tag ?? ""), val("new", newInfo?.tag ?? ""));
  add("Dimensões (cm)", val("old", dimsCm(r.oldDims)), val("new", dimsCm(r.newDims)));
  const sec = (d?: number[]) => { const s = sectionCm2(d); return s === null ? "" : `${s}`; };
  add("Seção (cm²)", val("old", sec(r.oldDims)), val("new", sec(r.newDims)));
  const vol = (v?: number) => (v === undefined ? "" : `${m3(v)}`);
  add("Volume (m³)", val("old", vol(r.oldVolume)), val("new", vol(r.newVolume)));
  if (r.move !== undefined && r.move > 0) out.push({ key: "Deslocamento (cm)", before: "", after: `${cm(r.move)}`, diff: true, ignored: false });
  const keys = new Set([...Object.keys(oldInfo?.props ?? {}), ...Object.keys(newInfo?.props ?? {})]);
  for (const k of [...keys].sort()) add(k, val("old", oldInfo?.props[k] ?? ""), val("new", newInfo?.props[k] ?? ""), ignored.includes(k));
  return out;
}
