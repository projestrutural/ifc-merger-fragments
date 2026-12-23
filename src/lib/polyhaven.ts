// Realistic textures from Poly Haven (polyhaven.com, all CC0: free for any use, no credit required).
// The catalog and the images are read from its public API when the user opens the gallery; nothing is bundled.
export interface PhTex { slug: string; name: string; text: string; size: number }
const API = "https://api.polyhaven.com";
export const phPage = (slug: string) => `https://polyhaven.com/a/${slug}`;
export const phThumb = (slug: string) => `https://cdn.polyhaven.com/asset_img/thumbs/${slug}.png?width=128&height=128`;

/** Groups shown as chips, matched on the texture's name, categories and tags (English on Poly Haven). */
export const PH_GROUPS: [string, RegExp][] = [
  ["Concreto", /concrete|cement/], ["Tijolo", /brick/], ["Reboco e pintura", /plaster|stucco|painted|wall_paint/], ["Piso e cerâmica", /tile|tiles|floor|parquet|terrazzo/],
  ["Madeira", /wood|plank|timber|bark/], ["Pedra", /rock|stone|cobble|marble|granite|slate/], ["Asfalto", /asphalt|road|tarmac/], ["Grama", /grass|lawn|moss/],
  ["Terra", /dirt|soil|mud|ground|forest|leaves/], ["Areia e brita", /sand|gravel|pebble/], ["Metal", /metal|rust|steel|iron|corrugated/], ["Água", /water|ocean|sea|pool|lake|river|puddle/],
  ["Telhado", /roof|shingle|clay_tile/], ["Calçamento", /paving|pavement|cobble|sidewalk|brick_floor/], ["Mármore", /marble|terrazzo/], ["Revestimento de fachada", /facade|cladding|panel|siding/],
  ["Tecido", /fabric|cloth|carpet|leather/], ["Vegetação", /leaves|forest|moss|foliage|bark|hedge/],
];

let cat: Promise<PhTex[]> | null = null;
export function phCatalog(): Promise<PhTex[]> {
  if (cat) return cat;
  cat = (async () => {
    try { const s = sessionStorage.getItem("ifm-ph"); if (s) return JSON.parse(s) as PhTex[]; } catch { /* no cache */ }
    const r = await fetch(`${API}/assets?t=textures`); if (!r.ok) throw new Error(`Poly Haven respondeu ${r.status}`);
    const j = (await r.json()) as Record<string, { name?: string; categories?: string[]; tags?: string[]; dimensions?: number[] }>;
    const list = Object.entries(j).map(([slug, a]) => ({ slug, name: a.name ?? slug, text: `${slug} ${a.name ?? ""} ${(a.categories ?? []).join(" ")} ${(a.tags ?? []).join(" ")}`.toLowerCase(), size: a.dimensions?.[0] ? Math.round(a.dimensions[0] / 10) / 100 : 2 }));
    list.sort((a, b) => a.name.localeCompare(b.name));
    try { sessionStorage.setItem("ifm-ph", JSON.stringify(list)); } catch { /* full */ }
    return list;
  })();
  cat.catch(() => { cat = null; });
  return cat;
}

/** Colour (diffuse) image of a texture, 1k JPG. */
export async function phDiffuse(slug: string, res = "1k"): Promise<Blob> {
  const r = await fetch(`${API}/files/${slug}`); if (!r.ok) throw new Error(`Poly Haven respondeu ${r.status}`);
  const f = (await r.json()) as Record<string, Record<string, Record<string, { url: string }>>>;
  const d = f.Diffuse ?? f.diffuse ?? f.diff ?? f.Color ?? Object.entries(f).find(([k]) => /diff|col/i.test(k))?.[1];
  const url = d?.[res]?.jpg?.url ?? d?.["2k"]?.jpg?.url; if (!url) throw new Error("textura sem imagem de cor");
  const b = await fetch(url); if (!b.ok) throw new Error(`imagem respondeu ${b.status}`);
  return b.blob();
}
