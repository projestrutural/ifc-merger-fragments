// Pictures taken with different models on the screen: the tour packs one scene for each set of models, and here they become one file, so that they are
// still one request. Read by imagens/render.py and imagens/trabalhador.py; format of each scene in src/lib/visit/fotos.ts of the ifc-visita-3d repository.
// "IFCF", format 2, length of the header, header { titulo, vistas (in the order of the request, only what is read before the calculation), conjuntos }, arrays of all.
interface Head { titulo: string; vistas: Record<string, unknown>[] }
export async function joinScenes(parts: { cena: Blob; /** place of each view of this scene in the request */ vistas: number[] }[]): Promise<Blob> {
  const data: BlobPart[] = [], conjuntos: object[] = [], vistas: object[] = []; let base = 0, titulo = "";
  for (const { cena, vistas: at } of parts) {
    const raw = await new Response(cena.stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer(), n = new DataView(raw).getUint32(8, true), h = JSON.parse(new TextDecoder().decode(new Uint8Array(raw, 12, n))) as Head;
    const move = (x: unknown) => (Array.isArray(x) ? [Number(x[0]) + base, x[1]] : null);
    h.vistas.forEach((v, i) => { vistas[at[i]!] = { previa: move(v["previa"]), ...(v["legenda"] ? { legenda: move(v["legenda"]) } : {}), lugar: v["lugar"], campo: v["campo"], pavimento: v["pavimento"], quadro: v["quadro"] }; });
    titulo ||= h.titulo; conjuntos.push({ base, vistas: at, cena: h }); data.push(new Uint8Array(raw, 12 + n)); base += raw.byteLength - 12 - n;
  }
  const j = new TextEncoder().encode(JSON.stringify({ formato: 2, titulo, vistas, conjuntos })), h = new Uint8Array(Math.ceil(j.length / 4) * 4).fill(32); h.set(j);
  return new Response(new Blob([new Uint8Array([73, 70, 67, 70]), new Uint32Array([2, h.length]), h, ...data]).stream().pipeThrough(new CompressionStream("gzip"))).blob();
}
