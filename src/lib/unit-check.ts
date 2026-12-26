// A file that declares one length unit and was drawn in another opens a thousand times too small or too large, and seems empty.
// Here that is noticed by the size of what came out, and the file is written again with the right unit: only the declaration
// changes, every coordinate stays as it is. The same file in IFC Merger (src/lib) and in Tour virtual (src/lib/visit).
import type { FragmentsModel } from "@thatopen/fragments";

/** Metres per unit of the file. */
export type Unit = 1 | 0.01 | 0.001;
export const UNIT_NAME: Record<Unit, string> = { 1: "metros", 0.01: "centímetros", 0.001: "milímetros" };
export interface UnitDoubt { /** what the file says */ said: string; to: Unit; /** plan and height as opened, in metres */ now: [number, number, number]; /** and as it would be */ then: [number, number, number] }

const median = (l: number[]) => { const s = l.filter((x) => x > 0 && Number.isFinite(x)).sort((a, b) => a - b); return s.length ? s[s.length >> 1]! : null; };
/** The unit that gives a building of ordinary size, when the one declared gives an impossible one. `tall`: usual height of walls, columns and doors; `size`: of everything (metres). */
export function likelyUnit(said: number, size: [number, number, number], tall: number | null, count: number): Unit | null {
  const far = Math.max(...size); if (!(far > 0) || !Number.isFinite(far)) return null;
  const small = tall !== null ? tall < 0.35 && far < 3 : far < 0.5 && count >= 10, huge = tall !== null ? tall > 60 : size[2] > 1500; if (!small && !huge) return null; // a valve by itself may well measure 30 cm
  let best: Unit | null = null, least = Infinity; for (const u of [1, 0.01, 0.001] as const) {
    const k = u / said, h = tall !== null ? tall * k : null, d = far * k; if (Math.abs(k - 1) < 1e-6 || d < 1.5 || d > 5000 || (h !== null && (h < 1 || h > 15))) continue;
    const off = Math.abs(Math.log(h !== null ? h / 2.7 : d / 20)); if (off < least) { least = off; best = u; }
  }
  return best;
}

interface Found { factor: number; /** the reference to the length unit inside each IfcUnitAssignment, in bytes */ refs: [number, number][]; /** just after DATA; */ data: number; last: number }
const STEP = 8 << 20, PREFIX: Record<string, number> = { KILO: 1e3, DECI: 0.1, CENTI: 0.01, MILLI: 0.001, MICRO: 1e-6 };
/** Reads the declaration in pieces, so that a large file does not go into memory at once. */
async function declared(file: Blob): Promise<Found | null> {
  const dec = new TextDecoder("latin1"), si = new Map<number, number>(), conv = new Map<number, number>(), mwu = new Map<number, [number, number]>(), sets: { at: number; text: string }[] = []; let data = -1, last = 0, tail = "", from = 0; // one byte, one character
  for (let o = 0; o < file.size; o += STEP) {
    const t = tail + dec.decode(await file.slice(o, o + STEP).arrayBuffer()), end = o + STEP >= file.size ? t.length : t.lastIndexOf(";") + 1, body = t.slice(0, end);
    if (data < 0) { const m = /(^|[;\s])DATA\s*(\([^)]*\))?\s*;/.exec(body); if (m) data = from + m.index + m[0].length; }
    for (const m of body.matchAll(/#(\d+)\s*=/g)) { const n = Number(m[1]); if (n > last) last = n; }
    for (const m of body.matchAll(/#(\d+)\s*=\s*IFC(SIUNIT|CONVERSIONBASEDUNIT|MEASUREWITHUNIT|UNITASSIGNMENT)\s*\(([^;]*)\)\s*;/gi)) {
      const id = Number(m[1]), k = m[2]!.toUpperCase(), a = m[3]!;
      if (k === "UNITASSIGNMENT") sets.push({ at: from + m.index + m[0].indexOf(a, m[0].indexOf("(")), text: a });
      else if (k === "MEASUREWITHUNIT") { const q = /\(\s*([-+\d.E]+)\s*\)\s*,\s*#(\d+)/i.exec(a); if (q) mwu.set(id, [Number(q[1]), Number(q[2])]); }
      else if (!/\.LENGTHUNIT\./i.test(a)) continue;
      else if (k === "SIUNIT") { const p = /\.LENGTHUNIT\.\s*,\s*(?:\$|\.(\w+)\.)/i.exec(a)?.[1]; si.set(id, p ? PREFIX[p.toUpperCase()] ?? NaN : 1); }
      else { const q = /#(\d+)\s*$/.exec(a); if (q) conv.set(id, Number(q[1])); }
    }
    tail = t.slice(end); from += end;
  }
  const metres = (id: number) => { const s = si.get(id); if (s !== undefined) return s; const w = mwu.get(conv.get(id) ?? -1); return w ? w[0] * (si.get(w[1]) ?? 1) : null; };
  const refs: Found["refs"] = []; let factor: number | null = null; for (const s of sets) for (const m of s.text.matchAll(/#(\d+)/g)) { const f = metres(Number(m[1])); if (f === null) continue; factor ??= f; refs.push([s.at + m.index, s.at + m.index + m[0].length]); }
  return factor && Number.isFinite(factor) && data > 0 ? { factor, refs, data, last } : null;
}

/** Looks at a model that has just opened. Null when its size makes sense, or when no other unit would explain it. */
export async function unitDoubt(file: Blob, model: FragmentsModel, meta: { id: number; type: string }[]): Promise<UnitDoubt | null> {
  if (!file.size || !meta.length) return null; const ids = meta.map((m) => m.id), boxes = await model.getBoxes(ids), all = await model.getMergedBox(ids), round = (v: number) => Math.abs(v), size: [number, number, number] = [round(all.max.x - all.min.x), round(all.max.z - all.min.z), round(all.max.y - all.min.y)];
  const tall = meta.flatMap((m, i) => (/^IFC(WALL|COLUMN|DOOR)(STANDARDCASE)?$/.test(m.type) && boxes[i] ? [boxes[i]!.max.y - boxes[i]!.min.y] : [])), h = tall.length >= 3 ? median(tall) : null;
  if ([1, 0.01, 0.001, 0.3048, 0.0254].every((said) => likelyUnit(said, size, h, meta.length) === null)) return null; // sizes that make sense: the file is not read again
  const f = await declared(file), to = f && likelyUnit(f.factor, size, h, meta.length); if (!f || !to) return null;
  const said = Object.entries(UNIT_NAME).find(([u]) => Math.abs(Number(u) / f.factor - 1) < 1e-6)?.[1] ?? (Math.abs(f.factor - 0.3048) < 1e-3 ? "pés" : Math.abs(f.factor - 0.0254) < 1e-4 ? "polegadas" : "outra unidade");
  return { said, to, now: size, then: size.map((v) => (v * to) / f.factor) as [number, number, number] };
}
/** The same file with another length unit declared. */
export async function withUnit(file: Blob, to: Unit): Promise<Blob> {
  const f = await declared(file); if (!f) throw new Error("não encontrei a declaração de unidade no arquivo"); const id = f.last + 1, parts: BlobPart[] = [];
  const edits: [number, number, string][] = [[f.data, f.data, `\r\n#${id}=IFCSIUNIT(*,.LENGTHUNIT.,${to === 1 ? "$" : to === 0.01 ? ".CENTI." : ".MILLI."},.METRE.);`], ...f.refs.map(([a, b]): [number, number, string] => [a, b, `#${id}`])]; edits.sort((a, b) => a[0] - b[0]);
  let at = 0; for (const [a, b, t] of edits) { parts.push(file.slice(at, a), t); at = b; } parts.push(file.slice(at)); return new Blob(parts, { type: file.type });
}
const n = (v: number) => (v >= 100 ? Math.round(v).toLocaleString("pt-BR") : v.toLocaleString("pt-BR", { maximumFractionDigits: 1 }));
/** "14 × 21,1 m" or "14 × 21 mm". */
export const sizeText = ([a, b]: readonly [number, number, number]) => { const m = Math.max(a, b), [k, u] = m < 0.1 ? [1000, "mm"] : m < 1 ? [100, "cm"] : m < 5000 ? [1, "m"] : [0.001, "km"]; return `${n(a * (k as number))} × ${n(b * (k as number))} ${u}`; };
