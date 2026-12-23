// Small shared handles for panels that live far from App (the viewer, mainly), so App.tsx stays small.
import type { Viewer } from "../viewer";

let getV: () => Viewer | null = () => null;
export const setViewerGetter = (f: () => Viewer | null) => { getV = f; };
export const appViewer = () => getV();

type Node = Record<string, unknown>;
const val = (n: unknown, k: string) => { const x = (n as Node | undefined)?.[k] as { value?: unknown } | undefined; return x && typeof x === "object" && "value" in x ? String(x.value) : undefined; };

/** Material names of an element (IfcRelAssociatesMaterial: material, layers, profiles, constituents). */
export async function materialNames(modelId: string, id: number): Promise<string[]> {
  const m = appViewer()?.model(modelId); if (!m) return [];
  try {
    const d = (await m.getItemsData([id], { attributesDefault: false, attributes: ["Name"], relations: { HasAssociations: { attributes: true, relations: true } } } as never)) as Node[];
    const out = new Set<string>();
    const walk = (n: unknown, depth: number) => {
      if (!n || typeof n !== "object" || depth > 8) return;
      if (Array.isArray(n)) { n.forEach((x) => walk(x, depth + 1)); return; }
      const cat = val(n, "_category") ?? "", name = val(n, "Name");
      if (name && /MATERIAL/i.test(cat)) out.add(name);
      for (const [k, v] of Object.entries(n as Node)) if (typeof v === "object" && k !== "Name") walk(v, depth + 1);
    };
    walk((d[0] as Node | undefined)?.HasAssociations, 0);
    return [...out];
  } catch { return []; }
}

/** Searchable text of every element: "Campo: valor" for attributes and property-set values (lower case). */
export async function propertyIndex(modelId: string, ids: number[], onProgress?: (done: number) => void): Promise<Map<number, string>> {
  const m = appViewer()?.model(modelId), out = new Map<number, string>(); if (!m) return out;
  for (let k = 0; k < ids.length; k += 250) {
    const part = ids.slice(k, k + 250);
    let rows: Node[] = [];
    try { rows = (await m.getItemsData(part, { attributesDefault: true, relations: { IsDefinedBy: { attributes: true, relations: true }, DefinesOcurrence: { attributes: false, relations: false } } } as never)) as Node[]; } catch { /* keep going */ }
    rows.forEach((r, i) => {
      const t: string[] = [];
      for (const [key, v] of Object.entries(r)) { const s = val(r, key); if (s !== undefined && typeof v === "object" && !Array.isArray(v)) t.push(`${key.replace(/^_/, "")}: ${s}`); }
      for (const set of (r.IsDefinedBy as Node[] | undefined) ?? []) {
        const sn = val(set, "Name") ?? "";
        for (const p of ((set.HasProperties as Node[] | undefined) ?? (set.Quantities as Node[] | undefined) ?? [])) {
          const v = val(p, "NominalValue") ?? val(p, "LengthValue") ?? val(p, "AreaValue") ?? val(p, "VolumeValue") ?? val(p, "CountValue") ?? val(p, "WeightValue");
          if (v !== undefined) t.push(`${val(p, "Name") ?? ""}: ${v}`, `${sn}.${val(p, "Name") ?? ""}: ${v}`);
        }
      }
      out.set(part[i]!, t.join("\n").toLowerCase());
    });
    onProgress?.(Math.min(ids.length, k + part.length));
    await new Promise((r) => setTimeout(r, 0));
  }
  return out;
}

/** Does an element text match the search? "campo=valor" / "campo:valor" match a field by name and value; anything else is free text. */
export function propMatch(text: string, q: string): boolean {
  const s = q.trim().toLowerCase(); if (!s) return true;
  const m = /^([^=:]+?)\s*[=:]\s*(.+)$/.exec(s);
  if (!m) return text.includes(s);
  const f = m[1]!.trim(), v = m[2]!.trim();
  return text.split("\n").some((l) => { const i = l.indexOf(": "); return i > 0 && l.slice(0, i).includes(f) && l.slice(i + 2).includes(v); });
}
