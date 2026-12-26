// Copia alguns céus de foto (HDRI "pure sky" da Poly Haven, CC0) para public/central/ceus, para a Central de imagens usar nas renderizações
// (imagens/render.py baixa daqui, do site do aplicativo). Só no servidor de publicação (GitHub Actions); uma falha não impede a publicação:
// sem os céus, a renderização usa o céu calculado.
import { mkdirSync, writeFileSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";
if (!process.env.CI) { console.log("Céus: cópia pulada (fora do CI)."); process.exit(0); }
const OUT = "public/central/ceus", N = 3, RES = "4k";
setTimeout(() => { console.warn("Céus: tempo esgotado."); process.exit(0); }, 6 * 60 * 1000).unref();
process.on("unhandledRejection", (e) => { console.warn(`Céus: ${e}`); process.exit(0); });
mkdirSync(OUT, { recursive: true });
let todos = await (await fetch("https://api.polyhaven.com/assets?t=hdris&c=pure%20skies")).json().catch(() => ({}));
if (!Object.keys(todos ?? {}).length) todos = Object.fromEntries(Object.entries(await (await fetch("https://api.polyhaven.com/assets?t=hdris&c=skies")).json()).filter(([id]) => /puresky/.test(id)));  // se a categoria mudar de nome
const ids = Object.entries(todos).filter(([, a]) => !/night|sunset|dusk|dawn|morning_|evening/i.test(`${a.name} ${(a.tags ?? []).join(" ")}`))
  .sort((a, b) => (b[1].download_count ?? 0) - (a[1].download_count ?? 0)).slice(0, N);
const lista = [];
for (const [id, a] of ids) {
  try {
    const f = await (await fetch(`https://api.polyhaven.com/files/${id}`)).json(); const u = f?.hdri?.[RES]?.hdr?.url; if (!u) continue;
    const arquivo = `${id}_${RES}.hdr`, p = join(OUT, arquivo);
    if (!existsSync(p) || statSync(p).size < 1e5) { const r = await fetch(u); if (!r.ok) throw new Error(`HTTP ${r.status}`); writeFileSync(p, Buffer.from(await r.arrayBuffer())); }
    lista.push({ id, nome: a.name ?? id, arquivo, autor: Object.keys(a.authors ?? {}).join(", "), fonte: `https://polyhaven.com/a/${id}` });
  } catch (e) { console.warn(`Céus ${id}: ${e.message}`); }
}
if (lista.length) writeFileSync(join(OUT, "ceus.json"), JSON.stringify(lista));
console.log(`Céus: ${lista.map((x) => x.id).join(", ") || "nenhum"}`);
