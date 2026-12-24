// Links de vista (30 dias): um arquivo JSON por link, com a cena e a lista de arquivos que ela usa.
import { mkdir, readdir, rm } from "node:fs/promises";
import { codigo, ehCodigo, ehSha, Erro, filas, gravarJson, igual, lerJson, sha256, texto } from "./util.mjs";
import { lerLista } from "./arquivos.mjs";

export const PARTES = ["modelos", "corte", "rascunhos", "geo", "pareceres", "tint", "nivel", "texturas", "chao", "tour"];
/** Tour virtual aberto na cena: quais modelos, na ordem de quem abriu, e onde o visitante está (`estado`, que o servidor não interpreta). */
export function lerTour(t, permitidos) {
  if (t === null || t === undefined) return null;
  if (typeof t !== "object" || typeof t.id !== "string" || !/^[\w-]{4,40}$/.test(t.id) || !Array.isArray(t.modelos) || !t.modelos.length || t.modelos.length > 20 || !t.modelos.every((m) => m && permitidos.has(m.sha))) throw new Erro(400, "O Tour virtual cita um modelo que não foi enviado.");
  return t;
}
/** Link de download de um arquivo só (o IFC gerado ou o pacote .zip), para o "Enviar…": a cena leva apenas o arquivo. */
function lerArquivo(v, permitidos) {
  const a = v.arquivo, nome = typeof a?.nome === "string" ? a.nome.trim() : "";
  if (v.modelos !== undefined || !a || typeof a !== "object" || !ehSha(a.sha) || !permitidos.has(a.sha) || permitidos.size !== 1 || !nome || nome.length > 200 || /[\\/]/.test(nome)) throw new Erro(400, "O arquivo do link veio inválido.");
  return { sha: a.sha, nome };
}
/** Só as partes conhecidas da cena, com cada modelo apontando para arquivos autorizados. */
export function lerCena(v, permitidos) {
  if (v && typeof v === "object" && v.arquivo !== undefined) return { arquivo: lerArquivo(v, permitidos) };
  if (!v || typeof v !== "object" || !Array.isArray(v.modelos) || !v.modelos.length) throw new Erro(400, "A cena veio vazia ou inválida.");
  const c = {};
  for (const k of PARTES) if (v[k] !== undefined) c[k] = v[k];
  c.modelos = lerModelos(v.modelos, permitidos);
  if (v.tour !== undefined) c.tour = lerTour(v.tour, permitidos);
  c.vista = v.vista && typeof v.vista === "object" ? v.vista : null;
  return c;
}
export function lerModelos(l, permitidos) {
  if (!Array.isArray(l) || l.length > 20) throw new Erro(400, "São aceitos até 20 modelos por link.");
  for (const m of l) if (!m || !ehSha(m.sha) || !ehSha(m.frag) || (m.meta && !ehSha(m.meta)) || ![m.sha, m.frag, m.meta].every((s) => !s || permitidos.has(s))) throw new Erro(400, "A cena cita um arquivo que não foi enviado.");
  return l;
}
export const arquivosDaCena = (modelos) => new Set(modelos.flatMap((m) => [m.sha, m.frag, m.meta].filter(Boolean)));

export class Links {
  constructor(cfg, arquivos) { this.cfg = cfg; this.arq = arquivos; this.dir = `${cfg.dados}/links`; this.fila = filas(); }
  async iniciar() { await mkdir(this.dir, { recursive: true }); }
  caminho(c) { if (!ehCodigo(c)) throw new Erro(404, "Link inválido ou vencido."); return `${this.dir}/${c}.json`; }
  async ler(c) { const l = await lerJson(this.caminho(c)); return l && Date.parse(l.expira) > Date.now() ? l : null; }
  async pronto(c) { const l = await this.ler(c); if (!l?.pronto) throw new Erro(404, "Link inválido ou vencido."); return l; }
  async criar(corpo) {
    const lista = lerLista(corpo.arquivos, this.cfg.limiteArquivo), cena = lerCena(corpo.cena, new Set(lista.map((a) => a.sha)));
    const envio = await this.arq.preparar(lista);
    const c = codigo(16), apagar = codigo(24), agora = Date.now();
    const l = { codigo: c, apagar: sha256(apagar), criado: new Date(agora).toISOString(), expira: new Date(agora + this.cfg.diasLink * 86_400_000).toISOString(), pronto: false, titulo: texto(corpo.titulo, 200) || "Projeto", arquivos: lista, cena };
    await gravarJson(this.caminho(c), l);
    return { codigo: c, apagar, expira: l.expira, ...envio };
  }
  async dono(c, apagar) { const l = await this.ler(c); if (!l || !igual(l.apagar, sha256(String(apagar)))) throw new Erro(404, "Link não encontrado (já foi apagado ou venceu)."); return l; }
  concluir(c, apagar) {
    return this.fila(c, async () => {
      const l = await this.dono(c, apagar);
      for (const a of l.arquivos) if (!(await this.arq.achar(a.sha))) throw new Erro(409, "Ainda falta enviar um dos arquivos.");
      await gravarJson(this.caminho(c), { ...l, pronto: true });
    });
  }
  apagar(c, chave) { return this.fila(c, async () => { await this.dono(c, chave); await rm(this.caminho(c), { force: true }); }); }
  async abrir(c) { const l = await this.pronto(c); return { titulo: l.titulo, expira: l.expira, cena: l.cena, arquivos: l.arquivos }; }
  /** Estado final de uma apresentação passa a ser o conteúdo do link. */
  atualizar(c, cena, extras) {
    return this.fila(c, async () => {
      const l = await this.ler(c); if (!l) return false;
      const todos = new Map([...l.arquivos, ...extras].map((a) => [a.sha, a])), usa = arquivosDaCena(cena.modelos);
      if (![...usa].every((s) => todos.has(s))) return false;
      await gravarJson(this.caminho(c), { ...l, cena, arquivos: [...usa].map((s) => todos.get(s)) });
      return true;
    });
  }
  /** Apaga os vencidos e devolve os arquivos ainda usados. */
  async limpar() {
    const usados = new Set();
    for (const n of await readdir(this.dir)) {
      const c = `${this.dir}/${n}`;
      if (!n.endsWith(".json")) { await rm(c, { force: true }); continue; }
      const l = await lerJson(c);
      if (!l) continue; // ilegível: fica para inspeção
      const vencido = Date.parse(l.expira) <= Date.now(), abandonado = !l.pronto && Date.now() - Date.parse(l.criado) > 86_400_000;
      if (vencido || abandonado) await rm(c, { force: true }); else l.arquivos.forEach((a) => usados.add(a.sha));
    }
    return usados;
  }
}
