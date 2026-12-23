// How each door opens, read from the IFC text: Fragments does not keep placements, nor the door styles of IFC2x3.
/** `x` = local X axis of the door in the file's plan; it opens towards its local Y (90° counter-clockwise from X). */
export interface DoorHint { op: string; x: [number, number]; /** name of the door type: some programs describe the door there and nowhere else */ type?: string; /** not a door: a plate drawn on the mirror layer */ mirror?: boolean; /** nor this: the mark of the survey point, never part of the building */ mark?: boolean }
export type DoorHints = Record<number, DoorHint>;
/** Where the file says the building is: degrees, and true north clockwise from the project's Y axis. Missing when the file does not tell. */
export interface SiteHint { lat?: number; lon?: number; north?: number }
export interface IfcHints { doors: DoorHints; site: SiteHint }

function args(s: string): string[] {
  const out: string[] = []; let d = 0, q = false, a = 0;
  for (let i = 0; i < s.length; i++) { const c = s[i]; if (c === "'") q = !q; else if (q) continue; else if (c === "(") d++; else if (c === ")") d--; else if (c === "," && !d) { out.push(s.slice(a, i).trim()); a = i + 1; } }
  out.push(s.slice(a).trim()); return out;
}
const ref = (s?: string) => (s?.[0] === "#" ? Number(s.slice(1)) : 0);
const text = (s?: string) => (s?.[0] === "'" ? s.slice(1, -1) : "").replace(/\\X2\\([0-9A-F]+)\\X0\\/gi, (_, h: string) => h.match(/.{4}/g)?.map((c) => String.fromCharCode(parseInt(c, 16))).join("") ?? "").replace(/\\X\\([0-9A-F]{2})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
const word = (s?: string) => (s?.[0] === "." ? s.slice(1, -1) : "");

export async function ifcHints(file: Blob): Promise<IfcHints> {
  const re = /#(\d+)\s*=\s*IFC(DOOR|DOORSTANDARDCASE|DOORSTYLE|DOORTYPE|RELDEFINESBYTYPE|LOCALPLACEMENT|AXIS2PLACEMENT3D|DIRECTION|SITE|GEOMETRICREPRESENTATIONCONTEXT|PLATE|PLATESTANDARDCASE|BUILDINGELEMENTPROXY|PRODUCTDEFINITIONSHAPE|PRESENTATIONLAYERASSIGNMENT|PRESENTATIONLAYERWITHSTYLE)\s*\(((?:'[^']*'|[^;'])*)\)\s*;/gi;
  const doors = new Map<number, { pl: number; op: string }>(), kinds = new Map<number, string>(), names = new Map<number, string>(), typeOf = new Map<number, number>(), rels: [string, number][] = [];
  const place = new Map<number, [number, number]>(), axes = new Map<number, [number, number]>(), dirs = new Map<number, number[]>();
  const plates = new Map<number, number>(), shapes = new Map<number, number[]>(), glass = new Set<number>(), marks = new Set<number>(), proxies = new Map<number, number>(), says = (s: string) => /espelh|mirror/i.test(s) && !/[áa]gua|water|degrau|escada|stair/i.test(s), refs = (s = "") => [...s.matchAll(/#(\d+)/g)].map((x) => Number(x[1])), mirrors = new Set<number>();
  const site: SiteHint = {}; const norths: number[] = [];
  const deg = (s?: string) => { const n = s?.replace(/[()\s]/g, "").split(",").map(Number); return n && n.length >= 3 && n.every(Number.isFinite) ? n[0]! + n[1]! / 60 + (n[2]! + (n[3] ?? 0) / 1e6) / 3600 : undefined; };
  const dec = new TextDecoder("latin1"), STEP = 8 << 20; let tail = "";
  for (let o = 0; o < file.size; o += STEP) {
    const t = tail + dec.decode(await file.slice(o, o + STEP).arrayBuffer()), end = o + STEP >= file.size ? t.length : t.lastIndexOf(";") + 1;
    tail = t.slice(end);
    for (const m of t.slice(0, end).matchAll(re)) {
      const id = Number(m[1]), k = m[2]!.toUpperCase(), s = m[3]!;
      if (k === "DIRECTION") dirs.set(id, s.replace(/[()\s]/g, "").split(",").map(Number));
      else if (k === "AXIS2PLACEMENT3D") { const a = s.split(","); axes.set(id, [ref(a[1]?.trim()), ref(a[2]?.trim())]); }
      else if (k === "LOCALPLACEMENT") { const a = s.split(","); place.set(id, [ref(a[0]?.trim()), ref(a[1]?.trim())]); }
      else if (k === "PRODUCTDEFINITIONSHAPE") shapes.set(id, refs(s.slice(s.lastIndexOf("("))));
      else {
        const a = args(s);
        if (k === "SITE") { const la = deg(a[9]), lo = deg(a[10]); if (la !== undefined && lo !== undefined && (la || lo)) { site.lat = la; site.lon = lo; } }
        else if (k === "GEOMETRICREPRESENTATIONCONTEXT") { if (ref(a[5])) { if (/model/i.test(a[1] ?? "")) norths.unshift(ref(a[5])); else norths.push(ref(a[5])); } }
        else if (k.startsWith("PLATE")) { plates.set(id, ref(a[6])); if (says(text(a[2]))) mirrors.add(id); }
        else if (k === "BUILDINGELEMENTPROXY") proxies.set(id, ref(a[6]));
        else if (k.startsWith("PRESENTATIONLAYER")) { const n = text(a[0]), to = says(n) ? glass : /marco digital|survey point/i.test(n) ? marks : null; if (to) for (const r of refs(a[2])) to.add(r); }
        else if (k === "RELDEFINESBYTYPE") rels.push([a[4] ?? "", ref(a[5])]);
        else if (k === "DOORSTYLE") { kinds.set(id, word(a[8])); names.set(id, text(a[2])); } else if (k === "DOORTYPE") { kinds.set(id, word(a[10])); names.set(id, text(a[2])); }
        else doors.set(id, { pl: ref(a[5]), op: word(a[11]) });
      }
    }
  }
  for (const [list, t] of rels) if (kinds.has(t)) for (const m of list.matchAll(/#(\d+)/g)) typeOf.set(Number(m[1]), t);
  type V = [number, number, number];
  const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], unit = (a: V): V => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const frame = (id: number, depth = 0): [V, V, V] => {
    const p = place.get(id), I: [V, V, V] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    if (!p || depth > 30) return I;
    const up = p[0] ? frame(p[0], depth + 1) : I, a = axes.get(p[1]), z = unit((dirs.get(a?.[0] ?? 0) ?? [0, 0, 1]) as V), x0 = (dirs.get(a?.[1] ?? 0) ?? [1, 0, 0]) as V, y = unit(cross(z, x0)), x = cross(y, z);
    const out = (v: V): V => [0, 1, 2].map((i) => up[0][i]! * v[0] + up[1][i]! * v[1] + up[2][i]! * v[2]) as V;
    return [out(x), out(y), out(z)];
  };
  const res: DoorHints = {};
  for (const [id, d] of doors) { const x = frame(d.pl)[0]; res[id] = { op: (d.op && d.op !== "NOTDEFINED" ? d.op : kinds.get(typeOf.get(id) ?? 0)) ?? "", x: [x[0], x[1]] }; const type = names.get(typeOf.get(id) ?? 0); if (type) res[id]!.type = type; }
  for (const [id, shape] of plates) if (mirrors.has(id) || (glass.size && shapes.get(shape)?.some((r) => glass.has(r)))) res[id] = { op: "", x: [1, 0], mirror: true };
  if (marks.size) for (const [id, shape] of proxies) if (shapes.get(shape)?.some((r) => marks.has(r))) res[id] = { op: "", x: [1, 0], mark: true };
  const n = norths.map((i) => dirs.get(i)).find((v) => v && Math.hypot(v[0]!, v[1]!) > 0.5);
  if (n) site.north = Math.round((Math.atan2(n[0]!, n[1]!) * 180) / Math.PI * 100) / 100;
  return { doors: res, site };
}
