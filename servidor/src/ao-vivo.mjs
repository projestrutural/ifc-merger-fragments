// Apresentação ao vivo: uma sala por apresentação. O servidor guarda o último estado (modelos, corte, rascunhos, vista),
// então quem entra ou volta recebe tudo na hora, e só quem conduz consegue mudar a vista dos outros.
import { randomInt } from "node:crypto";
import { mkdir, readdir, rm } from "node:fs/promises";
import { WebSocketServer } from "ws";
import { codigo, Erro, filas, gravarJson, igual, lerJson, sha256, texto } from "./util.mjs";
import { lerModelos, lerTour, PARTES } from "./links.mjs";
import { lerLista } from "./arquivos.mjs";

const ALFABETO = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ", HORAS = 12;
const novoPin = () => Array.from({ length: 4 }, () => ALFABETO[randomInt(ALFABETO.length)]).join("");

export class AoVivo {
  constructor(cfg, links, arquivos) { this.cfg = cfg; this.links = links; this.arq = arquivos; this.dir = `${cfg.dados}/apresentacoes`; this.salas = new Map(); this.fila = filas(); this.travas = new Map(); }
  async iniciar() {
    await mkdir(this.dir, { recursive: true });
    for (const n of await readdir(this.dir)) {
      if (!n.endsWith(".json")) { await rm(`${this.dir}/${n}`, { force: true }); continue; }
      const s = await lerJson(`${this.dir}/${n}`); if (!s) continue;
      this.salas.set(s.id, { ...s, membros: new Map(), condutor: null, ociosaDesde: Date.now(), espera: null });
    }
    this.relogio = setInterval(() => void this.vigiar().catch((e) => console.error("apresentações:", e.message)), 15_000);
    this.relogio.unref();
  }
  gravar(s) { const { membros: _m, condutor: _c, espera: _e, ociosaDesde: _o, sujo: _s, ultimo: _u, ...d } = s; return this.fila(s.id, () => (this.salas.get(s.id) === s ? gravarJson(`${this.dir}/${s.id}.json`, d) : undefined)); }
  ativas(c) { return [...this.salas.values()].filter((s) => s.link === c && Date.parse(s.expira) > Date.now()); }
  async comecar(c) {
    const l = await this.links.pronto(c), id = codigo(16), vivas = this.ativas(c);
    let pin = novoPin();
    for (let k = 0; k < 20 && vivas.some((s) => igual(s.pin, sha256(`${s.id}:${pin}`))); k++) pin = novoPin();
    const dono = codigo(24), chave = codigo(32);
    const s = { id, link: c, pin: sha256(`${id}:${pin}`), chave, dono: sha256(dono), expira: new Date(Date.now() + HORAS * 3600_000).toISOString(), arquivos: [], partes: Object.fromEntries(PARTES.filter((k) => l.cena[k] !== undefined).map((k) => [k, l.cena[k]])), vista: l.cena.vista ?? null, selecao: null, aplicado: true, membros: new Map(), condutor: null, ociosaDesde: Date.now(), espera: null };
    this.salas.set(id, s); await this.gravar(s);
    return { id, pin, chave, dono, expira: s.expira };
  }
  entrar(c, pin) {
    const t = this.travas.get(c) ?? { n: 0, ate: 0 };
    if (t.ate > Date.now()) throw new Erro(429, "Muitas tentativas erradas. Aguarde 1 minuto.");
    const s = this.ativas(c).find((x) => igual(x.pin, sha256(`${x.id}:${pin}`)));
    if (s) { this.travas.delete(c); return { id: s.id, chave: s.chave, expira: s.expira }; }
    if (this.ativas(c).length) { t.n++; if (t.n >= 5) { t.n = 0; t.ate = Date.now() + 60_000; } this.travas.set(c, t); }
    throw new Erro(403, "Código inválido ou expirado.");
  }
  sala(id, chave) { const s = this.salas.get(String(id)); if (!s || Date.parse(s.expira) <= Date.now() || !igual(s.chave, chave)) throw new Erro(410, "Apresentação encerrada."); return s; }
  async permitidos(s) { const l = await this.links.ler(s.link); return new Set([...(l?.arquivos ?? []), ...s.arquivos].map((a) => a.sha)); }
  async podeBaixar(id, chave, sha) { return (await this.permitidos(this.sala(id, chave))).has(sha); }
  /** Modelo novo durante a apresentação: só quem está conduzindo envia. */
  async anexar(id, corpo) {
    const s = this.sala(id, corpo.chave), uid = sha256(String(corpo.sessao)).slice(0, 12);
    if (s.condutor !== uid || !s.membros.has(uid)) throw new Erro(403, "Só quem está conduzindo envia modelos aos participantes.");
    const lista = lerLista(corpo.arquivos, this.cfg.limiteArquivo);
    if (s.arquivos.length + lista.length > 200) throw new Erro(413, "Muitos arquivos nesta apresentação.");
    const r = await this.arq.preparar(lista);
    const tem = new Set(s.arquivos.map((a) => a.sha));
    s.arquivos.push(...lista.filter((a) => !tem.has(a.sha)));
    await this.gravar(s);
    return r;
  }
  // ---- conexões ----
  ligar(servidor, equipe) {
    this.wss = new WebSocketServer({ noServer: true, maxPayload: 48 * 1024 * 1024, perMessageDeflate: false });
    servidor.on("upgrade", (req, sock, head) => {
      if (new URL(req.url, "http://x").pathname !== "/api/ao-vivo" || !equipe.mesmaOrigem(req)) { sock.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n"); return; }
      this.wss.handleUpgrade(req, sock, head, (ws) => this.conexao(ws));
    });
    this.pulso = setInterval(() => { for (const ws of this.wss.clients) { if (ws.morto) { ws.terminate(); continue; } ws.morto = true; ws.ping(); } }, 20_000);
    this.pulso.unref();
  }
  conexao(ws) {
    let sala = null, uid = "";
    const prazo = setTimeout(() => ws.close(4001, "sem entrada"), 10_000);
    ws.on("pong", () => { ws.morto = false; });
    ws.on("error", () => ws.terminate());
    let ordem = Promise.resolve();
    ws.on("message", (dado) => { ws.morto = false; ordem = ordem.then(async () => {
      let m; try { m = JSON.parse(String(dado)); } catch { return; }
      if (!m || typeof m !== "object") return;
      if (!sala) {
        if (m.t !== "entrar") return;
        try { sala = this.sala(m.id, m.chave); } catch { this.para(ws, { t: "fim", motivo: "A apresentação já foi encerrada." }); ws.close(); return; }
        if (typeof m.sessao !== "string" || m.sessao.length < 16 || (sala.membros.size >= 60)) { ws.close(4002, "recusado"); return; }
        clearTimeout(prazo);
        uid = sha256(m.sessao).slice(0, 12);
        sala.membros.get(uid)?.ws.close(4003, "aberta em outra janela");
        const anfitriao = !!m.dono && igual(sala.dono, sha256(String(m.dono)));
        sala.membros.set(uid, { ws, nome: texto(m.nome, 40).trim() || "Convidado", anfitriao });
        if (sala.condutor === uid && sala.espera) { clearTimeout(sala.espera); sala.espera = null; }
        if (anfitriao && !sala.condutor) this.conduzir(sala, uid);
        this.para(ws, { t: "entrou", uid, partes: sala.partes, vista: sala.vista, selecao: sala.selecao, condutor: sala.condutor, expira: sala.expira });
        this.pessoas(sala);
        return;
      }
      if (this.salas.get(sala.id) !== sala || sala.membros.get(uid)?.ws !== ws) return;
      await this.mensagem(sala, uid, m);
    }).catch((e) => { if (e instanceof Erro) this.para(ws, { t: "erro", msg: e.message }); else console.error("ao vivo:", e); }); });
    ws.on("close", () => {
      clearTimeout(prazo);
      if (!sala || sala.membros.get(uid)?.ws !== ws) return;
      sala.membros.delete(uid);
      if (sala.condutor === uid && !sala.espera) sala.espera = setTimeout(() => { sala.espera = null; if (!sala.membros.has(uid) && sala.condutor === uid) this.conduzir(sala, [...sala.membros].find(([, x]) => x.anfitriao)?.[0] ?? null); }, this.cfg.esperaCondutor);
      this.pessoas(sala);
    });
  }
  async mensagem(s, uid, m) {
    const eu = s.membros.get(uid), conduz = s.condutor === uid;
    switch (m.t) {
      case "vista": if (conduz && m.v && typeof m.v === "object") { s.vista = m.v; s.sujo = true; this.todos(s, { t: "vista", v: m.v }, uid, true); } break;
      case "selecao": if (conduz) { s.selecao = m.s ?? null; this.todos(s, { t: "selecao", s: s.selecao }, uid); } break;
      case "estado": {
        if (!conduz || !m.partes || typeof m.partes !== "object") break;
        const p = {}; for (const k of PARTES) if (k in m.partes) p[k] = m.partes[k];
        if (p.modelos) lerModelos(p.modelos, await this.permitidos(s));
        if (p.tour) p.tour = lerTour(p.tour, await this.permitidos(s));
        if (s.condutor !== uid) break;
        Object.assign(s.partes, p); s.sujo = true;
        this.todos(s, { t: "estado", partes: p }, uid); break;
      }
      case "tour": { // posição no Tour virtual, até 10 vezes por segundo
        const t = s.partes.tour;
        if (conduz && t && m.id === t.id && m.v && typeof m.v === "object") { t.estado = m.v; s.sujo = true; this.todos(s, { t: "tour", id: t.id, v: m.v }, uid, true); } break;
      }
      case "sincronizar": this.para(eu.ws, { t: "estado", partes: s.partes }); if (s.vista) this.para(eu.ws, { t: "vista", v: s.vista }); this.para(eu.ws, { t: "selecao", s: s.selecao }); break;
      case "pedir": if (!s.condutor) this.conduzir(s, uid); else if (!conduz) { const c = s.membros.get(s.condutor); if (c) this.para(c.ws, { t: "pedido", uid, nome: eu.nome }); else this.para(eu.ws, { t: "recusado", motivo: "Quem conduz está sem conexão. Tente de novo em instantes." }); } break;
      case "aceitar": if (conduz && s.membros.has(m.uid)) this.conduzir(s, m.uid); break;
      case "recusar": if (conduz && s.membros.has(m.uid)) this.para(s.membros.get(m.uid).ws, { t: "recusado", motivo: "O apresentador recusou o pedido para conduzir." }); break;
      case "retomar": if (eu.anfitriao) this.conduzir(s, uid); break; // quem criou a apresentação sempre pode voltar a conduzir
      case "encerrar": if (eu.anfitriao) await this.encerrar(s); break;
    }
  }
  conduzir(s, uid) { if (s.espera) { clearTimeout(s.espera); s.espera = null; } s.condutor = uid; s.ociosaDesde = uid ? 0 : Date.now(); this.todos(s, { t: "condutor", uid }); }
  para(ws, m) { if (ws.readyState === 1) ws.send(JSON.stringify(m)); }
  /** Quem está com a internet lenta pula posições da câmera em vez de acumular atraso. */
  todos(s, m, menos, podePular = false) { const t = JSON.stringify(m); for (const [u, x] of s.membros) if (u !== menos && x.ws.readyState === 1 && !(podePular && x.ws.bufferedAmount > 65_536)) x.ws.send(t); }
  pessoas(s) { this.todos(s, { t: "pessoas", condutor: s.condutor, lista: [...s.membros].map(([uid, x]) => ({ uid, nome: x.nome, anfitriao: x.anfitriao })) }); if (!s.membros.size) s.ociosaDesde ||= Date.now(); }
  async aplicar(s) { if (s.aplicado && !s.sujo) return; const ok = await this.links.atualizar(s.link, { ...s.partes, vista: s.vista }, s.arquivos); if (ok) { s.aplicado = true; s.sujo = false; } }
  async encerrar(s, motivo = "A apresentação foi encerrada.") {
    if (this.salas.get(s.id) !== s) return;
    if (s.partes.modelos?.length) await this.aplicar(s).catch((e) => console.error("estado final:", e.message));
    this.salas.delete(s.id); clearTimeout(s.espera);
    this.todos(s, { t: "fim", motivo });
    for (const x of s.membros.values()) x.ws.close(1000);
    await this.fila(s.id, () => rm(`${this.dir}/${s.id}.json`, { force: true }));
  }
  async doLink(c) { for (const s of [...this.salas.values()]) if (s.link === c) { s.aplicado = true; s.sujo = false; await this.encerrar(s, "O link desta apresentação foi apagado."); } }
  /** Grava o estado, passa-o para o link depois de 2 min sem ninguém conduzindo e fecha as vencidas (12 h). */
  async vigiar() {
    for (const s of [...this.salas.values()]) {
      if (Date.parse(s.expira) <= Date.now()) { await this.encerrar(s, "O código da apresentação venceu (12 horas)."); continue; }
      const parada = s.ociosaDesde && Date.now() - s.ociosaDesde > this.cfg.ociosa;
      if (parada && (s.sujo || !s.aplicado) && s.partes.modelos?.length) { await this.aplicar(s); await this.gravar(s); }
      else if (s.sujo && Date.now() - (s.ultimo ?? 0) > 30_000) { s.ultimo = Date.now(); s.aplicado = false; await this.gravar(s); }
    }
  }
  usados() { return new Set([...this.salas.values()].flatMap((s) => s.arquivos.map((a) => a.sha))); }
  async fechar() { clearInterval(this.relogio); clearInterval(this.pulso); for (const s of this.salas.values()) { clearTimeout(s.espera); if (s.sujo) { s.aplicado = false; await this.gravar(s); } } for (const ws of this.wss?.clients ?? []) ws.terminate(); }
}
