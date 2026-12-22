// Category, storey and family of every drawn element of a Fragments model (the Elementos list and filters).
import type { FragmentsModel } from "@thatopen/fragments";
import type { ElementMeta } from "./ifc-categories";

export async function elementMetaOf(m: FragmentsModel): Promise<ElementMeta[]> {
  type Row = Record<string, unknown>;
  const val = (r: Row | undefined, k: string) => ((r?.[k] as { value?: unknown } | undefined)?.value as string | number | undefined);
  const ids = await m.getItemsIdsWithGeometry();
  const rel = { attributes: true, relations: false };
  const rows = (await m.getItemsData(ids, { attributesDefault: false, attributes: ["Name", "ObjectType"], relations: { IsTypedBy: rel, ContainedInStructure: rel, Decomposes: rel } } as never)) as Row[];
  const storeyOf = new Map<number, string>(), parentOf = new Map<number, number>();
  for (const r of rows) {
    const lid = val(r, "_localId") as number;
    const c = (r.ContainedInStructure as Row[] | undefined)?.[0];
    if (c) storeyOf.set(lid, String(val(c, "Name") ?? "Sem pavimento"));
    const d = (r.Decomposes as Row[] | undefined)?.[0];
    if (d) parentOf.set(lid, val(d, "_localId") as number);
  }
  // Parts (curtain-wall members, stair flights…) take the storey of their whole, up to three levels.
  for (let level = 0; level < 3; level++) {
    const need = [...new Set([...parentOf].filter(([c, p]) => !storeyOf.has(c) && !storeyOf.has(p)).map(([, p]) => p))];
    if (!need.length) break;
    const ps = (await m.getItemsData(need, { attributesDefault: false, attributes: ["Name"], relations: { ContainedInStructure: rel, Decomposes: rel } } as never)) as Row[];
    for (const r of ps) {
      const lid = val(r, "_localId") as number;
      const c = (r.ContainedInStructure as Row[] | undefined)?.[0];
      if (c) storeyOf.set(lid, String(val(c, "Name") ?? "Sem pavimento"));
      const d = (r.Decomposes as Row[] | undefined)?.[0];
      if (d) parentOf.set(lid, val(d, "_localId") as number);
    }
  }
  const storey = (lid: number): string | undefined => { for (let i = 0, x: number | undefined = lid; i < 5 && x != null; i++, x = parentOf.get(x)) { const s = storeyOf.get(x); if (s) return s; } return undefined; };
  return rows.map((r) => {
    const lid = val(r, "_localId") as number;
    const t = (r.IsTypedBy as Row[] | undefined)?.[0];
    return {
      id: lid, type: String(val(r, "_category") ?? "").toUpperCase(), storey: storey(lid) || "Sem pavimento",
      family: String(val(r, "ObjectType") ?? val(t, "Name") ?? "") || "(sem família)", name: String(val(r, "Name") ?? ""),
    };
  });
}
