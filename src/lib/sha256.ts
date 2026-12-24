// SHA-256 of a file. crypto.subtle only exists on https and localhost; on the office network the app may open by plain
// http://<address>, so the same hash is also computed here, in slices that leave the page responsive.
const K = new Uint32Array(64);
{ let n = 2, i = 0; const frac = (x: number) => ((x - Math.floor(x)) * 4294967296) >>> 0; while (i < 64) { let p = true; for (let d = 2; d * d <= n; d++) if (n % d === 0) { p = false; break; } if (p) K[i++] = frac(Math.cbrt(n)); n++; } }
const W = new Uint32Array(64);
function block(h: Uint32Array, d: Uint8Array, at: number, end: number) {
  for (let o = at; o + 64 <= end; o += 64) {
    for (let i = 0; i < 16; i++) { const j = o + i * 4; W[i] = (d[j]! << 24) | (d[j + 1]! << 16) | (d[j + 2]! << 8) | d[j + 3]!; }
    for (let i = 16; i < 64; i++) { const x = W[i - 15]!, y = W[i - 2]!; W[i] = (W[i - 16]! + ((x >>> 7 | x << 25) ^ (x >>> 18 | x << 14) ^ (x >>> 3)) + W[i - 7]! + ((y >>> 17 | y << 15) ^ (y >>> 19 | y << 13) ^ (y >>> 10))) | 0; }
    let a = h[0]!, b = h[1]!, c = h[2]!, e = h[4]!, f = h[5]!, g = h[6]!, dd = h[3]!, hh = h[7]!;
    for (let i = 0; i < 64; i++) {
      const t1 = (hh + ((e >>> 6 | e << 26) ^ (e >>> 11 | e << 21) ^ (e >>> 25 | e << 7)) + ((e & f) ^ (~e & g)) + K[i]! + W[i]!) | 0;
      const t2 = (((a >>> 2 | a << 30) ^ (a >>> 13 | a << 19) ^ (a >>> 22 | a << 10)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      hh = g; g = f; f = e; e = (dd + t1) | 0; dd = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h[0] = h[0]! + a; h[1] = h[1]! + b; h[2] = h[2]! + c; h[3] = h[3]! + dd; h[4] = h[4]! + e; h[5] = h[5]! + f; h[6] = h[6]! + g; h[7] = h[7]! + hh;
  }
}
export async function sha256Js(b: Blob): Promise<string> {
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]), STEP = 4 * 1024 * 1024, whole = b.size - (b.size % 64);
  for (let i = 0; i < whole; i += STEP) { const d = new Uint8Array(await b.slice(i, Math.min(whole, i + STEP)).arrayBuffer()); block(h, d, 0, d.length); if (b.size > STEP) await new Promise((ok) => setTimeout(ok, 0)); }
  const rest = new Uint8Array(await b.slice(whole).arrayBuffer()), t = new Uint8Array(rest.length < 56 ? 64 : 128); t.set(rest); t[rest.length] = 0x80;
  const v = new DataView(t.buffer); v.setUint32(t.length - 8, Math.floor((b.size * 8) / 4294967296)); v.setUint32(t.length - 4, (b.size * 8) >>> 0); block(h, t, 0, t.length);
  return [...h].map((x) => x.toString(16).padStart(8, "0")).join("");
}
const cache = new WeakMap<Blob, Promise<string>>();
export function sha256Of(b: Blob): Promise<string> {
  let p = cache.get(b);
  if (!p) { p = crypto.subtle ? b.arrayBuffer().then((a) => crypto.subtle.digest("SHA-256", a)).then((d) => [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join("")) : sha256Js(b); cache.set(b, p); p.catch(() => cache.delete(b)); }
  return p;
}
