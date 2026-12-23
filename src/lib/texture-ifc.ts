// Textures written into the IFC, so another computer (or another person) opens the file with the same look.
// One property set "JBD_Textura" per texture, shared by all its elements:
//   Codigo (identifier), Nome, Origem (biblioteca | arquivo), Biblioteca (key of a built-in texture), RepeticaoM,
//   Escala, RotacaoGraus, Projecao, Aplicativo, Site, Versao and, for an image of the user's, Imagem (a data URL:
//   JPEG/PNG in base64, at most 512 px) — the IFC alone is enough to bring it back.
export const TEX_PSET = "JBD_Textura";
export const TEX_SITE = "https://projestrutural.github.io/ifc-merger-fragments/";
export interface TexIfc { code: string; name: string; ids: number[]; size: number; scale: number; rot: number; lib?: string; image?: string }

const str = (t: string) => `'${t.replace(/\\/g, "\\\\").replace(/'/g, "''").replace(/[^\x20-\x7e]/g, (c) => `\\X2\\${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}\\X0\\`)}'`;
const real = (v: number) => { const t = (Math.round(v * 1e6) / 1e6).toString(); return t.includes(".") || t.includes("e") ? t : `${t}.`; };

/** Adds the property sets; `add` creates an entity and returns its id. Elements missing from the output are skipped. */
export function writeTextures(list: TexIfc[], has: (id: number) => boolean, add: (type: string, args: string) => number, guid: () => string, owner: string): number {
  let n = 0;
  for (const t of list) {
    const els = t.ids.filter(has); if (!els.length) continue;
    const p = (name: string, v: string) => add("IFCPROPERTYSINGLEVALUE", `'${name}',$,${v},$`);
    const props = [
      p("Codigo", `IFCIDENTIFIER(${str(t.code)})`), p("Nome", `IFCLABEL(${str(t.name.slice(0, 250))})`), p("Origem", `IFCLABEL('${t.lib?.startsWith("ph:") ? "poly haven" : t.lib?.startsWith("acg:") ? "ambientcg" : t.lib ? "biblioteca" : "arquivo"}')`),
      ...(t.lib?.startsWith("ph:") ? [p("Fonte", `IFCLABEL(${str(`https://polyhaven.com/a/${t.lib.slice(3)} (CC0)`)})`)] : []),
      ...(t.lib?.startsWith("acg:") ? [p("Fonte", `IFCLABEL(${str(`https://ambientcg.com/view?id=${t.lib.slice(4)} (CC0)`)})`)] : []),
      ...(t.lib ? [p("Biblioteca", `IFCIDENTIFIER(${str(t.lib)})`)] : []),
      p("RepeticaoM", `IFCREAL(${real(t.size)})`), p("Escala", `IFCREAL(${real(t.scale)})`), p("RotacaoGraus", `IFCREAL(${real(t.rot)})`),
      p("Projecao", "IFCLABEL('caixa')"), p("Aplicativo", "IFCLABEL('IFC Merger Fragments')"), p("Site", `IFCLABEL(${str(TEX_SITE)})`), p("Versao", "IFCINTEGER(1)"),
      ...(t.image ? [p("Imagem", `IFCTEXT(${str(t.image)})`)] : []),
    ];
    const ps = add("IFCPROPERTYSET", `'${guid()}',${owner},'${TEX_PSET}',$,(${props.map((x) => `#${x}`).join(",")})`);
    add("IFCRELDEFINESBYPROPERTIES", `'${guid()}',${owner},$,$,(${els.map((x) => `#${x}`).join(",")}),#${ps}`);
    n += els.length;
  }
  return n;
}

const unstr = (s: string) => s.replace(/''/g, "'").replace(/\\X2\\([0-9A-F]+)\\X0\\/gi, (_, h: string) => (h.match(/.{4}/g) ?? []).map((c) => String.fromCharCode(parseInt(c, 16))).join("")).replace(/\\\\/g, "\\");

/** Textures stored in an IFC text (any file written by this app, merged or not). */
export function readTextures(text: string): TexIfc[] {
  if (!text.includes(TEX_PSET)) return [];
  const sets = new Map<number, number[]>();
  for (const m of text.matchAll(/#(\d+)\s*=\s*IFCPROPERTYSET\s*\(\s*'[^']*'\s*,[^,]*,\s*'JBD_Textura'\s*,[^,]*,\s*\(([^)]*)\)\s*\)/gi)) sets.set(Number(m[1]), [...m[2]!.matchAll(/#(\d+)/g)].map((x) => Number(x[1])));
  if (!sets.size) return [];
  const els = new Map<number, number[]>();
  for (const m of text.matchAll(/IFCRELDEFINESBYPROPERTIES\s*\([^;]*?\(([^)]*)\)\s*,\s*#(\d+)\s*\)\s*;/gi)) { const s = Number(m[2]); if (sets.has(s)) els.set(s, [...m[1]!.matchAll(/#(\d+)/g)].map((x) => Number(x[1]))); }
  const want = new Set([...sets.values()].flat()), props = new Map<number, [string, string]>();
  for (const m of text.matchAll(/#(\d+)\s*=\s*IFCPROPERTYSINGLEVALUE\s*\(\s*'([^']*)'\s*,[^,]*,\s*IFC\w+\s*\(\s*('(?:[^']|'')*'|[^)]*)\s*\)/gi)) {
    const id = Number(m[1]); if (!want.has(id)) continue;
    const v = m[3]!; props.set(id, [m[2]!, v.startsWith("'") ? unstr(v.slice(1, -1)) : v]);
  }
  const out: TexIfc[] = [];
  for (const [s, ps] of sets) {
    const o: Record<string, string> = {}; for (const p of ps) { const kv = props.get(p); if (kv) o[kv[0]] = kv[1]; }
    const ids = els.get(s) ?? []; if (!ids.length) continue;
    out.push({ code: o.Codigo ?? `ifc${s}`, name: o.Nome ?? "Textura", ids, size: Number(o.RepeticaoM) || 1, scale: Number(o.Escala) || 1, rot: Number(o.RotacaoGraus) || 0, ...(o.Biblioteca ? { lib: o.Biblioteca } : {}), ...(o.Imagem ? { image: o.Imagem } : {}) });
  }
  return out;
}
