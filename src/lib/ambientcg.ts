// Realistic textures from AmbientCG (ambientcg.com, all CC0). A selection is copied with the site at build time
// (public/acg); the live API (v3) is the fallback, for browsers or hosts that can reach it.
import { unzipSync } from "fflate";
import type { PhTex } from "./polyhaven";

const API = "https://ambientcg.com/api/v3/assets";
export const acgPage = (id: string) => `https://ambientcg.com/view?id=${id}`;
/** Words AmbientCG understands for each gallery group. */
export const ACG_Q: Record<string, string> = {
  "Concreto": "concrete", "Tijolo": "bricks", "Reboco e pintura": "plaster", "Piso e cerâmica": "tiles", "Madeira": "wood", "Pedra": "rock",
  "Asfalto": "asphalt", "Grama": "grass", "Terra": "ground", "Areia e brita": "gravel", "Metal": "metal", "Água": "water",
  "Telhado": "roofing", "Calçamento": "paving stones", "Mármore": "marble", "Revestimento de fachada": "facade", "Tecido": "fabric", "Vegetação": "ground leaves",
};
type Asset = { id: string; title?: string; tags?: string[]; dimensions?: { width?: number }; thumbnails?: Record<string, string> };
const cache = new Map<string, Promise<PhTex[]>>();
const thumbs = new Map<string, string>();
export const acgThumb = (id: string) => thumbs.get(id) ?? "";

/** The copy made with the site (scripts/acg-mirror.mjs): AmbientCG itself cannot be read from this page (no CORS). */
type Local = PhTex & { groups: string[] };
let local: Promise<Local[] | null> | null = null;
const BASE = `${import.meta.env.BASE_URL}acg/`;
function localCatalog() {
  return (local ??= fetch(`${BASE}catalog.json`).then(async (r) => (r.ok ? ((await r.json()) as { items: Local[] }).items : null)).catch(() => null));
}
/** Materials of a gallery group, or matching a search (English). */
export async function acgFind(group: string, search: string): Promise<PhTex[]> {
  const l = await localCatalog();
  if (l?.length) {
    l.forEach((t) => thumbs.set(t.slug, `${BASE}${t.slug}.jpg`));
    const s = search.trim().toLowerCase();
    return l.filter((t) => (s ? t.text.includes(s) : t.groups.includes(group)));
  }
  return acgSearch(search.trim() || ACG_Q[group] || "");
}

export function acgSearch(q: string): Promise<PhTex[]> {
  const k = q.trim().toLowerCase(); const hit = cache.get(k); if (hit) return hit;
  const p = (async () => {
    const r = await fetch(`${API}?type=material&sort=popular&limit=60&include=title,tags,dimensions,thumbnails${k ? `&q=${encodeURIComponent(k)}` : ""}`);
    if (!r.ok) throw new Error(`AmbientCG respondeu ${r.status}`);
    const j = (await r.json()) as { assets?: Asset[] };
    return (j.assets ?? []).map((a) => {
      const t = a.thumbnails ?? {}, url = t["256-JPG-FFFFFF"] ?? t["256-PNG"] ?? Object.entries(t).find(([key]) => /^(256|128|512)-/.test(key))?.[1] ?? Object.values(t)[0] ?? "";
      thumbs.set(a.id, url);
      const w = a.dimensions?.width; // centimetres
      return { slug: a.id, name: a.title ?? a.id, text: `${a.id} ${a.title ?? ""} ${(a.tags ?? []).join(" ")}`.toLowerCase(), size: w ? Math.round(w) / 100 : 2 };
    });
  })();
  cache.set(k, p); p.catch(() => cache.delete(k));
  return p;
}

/** Colour map (1K JPG) of a material. */
export async function acgColor(id: string): Promise<Blob> {
  if ((await localCatalog())?.some((t) => t.slug === id)) { const r = await fetch(`${BASE}${id}.jpg`); if (r.ok) return r.blob(); }
  const r = await fetch(`${API}?id=${encodeURIComponent(id)}&include=downloads`); if (!r.ok) throw new Error(`AmbientCG respondeu ${r.status}`);
  const a = ((await r.json()) as { assets?: { downloads?: { attributes: string; url: string }[] }[] }).assets?.[0];
  const d = a?.downloads?.find((x) => x.attributes === "1K-JPG") ?? a?.downloads?.find((x) => /JPG/.test(x.attributes)); if (!d) throw new Error("material sem download em JPG");
  const z = await fetch(d.url); if (!z.ok) throw new Error(`download respondeu ${z.status}`);
  const files = unzipSync(new Uint8Array(await z.arrayBuffer()), { filter: (f) => /_Color\.(jpe?g|png)$/i.test(f.name) });
  const [name, data] = Object.entries(files)[0] ?? []; if (!name || !data) throw new Error("o pacote não tem a imagem de cor");
  return new Blob([data], { type: /png$/i.test(name) ? "image/png" : "image/jpeg" });
}
