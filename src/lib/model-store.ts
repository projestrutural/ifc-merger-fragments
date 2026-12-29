// The models of the links, kept in this browser (IndexedDB "ifm-modelos") so that opening a link again does not download them again:
// the browser's own cache drops the big ones. The server is still asked first whether the link is valid; a copy is only used after that.
// Kept as they came (compressed), by content (sha), up to LIMIT; the ones not used for DAYS go away, then the least recently used.
const DB = "ifm-modelos", BODY = "corpo", CARD = "ficha", LIMIT = 600 * 1048576, /** a bigger one weighs too much on the memory of a phone */ ONE = 200 * 1048576, DAYS = 30;
interface Card { size: number; at: number; gz: boolean }
let opening: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  return (opening ??= new Promise<IDBDatabase>((ok, no) => {
    const r = indexedDB.open(DB, 1); r.onupgradeneeded = () => { r.result.createObjectStore(BODY); r.result.createObjectStore(CARD); };
    r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); opening = null; }; r.result.onclose = () => { opening = null; }; ok(r.result); }; r.onerror = () => no(r.error); r.onblocked = () => no(new Error("blocked"));
  }).catch((e) => { opening = null; throw e; }));
}
const done = (t: IDBTransaction) => new Promise<void>((ok, no) => { t.oncomplete = () => ok(); t.onerror = t.onabort = () => no(t.error); });
const got = <T,>(q: IDBRequest<T>) => new Promise<T>((ok, no) => { q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); });

export async function keptModel(sha: string): Promise<{ data: Blob; gz: boolean } | null> {
  try {
    const t = (await db()).transaction([BODY, CARD], "readwrite"), cards = t.objectStore(CARD), end = done(t); const [data, card] = await Promise.all([got<ArrayBuffer | undefined>(t.objectStore(BODY).get(sha)), got<Card | undefined>(cards.get(sha))]);
    if (card) cards.put({ ...card, at: Date.now() }, sha); await end; return data && card ? { data: new Blob([data]), gz: card.gz } : null;
  } catch { return null; } // private mode, or no space: as before
}
export async function dropModel(sha: string) { try { const t = (await db()).transaction([BODY, CARD], "readwrite"); t.objectStore(BODY).delete(sha); t.objectStore(CARD).delete(sha); await done(t); } catch { /* none */ } }
export async function keepModel(sha: string, data: Blob, gz: boolean) {
  try {
    const free = await navigator.storage?.estimate?.().catch(() => null), limit = Math.min(LIMIT, free?.quota ? free.quota * 0.25 : LIMIT); if (data.size > Math.min(limit, ONE)) return;
    const body = await data.arrayBuffer(), t = (await db()).transaction([BODY, CARD], "readwrite"), bodies = t.objectStore(BODY), cards = t.objectStore(CARD), end = done(t);
    const [keys, all] = await Promise.all([got(cards.getAllKeys()), got<Card[]>(cards.getAll())]), old = Date.now() - DAYS * 86_400_000;
    const l = all.map((c, i) => ({ ...c, sha: String(keys[i]) })).filter((c) => c.sha !== sha).sort((a, b) => a.at - b.at); let sum = data.size + l.reduce((s, c) => s + c.size, 0);
    for (const c of l) if (c.at < old || sum > limit) { bodies.delete(c.sha); cards.delete(c.sha); sum -= c.size; }
    bodies.put(body, sha); cards.put({ size: data.size, at: Date.now(), gz } satisfies Card, sha); await end;
  } catch { /* private mode, or no space: it is downloaded again next time */ }
}
