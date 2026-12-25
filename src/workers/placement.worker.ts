/// <reference lib="webworker" />
// Insertion point of one element: the origin of its ObjectPlacement chain, read straight from the IFC text
// (the .frag keeps geometry, not placements). Metres, original file axes.

export interface PlacementJob { file: Blob; id: number; seq?: number }
export type PlacementReply = ({ ok: true; point: [number, number, number] } | { ok: false; message: string }) & { seq?: number };

type M = number[]; // 4x4, column-major
const ident = (): M => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const mul = (a: M, b: M): M => { const o = new Array(16).fill(0); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r]! * b[c * 4 + k]!; return o; };

// The worker stays alive: the first question about a file indexes where each "#id=" starts (one pass over the bytes),
// and every later click reads only the few lines of the placement chain from the file. The whole IFC is never
// decoded to text again, so a click on a 200 MB model costs milliseconds and little memory.
interface Index { file: Blob; ids: Uint32Array; offs: Float64Array; n: number; scale: number }
const cache: Index[] = [];
const reader = new FileReaderSync();
const dec = new TextDecoder("latin1");

async function buildIndex(file: Blob): Promise<Index> {
  let ids = new Uint32Array(1 << 16), offs = new Float64Array(1 << 16), n = 0, sorted = true;
  let st = 0, num = 0, pos = 0;
  const rd = file.stream().getReader();
  for (;;) {
    const { done, value } = await rd.read();
    if (done || !value) break;
    for (let i = 0; i < value.length; i++) {
      const c = value[i]!;
      if (st === 0) { if (c === 35) { st = 1; num = 0; } else if (c !== 32 && c !== 9 && c !== 13 && c !== 10) st = 3; }
      else if (st === 1) { if (c >= 48 && c <= 57) num = num * 10 + c - 48; else st = c === 61 ? 4 : c === 32 || c === 9 ? 2 : 3; }
      else if (st === 2) { if (c === 61) st = 4; else if (c !== 32 && c !== 9) st = 3; }
      if (st === 4) {
        if (n === ids.length) { const a = new Uint32Array(n * 2); a.set(ids); ids = a; const b = new Float64Array(n * 2); b.set(offs); offs = b; }
        if (n && num < ids[n - 1]!) sorted = false;
        ids[n] = num; offs[n] = pos + i + 1; n++; st = 3;
      }
      if (c === 10) st = 0;
    }
    pos += value.length;
  }
  if (!sorted) { const order = Array.from({ length: n }, (_, k) => k).sort((a, b) => ids[a]! - ids[b]!); const i2 = new Uint32Array(n), o2 = new Float64Array(n); order.forEach((k, j) => { i2[j] = ids[k]!; o2[j] = offs[k]!; }); ids = i2; offs = o2; }
  const head = dec.decode(reader.readAsArrayBuffer(file.slice(0, Math.min(file.size, 32 << 20))));
  return { file, ids, offs, n, scale: lengthScale(head) };
}
async function indexOf(file: Blob): Promise<Index> {
  const hit = cache.find((x) => x.file === file || (x.file.size === file.size && (x.file as File).name === (file as File).name && (x.file as File).lastModified === (file as File).lastModified));
  if (hit) return hit;
  const ix = await buildIndex(file);
  cache.unshift(ix); if (cache.length > 4) cache.pop();
  return ix;
}
let cur: Index;
/** Text of "#id=" up to its ";" (quotes respected). */
function line(id: number): string {
  let lo = 0, hi = cur.n - 1;
  while (lo <= hi) { const m = (lo + hi) >> 1, v = cur.ids[m]!; if (v === id) { lo = m; break; } if (v < id) lo = m + 1; else hi = m - 1; }
  if (cur.ids[lo] !== id) throw new Error(`#${id} não encontrado`);
  const start = cur.offs[lo]!;
  for (let len = 512; ; len *= 4) {
    const t = dec.decode(reader.readAsArrayBuffer(cur.file.slice(start, Math.min(cur.file.size, start + len))));
    let q = false;
    for (let i = 0; i < t.length; i++) { const ch = t[i]; if (ch === "'") q = !q; else if (ch === ";" && !q) return t.slice(0, i); }
    if (start + len >= cur.file.size) return t;
  }
}
/** Top-level arguments of "TYPE(a,b,(c,d),'x')". */
function args(l: string): string[] {
  const s = l.slice(l.indexOf("(") + 1, l.lastIndexOf(")"));
  const out: string[] = []; let depth = 0, q = false, cur = "";
  for (const ch of s) {
    if (ch === "'") q = !q;
    if (!q && ch === "(") depth++;
    if (!q && ch === ")") depth--;
    if (!q && depth === 0 && ch === ",") { out.push(cur.trim()); cur = ""; } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}
const ref = (a: string | undefined) => (a && a.startsWith("#") ? Number(a.slice(1)) : null);
const nums = (l: string) => (l.slice(l.indexOf("(") + 1).match(/-?[\d.]+(?:E[-+]?\d+)?/gi) ?? []).map(Number);

function axis(id: number): M {
  const a = args(line(id));
  const p = nums(line(ref(a[0])!));
  const z = ref(a[1]) ? nums(line(ref(a[1])!)) : [0, 0, 1];
  let x = ref(a[2]) ? nums(line(ref(a[2])!)) : [1, 0, 0];
  const n = (v: number[]) => { const l = Math.hypot(v[0]!, v[1]!, v[2] ?? 0) || 1; return [v[0]! / l, v[1]! / l, (v[2] ?? 0) / l]; };
  const zz = n(z);
  const d = x[0]! * zz[0]! + x[1]! * zz[1]! + (x[2] ?? 0) * zz[2]!;
  x = n([x[0]! - d * zz[0]!, x[1]! - d * zz[1]!, (x[2] ?? 0) - d * zz[2]!]);
  const y = [zz[1]! * x[2]! - zz[2]! * x[1]!, zz[2]! * x[0]! - zz[0]! * x[2]!, zz[0]! * x[1]! - zz[1]! * x[0]!];
  return [x[0]!, x[1]!, x[2]!, 0, y[0]!, y[1]!, y[2]!, 0, zz[0]!, zz[1]!, zz[2]!, 0, p[0] ?? 0, p[1] ?? 0, p[2] ?? 0, 1];
}

function absolute(id: number, guard = 0): M {
  if (guard > 50) return ident();
  const l = line(id);
  if (!/IFCLOCALPLACEMENT/i.test(l)) return ident(); // grid placements are rare: treated as the origin
  const a = args(l);
  const rel = ref(a[0]);
  const local = ref(a[1]) ? axis(ref(a[1])!) : ident();
  return rel ? mul(absolute(rel, guard + 1), local) : local;
}

function lengthScale(text: string): number {
  const m = /IFCSIUNIT\s*\([^;]*\.LENGTHUNIT\.\s*,\s*(\.[A-Z]+\.|\$)\s*,\s*\.METRE\./i.exec(text);
  const prefix = m?.[1]?.toUpperCase();
  return prefix === ".MILLI." ? 0.001 : prefix === ".CENTI." ? 0.01 : prefix === ".DECI." ? 0.1 : prefix === ".KILO." ? 1000 : 1;
}

self.onmessage = async (ev: MessageEvent<PlacementJob>) => {
  const scope = self as unknown as DedicatedWorkerGlobalScope;
  try {
    cur = await indexOf(ev.data.file);
    const a = args(line(ev.data.id));
    const pl = ref(a[5]);
    const m = pl ? absolute(pl) : ident();
    const k = cur.scale;
    scope.postMessage({ ok: true, point: [m[12]! * k, m[13]! * k, m[14]! * k], seq: ev.data.seq } satisfies PlacementReply);
  } catch (e) {
    scope.postMessage({ ok: false, message: e instanceof Error ? e.message : String(e), seq: ev.data.seq } satisfies PlacementReply);
  }
};
