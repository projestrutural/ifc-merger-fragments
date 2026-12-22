/// <reference lib="webworker" />
// Reads element facts (type, storey, family, name, steel profile) with web-ifc, without geometry.
// Translated from IFC Merger Online's load worker ("meta" mode): used by light loading of big files.
import { IFCRELAGGREGATES, IFCRELCONTAINEDINSPATIALSTRUCTURE, IFCRELDEFINESBYTYPE, IFCRELDEFINESBYPROPERTIES, IFCSPACE, IFCANNOTATION, IFCGRID, IfcAPI } from "web-ifc";
import type { DiffInfo } from "../lib/model-diff";
import type { ElementMeta } from "../lib/ifc-categories";
import { steelReader } from "../lib/steel-read";

/** mode "diff": GUID, tag and property values per element, for the revision comparison (as IFC Merger Online). */
export interface MetaJob { id: string; bytes: Uint8Array; wasmPath: string; mode?: "meta" | "diff" }
export type MetaReply = { kind: "done"; id: string; meta: ElementMeta[] } | { kind: "diff"; id: string; info: DiffInfo[] } | { kind: "error"; id: string; message: string };

type Ref = { value: number } | null | undefined;
let apiP: Promise<IfcAPI> | null = null;
const scope = self as unknown as DedicatedWorkerGlobalScope;
scope.onmessage = async (ev: MessageEvent<MetaJob>) => {
  const { id, bytes, wasmPath, mode = "meta" } = ev.data;
  try {
    const api = await (apiP ??= (async () => { const a = new IfcAPI(); a.SetWasmPath(wasmPath, true); await a.Init(undefined, true); return a; })());
    const modelID = api.OpenModel(bytes, { COORDINATE_TO_ORIGIN: false });
    const lineOf = (x: number) => { try { return api.GetLine(modelID, x); } catch { return null; } };
    const ids = (t: number) => { const v = api.GetLineIDsWithType(modelID, t); return Array.from({ length: v.size() }, (_, i) => v.get(i)); };
    if (mode === "diff") {
      const fmt = (v: unknown) => (typeof v === "number" ? String(Math.round(v * 1e6) / 1e6) : String(v ?? ""));
      const psetCache = new Map<number, [string, string][]>();
      const psetProps = (pid: number): [string, string][] => {
        const hit = psetCache.get(pid); if (hit) return hit;
        const ps = lineOf(pid), out: [string, string][] = [];
        const pname = (ps?.Name?.value as string | undefined) ?? "Pset";
        for (const r of ((ps?.HasProperties ?? ps?.Quantities) as Ref[] | undefined) ?? []) {
          const p = r ? lineOf(r.value) : null;
          if (!p?.Name?.value) continue;
          let val: unknown = p.NominalValue?.value;
          if (val === undefined) for (const k of Object.keys(p)) if (k.endsWith("Value") && p[k]?.value !== undefined) { val = p[k].value; break; }
          if (val !== undefined) out.push([`${pname}.${p.Name.value as string}`, fmt(val)]);
        }
        psetCache.set(pid, out); return out;
      };
      const props = new Map<number, Record<string, string>>();
      for (const rid of ids(IFCRELDEFINESBYPROPERTIES)) {
        const rel = lineOf(rid), pid = (rel?.RelatingPropertyDefinition as Ref)?.value;
        if (pid === undefined) continue;
        const list = psetProps(pid); if (!list.length) continue;
        for (const el of (rel?.RelatedObjects as Ref[] | undefined) ?? []) { if (!el) continue; const rec = props.get(el.value) ?? {}; for (const [k, v] of list) rec[k] = v; props.set(el.value, rec); }
      }
      const info: DiffInfo[] = [];
      for (const tc of [...new Set([...api.GetIfcEntityList(modelID).filter((t) => api.IsIfcElement(t)), IFCSPACE, IFCANNOTATION, IFCGRID])]) for (const x of ids(tc)) {
        const l = lineOf(x);
        info.push({ id: x, guid: (l?.GlobalId?.value as string | undefined) ?? "", tag: (l?.Tag?.value as string | undefined) ?? "", props: props.get(x) ?? {} });
      }
      api.CloseModel(modelID);
      scope.postMessage({ kind: "diff", id, info } satisfies MetaReply);
      return;
    }
    const storeyOf = new Map<number, string>();
    for (const rid of ids(IFCRELCONTAINEDINSPATIALSTRUCTURE)) {
      const rel = lineOf(rid);
      const st = rel ? lineOf((rel.RelatingStructure as Ref)?.value ?? -1) : null;
      const nm = st ? (st.Name?.value as string | undefined) || `#${st.expressID}` : "";
      for (const el of (rel?.RelatedElements as Ref[] | undefined) ?? []) if (el) storeyOf.set(el.value, nm);
    }
    for (const rid of ids(IFCRELAGGREGATES)) { // parts inherit the storey of their whole
      const rel = lineOf(rid);
      const parent = storeyOf.get((rel?.RelatingObject as Ref)?.value ?? -1);
      if (parent) for (const el of (rel?.RelatedObjects as Ref[] | undefined) ?? []) if (el && !storeyOf.has(el.value)) storeyOf.set(el.value, parent);
    }
    const typeName = new Map<number, string>(), typeId = new Map<number, number>();
    for (const rid of ids(IFCRELDEFINESBYTYPE)) {
      const rel = lineOf(rid);
      const t = rel ? lineOf((rel.RelatingType as Ref)?.value ?? -1) : null;
      const nm = (t?.Name?.value as string | undefined) ?? "";
      for (const el of (rel?.RelatedObjects as Ref[] | undefined) ?? []) if (el) { if (nm) typeName.set(el.value, nm); if (t) typeId.set(el.value, t.expressID as number); }
    }
    const steel = steelReader(api, modelID, new Map());
    const meta: ElementMeta[] = [];
    const codes = [...new Set([...api.GetIfcEntityList(modelID).filter((t) => api.IsIfcElement(t)), IFCSPACE, IFCANNOTATION, IFCGRID])];
    for (const tc of codes) {
      const type = (api.GetNameFromTypeCode(tc) || "").toUpperCase();
      if (!type) continue;
      for (const x of ids(tc)) {
        const l = lineOf(x);
        meta.push({ id: x, type, storey: storeyOf.get(x) || "Sem pavimento", family: (l?.ObjectType?.value as string | undefined) || typeName.get(x) || "(sem família)", name: (l?.Name?.value as string | undefined) ?? "", ...steel(x, type, typeId.get(x)) });
      }
    }
    api.CloseModel(modelID);
    scope.postMessage({ kind: "done", id, meta } satisfies MetaReply);
  } catch (e) {
    scope.postMessage({ kind: "error", id, message: e instanceof Error ? e.message : String(e) } satisfies MetaReply);
  }
};
