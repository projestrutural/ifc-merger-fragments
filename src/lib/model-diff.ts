// Copied from IFC Merger Online (src/lib/model-diff.ts).
// Compares two revisions of the same IFC element by element (view-only; never touches the merge).
import type { ElementMeta } from "./ifc-categories";

/** What the diff worker reads per element besides ElementMeta. */
export interface DiffInfo { id: number; guid: string; tag: string; props: Record<string, string> }
export type DiffStatus = "same" | "changed" | "added" | "removed";
export type DiffAspect = "geometria" | "posição" | "nome" | "tag" | "tipo" | "pavimento" | "propriedades";
export interface DiffRow { status: DiffStatus; oldId?: number; newId?: number; type: string; name: string; storey: string; aspects: DiffAspect[]; props: string[]; /** Sizes (IFC x,y,z, m), volume (m³) and centre move (m) for the Excel. */ oldDims?: number[] | undefined; newDims?: number[] | undefined; oldVolume?: number | undefined; newVolume?: number | undefined; move?: number | undefined }
export interface DiffResult { /** Whole-model move of the new file's coordinates (IFC axes, m), already discounted from positions; null when none. */ shift: [number, number, number] | null; rows: DiffRow[]; /** Property key → elements where it differs (ignored ones included, so they can be switched back). */ propCounts: Record<string, number>; counts: Record<DiffStatus, number> }

/** Tolerances: 1 mm for positions and sizes, 0.5% for sizes and volumes. */
export const POS_TOL = 0.001;
export const REL_TOL = 0.005;
/** Properties that change on every export and say nothing about the element (dates, authorship, ids). */
const AUTO_IGNORED = /(date|data\b|datа|time|hora|author|autor|creat|modif|guid|timestamp|uniqueid|^.*\.id$)/i;
export const isAutoIgnored = (key: string) => AUTO_IGNORED.test(key);

const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(POS_TOL, REL_TOL * Math.max(Math.abs(a), Math.abs(b)));
const hasGeom = (e: ElementMeta) => e.geom !== false && !!e.dims;

type Elem = ElementMeta & { info?: DiffInfo };

function compare(a: Elem, b: Elem, ignored: Set<string>, propCounts: Record<string, number>, sh: [number, number, number]): { aspects: DiffAspect[]; props: string[] } {
  const aspects: DiffAspect[] = [];
  if (hasGeom(a) && hasGeom(b)) {
    const da = a.dims!, db = b.dims!;
    const sizeDiff = da.some((v, i) => !near(v, db[i] ?? 0)) || !near(a.volume ?? 0, b.volume ?? 0);
    if (sizeDiff) aspects.push("geometria");
    const ca = a.center, cb = b.center;
    if (ca && cb && ca.some((v, i) => Math.abs(v + sh[i]! - (cb[i] ?? 0)) > POS_TOL)) aspects.push("posição");
  }
  if ((a.name ?? "") !== (b.name ?? "")) aspects.push("nome");
  if ((a.info?.tag ?? "") !== (b.info?.tag ?? "")) aspects.push("tag");
  if (a.type !== b.type || a.family !== b.family) aspects.push("tipo");
  if (a.storey !== b.storey) aspects.push("pavimento");
  const props: string[] = [];
  const pa = a.info?.props ?? {}, pb = b.info?.props ?? {};
  for (const k of new Set([...Object.keys(pa), ...Object.keys(pb)])) {
    if (isAutoIgnored(k) || pa[k] === pb[k]) continue;
    propCounts[k] = (propCounts[k] ?? 0) + 1;
    if (!ignored.has(k)) props.push(k);
  }
  if (props.length) aspects.push("propriedades");
  return { aspects, props };
}

/** The same centre move shared by at least half of the GUID pairs (1 cm bins, averaged): the file origin moved. */
export function commonShift(pairs: [ElementMeta, ElementMeta][]): [number, number, number] | null {
  const bins = new Map<string, [number, number, number][]>();
  let n = 0;
  for (const [a, b] of pairs) {
    if (!a.center || !b.center) continue;
    n++;
    const d = b.center.map((v, i) => v - a.center![i]!) as [number, number, number];
    const k = d.map((v) => Math.round(v * 100)).join(",");
    bins.set(k, [...(bins.get(k) ?? []), d]);
  }
  let best: [number, number, number][] = [];
  for (const v of bins.values()) if (v.length > best.length) best = v;
  if (!n || best.length * 2 < n) return null;
  const m = [0, 1, 2].map((i) => best.reduce((t, d) => t + d[i]!, 0) / best.length) as [number, number, number];
  return Math.hypot(...m) > POS_TOL ? m : null;
}

const withInfo = (meta: ElementMeta[], info: DiffInfo[]): Elem[] => {
  const by = new Map(info.map((d) => [d.id, d]));
  return meta.map((m) => { const i = by.get(m.id); return i ? { ...m, info: i } : m; });
};

/** Pairs elements by GUID, then leftovers by type + name + family at the nearest centre (≤ 0.5 m). */
export function diffModels(oldMeta: ElementMeta[], oldInfo: DiffInfo[], newMeta: ElementMeta[], newInfo: DiffInfo[], ignored: Set<string> = new Set()): DiffResult {
  const olds = withInfo(oldMeta, oldInfo), news = withInfo(newMeta, newInfo);
  const rows: DiffRow[] = [];
  const propCounts: Record<string, number> = {};
  const byGuid = new Map<string, Elem>();
  for (const o of olds) if (o.info?.guid) byGuid.set(o.info.guid, o);
  const usedOld = new Set<number>();
  const leftNew: Elem[] = [];
  const guidPairs: [Elem, Elem][] = [];
  for (const n of news) { const o = n.info?.guid ? byGuid.get(n.info.guid) : undefined; if (o) guidPairs.push([o, n]); }
  const shift = commonShift(guidPairs);
  const sh = shift ?? [0, 0, 0];
  const pair = (o: Elem, n: Elem) => {
    usedOld.add(o.id);
    const { aspects, props } = compare(o, n, ignored, propCounts, sh);
    rows.push({ status: aspects.length ? "changed" : "same", oldId: o.id, newId: n.id, type: n.type, name: n.name ?? "", storey: n.storey, aspects, props, oldDims: o.dims, newDims: n.dims, oldVolume: o.volume, newVolume: n.volume, move: o.center && n.center ? Math.hypot(...o.center.map((v, j) => (n.center?.[j] ?? 0) - v - sh[j]!)) : undefined });
  };
  for (const n of news) {
    const o = n.info?.guid ? byGuid.get(n.info.guid) : undefined;
    if (o && !usedOld.has(o.id)) pair(o, n); else leftNew.push(n);
  }
  const key = (e: Elem) => `${e.type}|${e.name ?? ""}|${e.family}`;
  const pool = new Map<string, Elem[]>();
  for (const o of olds) if (!usedOld.has(o.id)) { const k = key(o); pool.set(k, [...(pool.get(k) ?? []), o]); }
  for (const n of leftNew) {
    const cand = pool.get(key(n)) ?? [];
    let best = -1, bestD = 0.5;
    cand.forEach((o, i) => {
      const d = o.center && n.center ? Math.hypot(...o.center.map((v, j) => v + sh[j]! - (n.center?.[j] ?? 0))) : o.center || n.center ? Infinity : 0;
      if (d <= bestD) { bestD = d; best = i; }
    });
    const o = best >= 0 ? cand[best] : undefined;
    if (o) { cand.splice(best, 1); pair(o, n); }
    else rows.push({ status: "added", newId: n.id, type: n.type, name: n.name ?? "", storey: n.storey, aspects: [], props: [], newDims: n.dims, newVolume: n.volume });
  }
  for (const o of olds) if (!usedOld.has(o.id)) rows.push({ status: "removed", oldId: o.id, type: o.type, name: o.name ?? "", storey: o.storey, aspects: [], props: [], oldDims: o.dims, oldVolume: o.volume });
  const counts = { same: 0, changed: 0, added: 0, removed: 0 };
  for (const r of rows) counts[r.status]++;
  return { shift, rows, propCounts, counts };
}
