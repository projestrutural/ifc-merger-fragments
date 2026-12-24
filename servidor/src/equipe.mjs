// Quem pode criar links, apresentar e usar a IA.
// Na rede do escritório: qualquer um (a não ser com EXIGIR_SENHA_NA_REDE). Pela internet: só com a senha da equipe.
// Quem recebe um link abre a vista sem senha, de qualquer lugar.
import { createHmac } from "node:crypto";
import { isIP } from "node:net";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { codigo, Erro, igual } from "./util.mjs";

const VALE = 30 * 86_400_000, COOKIE = "ifm_equipe";
const REPASSE = ["x-forwarded-for", "x-forwarded-host", "forwarded", "x-real-ip", "cf-connecting-ip", "tailscale-funnel-request"];
const nome = (h) => String(h ?? "").toLowerCase().replace(/^\[([^\]]+)\](:\d+)?$/, "$1").replace(/^([^:]+):\d+$/, "$1");
export function ipPrivado(ip) {
  const v = String(ip ?? "").replace(/^::ffff:/, "");
  return /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(v) || v === "::1" || /^(fe[89ab]|f[cd])/i.test(v);
}
/** Nomes que só existem dentro da rede: IP particular, nome simples, .local, .lan… Um site de fora apontado para o IP do Pi não passa. */
export function hostLocal(h) { const n = nome(h); return isIP(n) ? ipPrivado(n) : n === "localhost" || /^[a-z0-9-]+(\.(local|lan|home|home\.arpa|internal))?$/.test(n); }

export class Equipe {
  constructor(cfg, exigirNaRede = false) { this.cfg = cfg; this.exigir = exigirNaRede; this.erros = { n: 0, ate: 0 }; }
  async iniciar() {
    await mkdir(this.cfg.dados, { recursive: true });
    const c = `${this.cfg.dados}/segredo`;
    try { this.segredo = (await readFile(c, "utf8")).trim(); } catch { /* primeira vez */ }
    if (!this.segredo) { this.segredo = codigo(32); await writeFile(c, this.segredo, { mode: 0o600 }); await chmod(c, 0o600); }
  }
  assinar(ate) { return createHmac("sha256", `${this.segredo}:${this.cfg.senhaEquipe}`).update(String(ate)).digest("base64url"); }
  daRede(req) { return !REPASSE.some((k) => req.headers[k] !== undefined) && ipPrivado(req.socket.remoteAddress) && hostLocal(req.headers.host); }
  pode(req) {
    if (!this.exigir && this.daRede(req)) return true;
    const v = /(?:^|;\s*)ifm_equipe=(\d+)\.([\w-]+)/.exec(req.headers.cookie ?? "");
    return !!(this.cfg.senhaEquipe && v && Number(v[1]) > Date.now() && igual(v[2], this.assinar(v[1])));
  }
  exigirEquipe(req) {
    if (this.pode(req)) return;
    if (!this.cfg.senhaEquipe) throw new Erro(403, "A senha da equipe ainda não foi definida neste servidor. No Raspberry Pi, use: sudo ifc-merger senha");
    throw new Erro(401, "Informe a senha da equipe para continuar.", { senha: true });
  }
  /** Poucas tentativas por minuto, no total: atrás de um túnel o endereço de quem tenta não é confiável. */
  entrar(req, senha) {
    const agora = Date.now();
    if (this.erros.ate > agora) throw new Erro(429, "Muitas tentativas erradas. Aguarde 1 minuto.");
    if (!this.cfg.senhaEquipe) this.exigirEquipe(req);
    if (!igual(String(senha ?? "").trim(), this.cfg.senhaEquipe)) {
      if (++this.erros.n >= 8) this.erros = { n: 0, ate: agora + 60_000 };
      throw new Erro(403, "Senha incorreta.");
    }
    this.erros.n = 0;
    const ate = agora + VALE, seguro = req.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
    return `${COOKIE}=${ate}.${this.assinar(ate)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${VALE / 1000}${seguro}`;
  }
  /** Pedidos feitos por outro site aberto no mesmo navegador são recusados. */
  mesmaOrigem(req) {
    const o = req.headers.origin; if (!o) return req.headers["sec-fetch-site"] !== "cross-site";
    try { const h = new URL(o).host; return h === req.headers.host || (!!this.cfg.enderecoPublico && h === new URL(this.cfg.enderecoPublico).host); } catch { return false; }
  }
}
