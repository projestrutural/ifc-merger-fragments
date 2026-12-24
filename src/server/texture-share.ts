// Textures in the share link and in the live presentation. What travels is the recipe, not the picture: code and page of
// the texture on Poly Haven or AmbientCG, real size, scale, rotation and elements, so each screen downloads it from the
// site. If the site does not answer there, the same recipe has what a simplified version needs: a built-in pattern and the
// average colour. Built-in textures are drawn on arrival; only the user's own images travel (at most 512 px).
import { isOnline, texColor, texPage } from "../lib/tex-sources";
import { texBlob, texCanvas, TEXTURES } from "../lib/texture-lib";

export interface TexShare { id: string; ids: number[]; nome: string; /** metres of one repeat */ m: number; escala: number; giro: number; /** "ph:…", "acg:…" or the key of a built-in one */ lib?: string; /** page of the texture on its site */ fonte?: string; /** for the simplified version */ simples: string; cor: [number, number, number]; /** only the user's own picture */ imagem?: string }
export interface Recipe { lib?: string; label: string; image: Blob }

const looks = new WeakMap<Blob, Promise<{ cor: [number, number, number]; small?: string }>>();
function look(b: Blob, small: boolean) {
  let p = looks.get(b);
  if (!p) looks.set(b, p = (async () => {
    const bmp = await createImageBitmap(b), c = document.createElement("canvas"), x = c.getContext("2d", { willReadFrequently: true })!;
    c.width = c.height = 16; x.drawImage(bmp, 0, 0, 16, 16); const d = x.getImageData(0, 0, 16, 16).data, s = [0, 0, 0];
    for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) s[k]! += d[i + k]!;
    const cor = s.map((v) => Math.round(v / 256)) as [number, number, number]; if (!small) return { cor };
    const k = Math.min(1, 512 / Math.max(bmp.width, bmp.height)); c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k)); x.drawImage(bmp, 0, 0, c.width, c.height);
    return { cor, small: c.toDataURL("image/jpeg", 0.82) };
  })());
  return p;
}
const plainKey = (lib: string | undefined, label: string) => {
  const own = TEXTURES.find((t) => t.key === lib); if (own) return own.key;
  const words = `${lib ?? ""} ${label}`.replace(/[_:]/g, " ");
  return (TEXTURES.find((t) => t.words.test(words)) ?? [["wood|plank|parquet", "madeira"], ["grass|moss", "grama"], ["dirt|soil|mud|ground|sand|gravel", "terra"], ["rock|stone|cobble|paving", "granito"], ["metal|corrugated", "aco"], ["road|tarmac", "asfalto"], ["floor|terrazzo", "porcelanato"], ["wall|stucco", "reboco"]].map(([r, k]) => (new RegExp(r!, "i").test(words) ? TEXTURES.find((t) => t.key === k) : undefined)).find(Boolean) ?? TEXTURES[0]!).key;
};
/** What another screen needs to have this texture. */
export async function recipe(r: Recipe): Promise<Pick<TexShare, "lib" | "fonte" | "simples" | "cor" | "imagem">> {
  const own = !r.lib, l = await look(r.image, own);
  return { ...(r.lib ? { lib: r.lib } : {}), ...(isOnline(r.lib) ? { fonte: texPage(r.lib!) } : {}), simples: plainKey(r.lib, r.label), cor: l.cor, ...(own ? { imagem: l.small } : {}) };
}
/** Built-in pattern in the colour of the original. */
export async function simplified(t: Pick<TexShare, "simples" | "cor">): Promise<Blob> {
  const src = texCanvas(TEXTURES.find((x) => x.key === t.simples) ?? TEXTURES[0]!, 512), c = document.createElement("canvas"); c.width = c.height = 512; const x = c.getContext("2d")!;
  x.drawImage(src, 0, 0); const d = x.getImageData(0, 0, 512, 512), p = d.data, m = [0, 0, 0];
  for (let i = 0; i < p.length; i += 4) for (let k = 0; k < 3; k++) m[k]! += p[i + k]!;
  for (let i = 0; i < p.length; i += 4) for (let k = 0; k < 3; k++) p[i + k] = p[i + k]! + ((t.cor[k] ?? 128) - m[k]! / 262_144);
  x.putImageData(d, 0, 0); return new Promise((ok) => c.toBlob((b) => ok(b!), "image/png"));
}
const got = new Map<string, Promise<Blob>>();
/** The picture on this screen: from the site, drawn, or the one that came. `plain` = the site did not answer. */
export async function pictureOf(t: Pick<TexShare, "lib" | "simples" | "cor" | "imagem">): Promise<{ image: Blob; plain: boolean }> {
  if (t.imagem?.startsWith("data:image/")) return { image: await (await fetch(t.imagem)).blob(), plain: false };
  const own = TEXTURES.find((x) => x.key === t.lib); if (own) return { image: await texBlob(own), plain: false };
  if (isOnline(t.lib)) {
    let p = got.get(t.lib!); if (!p) { p = texColor(t.lib!); got.set(t.lib!, p); p.catch(() => got.delete(t.lib!)); }
    try { return { image: await Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error("demorou")), 25_000))]), plain: false }; } catch { /* below */ }
  }
  return { image: await simplified(t), plain: true };
}
