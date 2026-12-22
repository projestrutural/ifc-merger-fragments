// Copied from IFC Merger Online (src/lib/revision.ts).
// Recognises a new revision of an already-open IFC: same file name except the last two digits before ".ifc"
// (a copy suffix such as "-2", "_2" or " (1)" after those digits is ignored).

/** Name without its two-digit revision, lower-cased; null when the name does not end in two digits. */
export function revisionKey(name: string): string | null {
  const m = /^(.*?)(\d{2})(?:[-_ ]\d{1,2}| ?\(\d+\))?\.ifc$/i.exec(name.trim());
  return m ? (m[1] ?? "").toLowerCase() : null;
}

/** The two-digit revision number, or null. */
export function revisionNumber(name: string): number | null {
  const m = /(\d{2})(?:[-_ ]\d{1,2}| ?\(\d+\))?\.ifc$/i.exec(name.trim());
  return m ? Number(m[1]) : null;
}

/** An open model that the new file revises (same key, different revision), if any. */
export function findPreviousRevision<T extends { name: string }>(items: T[], name: string): T | undefined {
  const key = revisionKey(name);
  if (!key) return undefined;
  return items.find((i) => revisionKey(i.name) === key && revisionNumber(i.name) !== revisionNumber(name));
}

/** Placement for the new revision so it lands where the old one did when its file origin moved by `s` (IFC axes, m):
 * the rotation centre follows the move and the offset subtracts it. */
export function compensateShift<T extends { dx: number; dy: number; dz?: number; cx?: number; cy?: number }>(p: T, s: [number, number, number]): T {
  const r = (v: number) => Math.round(v * 1e6) / 1e6;
  return { ...p, dx: r(p.dx - s[0]), dy: r(p.dy - s[1]), dz: r((p.dz ?? 0) - s[2]), cx: r((p.cx ?? 0) + s[0]), cy: r((p.cy ?? 0) + s[1]) };
}

/** A sketch point in the model's local three.js frame (x, z, -y) moved by an IFC-axes shift. */
export function shiftLocal(p: [number, number, number], s: [number, number, number]): [number, number, number] {
  return [p[0] + s[0], p[1] + s[2], p[2] - s[1]];
}

const bigrams = (s: string) => { const t = s.toLowerCase().replace(/\.ifc$/i, "").replace(/[^a-z0-9à-ú]+/g, " "); const o: string[] = []; for (let i = 0; i < t.length - 1; i++) o.push(t.slice(i, i + 2)); return o; };
/** Dice similarity of two file names (0–1). */
export function nameSimilarity(a: string, b: string): number {
  const A = bigrams(a), B = bigrams(b);
  if (!A.length || !B.length) return 0;
  const m = new Map<string, number>(); for (const x of A) m.set(x, (m.get(x) ?? 0) + 1);
  let n = 0; for (const x of B) { const c = m.get(x) ?? 0; if (c) { n++; m.set(x, c - 1); } }
  return (2 * n) / (A.length + B.length);
}
/** Most similar pair of names, ordered old → new by revision number (else list order). */
export function suggestPair(names: string[]): [number, number] | null {
  let best: [number, number] | null = null, bs = -1;
  for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
    const s = nameSimilarity(names[i]!, names[j]!) + (revisionKey(names[i]!) && revisionKey(names[i]!) === revisionKey(names[j]!) ? 1 : 0);
    if (s > bs) { bs = s; best = [i, j]; }
  }
  if (!best) return null;
  const [i, j] = best, ri = revisionNumber(names[i]!), rj = revisionNumber(names[j]!);
  return ri !== null && rj !== null && ri > rj ? [j, i] : [i, j];
}
