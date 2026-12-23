// Google Street View through the Map Tiles API (same Google key as the satellite, with the Map Tiles API enabled):
// a "streetview" session, the panorama nearest to a point, its metadata (position, heading, date, links) and its
// tiles, stitched into one equirectangular picture.
import { googleKey } from "./satellite";

const T = "https://tile.googleapis.com/v1";
export interface Pano {
  id: string; lat: number; lng: number; heading: number; tilt: number; roll: number; date?: string; copyright?: string;
  imageWidth: number; imageHeight: number; tileWidth: number; tileHeight: number; links: { id: string; heading: number; text?: string }[];
}
let sess: { key: string; p: Promise<string> } | null = null;
async function fail(r: Response, what: string): Promise<never> {
  let msg = ""; try { msg = ((await r.json()) as { error?: { message?: string } }).error?.message ?? ""; } catch { /* not JSON */ }
  throw new Error(`${what}: o Google respondeu ${r.status}${msg ? ` (${msg.slice(0, 160)})` : ""}`);
}
function session(): Promise<string> {
  const key = googleKey().trim(); if (!key) return Promise.reject(new Error("falta a chave do Google (Mapa › Chaves)"));
  if (sess?.key === key) return sess.p;
  const p = (async () => {
    const r = await fetch(`${T}/createSession?key=${encodeURIComponent(key)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mapType: "streetview", language: "pt-BR", region: "BR" }) });
    if (!r.ok) return fail(r, "Sessão do Street View");
    return ((await r.json()) as { session: string }).session;
  })();
  sess = { key, p }; p.catch(() => { sess = null; });
  return p;
}
const q = async (id?: string) => `session=${encodeURIComponent(await session())}&key=${encodeURIComponent(googleKey().trim())}${id ? `&panoId=${encodeURIComponent(id)}` : ""}`;

/** Id of the panorama nearest to a point (within `radius` m), or null. */
export async function findPano(lat: number, lng: number, radius = 50): Promise<string | null> {
  const r = await fetch(`${T}/streetview/panoIds?${await q()}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ locations: [{ lat, lng }], radius }) });
  if (!r.ok) return fail(r, "Busca de panorama");
  return ((await r.json()) as { panoIds?: string[] }).panoIds?.find(Boolean) ?? null;
}

export async function panoMeta(id: string): Promise<Pano> {
  const r = await fetch(`${T}/streetview/metadata?${await q(id)}`); if (!r.ok) return fail(r, "Dados do panorama");
  const j = (await r.json()) as Record<string, unknown> & { links?: { panoId: string; heading: number; text?: string }[] };
  const n = (k: string, d = 0) => (typeof j[k] === "number" ? (j[k] as number) : d);
  return {
    id: String(j.panoId ?? id), lat: n("lat"), lng: n("lng"), heading: n("heading"), tilt: n("tilt", 90), roll: n("roll"),
    date: typeof j.date === "string" ? j.date : undefined, copyright: typeof j.copyright === "string" ? j.copyright : undefined,
    imageWidth: n("imageWidth", 16384), imageHeight: n("imageHeight", 8192), tileWidth: n("tileWidth", 512), tileHeight: n("tileHeight", 512),
    links: (j.links ?? []).map((l) => ({ id: l.panoId, heading: l.heading, text: l.text })),
  };
}

/** The whole panorama as one canvas (equirectangular), at zoom z (3 ≈ 4096 px wide). */
export async function panoImage(p: Pano, z = 3, onProgress?: (f: number) => void): Promise<HTMLCanvasElement> {
  const maxZ = Math.max(0, Math.round(Math.log2(p.imageWidth / p.tileWidth))), zz = Math.min(z, maxZ), k = 2 ** (maxZ - zz);
  const w = Math.round(p.imageWidth / k), h = Math.round(p.imageHeight / k), cols = Math.ceil(w / p.tileWidth), rows = Math.ceil(h / p.tileHeight);
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const g = c.getContext("2d")!, qs = await q(p.id); let done = 0;
  await Promise.all(Array.from({ length: cols * rows }, async (_, i) => {
    const x = i % cols, y = Math.floor(i / cols);
    try {
      const r = await fetch(`${T}/streetview/tiles/${zz}/${x}/${y}?${qs}`);
      if (r.ok) g.drawImage(await createImageBitmap(await r.blob()), x * p.tileWidth, y * p.tileHeight);
    } catch { /* a missing tile stays black */ }
    onProgress?.(++done / (cols * rows));
  }));
  return c;
}
