// Copia alguns móveis 3D realistas (modelos da Poly Haven, CC0) para public/central/moveis, para a Central de imagens trocar os móveis
// do modelo (sofá, poltrona, cadeira, banqueta, mesa, mesa de centro, cama, criado-mudo) por um de verdade do mesmo tamanho.
// imagens/render.py baixa daqui, do site do aplicativo. Só no servidor de publicação (GitHub Actions); uma falha não impede a publicação:
// sem os móveis, a renderização usa os do próprio modelo.
import { mkdirSync, writeFileSync, existsSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
if (!process.env.CI) { console.log("Móveis: cópia pulada (fora do CI)."); process.exit(0); }
const OUT = "public/central/moveis", RES = "1k", POR_TIPO = 2;
setTimeout(() => { console.warn("Móveis: tempo esgotado."); process.exit(0); }, 8 * 60 * 1000).unref();
process.on("unhandledRejection", (e) => { console.warn(`Móveis: ${e}`); process.exit(0); });
mkdirSync(OUT, { recursive: true });
const TIPOS = {
  sofa: (t) => /\b(sofa|couch|settee)\b/.test(t),
  poltrona: (t) => /\b(arm ?chair|lounge chair|easy chair)\b/.test(t),
  cadeira: (t) => /\bchairs?\b/.test(t) && !/arm ?chair|lounge|easy chair|stool|sofa|couch|office|wheel|rocking|high ?chair|baby|deck|camp|folding|beach|garden|outdoor/.test(t),
  banqueta: (t) => /\b(stool|bar stool)s?\b/.test(t) && !/step|foot/.test(t),
  mesa: (t) => /\btables?\b/.test(t) && !/coffee|side|bedside|night|end table|desk|work|billiard|pool|picnic|garden|outdoor|operating|ping|tennis|dressing|console|bench/.test(t),
  centro: (t) => /\bcoffee table\b/.test(t),
  cama: (t) => /\bbeds?\b/.test(t) && !/bedside|flower|sea ?bed|river|hospital|bunk|dog|cat|pet/.test(t),
  criado: (t) => /\b(bedside|nightstand|night stand|side table|end table)\b/.test(t),
};
const OUTRO = /clock|lamp|vase|plant|book|cup|mug|bottle|candle|frame|pillow|cushion|blanket|rug|basket|box|tv|radio|phone|plate|bowl|toy/;
const FORA = /plastic|monobloc|gothic|medieval|broken|damaged|rust|ruin|old_|abandon|dirty|antique|ornate|chinese|victorian|baroque|throne|toy|miniature|doll/;
const todos = await (await fetch("https://api.polyhaven.com/assets?t=models")).json();
const lista = [];
for (const [tipo, casa] of Object.entries(TIPOS)) {
  // pelo nome do modelo (as etiquetas misturam: um sofá tem "chair", um despertador tem "bedside")
  const ids = Object.entries(todos).filter(([id, a]) => { const t = `${id.replace(/_/g, " ")} ${a.name ?? ""}`.toLowerCase(); return casa(t) && !FORA.test(t) && !OUTRO.test(t); })
    .sort((a, b) => (/modern/i.test(`${b[0]} ${b[1].name}`) - /modern/i.test(`${a[0]} ${a[1].name}`)) || (b[1].download_count ?? 0) - (a[1].download_count ?? 0)).slice(0, POR_TIPO);
  for (const [id, a] of ids) {
    try {
      const f = await (await fetch(`https://api.polyhaven.com/files/${id}`)).json(); const g = f?.gltf?.[RES]?.gltf; if (!g?.url) continue;
      const arquivos = [[`${id}.gltf`, g.url], ...Object.entries(g.include ?? {}).map(([p, x]) => [p, x.url])];
      if (arquivos.some(([p]) => p.includes("..") || p.startsWith("/"))) continue;
      for (const [p, u] of arquivos) {
        const d = join(OUT, id, p); mkdirSync(dirname(d), { recursive: true });
        if (!existsSync(d) || statSync(d).size < 10) { const r = await fetch(u); if (!r.ok) throw new Error(`HTTP ${r.status}`); writeFileSync(d, Buffer.from(await r.arrayBuffer())); }
      }
      lista.push({ id, tipo, nome: a.name ?? id, arquivos: arquivos.map(([p]) => p), autor: Object.keys(a.authors ?? {}).join(", "), fonte: `https://polyhaven.com/a/${id}` });
    } catch (e) { console.warn(`Móveis ${id}: ${e.message}`); }
  }
}
if (lista.length) writeFileSync(join(OUT, "moveis.json"), JSON.stringify(lista));
console.log(`Móveis: ${lista.map((x) => `${x.tipo}=${x.id}`).join(", ") || "nenhum"}`);
