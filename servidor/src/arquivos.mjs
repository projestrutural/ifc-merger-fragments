// Arquivos dos modelos no disco, guardados pelo SHA-256 do conteúdo original: o mesmo modelo em vários links ocupa espaço uma vez.
// O IFC chega comprimido (gzip) e fica assim no cartão; o servidor confere o conteúdo ao receber.
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readdir, rename, rm, stat, statfs, utimes } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createGunzip } from "node:zlib";
import { pipeline } from "node:stream/promises";
import { Transform, Writable } from "node:stream";
import { codigo, ehSha, Erro, filas, sha256 } from "./util.mjs";

const DIA = 86_400_000;
export class Arquivos {
  constructor(cfg) { this.cfg = cfg; this.dir = `${cfg.dados}/arquivos`; this.bilhetes = new Map(); this.fila = filas(); }
  async iniciar() { await mkdir(this.dir, { recursive: true }); for (const n of await readdir(this.dir)) if (n.endsWith(".tmp")) await rm(`${this.dir}/${n}`, { force: true }); }
  async achar(sha) {
    if (!ehSha(sha)) return null;
    for (const gz of [true, false]) { const c = `${this.dir}/${sha}${gz ? ".gz" : ".bin"}`; try { const s = await stat(c); return { caminho: c, tamanho: s.size, gz }; } catch { /* próximo */ } }
    return null;
  }
  /** Valida a lista, diz o que falta enviar e entrega um bilhete de envio (2 h) só para esses arquivos. */
  async preparar(lista) {
    const faltam = [], vistos = new Set();
    let soma = 0;
    for (const a of lista) {
      if (vistos.has(a.sha)) continue; vistos.add(a.sha);
      const f = await this.achar(a.sha);
      if (f) { const t = new Date(); await utimes(f.caminho, t, t).catch(() => {}); continue; } // renova: a limpeza não o leva antes de o link ficar pronto
      faltam.push(a); soma += a.tamanho;
    }
    await this.espaco(soma);
    for (const [k, b] of this.bilhetes) if (b.ate < Date.now()) this.bilhetes.delete(k);
    const envio = codigo(24);
    this.bilhetes.set(envio, { ate: Date.now() + 2 * 3600_000, arquivos: new Map(faltam.map((a) => [a.sha, a.tamanho])) });
    return { envio, faltam: faltam.map((a) => a.sha) };
  }
  async espaco(precisa) {
    const s = await statfs(this.dir).catch(() => null);
    if (s && s.bavail * s.bsize - precisa < this.cfg.reservaDisco) throw new Erro(507, "O servidor está sem espaço em disco para guardar estes modelos. Apague links antigos ou use um disco maior.");
  }
  /** Recebe uma parte do arquivo (os túneis de internet limitam cada envio a cerca de 100 MB). Devolve quanto já chegou;
   *  com a última parte, confere o conteúdo inteiro antes de aceitar. */
  receber(sha, envio, gz, inicio, total, req) { return this.fila(`${envio}:${sha}`, () => this.parte(sha, envio, gz, inicio, total, req)); }
  async parte(sha, envio, gz, inicio, total, req) {
    const b = this.bilhetes.get(String(envio));
    const tamanho = b && b.ate > Date.now() ? b.arquivos.get(sha) : undefined;
    if (tamanho === undefined) throw new Erro(403, "Envio não autorizado ou vencido. Crie o link de novo.");
    if (!Number.isInteger(inicio) || !Number.isInteger(total) || inicio < 0 || total < 1) throw new Erro(400, "Envio inválido.");
    if (total > tamanho * 1.01 + 65_536 || (!gz && total !== tamanho)) throw new Erro(413, "O arquivo é maior do que o informado.");
    if (await this.achar(sha)) { req.resume(); return { recebido: total, pronto: true }; }
    const tmp = `${this.dir}/${sha}.${sha256(String(envio)).slice(0, 12)}.tmp`;
    const tem = (await stat(tmp).catch(() => null))?.size ?? 0;
    if (inicio !== tem) { req.resume(); return { recebido: tem, pronto: false }; } // o navegador continua de onde parou
    let n = tem;
    const cabe = new Transform({ transform(c, _e, ok) { n += c.length; if (n > total) ok(new Erro(413, "O arquivo é maior do que o informado.")); else ok(null, c); } });
    try { await pipeline(req, cabe, createWriteStream(tmp, { flags: "a", mode: 0o600 })); }
    catch (e) {
      if (e instanceof Erro) { await rm(tmp, { force: true }); throw e; }
      if (e?.code === "ENOSPC") { await rm(tmp, { force: true }); throw new Erro(507, "O servidor ficou sem espaço em disco."); }
      throw new Erro(400, "O envio foi interrompido."); // o que chegou fica guardado para continuar
    }
    if (n < total) return { recebido: n, pronto: false };
    const h = createHash("sha256"); let bruto = 0;
    const medir = new Writable({ write(c, _e, ok) { bruto += c.length; if (bruto > tamanho) { ok(new Erro(413, "O arquivo é maior do que o informado.")); return; } h.update(c); ok(); } });
    try {
      if (gz) await pipeline(createReadStream(tmp), createGunzip(), medir); else await pipeline(createReadStream(tmp), medir);
      if (bruto !== tamanho || h.digest("hex") !== sha) throw new Erro(422, "O arquivo chegou incompleto ou alterado. Tente de novo.");
    } catch (e) { await rm(tmp, { force: true }); throw e instanceof Erro ? e : new Erro(422, "O arquivo chegou corrompido. Tente de novo."); }
    await rename(tmp, `${this.dir}/${sha}${gz ? ".gz" : ".bin"}`);
    return { recebido: total, pronto: true };
  }
  async servir(sha, res) {
    const f = await this.achar(sha);
    if (!f) throw new Erro(404, "Um dos arquivos não está mais disponível.");
    res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Length": f.tamanho, "X-Gz": f.gz ? "1" : "0", "Cache-Control": "private, no-store" });
    await pipeline(createReadStream(f.caminho), res).catch(() => {}); // quem baixava fechou a página
  }
  /** Apaga o que nenhum link nem apresentação usa (com 1 dia de folga para envios em andamento). */
  async limpar(usados, folga = DIA) {
    let n = 0;
    for (const nome of await readdir(this.dir)) {
      if (usados.has(nome.slice(0, 64)) && !nome.endsWith(".tmp")) continue;
      const c = `${this.dir}/${nome}`, s = await stat(c).catch(() => null);
      if (s && Date.now() - s.mtimeMs > folga) { await rm(c, { force: true }); n++; }
    }
    return n;
  }
}
/** Lista de arquivos vinda do navegador: só o que tem forma correta. */
export function lerLista(v, limite) {
  if (!Array.isArray(v) || !v.length || v.length > 60) throw new Erro(400, "Lista de arquivos inválida.");
  return v.map((a) => {
    if (!a || !ehSha(a.sha) || !["ifc", "frag", "meta", "zip"].includes(a.tipo) || !Number.isInteger(a.tamanho) || a.tamanho < 1) throw new Erro(400, "Lista de arquivos inválida.");
    if (a.tamanho > limite) throw new Erro(413, `Um dos arquivos passa do limite de ${Math.round(limite / 1048576)} MB deste servidor.`);
    return { sha: a.sha, tipo: a.tipo, tamanho: a.tamanho };
  });
}
