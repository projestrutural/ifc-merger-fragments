/** Removes chosen elements from a parsed IFC file and everything only they used. */
export interface FilterEntity { id: number; type: string; args: string }

const STRINGS = /'(?:[^']|'')*'/g;
const refsOf = (args: string): number[] => (args.replace(STRINGS, "").match(/#\d+/g) ?? []).map((r) => Number(r.slice(1)));
const singleRef = (arg: string | undefined) => { const m = /^\s*#(\d+)\s*$/.exec(arg ?? ""); return m?.[1] ? Number(m[1]) : null; };

export interface FilterResult<T extends FilterEntity> { entities: T[]; removedElements: number; removedEntities: number }

/**
 * Relations lose references to removed elements (and are dropped when a side ends up empty);
 * then only what is reachable from IfcProject and the remaining root entities is kept.
 * splitArgs must split the top-level arguments of an entity (splitTopArgs in ifc-merge.ts).
 */
export function filterEntities<T extends FilterEntity>(entities: T[], excluded: Set<number>, splitArgs: (args: string) => string[]): FilterResult<T> {
  const byId = new Map(entities.map((e) => [e.id, e]));
  const removed = new Set([...excluded].filter((id) => byId.has(id)));
  const removedElements = removed.size;
  if (!removedElements) return { entities, removedElements: 0, removedEntities: 0 };

  // An opening belongs to the element it voids.
  let changed = true;
  while (changed) {
    changed = false;
    for (const e of entities) {
      if (e.type !== "IFCRELVOIDSELEMENT") continue;
      const a = splitArgs(e.args);
      const host = singleRef(a[4]), opening = singleRef(a[5]);
      if (host !== null && opening !== null && removed.has(host) && !removed.has(opening)) { removed.add(opening); changed = true; }
    }
  }

  const kept = new Map<number, T>();
  for (const e of entities) {
    if (removed.has(e.id)) continue;
    if (!e.type.startsWith("IFCREL")) { kept.set(e.id, e); continue; }
    const a = splitArgs(e.args);
    let drop = false, touched = false;
    for (let i = 4; i < a.length && !drop; i++) {
      const arg = (a[i] ?? "").trim();
      if (arg.startsWith("(")) {
        const refs = refsOf(arg);
        if (!refs.some((r) => removed.has(r))) continue;
        const rest = refs.filter((r) => !removed.has(r));
        if (!rest.length) drop = true;
        else { a[i] = `(${rest.map((r) => `#${r}`).join(",")})`; touched = true; }
      } else {
        const r = singleRef(arg);
        if (r !== null && removed.has(r)) drop = true;
      }
    }
    if (!drop) kept.set(e.id, touched ? { ...e, args: a.join(",") } : e);
  }

  // Roots: nothing pointed at them in the original file. Styles and layers only follow what survives.
  const indegree = new Set<number>();
  for (const e of entities) for (const r of refsOf(e.args)) indegree.add(r);
  const ATTACH = new Set(["IFCSTYLEDITEM", "IFCPRESENTATIONLAYERASSIGNMENT", "IFCPRESENTATIONLAYERWITHSTYLE"]);
  const reach = new Set<number>();
  const stack: number[] = [];
  for (const e of kept.values()) if ((e.type === "IFCPROJECT" || !indegree.has(e.id)) && !ATTACH.has(e.type)) stack.push(e.id);
  const walk = () => {
    while (stack.length) {
      const id = stack.pop()!;
      if (reach.has(id)) continue;
      const e = kept.get(id);
      if (!e) continue;
      reach.add(id);
      for (const r of refsOf(e.args)) if (!reach.has(r)) stack.push(r);
    }
  };
  walk();
  const out: T[] = [];
  const attachments: T[] = [];
  for (const e of kept.values()) {
    if (!ATTACH.has(e.type) || reach.has(e.id)) continue;
    const a = splitArgs(e.args);
    if (e.type === "IFCSTYLEDITEM") {
      const item = singleRef(a[0]);
      if (item === null || reach.has(item)) attachments.push(e);
    } else {
      const items = refsOf(a[2] ?? "").filter((r) => reach.has(r));
      if (items.length) { a[2] = `(${items.map((r) => `#${r}`).join(",")})`; attachments.push({ ...e, args: a.join(",") }); }
    }
  }
  for (const e of attachments) { stack.push(e.id); kept.set(e.id, e); }
  walk();
  for (const e of entities) { const k = kept.get(e.id); if (k && reach.has(e.id)) out.push(k); }
  return { entities: out, removedElements, removedEntities: entities.length - out.length };
}
