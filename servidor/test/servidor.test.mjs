import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createHash, randomBytes } from "node:crypto";
import { gzipSync } from "node:zlib";
import { request } from "node:http";
import WebSocket from "ws";
import { lerConfig } from "../src/config.mjs";
import { criarServidor } from "../src/servidor.mjs";
import { hostLocal, ipPrivado } from "../src/equipe.mjs";

const sha = (b) => createHash("sha256").update(b).digest("hex");
let dir, s, base, porta, respostaIA = {}, pedidosIA = [];
const cfgDe = (d) => lerConfig({ DADOS: `${d}/dados`, APP: `${d}/app`, TOUR: `${d}/tour`, SENHA_EQUIPE: "senha-da-equipe", ENDERECO_PUBLICO: "https://pi.exemplo.ts.net", IA_PROVEDOR: "claude", IA_CHAVE: "teste", TESTE_ESPERA_CONDUTOR_MS: "150", TESTE_OCIOSA_MS: "0", RESERVA_DISCO_MB: "1", LIMITE_ARQUIVO_MB: "5" });
const buscar = async (url, o) => { pedidosIA.push({ url, corpo: JSON.parse(o.body), headers: o.headers }); const r = typeof respostaIA === "function" ? respostaIA(JSON.parse(o.body)) : respostaIA; return new Response(JSON.stringify(r.corpo ?? r), { status: r.status ?? 200 }); };
async function subir() { s = await criarServidor(cfgDe(dir), { buscar }); await new Promise((ok) => s.http.listen(0, "127.0.0.1", ok)); porta = s.http.address().port; base = `http://127.0.0.1:${porta}/api`; }
before(async () => { dir = await mkdtemp(`${tmpdir()}/ifm-`); await mkdir(`${dir}/app/assets`, { recursive: true }); await writeFile(`${dir}/app/index.html`, "<h1>app</h1>"); await mkdir(`${dir}/tour`); await writeFile(`${dir}/tour/index.html`, "<h1>tour</h1>"); await writeFile(`${dir}/segredo.txt`, "x"); await subir(); });
after(async () => { await s.fechar(); await rm(dir, { recursive: true, force: true }); });
const pede = async (rota, corpo, o = {}) => { const r = await fetch(`${base}/${rota}`, { method: corpo ? "POST" : "GET", ...(corpo ? { body: JSON.stringify(corpo) } : {}), ...o }); return { status: r.status, h: r.headers, v: await r.json().catch(() => null) }; };
const DE_FORA = { "x-forwarded-for": "200.1.2.3" };
const arqs = (ifc, frag) => [{ sha: sha(ifc), tipo: "ifc", tamanho: ifc.length }, { sha: sha(frag), tipo: "frag", tamanho: frag.length }];
const modelo = (ifc, frag, nome = "a.ifc") => ({ nome, sha: sha(ifc), frag: sha(frag) });
async function envia(b, envio, gz, parte = 1e9) {
  const c = gz ? gzipSync(b) : b; let r;
  for (let i = 0; i < c.length; i += parte) r = await pede(`arquivos/${sha(b)}?gz=${gz ? 1 : 0}&inicio=${i}&total=${c.length}`, null, { method: "PUT", headers: { "x-envio": envio }, body: c.subarray(i, i + parte) });
  return r;
}
async function link(ifc = randomBytes(5000), frag = randomBytes(3000), extra = {}) {
  const { v } = await pede("links", { titulo: "Obra", arquivos: arqs(ifc, frag), cena: { modelos: [modelo(ifc, frag)], vista: { position: [1, 2, 3], target: [0, 0, 0] }, ...extra } });
  assert.equal((await envia(ifc, v.envio, true, 1000)).v.pronto, true); assert.equal((await envia(frag, v.envio, false)).v.pronto, true);
  assert.equal((await pede(`links/${v.codigo}/concluir`, { apagar: v.apagar })).status, 200);
  return { ...v, ifc, frag };
}
function cliente(ses, nome, extra = {}) {
  const ws = new WebSocket(`ws://127.0.0.1:${porta}/api/ao-vivo`), caixa = [], esperas = [], sessao = extra.sessao ?? randomBytes(16).toString("hex");
  ws.on("message", (d) => { const m = JSON.parse(d); const k = esperas.findIndex((e) => e.f(m)); if (k >= 0) esperas.splice(k, 1)[0].ok(m); else caixa.push(m); });
  ws.on("open", () => ws.send(JSON.stringify({ t: "entrar", id: ses.id, chave: ses.chave, sessao, nome, ...(extra.dono ? { dono: extra.dono } : {}) })));
  const recebe = (f, ms = 2000) => { const k = caixa.findIndex(f); if (k >= 0) return Promise.resolve(caixa.splice(k, 1)[0]); return new Promise((ok, no) => { const t = setTimeout(() => no(new Error(`não chegou: ${f}`)), ms); esperas.push({ f, ok: (m) => { clearTimeout(t); ok(m); } }); }); };
  return { ws, sessao, caixa, recebe, manda: (m) => ws.send(JSON.stringify(m)), t: (t) => recebe((m) => m.t === t) };
}

test("link: criar, enviar em partes, abrir, baixar e apagar", async () => {
  const l = await link();
  const a = await pede(`links/${l.codigo}`);
  assert.equal(a.v.titulo, "Obra"); assert.deepEqual(a.v.cena.vista.position, [1, 2, 3]); assert.equal(a.v.apagar, undefined);
  assert.ok(Math.abs(Date.parse(a.v.expira) - Date.now() - 30 * 864e5) < 60_000);
  const f = await fetch(`${base}/arquivos/${sha(l.ifc)}`, { headers: { "x-link": l.codigo } });
  assert.equal(f.headers.get("x-gz"), "1"); assert.deepEqual(Buffer.from(await f.arrayBuffer()), gzipSync(l.ifc));
  assert.equal((await fetch(`${base}/arquivos/${sha(l.ifc)}`)).status, 403);
  assert.equal((await pede(`links/${l.codigo}/apagar`, { apagar: "errado-errado" })).status, 404);
  assert.equal((await pede(`links/${l.codigo}/apagar`, { apagar: l.apagar })).status, 200);
  assert.equal((await pede(`links/${l.codigo}`)).status, 404);
});
test("link de download de um arquivo (Enviar…): só o arquivo, um só, nome sem pastas", async () => {
  const z = randomBytes(4000), lista = [{ sha: sha(z), tipo: "zip", tamanho: z.length }];
  assert.equal((await pede("links", { titulo: "Obra.zip", arquivos: lista, cena: { arquivo: { sha: sha(randomBytes(8)), nome: "x.zip" } } })).status, 400);
  assert.equal((await pede("links", { titulo: "Obra.zip", arquivos: lista, cena: { arquivo: { sha: sha(z), nome: "../x.zip" } } })).status, 400);
  const { v } = await pede("links", { titulo: "Obra.zip", arquivos: lista, cena: { arquivo: { sha: sha(z), nome: " Obra.zip " }, vista: {} } });
  assert.equal((await envia(z, v.envio, true)).v.pronto, true);
  assert.equal((await pede(`links/${v.codigo}/concluir`, { apagar: v.apagar })).status, 200);
  assert.deepEqual((await pede(`links/${v.codigo}`)).v.cena, { arquivo: { sha: sha(z), nome: "Obra.zip" } });
  const f = await fetch(`${base}/arquivos/${sha(z)}`, { headers: { "x-link": v.codigo } });
  assert.deepEqual(Buffer.from(await f.arrayBuffer()), gzipSync(z));
});
test("arquivo repetido não é enviado de novo; link sem todos os arquivos não abre", async () => {
  const a = await link(), novo = randomBytes(100);
  const { v } = await pede("links", { arquivos: arqs(a.ifc, novo), cena: { modelos: [modelo(a.ifc, novo)] } });
  assert.deepEqual(v.faltam, [sha(novo)]);
  assert.equal((await pede(`links/${v.codigo}/concluir`, { apagar: v.apagar })).status, 409);
  assert.equal((await pede(`links/${v.codigo}`)).status, 404);
});
test("recusa conteúdo trocado, grande demais, sem bilhete e bomba gzip; retoma envio interrompido", async () => {
  const ifc = randomBytes(2000), frag = randomBytes(500);
  const { v } = await pede("links", { arquivos: arqs(ifc, frag), cena: { modelos: [modelo(ifc, frag)] } });
  const put = (c, q, e = v.envio) => pede(`arquivos/${sha(ifc)}?${q}`, null, { method: "PUT", headers: { "x-envio": e }, body: c });
  assert.equal((await put(randomBytes(2000), "gz=0&inicio=0&total=2000")).status, 422);
  assert.equal((await put(ifc, "gz=0&inicio=0&total=2000", "outro")).status, 403);
  assert.equal((await put(randomBytes(9000), "gz=0&inicio=0&total=9000")).status, 413);
  const bomba = gzipSync(Buffer.alloc(4_000_000)); assert.equal((await put(bomba, `gz=1&inicio=0&total=${bomba.length}`)).status, 413);
  assert.deepEqual((await put(ifc.subarray(0, 700), "gz=0&inicio=0&total=2000")).v, { recebido: 700, pronto: false });
  assert.deepEqual((await put(ifc.subarray(0, 700), "gz=0&inicio=0&total=2000")).v, { recebido: 700, pronto: false });
  assert.equal((await put(ifc.subarray(700), "gz=0&inicio=700&total=2000")).v.pronto, true);
  assert.equal((await pede("links", { arquivos: [{ sha: sha(ifc), tipo: "ifc", tamanho: 6e6 }], cena: { modelos: [] } })).status, 413);
  assert.equal((await pede("links", { arquivos: arqs(ifc, frag), cena: { modelos: [{ sha: sha("x"), frag: sha(frag) }] } })).status, 400);
});
test("de fora: abrir link sem senha; criar, apresentar e usar IA só com a senha", async () => {
  const l = await link(), h = { headers: DE_FORA };
  assert.equal((await pede(`links/${l.codigo}`, null, h)).status, 200);
  const e = await pede("estado", null, h); assert.equal(e.v.equipe, false); assert.equal(e.v.enderecosRede, undefined);
  for (const [r, c] of [["links", {}], ["ia/filtros", {}], ["ia/classificar", {}], [`links/${l.codigo}/apresentar`, {}]]) { const x = await pede(r, c, h); assert.equal(x.status, 401, r); assert.equal(x.v.senha, true); }
  assert.equal((await pede("classificacoes", null, h)).status, 401);
  assert.equal((await pede("entrar", { senha: "errada" }, h)).status, 403);
  const ok = await pede("entrar", { senha: "senha-da-equipe" }, { headers: { ...DE_FORA, "x-forwarded-proto": "https" } });
  const ck = ok.h.get("set-cookie"); assert.match(ck, /HttpOnly.*Secure/);
  const cookie = ck.split(";")[0];
  assert.equal((await pede("estado", null, { headers: { ...DE_FORA, cookie } })).v.equipe, true);
  assert.equal((await pede("estado", null, { headers: { ...DE_FORA, cookie: `${cookie}x` } })).v.equipe, false);
  assert.equal((await pede("estado", null, { headers: { ...DE_FORA, cookie: cookie.replace(/=\d/, "=9") } })).v.equipe, false);
  for (let k = 0; k < 8; k++) await pede("entrar", { senha: "errada" }, h);
  assert.equal((await pede("entrar", { senha: "senha-da-equipe" }, h)).status, 429);
  s.equipe.erros = { n: 0, ate: 0 };
});
test("rede local: nome de site externo no Host e pedido de outro site são barrados", async () => {
  const cru = (headers) => new Promise((ok) => request({ port: porta, host: "127.0.0.1", path: "/api/estado", headers }, (r) => { let t = ""; r.on("data", (d) => { t += d; }); r.on("end", () => ok(JSON.parse(t))); }).end());
  assert.equal((await cru({ host: "raspberrypi.local:8080" })).equipe, true);
  assert.equal((await cru({ host: "malicioso.com" })).equipe, false);
  assert.equal((await cru({ host: "pi.exemplo.ts.net" })).equipe, false);
  assert.equal((await pede("links", {}, { headers: { origin: "https://malicioso.com" } })).status, 403);
  assert.ok(hostLocal("192.168.0.10:8080") && hostLocal("raspberrypi") && !hostLocal("8.8.8.8") && !hostLocal("a.com") && ipPrivado("::ffff:10.0.0.2") && !ipPrivado("172.32.0.1"));
});
test("ao vivo: código, seguir, pedir, aceitar, recusar, retomar e encerrar gravando no link", async () => {
  const l = await link(), p = (await pede(`links/${l.codigo}/apresentar`, {})).v;
  assert.match(p.pin, /^[23456789A-HJ-NP-Z]{4}$/);
  assert.equal((await pede(`links/${l.codigo}/entrar`, { pin: "0000" })).status, 403);
  const e = (await pede(`links/${l.codigo}/entrar`, { pin: p.pin.toLowerCase() }, { headers: DE_FORA })).v; assert.equal(e.dono, undefined);
  const a = cliente(p, "Jonas", { dono: p.dono }), ea = await a.t("entrou"); assert.equal(ea.condutor, ea.uid);
  const b = cliente(e, "Ana"), eb = await b.t("entrou"); assert.equal(eb.condutor, ea.uid); assert.equal(eb.partes.modelos.length, 1); assert.deepEqual(eb.vista.position, [1, 2, 3]);
  await a.recebe((m) => m.t === "pessoas" && m.lista.length === 2);
  a.manda({ t: "vista", v: { position: [9, 9, 9], target: [0, 0, 0] } }); assert.deepEqual((await b.t("vista")).v.position, [9, 9, 9]);
  b.manda({ t: "vista", v: { position: [5, 5, 5] } }); b.manda({ t: "estado", partes: { tint: false } }); b.manda({ t: "encerrar" });
  b.manda({ t: "pedir" }); const ped = await a.t("pedido"); assert.equal(ped.nome, "Ana"); assert.deepEqual(s.vivo.salas.get(p.id).vista.position, [9, 9, 9]);
  a.manda({ t: "recusar", uid: ped.uid }); await b.t("recusado");
  b.manda({ t: "pedir" }); await a.t("pedido"); a.manda({ t: "aceitar", uid: ped.uid }); assert.equal((await b.recebe((m) => m.t === "condutor")).uid, eb.uid);
  // modelo novo enviado por quem conduz
  const i2 = randomBytes(900), f2 = randomBytes(400);
  assert.equal((await pede(`apresentacoes/${p.id}/arquivos`, { chave: p.chave, sessao: a.sessao, arquivos: arqs(i2, f2) })).status, 403);
  const an = (await pede(`apresentacoes/${p.id}/arquivos`, { chave: e.chave, sessao: b.sessao, arquivos: arqs(i2, f2) })).v; await envia(i2, an.envio, true); await envia(f2, an.envio, false);
  b.manda({ t: "estado", partes: { modelos: [modelo(l.ifc, l.frag), modelo(i2, f2, "b.ifc")], tint: false } });
  assert.equal((await a.t("estado")).partes.modelos.length, 2);
  assert.equal((await fetch(`${base}/arquivos/${sha(f2)}`, { headers: { "x-sala": `${p.id}:${p.chave}` } })).status, 200);
  b.manda({ t: "estado", partes: { modelos: [{ sha: sha("z"), frag: sha("z") }] } }); assert.match((await b.t("erro")).msg, /não foi enviado/);
  a.manda({ t: "retomar" }); assert.equal((await b.recebe((m) => m.t === "condutor")).uid, ea.uid);
  a.manda({ t: "encerrar" }); await b.t("fim");
  const fim = (await pede(`links/${l.codigo}`)).v; assert.equal(fim.cena.modelos.length, 2); assert.equal(fim.cena.tint, false); assert.equal(fim.arquivos.length, 4);
  assert.equal((await pede(`links/${l.codigo}/entrar`, { pin: p.pin })).status, 403);
});
test("ao vivo: condutor cai e volta; se não volta, a vaga passa; estado sobrevive a reinício do Pi", async () => {
  const l = await link(), p = (await pede(`links/${l.codigo}/apresentar`, {})).v;
  let a = cliente(p, "Jonas", { dono: p.dono }); const ea = await a.t("entrou"); const b = cliente(p, "Ana"), eb = await b.t("entrou");
  a.ws.terminate(); a = cliente(p, "Jonas", { dono: p.dono, sessao: a.sessao }); assert.equal((await a.t("entrou")).condutor, ea.uid);
  a.ws.terminate(); assert.equal((await b.recebe((m) => m.t === "condutor")).uid, null);
  b.manda({ t: "pedir" }); assert.equal((await b.recebe((m) => m.t === "condutor")).uid, eb.uid);
  b.manda({ t: "vista", v: { position: [7, 7, 7], target: [0, 0, 0] } }); b.manda({ t: "sincronizar" }); await b.t("vista");
  await s.fechar(); await subir();
  await s.vivo.vigiar(); assert.deepEqual((await pede(`links/${l.codigo}`)).v.cena.vista.position, [7, 7, 7]);
  const c = cliente(p, "Ana"); assert.deepEqual((await c.t("entrou")).vista.position, [7, 7, 7]);
  await pede(`links/${l.codigo}/apagar`, { apagar: l.apagar }); await c.t("fim");
});
test("ao vivo: 5 códigos errados travam por 1 minuto", async () => {
  const l = await link(), p = (await pede(`links/${l.codigo}/apresentar`, {})).v;
  for (let k = 0; k < 5; k++) await pede(`links/${l.codigo}/entrar`, { pin: "0000" });
  assert.equal((await pede(`links/${l.codigo}/entrar`, { pin: p.pin })).status, 429);
});
test("limpeza apaga vencidos e arquivos sem uso, e mantém o resto", async () => {
  const vivo = await link(), velho = await link(), v = await s.links.ler(velho.codigo);
  await writeFile(s.links.caminho(velho.codigo), JSON.stringify({ ...v, expira: new Date(Date.now() - 1).toISOString() }));
  assert.equal((await pede(`links/${velho.codigo}`)).status, 404);
  const d = `${dir}/dados/arquivos`, antes = new Date(Date.now() - 3 * 864e5); for (const n of await readdir(d)) await utimes(`${d}/${n}`, antes, antes);
  await s.limpar(); const n = await readdir(d);
  assert.ok(n.includes(`${sha(vivo.ifc)}.gz`) && !n.includes(`${sha(velho.ifc)}.gz`));
});
test("IA: filtros e classificação voltam com as chaves do modelo; respostas estranhas são descartadas", async () => {
  respostaIA = { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ resumo: "Tira móveis.", tipos: [{ n: 1, motivo: "móvel" }, { n: 9, motivo: "?" }, { n: 1, motivo: "repetido" }], pavimentos: [], familias: [] }) }] };
  const f = await pede("ia/filtros", { objetivo: "compatibilizar", resumo: { tipos: [{ chave: "IFCWALL", nome: "Paredes", qtd: 3 }, { chave: "IFCFURNITURE", nome: "Mobiliário", qtd: 2 }], pavimentos: [], familias: [] } });
  assert.deepEqual(f.v.tipos, [{ chave: "IFCFURNITURE", motivo: "móvel" }]);
  const ped = pedidosIA.at(-1); assert.equal(ped.headers["x-api-key"], "teste"); assert.equal(ped.corpo.output_config.format.type, "json_schema");
  respostaIA = (c) => (c.output_config ? { status: 400, corpo: { error: "json_schema not supported" } } : { content: [{ type: "text", text: "Claro:\n```json\n" + JSON.stringify({ itens: [{ n: 0, grupo: "laje", laje: "na", motivo: "fina" }, { n: 1, grupo: "foguete", laje: "na", motivo: "" }] }) + "\n```" }] });
  const c = await pede("ia/classificar", { modo: "Estrutura de concreto", itens: [{ chave: "IFCSLAB|L1" }, { chave: "IFCX|y" }] });
  assert.deepEqual(c.v.itens, [{ chave: "IFCSLAB|L1", grupo: "laje", laje: "macica", motivo: "fina" }]);
  respostaIA = { status: 401, corpo: {} }; assert.match((await pede("ia/classificar", { itens: [{ chave: "a" }] })).v.erro, /chave da IA/);
});
test("classificações salvas no servidor", async () => {
  const o = (m, b) => ({ method: m, body: JSON.stringify(b) });
  assert.deepEqual((await pede("classificacoes", null, o("PUT", { nome: "TQS", itens: { a: { group: "pilar" } } }))).v, { TQS: { a: { group: "pilar" } } });
  assert.deepEqual((await pede("classificacoes", null, o("DELETE", { nome: "TQS" }))).v, {});
});
test("aplicativo é servido e nada fora da pasta escapa", async () => {
  const cru = (path) => new Promise((ok) => request({ port: porta, host: "127.0.0.1", path }, (r) => { r.resume(); ok(r.statusCode); }).end());
  assert.equal(await cru("/?v=abc"), 200);
  for (const x of ["/../segredo.txt", "/%2e%2e/segredo.txt", "/..%2fsegredo.txt", "/%00", "/%zz", "//x"]) assert.equal(await cru(x), 404, x);
});

test("Tour virtual ao vivo: abre, transmite a posição, entra no link e fecha", async () => {
  const l = await link(), p = (await pede(`links/${l.codigo}/apresentar`, {})).v;
  const a = cliente(p, "Jonas", { dono: p.dono }); await a.t("entrou"); const b = cliente(p, "Ana"); await b.t("entrou");
  a.manda({ t: "tour", id: "tour1", v: { p: [0, 0, 0] } }); // sem tour aberto: ignorado
  a.manda({ t: "estado", partes: { tour: { id: "tour1", modelos: [{ sha: sha("outro") }] } } }); assert.match((await a.t("erro")).msg, /Tour virtual/);
  a.manda({ t: "estado", partes: { tour: { id: "tour1", modelos: [{ sha: sha(l.ifc), hints: { doors: {} } }] } } }); assert.equal((await b.t("estado")).partes.tour.id, "tour1");
  a.manda({ t: "tour", id: "velho", v: { p: [9, 9, 9] } }); a.manda({ t: "tour", id: "tour1", v: { p: [1, 2, 3] } }); assert.deepEqual((await b.t("tour")).v, { p: [1, 2, 3] });
  b.manda({ t: "tour", id: "tour1", v: { p: [7, 7, 7] } });
  const c = cliente(p, "Bia"); assert.deepEqual((await c.t("entrou")).partes.tour.estado, { p: [1, 2, 3] });
  a.manda({ t: "encerrar" }); await b.t("fim"); assert.deepEqual((await pede(`links/${l.codigo}`)).v.cena.tour.estado, { p: [1, 2, 3] });
});
test("Tour virtual servido no mesmo endereço; armazenamento ausente impede o início", async () => {
  assert.match(await (await fetch(`http://127.0.0.1:${porta}/ifc-visita-3d/?tour=x`)).text(), /tour/); assert.equal((await pede("estado")).v.tour, true);
  assert.equal((await fetch(`http://127.0.0.1:${porta}/ifc-visita-3d/nada.js`)).status, 404);
  await assert.rejects(criarServidor({ ...cfgDe(dir), dados: `${dir}/sem-disco`, marca: true }), /não está disponível/);
});
test("texturas do Tour: copia do site publicado e pula as que falham", async () => {
  const { baixarTexturas } = await import("../src/texturas.mjs"), { createServer } = await import("node:http");
  const h = createServer((q, r) => { if (q.url === "/lista.json") r.end(JSON.stringify({ texturas: [{ id: "piso", normal: false }, { id: "falta", normal: false }, { id: "../fora" }] })); else if (q.url.startsWith("/piso/")) r.end("img"); else { r.statusCode = 404; r.end(); } }); await new Promise((ok) => h.listen(0, ok));
  await baixarTexturas(`${dir}/tex`, `http://127.0.0.1:${h.address().port}/`); h.close();
  const { readFile } = await import("node:fs/promises"); assert.deepEqual(JSON.parse(await readFile(`${dir}/tex/lista.json`, "utf8")).texturas.map((t) => t.id), ["piso"]); assert.equal(await readFile(`${dir}/tex/piso/cor.webp`, "utf8"), "img");
});
