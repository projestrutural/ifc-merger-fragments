// Copied from IFC Merger Online (src/lib/bom.ts).
import type { ElementMeta } from "./ifc-categories";
import { isSteelMaterial, STEEL_DENSITY } from "./steel-profile";

export const GROUPS = {
  pilar: "Pilares", viga: "Vigas", laje: "Lajes", fundacao: "Blocos de fundação", estaca: "Estacas",
  bloco: "Blocos de alvenaria", canaleta: "Canaletas/compensadores", graute: "Grautes", metalica: "Estrutura metálica", outros: "Outros", ignorar: "Ignorar",
} as const;
export type Group = keyof typeof GROUPS;
export const SLABS = { macica: "Maciça", alveolar: "Alveolar", nervurada: "Cubetas/nervurada", premoldada: "Pré-moldada" } as const;
export type Slab = keyof typeof SLABS;
export interface BlockDims { w: number; h: number; l: number } // cm
export interface Assign { group: Group; slab?: Slab; size?: BlockDims; reason?: string }
/** Common block sizes (cm) by width and modulation, for the size picker. */
export const BLOCK_FAMILIES: { label: string; sizes: BlockDims[] }[] = [
  { label: "Largura 14 · módulo 20", sizes: [19, 34, 39, 54].map((l) => ({ w: 14, h: 19, l })) },
  { label: "Largura 14 · módulo 15 (30 cm)", sizes: [14, 29, 44].map((l) => ({ w: 14, h: 19, l })) },
  { label: "Largura 19 · módulo 20", sizes: [19, 34, 39, 54].map((l) => ({ w: 19, h: 19, l })) },
  { label: "Largura 19 · módulo 15 (30 cm)", sizes: [14, 29, 44].map((l) => ({ w: 19, h: 19, l })) },
  { label: "Largura 9", sizes: [19, 39].map((l) => ({ w: 9, h: 19, l })) },
];
export const dimsLabel = (b: BlockDims) => `${b.w}×${b.h}×${b.l} cm`;
/** TQS names P{CC}{LL} / PCN{CC}{LL}: modules in cm including a 1 cm joint (P3515 → 14×19×34). */
export function sizeFromName(name: string | undefined): BlockDims | null {
  const r = /^PC?N?(\d{2})(\d{2})$/i.exec(name ?? "");
  if (!r || /^PC\d{2}$/i.test(name ?? "")) return null;
  return { w: Number(r[2]) - 1, h: 19, l: Number(r[1]) - 1 };
}
export type Assignment = Record<string, Assign>;
export interface BomParams { jointH: number; jointV: number; rates: Partial<Record<Group, number>>; steelDensity?: number } // joints in m, rates kg/m³, density kg/m³
export const DEFAULT_RATES: Partial<Record<Group, number>> = { pilar: 120, viga: 110, laje: 85, fundacao: 70, estaca: 40 };
export const DEFAULT_PARAMS: BomParams = { jointH: 0.01, jointV: 0.01, rates: DEFAULT_RATES, steelDensity: STEEL_DENSITY };

const TQS_BLOCK = /^(PCN?\d{4}(_grt)?|PC\d{2}|P\d{4}|GRT_.+)$/i;
/** Classification key: TQS masonry parts are told apart by name, everything else by IFC type + family. */
export const classKey = (m: Pick<ElementMeta, "type" | "family"> & { name?: string }) =>
  m.name && TQS_BLOCK.test(m.name) ? `${m.type}|${m.name}` : `${m.type}|${m.family}`;

const LINEAR_TYPES = new Set(["IFCMEMBER", "IFCBEAM", "IFCCOLUMN"]);
type Steelish = Pick<ElementMeta, "type" | "shape" | "material">;
/** Steel member: a bar-like element whose swept profile is a steel shape, or whose material is steel. */
export const isSteelMember = (m: Steelish) => LINEAR_TYPES.has(m.type.toUpperCase()) && (!!m.shape || isSteelMaterial(m.material));

export function ruleGroup(m: Pick<ElementMeta, "type" | "family"> & Partial<Steelish> & { name?: string }): Group | null {
  const n = m.name ?? "";
  if (/_grt$/i.test(n) || /^GRT/i.test(n)) return "graute";
  if (/^PCN\d{4}$/i.test(n) || /^PC\d{2}$/i.test(n)) return "canaleta";
  if (/^P\d{4}$/i.test(n)) return "bloco";
  const t = m.type.toUpperCase();
  if (isSteelMember({ ...m, type: t })) return "metalica";
  if (t === "IFCCOLUMN") return "pilar";
  if (t === "IFCBEAM") return "viga";
  if (t === "IFCSLAB") return "laje";
  if (t === "IFCFOOTING") return "fundacao";
  if (t === "IFCPILE") return "estaca";
  if (t === "IFCSPACE" || t === "IFCOPENINGELEMENT" || t === "IFCANNOTATION" || t === "IFCGRID") return "ignorar";
  return null;
}

export function classifyByRules(meta: ElementMeta[]): Assignment {
  const out: Assignment = {};
  for (const m of meta) {
    if (m.geom === false) continue;
    const k = classKey(m);
    if (out[k]) continue;
    const g = ruleGroup(m);
    if (!g) continue;
    const size = g === "bloco" || g === "canaleta" ? sizeFromName(m.name) : null;
    out[k] = g === "laje" ? { group: g, slab: slabFromName(m.family) } : size ? { group: g, size } : { group: g };
  }
  return out;
}
const slabFromName = (s: string): Slab => /alveol/i.test(s) ? "alveolar" : /nervur|cubet|trelic/i.test(s) ? "nervurada" : /pr[eé][- ]?mold/i.test(s) ? "premoldada" : "macica";

/** Block size in cm: width × height × length, from the measured box rounded to the centimetre. */
export function blockSize(dims: [number, number, number] | undefined): { w: number; h: number; l: number } | null {
  if (!dims) return null;
  const [sx, sy, sz] = dims;
  const cm = (v: number) => Math.round(v * 100);
  return { w: cm(Math.min(sx, sy)), h: cm(sz), l: cm(Math.max(sx, sy)) };
}

/** Bedding mortar per block (m³): horizontal joint along the length plus vertical joint along the height, across the block width. */
export const mortarVolume = (b: { w: number; h: number; l: number }, p: Pick<BomParams, "jointH" | "jointV">) =>
  (b.l / 100 * p.jointH + b.h / 100 * p.jointV) * (b.w / 100);

/** Formwork area as built on site: beams sides+bottom, columns and pile caps sides, solid slabs bottom, piles none. */
export function formArea(g: Group, slab: Slab | undefined, side: number, bottom: number): number {
  if (g === "viga") return side + bottom;
  if (g === "pilar" || g === "fundacao") return side;
  if (g === "laje") return (slab ?? "macica") === "macica" ? bottom : 0;
  return 0;
}

export type GroutDir = "horizontal" | "vertical";
export const GROUT_LABEL: Record<GroutDir, string> = { horizontal: "Horizontal (canaletas)", vertical: "Vertical (furos)" };
/** Grout direction: TQS `_grt` = bond-beam (horizontal), `GRT_` = cell (vertical); otherwise taller than long = vertical. */
export function groutDir(name: string | undefined, dims?: [number, number, number]): GroutDir {
  const n = name ?? "";
  if (/_grt$/i.test(n)) return "horizontal";
  if (/^GRT_/i.test(n)) return "vertical";
  return dims && dims[2] > Math.max(dims[0], dims[1]) ? "vertical" : "horizontal";
}

/** `length` (m), `weight` (kg) and `section` (m²) are filled for steel members only; `detail` = shape · material; `est` = weight from mesh volume. */
export interface BomRow { group: Group; storey: string; item: string; count: number; volume: number; form: number; steel: number; mortar: number; length: number; weight: number; section: number; detail?: string; est?: boolean }
const ZERO = { count: 0, volume: 0, form: 0, steel: 0, mortar: 0, length: 0, weight: 0 };
/** Weight per metre of a steel row (kg/m). */
export const linearWeight = (r: Pick<BomRow, "length" | "weight">) => (r.length > 0 ? r.weight / r.length : 0);
/** Length (m), section (m²) and weight (kg) of one steel member: profile section × extrusion length × density;
 * without a readable section, the mesh volume × density over the longest box side (estimate). */
export function steelMember(m: Pick<ElementMeta, "length" | "section" | "volume" | "dims">, density: number): { length: number; section: number; weight: number; est: boolean } {
  const len = m.length ?? Math.max(0, ...(m.dims ?? [0]));
  if (m.section && m.length) return { length: len, section: m.section, weight: m.section * len * density, est: false };
  const vol = Math.abs(m.volume ?? 0);
  return { length: len, section: len > 0 ? vol / len : 0, weight: vol * density, est: true };
}

export function buildBom(meta: ElementMeta[], asg: Assignment, excluded: Set<number>, p: BomParams): BomRow[] {
  const rows = new Map<string, BomRow>();
  for (const m of meta) {
    if (m.geom === false) continue;
    if (excluded.has(m.id)) continue;
    const a = asg[classKey(m)];
    if (!a || a.group === "ignorar") continue;
    const vol = Math.abs(m.volume ?? 0);
    let item = a.group === "laje" ? SLABS[a.slab ?? "macica"] : "";
    let mortar = 0;
    if (a.group === "graute") item = GROUT_LABEL[groutDir(m.name, m.dims)];
    if (a.group === "bloco" || a.group === "canaleta") {
      const b = a.size ?? blockSize(m.dims);
      if (b) { item = `${b.w}×${b.h}×${b.l} cm`; mortar = mortarVolume(b, p); }
    }
    const st = a.group === "metalica" ? steelMember(m, p.steelDensity ?? STEEL_DENSITY) : null;
    if (st) item = `${m.profile || m.name || m.family}${st.est ? " (estimado)" : ""}`;
    const detail = st ? [m.shape, m.material].filter(Boolean).join(" · ") : "";
    const key = `${a.group}|${m.storey}|${item}`;
    const r = rows.get(key) ?? { group: a.group, storey: m.storey, item, ...ZERO, section: st?.section ?? 0, ...(detail ? { detail } : {}), ...(st?.est ? { est: true } : {}) };
    r.count++; r.volume += vol; r.mortar += mortar;
    if (st) { r.length += st.length; r.weight += st.weight; }
    r.form += formArea(a.group, a.slab, m.side ?? 0, m.bottom ?? 0);
    r.steel += vol * (p.rates[a.group] ?? 0);
    rows.set(key, r);
  }
  const order = Object.keys(GROUPS);
  return [...rows.values()].sort((x, y) => order.indexOf(x.group) - order.indexOf(y.group) || x.item.localeCompare(y.item) || x.storey.localeCompare(y.storey));
}

/** Sum of every row (count, volume, formwork, steel, mortar). */
export function totalOf(rows: BomRow[], label = "Total"): BomRow {
  const t: BomRow = { group: rows[0]?.group ?? "pilar", storey: label, item: "", ...ZERO, section: 0 };
  for (const r of rows) { t.count += r.count; t.volume += r.volume; t.form += r.form; t.steel += r.steel; t.mortar += r.mortar; t.length += r.length; t.weight += r.weight; }
  return t;
}

/** Rows grouped per storey (storeys in first-seen order), each with its subtotal. */
export function byStorey(rows: BomRow[]): { storey: string; rows: BomRow[]; total: BomRow }[] {
  const m = new Map<string, BomRow[]>();
  for (const r of rows) { const l = m.get(r.storey) ?? []; l.push(r); m.set(r.storey, l); }
  return [...m].map(([storey, rs]) => ({ storey, rows: rs, total: totalOf(rs, storey) }));
}

/** Same rows merged across storeys. */
export function summarize(rows: BomRow[]): BomRow[] {
  const m = new Map<string, BomRow>();
  for (const r of rows) {
    const k = `${r.group}|${r.item}`;
    const s = m.get(k) ?? { ...r, storey: "Todos", ...ZERO };
    s.count += r.count; s.volume += r.volume; s.form += r.form; s.steel += r.steel; s.mortar += r.mortar; s.length += r.length; s.weight += r.weight;
    m.set(k, s);
  }
  return [...m.values()];
}

export interface ClassItem { key: string; type: string; family: string; name: string; count: number; dims: string; volume: number }
/** Compact per-key description sent to the AI (never the file). */
export function classItems(meta: ElementMeta[], max = 300): ClassItem[] {
  const m = new Map<string, ClassItem>();
  for (const e of meta) {
    if (e.geom === false) continue;
    const k = classKey(e);
    const it = m.get(k);
    if (it) { it.count++; it.volume += Math.abs(e.volume ?? 0); continue; }
    const d = e.dims ? e.dims.map((v) => v.toFixed(2)).join("×") : "";
    m.set(k, { key: k, type: e.type, family: e.family, name: e.name ?? "", count: 1, dims: d, volume: Math.abs(e.volume ?? 0) });
  }
  return [...m.values()].sort((a, b) => b.count - a.count).slice(0, max).map((x) => ({ ...x, volume: Math.round(x.volume * 1000) / 1000 }));
}

export function sanitizeAssign(list: { key: string; group: string; slab?: string; reason?: string }[], keys: Set<string>): Assignment {
  const out: Assignment = {};
  for (const a of list) {
    if (!keys.has(a.key) || !(a.group in GROUPS)) continue;
    const g = a.group as Group;
    out[a.key] = { group: g, ...(g === "laje" && a.slab && a.slab in SLABS ? { slab: a.slab as Slab } : g === "laje" ? { slab: "macica" as Slab } : {}), ...(a.reason ? { reason: a.reason } : {}) };
  }
  return out;
}

const CONCRETE_GROUPS: Group[] = ["pilar", "viga", "laje", "fundacao", "estaca"];
/** The rules above in words, for the Excel "Critérios" sheet; kept beside the calculations so both change together. */
export function bomNotes(o: { model: string; mode: string; rates: Partial<Record<Group, number>>; jointH: number; jointV: number; steelDensity: number }): string[] {
  return [
    `Modelo: ${o.model} · levantamento: ${o.mode}`,
    "Volumes calculados pela geometria do modelo (o arquivo não traz quantidades).",
    "Fôrma: vigas = laterais + fundo; pilares e blocos de fundação = faces laterais; lajes maciças = fundo; estacas e lajes alveolares, nervuradas/cubetas e pré-moldadas = sem fôrma. Área bruta, sem descontar encontros.",
    `Aço (estimado) = volume × taxa sugerida (kg/m³), valores de referência não lidos do modelo — o IFC não traz armadura: ${CONCRETE_GROUPS.map((g) => `${GROUPS[g]} ${o.rates[g] ?? 0}`).join(", ")}.`,
    `Argamassa por bloco = (comprimento × junta horizontal ${o.jointH} cm + altura × junta vertical ${o.jointV} cm) × largura do bloco.`,
    "Graute: nome terminado em _grt = horizontal (canaletas); nome começando por GRT_ = vertical (furos); outros pelo formato da peça (mais alta que comprida = vertical).",
    `Estrutura metálica: perfil = nome da seção no arquivo; peso linear = área da seção do perfil × massa específica do aço (${o.steelDensity} kg/m³); peso = peso linear × comprimento da peça modelada. Dobras de chapa são descontadas pelo raio informado no arquivo.`,
    "Estrutura metálica — itens marcados (estimado): o arquivo não informa a seção; peso = volume desenhado × massa específica, comprimento = maior lado da peça.",
    "Estrutura metálica: chapas de ligação, parafusos, soldas, perdas de corte e acréscimos de emenda não estão no modelo e não são somados.",
    "Elementos desligados na guia Elementos não entram.",
  ];
}
