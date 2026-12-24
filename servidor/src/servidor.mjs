import { createServer } from "node:http";
import { networkInterfaces } from "node:os";
import { access, statfs } from "node:fs/promises";
import { Arquivos } from "./arquivos.mjs";
import { Links } from "./links.mjs";
import { AoVivo } from "./ao-vivo.mjs";
import { Equipe } from "./equipe.mjs";
import { IA } from "./ia.mjs";
import { estatico } from "./estatico.mjs";
import { ehSha, Erro, filas, gravarJson, lerJson, texto } from "./util.mjs";

export const VERSAO = "1.1.0";
export const MARCA = "armazenamento-ifc-merger";
async function corpo(req, max) {
  const l = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > max) throw new Erro(413, "O pedido é grande demais."); l.push(c); }
  try { const v = JSON.parse(Buffer.concat(l).toString("utf8") || "{}"); if (v && typeof v === "object" && !Array.isArray(v)) return v; } catch { /* abaixo */ }
  throw new Erro(400, "Pedido inválido.");
}
export async function criarServidor(cfg, { exigirNaRede = false, buscar } = {}) {
  if (cfg.marca) await access(`${cfg.dados}/${MARCA}`).catch(() => { throw new Error(`O armazenamento ${cfg.dados} não está disponível. Confira se o disco está conectado e montado; o servidor tenta de novo sozinho.`); });
  const temTour = () => access(`${cfg.tour}/index.html`).then(() => true, () => false);
  const arq = new Arquivos(cfg), links = new Links(cfg, arq), vivo = new AoVivo(cfg, links, arq), equipe = new Equipe(cfg, exigirNaRede), ia = new IA(cfg, buscar);
  for (const x of [equipe, arq, links, vivo]) await x.iniciar();
  const cls = `${cfg.dados}/classificacoes.json`, fila = filas();
  const limpar = async () => { const u = await links.limpar(); for (const s of vivo.usados()) u.add(s); return arq.limpar(u); };
  const json = (res, v, status = 200, extra = {}) => { const t = Buffer.from(JSON.stringify(v)); res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Content-Length": t.length, "Cache-Control": "no-store", ...extra }); res.end(t); };

  async function api(req, res, u) {
    const rota = u.pathname.slice(5), m = req.method, p = rota.split("/");
    const eq = () => equipe.exigirEquipe(req);
    if (m !== "GET" && !equipe.mesmaOrigem(req)) throw new Erro(403, "Pedido vindo de outro site.");
    if (rota === "estado" && m === "GET") {
      const pode = equipe.pode(req), porta = req.socket.localPort;
      return json(res, { servidor: "ifc-merger", versao: VERSAO, equipe: pode, ia: ia.pronta, tour: await temTour(), diasLink: cfg.diasLink, limiteArquivoMB: Math.round(cfg.limiteArquivo / 1048576), enderecoPublico: cfg.enderecoPublico || null,
        ...(pode ? { enderecosRede: Object.values(networkInterfaces()).flat().filter((i) => i && i.family === "IPv4" && !i.internal).map((i) => `http://${i.address}:${porta}`) } : {}) });
    }
    if (rota === "entrar" && m === "POST") return json(res, { ok: true }, 200, { "Set-Cookie": equipe.entrar(req, (await corpo(req, 4096)).senha) });
    if (rota === "links" && m === "POST") { eq(); return json(res, await links.criar(await corpo(req, 40 * 1024 * 1024))); }
    if (p[0] === "links" && p.length === 2 && m === "GET") return json(res, { ...(await links.abrir(p[1])), aoVivo: vivo.ativas(p[1]).length > 0 });
    if (p[0] === "links" && p.length === 3 && m === "POST") {
      const b = await corpo(req, 65_536);
      if (p[2] === "concluir") { await links.concluir(p[1], b.apagar); return json(res, { ok: true }); }
      if (p[2] === "apagar") { await links.apagar(p[1], b.apagar); await vivo.doLink(p[1]); void limpar().catch(() => {}); return json(res, { ok: true }); }
      if (p[2] === "apresentar") { eq(); return json(res, await vivo.comecar(p[1])); }
      if (p[2] === "entrar") { await links.pronto(p[1]); return json(res, vivo.entrar(p[1], texto(b.pin, 8).toUpperCase().replace(/\s+/g, ""))); }
    }
    if (p[0] === "apresentacoes" && p.length === 3 && p[2] === "arquivos" && m === "POST") return json(res, await vivo.anexar(p[1], await corpo(req, 65_536)));
    if (p[0] === "arquivos" && p.length === 2 && ehSha(p[1])) {
      if (m === "PUT") return json(res, await arq.receber(p[1], req.headers["x-envio"], u.searchParams.get("gz") === "1", Number(u.searchParams.get("inicio")), Number(u.searchParams.get("total")), req));
      if (m === "GET") {
        const l = req.headers["x-link"], s = String(req.headers["x-sala"] ?? "").split(":");
        const ok = l ? (await links.pronto(String(l))).arquivos.some((a) => a.sha === p[1]) : s.length === 2 && await vivo.podeBaixar(s[0], s[1], p[1]);
        if (!ok) throw new Erro(403, "Este arquivo não faz parte do link.");
        return arq.servir(p[1], res);
      }
    }
    if (rota === "ia/filtros" && m === "POST") { eq(); return json(res, await ia.filtros(await corpo(req, 1024 * 1024))); }
    if (rota === "ia/classificar" && m === "POST") { eq(); return json(res, await ia.classificar(await corpo(req, 1024 * 1024))); }
    if (rota === "classificacoes") {
      eq();
      if (m === "GET") return json(res, (await lerJson(cls)) ?? {});
      if (m === "PUT" || m === "DELETE") {
        const b = await corpo(req, 2 * 1024 * 1024), n = texto(b.nome, 100).trim();
        if (!n || n === "__proto__" || (m === "PUT" && (!b.itens || typeof b.itens !== "object" || Array.isArray(b.itens)))) throw new Erro(400, "Classificação inválida.");
        return json(res, await fila("c", async () => { const t = (await lerJson(cls)) ?? {}; if (m === "PUT") { if (!(n in t) && Object.keys(t).length >= 200) throw new Erro(413, "Já há 200 classificações salvas. Apague alguma antes."); t[n] = b.itens; } else delete t[n]; await gravarJson(cls, t); return t; }));
      }
    }
    if (rota === "disco" && m === "GET") { eq(); const s = await statfs(cfg.dados); return json(res, { livreMB: Math.round((s.bavail * s.bsize) / 1048576), totalMB: Math.round((s.blocks * s.bsize) / 1048576) }); }
    throw new Erro(404, "Recurso não encontrado.");
  }
  const http = createServer((req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff"); res.setHeader("Referrer-Policy", "same-origin"); res.setHeader("X-Frame-Options", "SAMEORIGIN");
    void (async () => {
      let u; try { u = new URL(`http://x${req.url}`); } catch { throw new Erro(400, "Endereço inválido."); }
      if (u.pathname.startsWith("/api/")) return api(req, res, u);
      if (req.method !== "GET" && req.method !== "HEAD") throw new Erro(405, "Método não aceito.");
      if (u.pathname === "/ifc-visita-3d") { res.writeHead(301, { Location: `/ifc-visita-3d/${u.search}` }); res.end(); return; }
      if (u.pathname.startsWith("/ifc-visita-3d/texturas/")) { if (await estatico(cfg.texturas, u.pathname.slice(23), req, res)) return; }
      if (u.pathname.startsWith("/ifc-visita-3d/")) { if (await estatico(cfg.tour, u.pathname.slice(14), req, res)) return; }
      else if (await estatico(cfg.app, u.pathname, req, res)) return;
      throw new Erro(404, u.pathname === "/" ? "A pasta do aplicativo (app) não foi encontrada no servidor." : "Página não encontrada.");
    })().catch((e) => {
      const ok = e instanceof Erro; if (!ok) console.error(`${req.method} ${req.url.split("?")[0]}:`, e);
      if (res.headersSent) { res.destroy(); return; }
      json(res, { erro: ok ? e.message : "O servidor encontrou um erro. Tente novamente.", ...(ok ? e.extra : {}) }, ok ? e.status : 500, req.complete ? {} : { Connection: "close" });
    });
  });
  http.requestTimeout = 0; http.headersTimeout = 30_000; http.keepAliveTimeout = 65_000; // envio de modelos por internet lenta
  vivo.ligar(http, equipe);
  const faxina = setInterval(() => void limpar().catch((e) => console.error("limpeza:", e.message)), 3600_000); faxina.unref();
  await limpar();
  return { http, arq, links, vivo, equipe, ia, limpar, fechar: async () => { clearInterval(faxina); await vivo.fechar(); http.closeAllConnections?.(); await new Promise((ok) => http.close(ok)); } };
}
