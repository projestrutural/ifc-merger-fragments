// Pictures taken with different models on the screen: one scene for each set of models, and here they become one file, so that they are still one request.
// The SAME file lives in both repositories (ifc-merger-fragments src/lib/, ifc-visita-3d src/lib/visit/); change both together. Read by imagens/render.py and imagens/trabalhador.py.
// "IFCF", format 2, length of the header, header { titulo, vistas (in the order of the request, only what is read before the calculation), conjuntos }, arrays of all.
interface Head { titulo: string; vistas: Record<string, unknown>[] }
export interface Part { cena: Blob; /** place of each view of this scene in the request; -1 = this one does not go */ vistas: number[]; /** to lay over the pictures, when they were not in the scene yet */ legendas?: (Blob | null)[]; /** the place on Earth stays out */ semLugar?: boolean }
export async function joinScenes(parts: Part[], name?: string): Promise<Blob> {
  const data: BlobPart[] = [], conjuntos: object[] = [], vistas: object[] = []; let base = 0, titulo = name ?? "";
  for (const { cena, vistas: at, legendas, semLugar } of parts) {
    const raw = await new Response(cena.stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer(), n = new DataView(raw).getUint32(8, true), h = JSON.parse(new TextDecoder().decode(new Uint8Array(raw, 12, n))) as Head, own: BlobPart[] = [new Uint8Array(raw, 12 + n)]; let size = raw.byteLength - 12 - n;
    if (legendas) for (const [i, v] of h.vistas.entries()) { delete v["legenda"]; const b = at[i]! >= 0 ? legendas[i] : null; if (!b) continue; const pad = (4 - (b.size % 4)) % 4; v["legenda"] = [size, b.size]; own.push(b, new Uint8Array(pad)); size += b.size + pad; }
    if (semLugar) for (const v of h.vistas) delete v["lugar"];
    const move = (x: unknown) => (Array.isArray(x) ? [Number(x[0]) + base, x[1]] : null), go = at.map((k, i) => ({ k, v: h.vistas[i]! })).filter((x) => x.k >= 0); h.vistas = go.map((x) => x.v);
    for (const { k, v } of go) vistas[k] = { previa: move(v["previa"]), ...(v["legenda"] ? { legenda: move(v["legenda"]) } : {}), lugar: v["lugar"], campo: v["campo"], pavimento: v["pavimento"], quadro: v["quadro"] };
    titulo ||= h.titulo; conjuntos.push({ base, vistas: go.map((x) => x.k), cena: h }); data.push(...own); base += size;
  }
  const j = new TextEncoder().encode(JSON.stringify({ formato: 2, titulo, vistas, conjuntos })), h = new Uint8Array(Math.ceil(j.length / 4) * 4).fill(32); h.set(j);
  return new Response(new Blob([new Uint8Array([73, 70, 67, 70]), new Uint32Array([2, h.length]), h, ...data]).stream().pipeThrough(new CompressionStream("gzip"))).blob();
}
