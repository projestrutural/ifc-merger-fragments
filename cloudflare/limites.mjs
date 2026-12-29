// Escreve limites.json na raiz do site: o que a Dashboard precisa para avisar dos limites gratuitos do Cloudflare e do GitHub, sem chave nenhuma nela.
// Uso, no fluxo de publicação: node limites.mjs <pasta do site>. Nada aqui para a publicação.
import { readdirSync, statSync, writeFileSync } from "node:fs"; import { join, relative } from "node:path";
const site = process.argv[2], API = process.env.GITHUB_API_URL || "https://api.github.com", token = process.env.GITHUB_TOKEN;
let arquivos = 0, bytes = 0, maior = { nome: "", bytes: 0 };
const anda = (d) => { for (const x of readdirSync(d, { withFileTypes: true })) { const p = join(d, x.name); if (x.isDirectory()) anda(p); else { const s = statSync(p).size; arquivos++; bytes += s; if (s > maior.bytes) maior = { nome: relative(site, p), bytes: s }; } } }; anda(site);
const pede = async (c) => { const r = await fetch(API + c, { headers: { Accept: "application/vnd.github+json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error(`${c}: ${r.status}`); return r.json(); };
const mes = new Date().toISOString().slice(0, 8) + "01", repos = [];
for (const nome of ["ifc-merger-fragments", "ifc-visita-3d"]) try {
  const { private: privado } = await pede(`/repos/projestrutural/${nome}`); let minutos = 0, vezes = 0;
  for (let p = 1; p <= 10; p++) {
    const { workflow_runs: l } = await pede(`/repos/projestrutural/${nome}/actions/runs?per_page=100&page=${p}&created=%3E%3D${mes}`);
    for (const r of l) { vezes++; minutos += Math.max(1, Math.ceil((Date.parse(r.updated_at) - Date.parse(r.run_started_at)) / 60000)) || 0; } // aproximado: a conta exata, por tarefa, fica em Billing
    if (l.length < 100) break;
  }
  repos.push({ nome, privado, minutos, vezes });
} catch (e) { console.warn(`GitHub, ${nome}: ${e.message}`); repos.push({ nome, erro: true }); } // sem acesso: a Dashboard diz que não sabe
const v = { em: new Date().toISOString(), arquivos, bytes, maior, github: { desde: mes, repos } };
writeFileSync(join(site, "limites.json"), JSON.stringify(v)); console.log(JSON.stringify(v));
