/// <reference lib="webworker" />
// Insertion point of one element: the origin of its ObjectPlacement chain, read straight from the IFC text
// (the .frag keeps geometry, not placements). Metres, original file axes.

export interface PlacementJob { file: Blob; id: number }
export type PlacementReply = { ok: true; point: [number, number, number] } | { ok: false; message: string };

type M = number[]; // 4x4, column-major
const ident = (): M => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const mul = (a: M, b: M): M => { const o = new Array(16).fill(0); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r]! * b[c * 4 + k]!; return o; };

function line(text: string, id: number): string {
  const re = new RegExp(`(^|\\n)\\s*#${id}\\s*=`, "g");
  const m = re.exec(text);
  if (!m) throw new Error(`#${id} não encontrado`);
  const start = m.index + m[0].length;
  return text.slice(start, text.indexOf(";", start));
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

function axis(text: string, id: number): M {
  const a = args(line(text, id));
  const p = nums(line(text, ref(a[0])!));
  const z = ref(a[1]) ? nums(line(text, ref(a[1])!)) : [0, 0, 1];
  let x = ref(a[2]) ? nums(line(text, ref(a[2])!)) : [1, 0, 0];
  const n = (v: number[]) => { const l = Math.hypot(v[0]!, v[1]!, v[2] ?? 0) || 1; return [v[0]! / l, v[1]! / l, (v[2] ?? 0) / l]; };
  const zz = n(z);
  const d = x[0]! * zz[0]! + x[1]! * zz[1]! + (x[2] ?? 0) * zz[2]!;
  x = n([x[0]! - d * zz[0]!, x[1]! - d * zz[1]!, (x[2] ?? 0) - d * zz[2]!]);
  const y = [zz[1]! * x[2]! - zz[2]! * x[1]!, zz[2]! * x[0]! - zz[0]! * x[2]!, zz[0]! * x[1]! - zz[1]! * x[0]!];
  return [x[0]!, x[1]!, x[2]!, 0, y[0]!, y[1]!, y[2]!, 0, zz[0]!, zz[1]!, zz[2]!, 0, p[0] ?? 0, p[1] ?? 0, p[2] ?? 0, 1];
}

function absolute(text: string, id: number, guard = 0): M {
  if (guard > 50) return ident();
  const l = line(text, id);
  if (!/IFCLOCALPLACEMENT/i.test(l)) return ident(); // grid placements are rare: treated as the origin
  const a = args(l);
  const rel = ref(a[0]);
  const local = ref(a[1]) ? axis(text, ref(a[1])!) : ident();
  return rel ? mul(absolute(text, rel, guard + 1), local) : local;
}

function lengthScale(text: string): number {
  const m = /IFCSIUNIT\s*\([^;]*\.LENGTHUNIT\.\s*,\s*(\.[A-Z]+\.|\$)\s*,\s*\.METRE\./i.exec(text);
  const prefix = m?.[1]?.toUpperCase();
  return prefix === ".MILLI." ? 0.001 : prefix === ".CENTI." ? 0.01 : prefix === ".DECI." ? 0.1 : prefix === ".KILO." ? 1000 : 1;
}

self.onmessage = async (ev: MessageEvent<PlacementJob>) => {
  const scope = self as unknown as DedicatedWorkerGlobalScope;
  try {
    const text = new TextDecoder("latin1").decode(await ev.data.file.arrayBuffer());
    const a = args(line(text, ev.data.id));
    const pl = ref(a[5]);
    const m = pl ? absolute(text, pl) : ident();
    const k = lengthScale(text);
    scope.postMessage({ ok: true, point: [m[12]! * k, m[13]! * k, m[14]! * k] } satisfies PlacementReply);
  } catch (e) {
    scope.postMessage({ ok: false, message: e instanceof Error ? e.message : String(e) } satisfies PlacementReply);
  }
};
