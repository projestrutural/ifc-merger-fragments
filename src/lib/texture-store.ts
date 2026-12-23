// Custom textures saved in this browser (IndexedDB "ifm-textures"), one entry per project and IFC file:
// key "<project id>::<file name>|<file size>". Older entries, from before textures belonged to a project, are keyed
// by the file alone and are taken over by the first project that opens that file.
const DB = "ifm-textures", ST = "rules";
function db(): Promise<IDBDatabase> {
  return new Promise((ok, no) => { const r = indexedDB.open(DB, 1); r.onupgradeneeded = () => r.result.createObjectStore(ST); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
}
export const projectKey = (project: string, file: string) => `${project}::${file}`;
export async function loadTex<T>(key: string): Promise<T[] | null> {
  try { const d = await db(); return await new Promise((ok) => { const q = d.transaction(ST).objectStore(ST).get(key); q.onsuccess = () => ok((q.result as T[] | undefined) ?? null); q.onerror = () => ok(null); }); } catch { return null; }
}
export async function saveTex<T>(key: string, rules: T[]) {
  try { const d = await db(); await new Promise<void>((ok) => { const t = d.transaction(ST, "readwrite"); t.objectStore(ST).put(rules, key); t.oncomplete = () => ok(); t.onerror = () => ok(); }); } catch { /* private mode */ }
}
/** Every entry of a project: copied when the project is duplicated, removed when it is deleted. */
async function eachOf(project: string, f: (s: IDBObjectStore, key: string, value: unknown) => void) {
  const d = await db(), p = `${project}::`;
  await new Promise<void>((ok) => {
    const t = d.transaction(ST, "readwrite"), s = t.objectStore(ST), q = s.openCursor(IDBKeyRange.bound(p, `${p}\uffff`));
    q.onsuccess = () => { const c = q.result; if (c) { f(s, String(c.key), c.value); c.continue(); } };
    t.oncomplete = () => ok(); t.onerror = () => ok();
  });
}
export async function copyProjectTextures(from: string, to: string) {
  try { await eachOf(from, (s, k, v) => { s.put(v, `${to}::${k.slice(from.length + 2)}`); }); } catch { /* none */ }
}
export async function deleteProjectTextures(project: string) {
  try { await eachOf(project, (s, k) => { s.delete(k); }); } catch { /* none */ }
}
