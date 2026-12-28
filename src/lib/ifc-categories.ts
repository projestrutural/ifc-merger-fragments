// Copied from IFC Merger Online (src/lib/ifc-categories.ts): element facts, filters, groups and profiles.
/** Per-element facts the viewer reports, used to decide what is shown and merged. */
export interface ElementMeta { id: number; type: string; storey: string; family: string; name?: string; volume?: number; side?: number; bottom?: number; dims?: [number, number, number]; /** Box centre, IFC axes, model metres. */ center?: [number, number, number]; geom?: boolean; /** Steel members: profile name, shape label, extrusion length (m), section area (m²), material. */ profile?: string; shape?: string; length?: number; section?: number; material?: string }
export interface ElementFilters { types: string[]; storeys: string[]; families: string[]; ids?: number[]; storeyTypes?: string[] } // switched OFF; storeyTypes = `storey|TYPE`
export interface FilterProfile { name: string; onlyTypes?: string[]; offTypes?: string[]; offStoreys?: string[]; offFamilies?: string[]; builtin?: boolean; everything?: boolean }

export const EMPTY_FILTERS: ElementFilters = { types: [], storeys: [], families: [] };
/** Types switched off when a model is added; the user may switch them back on. Spaces too, but they stay in the merge. */
export const DEFAULT_OFF_TYPES = ["IFCSPACE", "IFCFURNITURE", "IFCFURNISHINGELEMENT", "IFCSYSTEMFURNITUREELEMENT", "IFCFLOWTERMINAL", "IFCSANITARYTERMINAL", "IFCBUILDINGELEMENTPROXY"];
/** Hidden in the view only: they always go to the merged IFC. */
export const VIEW_ONLY_TYPES = new Set(["IFCSPACE"]);
export const storeyTypeKey = (m: { storey: string; type: string }) => `${m.storey}|${m.type}`;
export const familyKey = (m: { type: string; family: string }) => `${m.type}|${m.family}`;

const LABELS: Record<string, string> = {
  IFCWALL: "Paredes", IFCWALLSTANDARDCASE: "Paredes", IFCCOLUMN: "Pilares", IFCBEAM: "Vigas", IFCSLAB: "Lajes",
  IFCDOOR: "Portas", IFCWINDOW: "Janelas", IFCFURNISHINGELEMENT: "Mobiliário", IFCFURNITURE: "Mobiliário", IFCSPACE: "Espaços",
  IFCOPENINGELEMENT: "Aberturas", IFCPIPESEGMENT: "Tubulações", IFCPIPEFITTING: "Conexões de tubulação", IFCDUCTSEGMENT: "Dutos",
  IFCDUCTFITTING: "Conexões de duto", IFCSTAIR: "Escadas", IFCSTAIRFLIGHT: "Lances de escada", IFCRAILING: "Guarda-corpos",
  IFCROOF: "Coberturas", IFCCOVERING: "Revestimentos", IFCCURTAINWALL: "Fachadas-cortina", IFCPLATE: "Placas", IFCMEMBER: "Perfis",
  IFCFOOTING: "Fundações", IFCPILE: "Estacas", IFCRAMP: "Rampas", IFCRAMPFLIGHT: "Lances de rampa", IFCBUILDINGELEMENTPROXY: "Elementos genéricos",
  IFCFLOWTERMINAL: "Aparelhos sanitários", IFCSANITARYTERMINAL: "Aparelhos sanitários", IFCLIGHTFIXTURE: "Luminárias", IFCFLOWSEGMENT: "Segmentos de fluxo",
  IFCFLOWFITTING: "Conexões", IFCREINFORCINGBAR: "Armaduras", IFCREINFORCINGMESH: "Telas", IFCDISCRETEACCESSORY: "Acessórios",
  IFCSITE: "Terreno", IFCANNOTATION: "Anotações", IFCGRID: "Eixos", IFCELECTRICAPPLIANCE: "Equipamentos elétricos",
  IFCFURNISHINGELEMENTTYPE: "Mobiliário", IFCSYSTEMFURNITUREELEMENT: "Mobiliário de sistema", IFCTRANSPORTELEMENT: "Elevadores",
};
export const typeLabel = (t: string) => LABELS[t.toUpperCase()] ?? t;

export const BUILTIN_PROFILES: FilterProfile[] = [
  { name: "Ligar tudo", builtin: true, everything: true }, // undoes every filter, also of single hidden elements
  { name: "Só estrutura", builtin: true, onlyTypes: ["IFCCOLUMN", "IFCBEAM", "IFCSLAB", "IFCFOOTING", "IFCPILE", "IFCMEMBER", "IFCREINFORCINGBAR", "IFCREINFORCINGMESH"] },
  { name: "Sem mobiliário", builtin: true, offTypes: ["IFCFURNISHINGELEMENT", "IFCFURNITURE", "IFCSYSTEMFURNITUREELEMENT", "IFCELECTRICAPPLIANCE", "IFCSPACE"] },
];

/** Default filters for a new model: the default-off types it has, keeping proxies when the model has nothing else. */
export function defaultFilters(meta: ElementMeta[]): { filters: ElementFilters; proxiesKept: boolean } {
  const types = new Set(meta.map((m) => m.type));
  let off = DEFAULT_OFF_TYPES.filter((t) => types.has(t));
  const left = meta.filter((m) => !off.includes(m.type)).length;
  const proxiesKept = left === 0 && types.has("IFCBUILDINGELEMENTPROXY");
  if (proxiesKept) off = off.filter((t) => t !== "IFCBUILDINGELEMENTPROXY");
  return { filters: { ...EMPTY_FILTERS, types: off }, proxiesKept };
}

/** Applies a profile by name to a model; names it does not have are ignored. */
export function applyProfile(p: FilterProfile, meta: ElementMeta[]): ElementFilters {
  const types = [...new Set(meta.map((m) => m.type))];
  const storeys = new Set(meta.map((m) => m.storey));
  const fams = new Set(meta.map(familyKey));
  // A model made only of generic elements (steel exports) would vanish whole: its proxies stay, as when it is opened.
  const only = p.onlyTypes && (types.some((t) => p.onlyTypes!.includes(t)) ? p.onlyTypes : [...p.onlyTypes, "IFCBUILDINGELEMENTPROXY"]);
  return {
    types: only ? types.filter((t) => !only.includes(t)) : types.filter((t) => (p.offTypes ?? []).includes(t)),
    storeys: (p.offStoreys ?? []).filter((s) => storeys.has(s)),
    families: (p.offFamilies ?? []).filter((f) => fams.has(f)),
  };
}

/** An element is out when its category, storey or family is switched off. */
export function excludedIds(meta: ElementMeta[], f: ElementFilters): Set<number> {
  const t = new Set(f.types), s = new Set(f.storeys), fa = new Set(f.families);
  const out = new Set<number>();
  const ids = new Set(f.ids ?? []), st = new Set(f.storeyTypes ?? []);
  if (!t.size && !s.size && !fa.size && !ids.size && !st.size) return out;
  for (const m of meta) if (ids.has(m.id) || t.has(m.type) || s.has(m.storey) || fa.has(familyKey(m)) || st.has(storeyTypeKey(m))) out.add(m.id);
  return out;
}

/** What leaves the merged IFC: everything switched off except view-only types (spaces). */
export function mergeExcludedIds(meta: ElementMeta[], f: ElementFilters): Set<number> {
  const out = excludedIds(meta, f);
  for (const m of meta) if (VIEW_ONLY_TYPES.has(m.type) && !(f.ids ?? []).includes(m.id)) out.delete(m.id);
  return out;
}

export interface Group { key: string; label: string; sub: string; count: number; noGeom?: boolean }
export function groupBy(meta: ElementMeta[], mode: "type" | "storey" | "family"): Group[] {
  const map = new Map<string, Group>();
  for (const m of meta) {
    const key = mode === "type" ? m.type : mode === "storey" ? m.storey : familyKey(m);
    const g = map.get(key);
    if (g) { g.count++; if (m.geom !== false) g.noGeom = false; }
    else map.set(key, mode === "type" ? { key, label: typeLabel(m.type), sub: m.type, count: 1 }
      : mode === "storey" ? { key, label: m.storey, sub: "", count: 1 }
      : { key, label: m.family, sub: typeLabel(m.type), count: 1 });
    if (!g) map.get(key)!.noGeom = m.geom === false;
  }
  return [...map.values()].sort((a, b) => (mode === "family" ? a.sub.localeCompare(b.sub) || a.label.localeCompare(b.label) : mode === "storey" ? 0 : a.label.localeCompare(b.label)));
}

/** Bring exactly the elements in `restore` back; everything else that was out stays out. */
export function restoreIds(meta: ElementMeta[], f: ElementFilters, restore: Iterable<number>): ElementFilters {
  const back = new Set(restore);
  const out = excludedIds(meta, f);
  const hit = meta.filter((m) => back.has(m.id));
  const types = f.types.filter((k) => !hit.some((m) => m.type === k));
  const storeys = f.storeys.filter((k) => !hit.some((m) => m.storey === k));
  const families = f.families.filter((k) => !hit.some((m) => familyKey(m) === k));
  const storeyTypes = (f.storeyTypes ?? []).filter((k) => !hit.some((m) => storeyTypeKey(m) === k));
  const still = excludedIds(meta, { types, storeys, families, storeyTypes });
  const ids = meta.filter((m) => out.has(m.id) && !back.has(m.id) && !still.has(m.id)).map((m) => m.id);
  return { ...f, types, storeys, families, storeyTypes, ids };
}

export interface StoreyNode { storey: string; count: number; types: Group[] }
/** Storeys in file order, each with its categories (keys are `storey|TYPE`). */
export function storeyTree(meta: ElementMeta[]): StoreyNode[] {
  const map = new Map<string, Map<string, Group>>();
  for (const m of meta) {
    const t = map.get(m.storey) ?? new Map<string, Group>(); map.set(m.storey, t);
    const key = storeyTypeKey(m), g = t.get(key);
    if (g) { g.count++; if (m.geom !== false) g.noGeom = false; }
    else t.set(key, { key, label: typeLabel(m.type), sub: m.type, count: 1, noGeom: m.geom === false });
  }
  return [...map].map(([storey, t]) => { const types = [...t.values()].sort((a, b) => a.label.localeCompare(b.label)); return { storey, types, count: types.reduce((n, g) => n + g.count, 0) }; });
}

/** Switch a whole storey on (clearing its categories) or off. */
export function setStorey(f: ElementFilters, storey: string, on: boolean): ElementFilters {
  const storeys = f.storeys.filter((s) => s !== storey);
  if (on) return { ...f, storeys, storeyTypes: (f.storeyTypes ?? []).filter((k) => !k.startsWith(`${storey}|`)) };
  return { ...f, storeys: [...storeys, storey] };
}

/** Switch one category inside one storey. */
export function setStoreyType(f: ElementFilters, node: StoreyNode, key: string, on: boolean): ElementFilters {
  let st = new Set(f.storeyTypes ?? []);
  let storeys = f.storeys;
  if (storeys.includes(node.storey)) { // storey was off as a whole: expand to its categories
    storeys = storeys.filter((s) => s !== node.storey);
    node.types.forEach((g) => st.add(g.key));
  }
  if (on) st.delete(key); else st.add(key);
  if (node.types.every((g) => st.has(g.key))) { // all off again: collapse to the storey
    st = new Set([...st].filter((k) => !node.types.some((g) => g.key === k)));
    storeys = [...storeys, node.storey];
  }
  return { ...f, storeys, storeyTypes: [...st] };
}

/** Only these types get volumes/areas computed (bill of materials of structure and masonry). */
export const STRUCTURAL_TYPES = new Set(["IFCCOLUMN", "IFCBEAM", "IFCSLAB", "IFCFOOTING", "IFCPILE", "IFCMEMBER", "IFCWALL", "IFCWALLSTANDARDCASE", "IFCBUILDINGELEMENTPART", "IFCPLATE"]);
/** Files above this size open in light loading: types and storeys first, 3D only of what the user keeps. */
export const LIGHT_MB = 80;
