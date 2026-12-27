import { degToDms, toUtm } from "./geo-bake";
import { filterEntities } from "./ifc-filter";
// Pure STEP (IFC-SPF) text merger. Runs in the browser; no IFC library needed.

export interface Placement {
  dx: number; // metres
  dy: number; // metres
  dz?: number; // metres, vertical
  angle: number; // degrees, counter-clockwise around Z
  cx?: number; // rotation centre X, metres
  cy?: number; // rotation centre Y, metres
}

/** Origin (metres) of the wrapping placement: centre + offset − R·centre. */
export function placementOrigin(p: Placement): { x: number; y: number; z: number } {
  const r = (p.angle * Math.PI) / 180;
  const cx = p.cx ?? 0, cy = p.cy ?? 0;
  const c = Math.cos(r), s = Math.sin(r);
  return { x: cx + p.dx - (cx * c - cy * s), y: cy + p.dy - (cx * s + cy * c), z: p.dz ?? 0 };
}

import { between, convertUnits, unitsOf } from "./ifc-units";
import { writeTextures, type TexIfc } from "./texture-ifc";

export interface MergeInput {
  name: string;
  text: string;
  placement: Placement;
  /** STEP ids of elements left out of the merge (and of the 3D view). */
  excludedIds?: Set<number>;
  /** Element id → [latitude, longitude, height (m)] written as the JBD_Geolocalizacao property set. */
  geoPts?: Map<number, [number, number, number]>;
  /** Custom textures (STEP ids of this file), written as JBD_Textura property sets. */
  textures?: TexIfc[];
}

/** Site location for the output: lat/lng sit on world point (x, y) metres, with true north along +Y. */
export interface GeoRef { lat: number; lng: number; x: number; y: number; /** Terrain elevation (m) of model Z = 0, written as IfcSite RefElevation. */ zeroAt?: number }

export interface MergeResult {
  text: string;
  log: string[];
  entityCount: number;
}

interface Entity {
  id: number;
  type: string;
  args: string; // content inside the outer parentheses
}

interface ParsedFile {
  header: string;
  schema: string;
  entities: Entity[];
}

/** Walks text, calling fn on every char outside 'strings'. Returns rebuilt text. */
function mapOutsideStrings(src: string, fn: (chunk: string) => string): string {
  let out = "";
  let i = 0;
  while (i < src.length) {
    const q = src.indexOf("'", i);
    if (q === -1) {
      out += fn(src.slice(i));
      break;
    }
    out += fn(src.slice(i, q));
    // find string end ('' is an escaped quote)
    let j = q + 1;
    while (j < src.length) {
      if (src[j] === "'") {
        if (src[j + 1] === "'") {
          j += 2;
          continue;
        }
        break;
      }
      j++;
    }
    out += src.slice(q, j + 1);
    i = j + 1;
  }
  return out;
}

export function splitTopArgs(args: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let inStr = false;
  let start = 0;
  for (let i = 0; i < args.length; i++) {
    const c = args[i];
    if (inStr) {
      if (c === "'") {
        if (args[i + 1] === "'") i++;
        else inStr = false;
      }
      continue;
    }
    if (c === "'") inStr = true;
    else if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (c === "," && depth === 0) {
      parts.push(args.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(args.slice(start).trim());
  return parts;
}

/** Splits a section into statements terminated by ';' outside strings. */
function splitStatements(data: string): string[] {
  const out: string[] = [];
  let inStr = false;
  let start = 0;
  for (let i = 0; i < data.length; i++) {
    const c = data[i];
    if (inStr) {
      if (c === "'") {
        if (data[i + 1] === "'") i++;
        else inStr = false;
      }
      continue;
    }
    if (c === "'") inStr = true;
    else if (c === ";") {
      const s = data.slice(start, i).trim();
      if (s) out.push(s);
      start = i + 1;
    }
  }
  return out;
}

function stripComments(text: string): string {
  return mapOutsideStrings(text, (c) => c.replace(/\/\*[\s\S]*?\*\//g, ""));
}

export function parseIfc(text: string): ParsedFile {
  const dataIdx = text.search(/\bDATA\s*;/);
  if (dataIdx === -1) throw new Error("Seção DATA não encontrada — arquivo IFC inválido.");
  const header = text.slice(0, dataIdx).trim();
  const afterData = text.slice(dataIdx).replace(/^DATA\s*;/, "");
  const endIdx = afterData.search(/\bENDSEC\s*;/);
  const data = stripComments(endIdx === -1 ? afterData : afterData.slice(0, endIdx));
  const schemaMatch = /FILE_SCHEMA\s*\(\s*\(\s*'([^']*)'/i.exec(header);
  const entities: Entity[] = [];
  for (const st of splitStatements(data)) {
    const m = /^#(\d+)\s*=\s*([A-Za-z0-9_]+)\s*\(([\s\S]*)\)$/.exec(st);
    if (!m || !m[1] || !m[2]) continue;
    entities.push({ id: Number(m[1]), type: m[2].toUpperCase(), args: m[3] ?? "" });
  }
  return { header, schema: (schemaMatch?.[1] ?? "").toUpperCase(), entities };
}

function remapRefs(args: string, map: (id: number) => number): string {
  return mapOutsideStrings(args, (c) => c.replace(/#(\d+)/g, (_, n: string) => `#${map(Number(n))}`));
}

const PREFIX: Record<string, number> = {
  EXA: 1e18, PETA: 1e15, TERA: 1e12, GIGA: 1e9, MEGA: 1e6, KILO: 1e3, HECTO: 100, DECA: 10,
  DECI: 0.1, CENTI: 0.01, MILLI: 0.001, MICRO: 1e-6, NANO: 1e-9,
};

/** Length unit of the file as metres per model unit. */
export function lengthUnitFactor(file: ParsedFile): number {
  const byId = new Map(file.entities.map((e) => [e.id, e]));
  const factorOf = (e: Entity, depth = 0): number | null => {
    const a = splitTopArgs(e.args);
    if (e.type === "IFCSIUNIT" && a[1] === ".LENGTHUNIT.") {
      const p = (a[2] ?? "$").replace(/\./g, "");
      return p === "$" ? 1 : (PREFIX[p] ?? 1);
    }
    if (e.type === "IFCCONVERSIONBASEDUNIT" && a[1] === ".LENGTHUNIT." && depth < 4) {
      const mwu = byId.get(Number((a[3] ?? "").slice(1)));
      if (!mwu) return null;
      const ma = splitTopArgs(mwu.args);
      const v = /\(([^)]*)\)/.exec(ma[0] ?? "");
      const base = byId.get(Number((ma[1] ?? "").slice(1)));
      const bf = base ? factorOf(base, depth + 1) : 1;
      return v?.[1] ? Number(v[1]) * (bf ?? 1) : null;
    }
    return null;
  };
  for (const ua of file.entities.filter((e) => e.type === "IFCUNITASSIGNMENT")) {
    for (const ref of ua.args.match(/#\d+/g) ?? []) {
      const u = byId.get(Number(ref.slice(1)));
      const f = u ? factorOf(u) : null;
      if (f) return f;
    }
  }
  return 1;
}

const GUID_RE = /^'([0-9A-Za-z_$]{22})'$/;
const GUID_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$";

function newGuid(existing: Set<string>): string {
  for (;;) {
    let g = GUID_CHARS[Math.floor(Math.random() * 4)] ?? "0";
    for (let i = 1; i < 22; i++) g += GUID_CHARS[Math.floor(Math.random() * 64)] ?? "0";
    if (!existing.has(g)) {
      existing.add(g);
      return g;
    }
  }
}

function fmt(n: number): string {
  if (!Number.isFinite(n)) return "0.";
  const s = String(Number(n.toPrecision(15)));
  if (s.includes("e")) {
    const [m = "0", ex = "0"] = s.split("e");
    return `${m.includes(".") ? m : `${m}.`}E${ex}`;
  }
  return s.includes(".") ? s : `${s}.`;
}

/** Wraps every root IfcLocalPlacement in a new one carrying dx, dy (model units) and angle. */
function applyPlacement(entities: Entity[], p: Placement, unitFactor: number, nextId: () => number, log: (m: string) => void, name: string) {
  if (!p.dx && !p.dy && !p.dz && !p.angle) return;
  const rad = (p.angle * Math.PI) / 180;
  const o = placementOrigin(p);
  const r12 = (v: number) => Math.round(v * 1e9) / 1e9;
  const pt = { id: nextId(), type: "IFCCARTESIANPOINT", args: `(${fmt(r12(o.x / unitFactor))},${fmt(r12(o.y / unitFactor))},${fmt(r12(o.z / unitFactor))})` };
  const z = { id: nextId(), type: "IFCDIRECTION", args: "(0.,0.,1.)" };
  const x = { id: nextId(), type: "IFCDIRECTION", args: `(${fmt(Math.round(Math.cos(rad) * 1e12) / 1e12)},${fmt(Math.round(Math.sin(rad) * 1e12) / 1e12)},0.)` };
  const ax = { id: nextId(), type: "IFCAXIS2PLACEMENT3D", args: `#${pt.id},#${z.id},#${x.id}` };
  const lp = { id: nextId(), type: "IFCLOCALPLACEMENT", args: `$,#${ax.id}` };
  let wrapped = 0;
  for (const e of entities) {
    if (e.type !== "IFCLOCALPLACEMENT") continue;
    const a = splitTopArgs(e.args);
    if (a[0] === "$") {
      a[0] = `#${lp.id}`;
      e.args = a.join(",");
      wrapped++;
    }
  }
  const shapes = new Set<number>(); for (const e of entities) if (e.type === "IFCPRODUCTDEFINITIONSHAPE") shapes.add(e.id);
  for (const e of entities) { // drawn straight in the origin of the file, without a placement
    if (!/,\s*\$\s*,\s*#/.test(e.args)) continue; const a = splitTopArgs(e.args); if (a[5] !== "$" || !a[6]?.startsWith("#") || !shapes.has(Number(a[6].slice(1)))) continue; a[5] = `#${lp.id}`; e.args = a.join(","); wrapped++;
  }
  entities.push(pt, z, x, ax, lp);
  log(`   📐 Reposicionado: DX=${p.dx} m, DY=${p.dy} m, DZ=${p.dz ?? 0} m, ângulo=${p.angle}° em torno de (${p.cx ?? 0}, ${p.cy ?? 0}) (${wrapped} posicionamento(s) raiz)`);
  void name;
}

export function mergeIfc(inputs: MergeInput[], geo?: GeoRef): MergeResult {
  const lines: string[] = [];
  const log = (m: string) => lines.push(m);
  if (inputs.length < 1) throw new Error("Adicione pelo menos 1 arquivo IFC.");

  log("🚀 Iniciando processo de merge...");
  const parsed = inputs.map((i) => {
    const file = parseIfc(i.text);
    if (i.excludedIds?.size) {
      const f = filterEntities(file.entities, i.excludedIds, splitTopArgs);
      file.entities = f.entities;
      log(`✂️ ${i.name}: ${f.removedElements} elemento(s) desligado(s) — ${f.removedEntities} entidades a menos`);
    }
    return { input: i, file };
  });
  const first = parsed[0];
  if (!first) throw new Error("Nenhum arquivo.");
  const base = first.file;
  const baseFactor = lengthUnitFactor(base), baseUnits = { ...unitsOf(base.entities, splitTopArgs), L: baseFactor };
  log(`📄 Base: ${first.input.name} — ${base.entities.length} entidades, ${base.schema || "schema ?"}, unidade ${baseFactor} m`);

  const baseProject = base.entities.find((e) => e.type === "IFCPROJECT");
  if (!baseProject) throw new Error(`IfcProject não encontrado em ${first.input.name}.`);

  let maxId = base.entities.reduce((m, e) => Math.max(m, e.id), 0);
  const nextId = () => ++maxId;
  const guids = new Set<string>();
  let enumFixes = 0;
  const fixEnums = (e: Entity) => {
    const fixed = mapOutsideStrings(e.args, (c) => c.replace(/(^|[,(])\s*\.\.\s*(?=[,)]|$)/g, (_, p: string) => { enumFixes++; return `${p}.NOTDEFINED.`; }));
    e.args = fixed;
  };

  const out: Entity[] = base.entities.map((e) => ({ ...e }));
  for (const e of out) {
    fixEnums(e);
    const g = GUID_RE.exec(splitTopArgs(e.args)[0] ?? "");
    if (g?.[1]) guids.add(g[1]);
  }
  log(`   📊 ${guids.size} GUIDs no arquivo base`);
  applyPlacement(out, first.input.placement, baseFactor, nextId, log, first.input.name);
  const offsets: number[] = [0];

  for (const { input, file } of parsed.slice(1)) {
    log(`\n📄 Processando ${input.name} — ${file.entities.length} entidades`);
    if (file.schema && base.schema && file.schema !== base.schema) {
      log(`   ⚠️ Schema diferente (${file.schema} ≠ ${base.schema}); o resultado usa ${base.schema}.`);
    }
    const srcProject = file.entities.find((e) => e.type === "IFCPROJECT");
    const srcUnitAssign = srcProject ? Number((splitTopArgs(srcProject.args)[8] ?? "").slice(1)) : NaN;
    const offset = maxId;
    offsets.push(offset);
    const map = (id: number) => (srcProject && id === srcProject.id ? baseProject.id : id + offset);

    const srcFactor = lengthUnitFactor(file);
    const units = between({ ...unitsOf(file.entities, splitTopArgs), L: srcFactor }, baseUnits);

    const srcContexts = srcProject ? (splitTopArgs(srcProject.args)[7] ?? "").match(/#\d+/g) ?? [] : [];
    const baseOut = out.find((e) => e.id === baseProject.id);
    if (baseOut && srcContexts.length) {
      const a = splitTopArgs(baseOut.args);
      const refs = (a[7] ?? "").match(/#\d+/g) ?? [];
      const extra = srcContexts.map((r) => `#${map(Number(r.slice(1)))}`);
      a[7] = `(${[...refs, ...extra].join(",")})`;
      baseOut.args = a.join(",");
    }
    const added: Entity[] = [];
    let conflicts = 0;
    for (const src of file.entities) {
      if (src.type === "IFCPROJECT" || src.id === srcUnitAssign) continue;
      const e: Entity = { id: src.id + offset, type: src.type, args: remapRefs(src.args, map) };
      fixEnums(e);
      const a = splitTopArgs(e.args);
      const g = GUID_RE.exec(a[0] ?? "");
      if (g?.[1]) {
        if (guids.has(g[1])) {
          a[0] = `'${newGuid(guids)}'`;
          e.args = a.join(",");
          conflicts++;
        } else guids.add(g[1]);
      }
      added.push(e);
      if (e.id > maxId) maxId = e.id;
    }
    maxId = Math.max(maxId, offset + file.entities.reduce((m, e) => Math.max(m, e.id), 0));
    log(conflicts ? `   🔧 ${conflicts} GUID(s) duplicado(s) renomeado(s)` : "   ✅ Nenhum conflito de GUID");
    if (Object.keys(units).length) {
      const n = convertUnits(added, units, file.schema, splitTopArgs, mapOutsideStrings, fmt), say = { L: "comprimento", A: "área", V: "volume", P: "ângulo", M: "massa" };
      log(`   📏 Unidades convertidas para as da base (${Object.entries(units).map(([k, v]) => `${say[k as keyof typeof say]} × ${Number(v!.toPrecision(6))}`).join(", ")}) em ${n} entidades`);
    } else log("   ✅ Unidades iguais às do arquivo base");
    applyPlacement(added, input.placement, baseFactor, nextId, log, input.name);
    for (const e of added) out.push(e);
    log(`   ✅ ${added.length} entidades adicionadas`);
  }
  if (geo) addGeoreference(out, parsed.map((p, k) => ({ pts: p.input.geoPts, offset: offsets[k] ?? 0 })), geo, baseFactor, base.schema, nextId, guids, log);
  if (parsed.some((p) => p.input.textures?.length)) {
    const ids = new Set(out.map((e) => e.id)), oh = out.find((e) => e.type === "IFCOWNERHISTORY");
    const add = (type: string, args: string) => { const id = nextId(); out.push({ id, type, args }); return id; };
    let n = 0;
    parsed.forEach((p, k) => { const off = offsets[k] ?? 0; if (p.input.textures?.length) n += writeTextures(p.input.textures.map((t) => ({ ...t, ids: t.ids.map((i) => i + off) })), (i) => ids.has(i), add, () => newGuid(guids), oh ? `#${oh.id}` : "$"); });
    log(`🖼️ Texturas gravadas no IFC (JBD_Textura) em ${n} elemento(s).`);
  }
  if (enumFixes) log(`\n🔍 ${enumFixes} enumeração(ões) vazia(s) corrigida(s)`);

  const header = base.header.replace(/^ISO-10303-21\s*;/, "").trim();
  const body = out.map((e) => `#${e.id}=${e.type}(${e.args});`).join("\n");
  const text = `ISO-10303-21;\n${header}\nDATA;\n${body}\nENDSEC;\nEND-ISO-10303-21;\n`;
  log(`\n🎉 Merge concluído: ${out.length} entidades no total.`);
  return { text, log: lines, entityCount: out.length };
}

const real = (v: number, d = 8) => { const t = v.toFixed(d); return t.includes(".") ? t : `${t}.`; };
/** IfcSite reference lat/lng, IFC4 map conversion (UTM), and per-element lat/lng property sets. */
function addGeoreference(out: Entity[], files: { pts: Map<number, [number, number, number]> | undefined; offset: number }[], geo: GeoRef, factor: number, schema: string, nextId: () => number, guids: Set<string>, log: (m: string) => void) {
  const site = out.find((e) => e.type === "IFCSITE");
  if (site) {
    const a = splitTopArgs(site.args);
    while (a.length < 14) a.push("$");
    a[9] = `(${degToDms(geo.lat).join(",")})`; a[10] = `(${degToDms(geo.lng).join(",")})`; if (geo.zeroAt !== undefined) a[11] = real(geo.zeroAt / factor, 4); else if (a[11] === "$") a[11] = "0.";
    site.args = a.join(",");
  }
  const oh = out.find((e) => e.type === "IFCOWNERHISTORY");
  const ohRef = oh ? `#${oh.id}` : "$";
  if (/^IFC4/i.test(schema)) {
    const ctx = out.find((e) => e.type === "IFCGEOMETRICREPRESENTATIONCONTEXT");
    if (ctx) {
      const u = toUtm(geo.lat, geo.lng);
      const crs = nextId(), conv = nextId();
      out.push({ id: crs, type: "IFCPROJECTEDCRS", args: `'EPSG:${(u.south ? 32700 : 32600) + u.zone}','WGS 84 / UTM zone ${u.zone}${u.south ? "S" : "N"}','WGS84',$,'UTM','${u.zone}${u.south ? "S" : "N"}',$` });
      out.push({ id: conv, type: "IFCMAPCONVERSION", args: `#${ctx.id},#${crs},${real(u.e - geo.x, 4)},${real(u.n - geo.y, 4)},0.,1.,0.,${real(factor, 6)}` });
      log(`🌎 Georreferência IFC4: UTM ${u.zone}${u.south ? "S" : "N"}, E ${u.e.toFixed(2)} m, N ${u.n.toFixed(2)} m`);
    }
  }
  const ids = new Set(out.map((e) => e.id));
  let n = 0;
  for (const f of files) {
    if (!f.pts) continue;
    for (const [id, [lat, lng, z]] of f.pts) {
      const el = id + f.offset;
      if (!ids.has(el)) continue;
      const pa = nextId(), pb = nextId(), pc = nextId(), ps = nextId(), rel = nextId();
      out.push({ id: pa, type: "IFCPROPERTYSINGLEVALUE", args: `'Latitude',$,IFCREAL(${real(lat)}),$` });
      out.push({ id: pb, type: "IFCPROPERTYSINGLEVALUE", args: `'Longitude',$,IFCREAL(${real(lng)}),$` });
      out.push({ id: pc, type: "IFCPROPERTYSINGLEVALUE", args: `'Cota',$,IFCLENGTHMEASURE(${real(z / factor, 4)}),$` });
      out.push({ id: ps, type: "IFCPROPERTYSET", args: `'${newGuid(guids)}',${ohRef},'JBD_Geolocalizacao',$,(#${pa},#${pb},#${pc})` });
      out.push({ id: rel, type: "IFCRELDEFINESBYPROPERTIES", args: `'${newGuid(guids)}',${ohRef},$,$,(#${el}),#${ps}` });
      n++;
    }
  }
  log(`🌎 Latitude e longitude ${site ? "no terreno e " : ""}em ${n} elemento(s).`);
}
