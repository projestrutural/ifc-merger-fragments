// Copies a selection of AmbientCG materials (CC0) into public/acg at build time, because AmbientCG's API and downloads
// cannot be read by a web page on another site (no CORS). For each gallery group: the most popular materials, the
// colour map of the 1K-JPG pack, reduced to 512 px, plus catalog.json. Files already there are kept (the build cache).
// Run by `npm run build` on GitHub Actions; a failure only leaves the AmbientCG gallery on the live API.
import { mkdirSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { unzipSync } from "fflate";

// Only on the publishing server (GitHub Actions); a local build skips it. Never fails the build.
if (!process.env.CI) { console.log("AmbientCG: cópia pulada (fora do CI)."); process.exit(0); }
let sharp; try { sharp = (await import("sharp")).default; } catch { console.warn("AmbientCG: sharp ausente, cópia pulada."); process.exit(0); }
const items = new Map();
const OUT = process.argv[2] ?? "public/acg", PER = 24;
const writeCatalog = () => writeFileSync(join(OUT, "catalog.json"), JSON.stringify({ when: new Date().toISOString(), items: [...items.values()] }));
setTimeout(() => { console.warn("AmbientCG: tempo esgotado, publicando com o que já foi copiado."); writeCatalog(); process.exit(0); }, 8 * 60 * 1000).unref();
process.on("unhandledRejection", (e) => { console.warn(`AmbientCG: ${e}`); process.exit(0); });

const GROUPS = {
  "Concreto": "concrete", "Tijolo": "bricks", "Reboco e pintura": "plaster", "Piso e cerâmica": "tiles", "Madeira": "wood", "Pedra": "rock",
  "Asfalto": "asphalt", "Grama": "grass", "Terra": "ground", "Areia e brita": "gravel", "Metal": "metal", "Água": "water",
  "Telhado": "roofing", "Calçamento": "paving stones", "Mármore": "marble", "Revestimento de fachada": "facade", "Tecido": "fabric", "Vegetação": "ground leaves",
};
mkdirSync(OUT, { recursive: true });
const API = "https://ambientcg.com/api/v3/assets";
for (const [group, q] of Object.entries(GROUPS)) {
  let list = [];
  try {
    const r = await fetch(`${API}?type=material&sort=popular&limit=${PER}&q=${encodeURIComponent(q)}&include=title,tags,dimensions,downloads`);
    list = ((await r.json()).assets ?? []);
  } catch (e) { console.warn(`AmbientCG ${q}: ${e.message}`); continue; }
  await Promise.all(list.map(async (a) => {
    const file = join(OUT, `${a.id}.jpg`);
    if (!existsSync(file)) {
      const d = (a.downloads ?? []).find((x) => x.attributes === "1K-JPG") ?? (a.downloads ?? []).find((x) => /JPG/.test(x.attributes));
      if (!d) return;
      try {
        const z = await fetch(d.url); if (!z.ok) throw new Error(`HTTP ${z.status}`);
        const files = unzipSync(new Uint8Array(await z.arrayBuffer()), { filter: (f) => /_Color\.(jpe?g|png)$/i.test(f.name) });
        const data = Object.values(files)[0]; if (!data) return;
        await sharp(Buffer.from(data)).resize(512, 512, { fit: "fill" }).jpeg({ quality: 82 }).toFile(file);
      } catch (e) { console.warn(`AmbientCG ${a.id}: ${e.message}`); return; }
    }
    const it = items.get(a.id) ?? { slug: a.id, name: a.title ?? a.id, text: `${a.id} ${a.title ?? ""} ${(a.tags ?? []).join(" ")}`.toLowerCase(), size: a.dimensions?.width ? Math.round(a.dimensions.width) / 100 : 2, groups: [] };
    if (!it.groups.includes(group)) it.groups.push(group);
    items.set(a.id, it);
  }));
  console.log(`AmbientCG ${group}: ${list.length}`);
}
writeCatalog();
console.log(`AmbientCG: ${items.size} materiais em ${OUT}`);
