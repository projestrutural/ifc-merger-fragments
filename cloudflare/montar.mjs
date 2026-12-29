// Junta os dois aplicativos em uma pasta só, com os mesmos caminhos do GitHub Pages: os links e o que um pede ao outro continuam iguais.
// Uso: node montar.mjs <dist do IFC Merger> <dist do Tour virtual> <pasta de saída>
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path"; import { fileURLToPath } from "node:url";
const [merger, visita, site] = process.argv.slice(2), aqui = dirname(fileURLToPath(import.meta.url)), MAX = 25 * 1024 * 1024;
if (!site) { console.error("Uso: node montar.mjs <merger/dist> <visita/dist> <saída>"); process.exit(1); }
for (const d of [merger, visita]) if (!existsSync(join(d, "index.html"))) { console.error(`${d} não tem index.html`); process.exit(1); }
rmSync(site, { recursive: true, force: true }); mkdirSync(site, { recursive: true });
cpSync(merger, join(site, "ifc-merger-fragments"), { recursive: true }); cpSync(visita, join(site, "ifc-visita-3d"), { recursive: true });
for (const f of ["_headers", "_redirects", "404.html"]) cpSync(join(aqui, f), join(site, f));
let n = 0, mb = 0; const grandes = [], anda = (d) => { for (const x of readdirSync(d, { withFileTypes: true })) { const p = join(d, x.name); if (x.isDirectory()) anda(p); else { const s = statSync(p).size; n++; mb += s / 1048576; if (s > MAX) grandes.push(p); } } }; anda(site);
console.log(`${n} arquivos, ${Math.round(mb)} MB`);
if (grandes.length || n > 20000) { console.error(`Passa do limite do Cloudflare Pages: ${grandes.join(", ") || `${n} arquivos`}`); process.exit(1); }
