// Copies the web-ifc wasm and the Fragments worker next to the site, so the app works from any sub-path (GitHub Pages).
import { copyFileSync, mkdirSync } from "node:fs";
mkdirSync("public/wasm", { recursive: true });
for (const f of ["web-ifc.wasm", "web-ifc-mt.wasm"]) copyFileSync(`node_modules/web-ifc/${f}`, `public/wasm/${f}`);
copyFileSync("node_modules/@thatopen/fragments/dist/Worker/worker.mjs", "public/fragments-worker.mjs");
console.log("assets ok");

// Central de imagens: publica no site a versão atual (o mesmo código que imagens/trabalhador.py calcula de si) e um zip da pasta,
// para a Central avisar quando estiver desatualizada e o download funcionar mesmo com o repositório privado.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { execSync } from "node:child_process";
import { zipSync } from "fflate";
{
  const tr = readFileSync("imagens/trabalhador.py", "utf8");
  const lista = [...tr.match(/^PROGRAMA = \(([^)]*)\)/m)[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  const h = createHash("sha256");
  for (const a of lista) {
    const b = existsSync(`imagens/${a}`) ? Buffer.from(readFileSync(`imagens/${a}`).filter((c) => c !== 13)) : Buffer.alloc(0);
    h.update(Buffer.concat([Buffer.from(a), Buffer.from([0]), b, Buffer.from([0])]));
  }
  let arquivos;
  try { arquivos = execSync("git ls-files imagens", { encoding: "utf8" }).split("\n").filter(Boolean); } catch { arquivos = []; }
  if (!arquivos.length) arquivos = ["trabalhador.py", "render.py", "montar.py", "painel.html", "iniciar.bat", "achar-blender.ps1", "LEIA-ME.md", "config.exemplo.json", "Dockerfile"].map((a) => `imagens/${a}`).filter(existsSync);
  arquivos = arquivos.filter((a) => !/(^|\/)config\.json$/.test(a));  // nunca as senhas
  // A data é a da última mudança nos arquivos da Central, não a desta publicação: publicar só o aplicativo não faz parecer que há Central nova.
  let quando = new Date();
  try { const git = (c) => execSync(`git ${c}`, { encoding: "utf8" }).trim(); if (git("rev-parse --is-shallow-repository") === "false" && !git("status --porcelain -- imagens")) { const t = git(`log -1 --format=%cI -- ${lista.map((a) => `imagens/${a}`).join(" ")}`); if (t) quando = new Date(t); } } catch { /* sem o histórico: a data de agora */ }
  const data = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" }).format(quando), versao = h.digest("hex").slice(0, 12);
  const zip = zipSync({ ...Object.fromEntries(arquivos.map((a) => [a.replace(/^imagens\//, "central-de-imagens/"), readFileSync(a)])), "central-de-imagens/versao.json": Buffer.from(JSON.stringify({ versao, data })) }, { level: 9 });  // a Central mostra a data da versão que está nela
  mkdirSync("public/central", { recursive: true });
  writeFileSync("public/central/central-de-imagens.zip", zip);
  writeFileSync("public/central/versao.json", JSON.stringify({ versao, data, zip: "central-de-imagens.zip" }));
  console.log("central ok", arquivos.length, "arquivos");
}
