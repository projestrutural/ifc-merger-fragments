// Copied from IFC Merger Online (src/lib/steel-read.ts).
// Reads, per element, the swept profile (name, section area, extrusion length) and material with web-ifc.
// Runs in the load worker; needs no mesh, so it also works in light loading.
import { IFCRELASSOCIATESMATERIAL, IFCUNITASSIGNMENT, IFCCSHAPEPROFILEDEF, IFCUSHAPEPROFILEDEF, IFCISHAPEPROFILEDEF, IFCLSHAPEPROFILEDEF, IFCTSHAPEPROFILEDEF, IFCZSHAPEPROFILEDEF, IFCRECTANGLEHOLLOWPROFILEDEF, IFCCIRCLEHOLLOWPROFILEDEF, type IfcAPI } from "web-ifc";
import type { ElementMeta } from "./ifc-categories";
import { isSteelMaterial, polygonArea, sectionArea, STEEL_SHAPES, type Dims } from "./steel-profile";

type Ref = { value: number } | null | undefined;
type Line = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export type SteelInfo = Pick<ElementMeta, "profile" | "shape" | "length" | "section" | "material">;
const LINEAR = new Set(["IFCMEMBER", "IFCBEAM", "IFCCOLUMN"]);
const PREFIX: Record<string, number> = { MILLI: 1e-3, CENTI: 1e-2, DECI: 1e-1, KILO: 1e3 };
const SHAPE_CODES = [IFCCSHAPEPROFILEDEF, IFCUSHAPEPROFILEDEF, IFCISHAPEPROFILEDEF, IFCLSHAPEPROFILEDEF, IFCTSHAPEPROFILEDEF, IFCZSHAPEPROFILEDEF, IFCRECTANGLEHOLLOWPROFILEDEF, IFCCIRCLEHOLLOWPROFILEDEF];

/** Returns a reader `(id, type, typeId) → profile data`; a no-op when the file has neither steel shapes nor steel materials. */
export function steelReader(api: IfcAPI, modelID: number, fillets: Map<number, number>): (id: number, type: string, typeId?: number) => SteelInfo {
  const lineOf = (id: number): Line | null => { try { return api.GetLine(modelID, id) as Line; } catch { return null; } };
  const ids = (t: number) => { try { const v = api.GetLineIDsWithType(modelID, t); return Array.from({ length: v.size() }, (_, i) => v.get(i)); } catch { return []; } };
  const kindOf = (l: Line | null) => (l ? (api.GetNameFromTypeCode(l["type"] as number) || "").toUpperCase() : "");

  const matName = (l: Line | null, depth = 0): string => {
    if (!l || depth > 4) return "";
    if (kindOf(l) === "IFCMATERIAL") return [l["Name"]?.value, l["Category"]?.value].filter(Boolean).join(" · ");
    for (const k of ["ForProfileSet", "ForLayerSet", "MaterialProfiles", "MaterialLayers", "MaterialConstituents", "Materials", "Material"]) {
      const v = l[k] as Ref | Ref[] | undefined;
      const r = Array.isArray(v) ? v[0] : v;
      if (r && typeof r.value === "number") { const s = matName(lineOf(r.value), depth + 1); if (s) return s; }
    }
    return "";
  };
  const material = new Map<number, string>();
  let anySteel = false;
  for (const rid of ids(IFCRELASSOCIATESMATERIAL)) {
    const rel = lineOf(rid);
    const nm = matName(lineOf((rel?.["RelatingMaterial"] as Ref)?.value ?? -1));
    if (!nm) continue;
    if (isSteelMaterial(nm)) anySteel = true;
    for (const el of (rel?.["RelatedObjects"] as Ref[] | undefined) ?? []) if (el) material.set(el.value, nm);
  }
  if (!anySteel && !SHAPE_CODES.some((c) => ids(c).length > 0)) return () => ({});

  let scale = 1; // file length unit → metres
  for (const uid of ids(IFCUNITASSIGNMENT)) for (const r of (lineOf(uid)?.["Units"] as Ref[] | undefined) ?? []) {
    const u = r ? lineOf(r.value) : null;
    if (u?.["UnitType"]?.value !== "LENGTHUNIT") continue;
    if (u["ConversionFactor"]) {
      const mw = lineOf((u["ConversionFactor"] as Ref)?.value ?? -1);
      const base = lineOf((mw?.["UnitComponent"] as Ref)?.value ?? -1);
      const f = Number(mw?.["ValueComponent"]?.value);
      if (f > 0) scale = f * (PREFIX[String(base?.["Prefix"]?.value ?? "")] ?? 1);
    } else scale = PREFIX[String(u["Prefix"]?.value ?? "")] ?? 1;
  }

  const profiles = new Map<number, { name: string; shape: string; area: number | null; kind: string }>();
  const profileOf = (pid: number) => {
    const hit = profiles.get(pid);
    if (hit) return hit;
    const p = lineOf(pid), kind = kindOf(p);
    const dims: Dims = {};
    if (p) for (const k of Object.keys(p)) { const v = p[k]?.value; if (typeof v === "number") dims[k] = v; }
    const fr = fillets.get(pid); // the view patch blanked it in these bytes
    if (fr !== undefined) dims["InternalFilletRadius"] = fr;
    let area = sectionArea(kind, dims);
    if (area === null && kind === "IFCARBITRARYCLOSEDPROFILEDEF") {
      const curve = lineOf((p?.["OuterCurve"] as Ref)?.value ?? -1);
      const pts: [number, number][] = [];
      const raw = curve?.["Points"] as Ref | Ref[] | undefined;
      if (Array.isArray(raw)) { // IfcPolyline: list of IfcCartesianPoint
        for (const r of raw) {
          const c = (r ? lineOf(r.value) : null)?.["Coordinates"] as { value: number }[] | undefined;
          if (Array.isArray(c) && c.length >= 2) pts.push([c[0]!.value, c[1]!.value]);
        }
      } else if (raw && typeof raw.value === "number") { // IfcIndexedPolyCurve (IFC4): one IfcCartesianPointList2D
        const list = lineOf(raw.value)?.["CoordList"] as { value: number }[][] | undefined;
        if (Array.isArray(list)) for (const c of list) if (Array.isArray(c) && c.length >= 2) pts.push([c[0]!.value, c[1]!.value]);
      }
      if (pts.length >= 3) area = polygonArea(pts) || null;
    }
    const out = { name: String(p?.["ProfileName"]?.value ?? ""), shape: STEEL_SHAPES[kind] ?? "", area, kind };
    profiles.set(pid, out);
    return out;
  };
  /** First extruded solid reachable from a representation item (through mapped items and boolean cuts). */
  const extrusion = (iid: number, depth = 0): { profile: number; depth: number } | null => {
    const l = depth > 6 ? null : lineOf(iid), k = kindOf(l);
    if (!l) return null;
    if (k === "IFCEXTRUDEDAREASOLID") { const pid = (l["SweptArea"] as Ref)?.value, d = Number(l["Depth"]?.value); return pid !== undefined && d > 0 ? { profile: pid, depth: d } : null; }
    if (k === "IFCBOOLEANCLIPPINGRESULT" || k === "IFCBOOLEANRESULT") { const f = (l["FirstOperand"] as Ref)?.value; return f === undefined ? null : extrusion(f, depth + 1); }
    if (k === "IFCMAPPEDITEM") {
      const rep = lineOf((lineOf((l["MappingSource"] as Ref)?.value ?? -1)?.["MappedRepresentation"] as Ref)?.value ?? -1);
      for (const r of (rep?.["Items"] as Ref[] | undefined) ?? []) { const e = r ? extrusion(r.value, depth + 1) : null; if (e) return e; }
    }
    return null;
  };

  return (id, type, typeId) => {
    if (!LINEAR.has(type.toUpperCase())) return {};
    const mat = material.get(id) ?? (typeId !== undefined ? material.get(typeId) : undefined);
    const shape = lineOf((lineOf(id)?.["Representation"] as Ref)?.value ?? -1);
    let best: { profile: number; depth: number } | null = null;
    for (const rr of (shape?.["Representations"] as Ref[] | undefined) ?? []) {
      const rep = rr ? lineOf(rr.value) : null;
      const ident = String(rep?.["RepresentationIdentifier"]?.value ?? "Body");
      if (ident && ident !== "Body") continue;
      for (const r of (rep?.["Items"] as Ref[] | undefined) ?? []) { const e = r ? extrusion(r.value) : null; if (e && (!best || e.depth > best.depth)) best = e; }
    }
    const steelMat = isSteelMaterial(mat);
    if (!best) return steelMat && mat ? { material: mat } : {};
    let p: ReturnType<typeof profileOf>;
    try { p = profileOf(best.profile); } catch { return mat ? { material: mat } : {}; } // an unexpected profile never blocks loading
    if (!p.shape && !steelMat) return {};
    return {
      ...(p.name ? { profile: p.name } : {}), ...(p.shape ? { shape: p.shape } : {}), ...(mat ? { material: mat } : {}),
      length: best.depth * scale, ...(p.area ? { section: p.area * scale * scale } : {}),
    };
  };
}
