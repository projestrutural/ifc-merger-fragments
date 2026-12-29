// The Supabase project as the server of the app. Address and publishable key come from public/nuvem.json; both are public by
// design, and what each person may do is decided in the database (supabase/migrations).
// Two sessions: a visitor one (anonymous, made on demand), which opens links and takes part in presentations, and the
// person's account (e-mail and password), which creates links and starts presentations. Anyone can sign up and make as many
// links as the administrator allows (one at first); accounts of the team have no limit and use the AI.
import { createClient, type RealtimeChannel, type SupabaseClient } from "@supabase/supabase-js";
import { sha256Of } from "../lib/sha256";
import { Usage } from "./usage";
import { Refused } from "./refused";
import { dropModel, keepModel, keptModel } from "../lib/model-store";
import type { Brand, Guest, CarPose, GuestPose } from "../lib/tour-link";
import type { SameViews, ViewKey } from "../lib/tour-link";
import { ApiError, type Access, type Meet, type MeetEvents, type Room, type ServerInfo } from "./api";

export interface CloudConfig { url: string; chave: string; /** a computer is on, calculating the pictures of the tour (imagens/) */ imagens?: boolean }
const PART = 32 * 1024 * 1024; // the free plan refuses files above 50 MB
const BUCKET = "modelos";
const NET = "Sem conexão com o servidor. Confira a rede e tente de novo.";

const HOME = () => new URL(".", document.baseURI).href;
/** Messages of Supabase Auth, in the words of the app. */
const authError = (e: { code?: string; status?: number; message: string }) => new ApiError(!e.status ? NET : ({
  invalid_credentials: "E-mail ou senha incorretos.", email_not_confirmed: "Este e-mail ainda não foi confirmado. Abra a mensagem que enviamos ou peça outra abaixo.",
  user_already_exists: "Este e-mail já tem conta. Use Entrar ou Esqueci a senha.", email_exists: "Este e-mail já tem conta. Use Entrar ou Esqueci a senha.",
  weak_password: "Escolha uma senha mais forte, com 8 caracteres ou mais.", same_password: "A senha nova precisa ser diferente da anterior.", email_address_invalid: "Este e-mail não é válido.",
  email_address_not_authorized: "O envio de e-mails ainda não foi ativado neste servidor. Avise em bim@projestrutural.com.br.", over_email_send_rate_limit: "Muitos e-mails enviados agora. Tente de novo mais tarde.", over_request_rate_limit: "Muitas tentativas. Aguarde alguns minutos.",
  signup_disabled: "A criação de contas está desligada. Fale com bim@projestrutural.com.br.", otp_expired: "Este link venceu ou já foi usado. Peça outro.",
} as Record<string, string>)[e.code ?? ""] ?? (e.status >= 500 ? "O servidor não conseguiu enviar o e-mail agora. Tente mais tarde ou avise em bim@projestrutural.com.br." : e.message), e.status ?? 0);

export class Cloud {
  /** To the statistics of the link, as the account that is signed in or as a visitor. Leaving the page, only a `fetch` that outlives it arrives. */
  readonly usage = new Usage(async (args, last) => {
    const who = (await this.team.auth.getSession()).data.session ? this.team : this.visitor, token = await this.token(who);
    const r = await fetch(`${this.c.url}/rest/v1/rpc/registrar_uso`, { method: "POST", keepalive: last, headers: { "Content-Type": "application/json", apikey: this.c.chave, Authorization: `Bearer ${token}` }, body: JSON.stringify(args) });
    if (!r.ok) throw Object.assign(new Error(`registrar_uso ${r.status}`), { gone: r.status === 404 || r.status === 400 });
  });
  /** What the limits of the free plan refused, for the Dashboard. Only with a session that already exists: being refused never creates a visitor. */
  readonly refused = new Refused(async (p_itens) => {
    const token = ((await this.team.auth.getSession()).data.session ?? (await this.visitor.auth.getSession()).data.session)?.access_token; if (!token) return false;
    const r = await fetch(`${this.c.url}/rest/v1/rpc/registrar_recusas`, { method: "POST", headers: { "Content-Type": "application/json", apikey: this.c.chave, Authorization: `Bearer ${token}` }, body: JSON.stringify({ p_itens }) });
    return r.ok;
  });
  private visitor: SupabaseClient; private team: SupabaseClient; private entering: Promise<void> | null = null; private uploads = new Map<string, SupabaseClient>();
  constructor(private c: CloudConfig) {
    const make = (name: string) => createClient(c.url, c.chave, { auth: { storageKey: `ifm-nuvem-${name}`, detectSessionInUrl: false }, global: { fetch: this.refused.fetch } });
    this.visitor = make("visitante"); this.team = make("equipe");
  }
  async info(): Promise<ServerInfo> {
    const base = { servidor: "supabase", versao: "1", ia: true, tour: true, tourUrl: "../ifc-visita-3d/", imagens: !!this.c.imagens, enderecoPublico: new URL(".", document.baseURI).href.replace(/\/$/, "") };
    const { data } = await this.team.auth.getSession();
    if (data.session) try { const a = await this.rpc<{ equipe: boolean; diasLink: number; limiteArquivoMB: number }>("minha_conta", {}, this.team); return { ...base, ...a }; } catch { /* asked again when needed */ }
    return { ...base, equipe: false, diasLink: 30, limiteArquivoMB: 600, email: null };
  }
  private async token(who: SupabaseClient): Promise<string> {
    let { data } = await who.auth.getSession();
    if (!data.session && who === this.visitor) {
      this.entering ??= who.auth.signInAnonymously().then(({ error }) => { if (error) throw new ApiError(error.status === 429 ? "Muitos acessos novos desta rede agora. Tente de novo em alguns minutos." : `Não foi possível entrar como visitante: ${error.message}`, error.status ?? 0); }).finally(() => { this.entering = null; });
      await this.entering; ({ data } = await who.auth.getSession());
    }
    if (!data.session) throw new ApiError("Entre com a sua conta para continuar.", 403, true);
    return data.session.access_token;
  }
  async rpc<T>(name: string, args: Record<string, unknown> = {}, who = this.visitor): Promise<T> {
    await this.token(who);
    const { data, error, status } = await who.rpc(name, args);
    if (error) {
      if (!status) throw new ApiError(NET, 0);
      const ours = /^PT\d{3}$/.test(error.code), st = ours ? Number(error.code.slice(2)) : status; if (!ours) console.error(`${name}:`, error);
      throw new ApiError(ours ? error.message : `O servidor respondeu ${status}.`, st, who === this.team && st === 401);
    }
    const v = data as T & { erro?: string; status?: number } | null; if (v && typeof v === "object" && typeof v.erro === "string") throw new ApiError(v.erro, v.status ?? 400);
    return v as T;
  }
  private keep<T extends { envio: string }>(r: T, who: SupabaseClient): T { this.uploads.set(r.envio, who); return r; }

  async api<T>(path: string, body: Record<string, any> = {}, method = "GET"): Promise<T> {
    const p = path.split("/"), ok = { ok: true } as T, t = this.team;
    if (path === "entrar") {
      const { error } = await t.auth.signInWithPassword({ email: String(body.email ?? "").trim(), password: String(body.senha ?? "") });
      if (error) throw authError(error); return ok;
    }
    if (path === "conta") return await this.info() as T;
    if (path === "conta/sair") { await t.auth.signOut({ scope: "local" }); return ok; }
    const email = String(body.email ?? "").trim();
    if (path === "conta/criar") {
      const { data, error } = await t.auth.signUp({ email, password: String(body.senha ?? ""), options: { emailRedirectTo: HOME() } }); if (error) throw authError(error);
      if (data.user && !data.user.identities?.length) throw authError({ code: "user_already_exists", status: 422, message: "" }); // Supabase hides it, so that nobody finds out who has an account
      return { entrou: !!data.session } as T;
    }
    if (path === "conta/reenviar") { const { error } = await t.auth.resend({ type: "signup", email, options: { emailRedirectTo: HOME() } }); if (error) throw authError(error); return ok; }
    if (path === "conta/esqueci") { const { error } = await t.auth.resetPasswordForEmail(email, { redirectTo: HOME() }); if (error) throw authError(error); return ok; }
    if (path === "conta/nova-senha") {
      const s = await t.auth.setSession({ access_token: String(body.acesso), refresh_token: String(body.renova) }); if (s.error) throw authError({ code: "otp_expired", status: 403, message: "" });
      const { error } = await t.auth.updateUser({ password: String(body.senha ?? "") }); if (error) throw authError(error); return ok;
    }
    if (path === "links") { await this.sweep(); return this.keep(await this.rpc<T & { envio: string }>("criar_link", { p_titulo: body.titulo, p_arquivos: body.arquivos, p_cena: body.cena }, t), t); }
    if (p[0] === "links" && p.length === 2) { const r = await this.rpc<T>("abrir_link", { p_codigo: p[1] }); this.usage.open(p[1]!); return r; }
    if (p[0] === "links" && p[2] === "concluir") { await this.rpc("concluir_link", { p_codigo: p[1], p_apagar: body.apagar }); return ok; }
    if (p[0] === "links" && p[2] === "apagar") { await this.rpc("apagar_link", { p_codigo: p[1], p_apagar: body.apagar }); if ((await t.auth.getSession()).data.session) void this.sweep(); return ok; }
    if (p[0] === "links" && p[2] === "entrar") return this.rpc<T>("entrar_apresentacao", { p_codigo: p[1], p_pin: body.pin });
    // Whoever presents takes part like everybody else, as a visitor; `dono` tells the room who created it.
    if (p[0] === "links" && p[2] === "apresentar") { const r = await this.rpc<T & { pin: string }>("comecar_apresentacao", { p_codigo: p[1] }, t); await this.rpc("entrar_apresentacao", { p_codigo: p[1], p_pin: r.pin }); return r; }
    if (p[0] === "apresentacoes" && p[2] === "arquivos") return this.keep(await this.rpc<T & { envio: string }>("sala_anexar", { p_sala: p[1], p_sessao: body.sessao, p_arquivos: body.arquivos }), this.visitor);
    if (path === "classificacoes") return method === "GET" ? this.rpc<T>("classificacoes", {}, t) : this.rpc<T>("salvar_classificacao", { p_nome: body.nome, p_itens: method === "DELETE" ? null : body.itens }, t);
    if (p[0] === "ia") {
      // The function itself repeats when the AI is overloaded. Here: the network dropped, or Supabase answered in place of the function (no `erro`).
      for (let k = 0; ; k++) {
      let r: Response; const token = await this.token(t), at = Date.now(), again = () => k < 2 && Date.now() - at < 30_000, wait = () => new Promise((d) => setTimeout(d, 2000 * (k + 1)));
      try { r = await fetch(`${this.c.url}/functions/v1/ia/${p[1]}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, apikey: this.c.chave, "Content-Type": "application/json" }, body: JSON.stringify(body) }); } catch { if (again()) { await wait(); continue; } throw new ApiError("Não foi possível falar com a IA. Confira a rede e se a função “ia” foi publicada no Supabase.", 0); }
      const v = await r.json().catch(() => null) as (T & { erro?: string }) | null;
      if (!v?.erro && r.status >= 500 && again()) { await wait(); continue; }
      if (/limite diário da IA|sem crédito|limite de uso/i.test(v?.erro ?? "")) this.refused.note("ia", 402, "");
      if (!r.ok || !v) throw new ApiError(v?.erro ?? (r.status === 404 ? "A função “ia” ainda não foi publicada no Supabase." : `O servidor respondeu ${r.status}.`), r.status, r.status === 401);
      return v;
      }
    }
    throw new ApiError("Recurso não encontrado.", 404);
  }
  // The small bus of the tour with the brand of who presents (base_25, function "onibus").
  private open = (r: { salvo: Brand | null; restam: number | null }) => { const at = (n: string) => this.team.storage.from("onibus").getPublicUrl(n).data.publicUrl; return { ...r, salvo: r.salvo && { ...r.salvo, logo: at(r.salvo.logo), pintura: at(r.salvo.pintura) } }; };
  private draws: Promise<boolean> | null = null;
  /** Is there an AI that draws? */
  canDraw(): Promise<boolean> { return (this.draws ??= fetch(`${this.c.url}/functions/v1/onibus/estado`, { headers: { apikey: this.c.chave } }).then(async (r) => r.ok && !!(await r.json() as { pronta?: boolean }).pronta).catch(() => { this.draws = null; return false; })); }
  async brand() { return this.open(await this.rpc("meu_onibus", {}, this.team)); }
  async drawBrand(logo: string, cores: string[], ideia?: string): Promise<string> {
    const token = await this.token(this.team); let r: Response; try { r = await fetch(`${this.c.url}/functions/v1/onibus/gerar`, { method: "POST", headers: { Authorization: `Bearer ${token}`, apikey: this.c.chave, "Content-Type": "application/json" }, body: JSON.stringify({ logo, cores, ideia }) }); } catch { throw new ApiError("Não foi possível falar com a IA de imagens. Confira a rede.", 0); }
    const v = await r.json().catch(() => null) as { imagem?: string; erro?: string } | null; if (/sem crédito|limite de uso/i.test(v?.erro ?? "")) this.refused.note("ia", 402, ""); if (!r.ok || !v?.imagem) throw new ApiError(v?.erro ?? `O servidor respondeu ${r.status}.`, r.status); return v.imagem;
  }
  async keepBrand(logo: Blob, pintura: Blob, cores: string[], ia: boolean) {
    const { pasta, lixo } = await this.rpc<{ pasta: string; lixo: string[] }>("preparar_onibus", {}, this.team), b = this.team.storage.from("onibus"); if (lixo.length) await b.remove(lixo);
    const n = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`, a = `${pasta}/${n}-l.png`, p = `${pasta}/${n}-p.jpg`; for (const [k, x, contentType] of [[a, logo, "image/png"], [p, pintura, "image/jpeg"]] as const) { const { error } = await b.upload(k, x, { contentType, cacheControl: "31536000" }); if (error) throw new ApiError(`Não foi possível guardar a imagem: ${error.message}`, 0); }
    return this.open(await this.rpc("guardar_onibus", { p_logo: a, p_pintura: p, p_cores: cores, p_ia: ia }, this.team));
  }
  async dropBrand() { const l = await this.rpc<string[]>("apagar_onibus", {}, this.team); if (l.length) await this.team.storage.from("onibus").remove(l); }
  /** Frees the space of expired links. Only the Storage itself can remove files, so the app asks what is unused and removes it. */
  private async sweep() { try { const l = await this.rpc<string[]>("limpar", {}, this.team); for (let k = 0; k < l.length; k += 100) await this.team.storage.from(BUCKET).remove(l.slice(k, k + 100)); } catch (e) { if (e instanceof ApiError && e.needsAccount) throw e; } }

  /** Sends a file already compressed (or not) in parts; a part that had arrived before the connection dropped is accepted as it is. */
  async upload(sha: string, data: Blob, gz: boolean, ticket: string, onPct: (pct: number) => void) {
    const who = this.uploads.get(ticket) ?? this.visitor, n = Math.max(1, Math.ceil(data.size / PART));
    for (let i = 0; i < n; i++) for (let fails = 0; ;) {
      const token = await this.token(who), part = data.slice(i * PART, (i + 1) * PART);
      const st = await new Promise<{ s: number; t: string }>((ok) => {
        const x = new XMLHttpRequest(); x.open("POST", `${this.c.url}/storage/v1/object/${BUCKET}/${sha}/${ticket}/${i}`);
        x.setRequestHeader("Authorization", `Bearer ${token}`); x.setRequestHeader("apikey", this.c.chave); x.setRequestHeader("Content-Type", "application/octet-stream");
        x.upload.onprogress = (e) => onPct(Math.floor(((i * PART + e.loaded) / data.size) * 100)); x.onload = () => ok({ s: x.status, t: x.responseText }); x.onerror = () => ok({ s: 0, t: "" }); x.send(part);
      });
      if (st.s === 200 || st.s === 409 || /Duplicate|already exists/i.test(st.t)) break;
      if (st.s) this.refused.note("envio", st.s, st.t);
      if (st.s === 413) throw new ApiError("O Supabase recusou o tamanho do arquivo.", 413);
      if (++fails > 4 || (st.s >= 400 && st.s < 500 && st.s !== 429 && st.s !== 408)) throw new ApiError(st.s ? `O envio falhou (${st.s}).` : "A conexão caiu durante o envio.", st.s);
      await new Promise((ok) => setTimeout(ok, 1500 * fails));
    }
    await this.rpc("concluir_arquivo", { p_sha: sha, p_envio: ticket, p_partes: n, p_gz: gz }, who); onPct(100);
  }
  async download(sha: string, _a: Access, onPct?: (pct: number) => void): Promise<Blob> {
    const f = await this.rpc<{ caminho: string; gz: boolean; partes: number }>("arquivo", { p_sha: sha }), parts: Blob[] = [];
    const open = async (data: Blob, gz: boolean) => (gz ? new Response(data.stream().pipeThrough(new DecompressionStream("gzip"))).blob() : data);
    const kept = await keptModel(sha); // the link is valid, and this browser already has the model: nothing to download
    if (kept) { const b = await open(kept.data, kept.gz).catch(() => null); if (b && await sha256Of(b) === sha) { onPct?.(100); this.usage.model(kept.data.size, true); return b; } await dropModel(sha); }
    for (let i = 0; i < f.partes; i++) {
      const r = await this.refused.fetch(`${this.c.url}/storage/v1/object/authenticated/${BUCKET}/${f.caminho}/${i}`, { headers: { Authorization: `Bearer ${await this.token(this.visitor)}`, apikey: this.c.chave } }).catch(() => { throw new ApiError("Sem conexão com o servidor.", 0); });
      if (!r.ok || !r.body) throw new ApiError(`O servidor respondeu ${r.status}.`, r.status);
      const total = Number(r.headers.get("content-length")) || 0; let got = 0;
      parts.push(await new Response(r.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({ transform(c, k) { got += c.length; onPct?.(Math.floor(((i + (total ? Math.min(1, got / total) : 0)) / f.partes) * 100)); k.enqueue(c); } }))).blob());
    }
    const all = new Blob(parts), b = await open(all, f.gz);
    if (await sha256Of(b) !== sha) throw new ApiError("O arquivo recebido não confere com o original.", 422);
    this.usage.model(all.size, false); void keepModel(sha, all, f.gz); return b;
  }
  /** Asks for the realistic pictures: the scene goes to a bucket of its own and stays there only until they are ready. */
  async inAudience(room: string, session: string): Promise<boolean | null> { return this.rpc<boolean>("assistir_apresentacao", { p_sala: room, p_sessao: session }, this.team).catch(() => null); }
  async audience(room: string): Promise<number> { return this.rpc<number>("plateia_imagens", { p_sala: room }, this.team).catch(() => 0); }
  /** Which of these views somebody else of the same link already asked for. Null: this server does not tell. */
  async sameViews(link: string, grupo: string, det: ViewKey[], larguras?: number[]): Promise<boolean[] | null> { return this.rpc<boolean[]>("casar_imagens", { p_link: link, p_grupo: grupo, p_vistas: det, ...(larguras?.length ? { p_larguras: larguras } : {}) }, this.team).catch(() => null); }
  async pictures(scene: Blob, title: string, views: number, link: string | null, onPct: (pct: number) => void, same?: SameViews, room?: string, larguras?: number[]): Promise<string> {
    const args = { p_titulo: title, p_vistas: views, p_tamanho: scene.size, p_link: link, p_aceite: true, ...(same && link ? { p_grupo: same.grupo, p_det: same.det, p_sem: same.sem } : {}), ...(room && await this.audience(room) ? { p_sala: room } : {}) };
    // The resolution of each picture needs the base_19 in the database: without it, they all go in the account's.
    const r = await (larguras?.length === views ? this.rpc<{ id: string; arquivo: string; email: string }>("pedir_imagens", { ...args, p_larguras: larguras }, this.team).catch((e: unknown) => { if (/p_larguras|PGRST202|Could not find the function|respondeu 404/i.test(String((e as Error)?.message ?? e))) return this.rpc<{ id: string; arquivo: string; email: string }>("pedir_imagens", args, this.team); throw e; })
      : this.rpc<{ id: string; arquivo: string; email: string }>("pedir_imagens", args, this.team)), token = await this.token(this.team);
    const { s: st, t: why } = await new Promise<{ s: number; t: string }>((ok) => {
      const x = new XMLHttpRequest(); x.open("POST", `${this.c.url}/storage/v1/object/imagens/${r.arquivo}`);
      x.setRequestHeader("Authorization", `Bearer ${token}`); x.setRequestHeader("apikey", this.c.chave); x.setRequestHeader("Content-Type", "application/octet-stream");
      x.upload.onprogress = (e) => onPct(Math.min(99, Math.floor((e.loaded / scene.size) * 100))); x.onload = () => ok({ s: x.status, t: x.responseText }); x.onerror = () => ok({ s: 0, t: "" }); x.send(scene);
    });
    if (st !== 200) this.refused.note("envio", st, why);
    if (st !== 200) throw new ApiError(st ? `O envio da cena falhou (${st}).` : NET, st);
    await this.rpc("confirmar_imagens", { p_id: r.id }, this.team); return r.email;
  }
  meet(code: string, me: { nome: string; who: string }, on: MeetEvents): Meet { return new CloudMeet(this.visitor, () => this.token(this.visitor), code, me, on); }
  room(): Room { return new CloudRoom(this, this.visitor, () => this.token(this.visitor)); }
}

type Msg = Record<string, any>;
/** Channels on their way out: the client hands back the same object for the same name until it is gone. */
const leaving = new Set<Promise<unknown>>();
const leave = (sb: SupabaseClient, ch: RealtimeChannel) => { const p: Promise<unknown> = sb.removeChannel(ch).catch(() => undefined).finally(() => leaving.delete(p)); leaving.add(p); };
const hash = (t: string) => sha256Of(new Blob([t]));
/** A presentation over Realtime, with the shape of a WebSocket for LiveBar.tsx.
 *  "sala:<room>": only the database speaks (scene, who conducts). "sala:<room>:<person>": only that person speaks (camera,
 *  selection, tour); everybody listens to the channel of whoever conducts. */
class CloudRoom implements Room {
  readyState = 0; onopen: Room["onopen"] = null; onmessage: Room["onmessage"] = null; onclose: Room["onclose"] = null;
  private id = ""; private ses = ""; private me = ""; private host = false; private leader: string | null = null; private rev = 0; private in = false; private early: Msg[] = [];
  private main?: RealtimeChannel; private pose?: RealtimeChannel; private poseOn = false; private poseOf: string | null = null;
  private people: { uid: string; nome: string; anfitriao: boolean }[] = []; private online = new Set<string>(); private born = Date.now(); private con = Math.random().toString(36).slice(2);
  private now: Msg = {}; private dirty = new Set<string>(); private lastSent = 0; private timer = 0; private pulse = 0; private changed = false; private lastPulse = 0; private gone = 0; private end = 0; private chain: Promise<unknown> = Promise.resolve();
  constructor(private c: Cloud, private sb: SupabaseClient, private token: () => Promise<string>) { setTimeout(() => { if (this.readyState === 0) { this.readyState = 1; this.onopen?.(); } }, 0); }
  private emit(m: Msg) { if (this.readyState === 1) this.onmessage?.({ data: JSON.stringify(m) }); }
  private rpc<T>(n: string, a: Msg = {}) { return this.c.rpc<T>(n, { p_sala: this.id, ...a }); }
  private mine<T>(n: string, a: Msg = {}) { return this.rpc<T>(n, { p_sessao: this.ses, ...a }); }

  send(text: string) {
    const m = JSON.parse(text) as Msg, soft = (p: Promise<unknown>) => void p.catch((e) => this.fail(e));
    switch (m.t) {
      case "entrar": void this.enter(m).catch((e) => { if (e instanceof ApiError && (e.status === 410 || e.status === 403)) { this.emit({ t: "fim", motivo: e.message }); this.close(); } else this.drop(e instanceof ApiError && e.status === 409 ? 4002 : 1006); }); break;
      case "vista": this.now.v = m.v; this.touch("v"); break;
      case "selecao": this.now.s = m.s ?? null; this.touch("s"); break;
      case "tour": this.now.tour = { id: m.id, v: m.v }; this.touch("tour"); break;
      case "estado": if ("tour" in m.partes) delete this.now.tour; this.chain = this.chain.then(() => this.mine<number>("sala_estado", { p_partes: m.partes })).then((n) => { if (typeof n === "number") this.rev = Math.max(this.rev, n); }).catch((e) => this.fail(e)); break;
      case "sincronizar": soft(this.sync()); break;
      case "pedir": soft(this.mine("sala_pedir")); break;
      case "aceitar": case "recusar": soft(this.mine("sala_responder", { p_quem: m.uid, p_aceita: m.t === "aceitar" })); break;
      case "retomar": soft(this.mine("sala_retomar")); break;
      case "encerrar": soft(this.flush().then(() => this.chain).then(() => this.mine("sala_encerrar"))); break;
    }
  }
  private fail(e: unknown) {
    if (e instanceof ApiError && e.status === 410) { this.emit({ t: "fim", motivo: e.message }); this.close(); }
    else if (e instanceof ApiError && e.status === 0) this.drop(1006); // the scene goes out again, complete, after reconnecting
    else this.emit({ t: "erro", msg: e instanceof Error ? e.message : String(e) });
  }
  private async enter(m: Msg) {
    this.id = m.id; this.ses = m.sessao; this.host = !!m.dono; this.me = (await hash(this.ses)).slice(0, 12);
    await this.sb.realtime.setAuth(await this.token());
    await Promise.all(leaving); if (this.readyState !== 1) return;
    const ch = this.main = this.sb.channel(`sala:${this.id}`, { config: { private: true, presence: { key: this.me } } });
    ch.on("broadcast", { event: "m" }, ({ payload }) => this.heard(payload as Msg)).on("presence", { event: "sync" }, () => void this.crowd());
    await new Promise<void>((ok, no) => ch.subscribe((st, err) => { if (st === "SUBSCRIBED") ok(); else { if (err) this.c.refused.note("ao_vivo", 0, err.message); no(err ?? new Error(st)); this.drop(1006); } }));
    const e = await this.mine<Msg>("sala_entrar", { p_dono: m.dono ?? null, p_nome: m.nome });
    if (this.readyState !== 1) return;
    void ch.track({ c: this.con, desde: this.born });
    this.rev = e.versao; this.leader = e.condutor; this.in = true;
    this.emit({ ...e, t: "entrou" }); void this.listen();
    this.end = window.setTimeout(() => { this.emit({ t: "fim", motivo: "O código da apresentação venceu (12 horas)." }); this.close(); }, Math.min(2 ** 31 - 1, Date.parse(e.expira) - Date.now()));
    this.pulse = window.setInterval(() => void this.beat(), 5000);
    for (const x of this.early.splice(0)) this.heard(x);
    void this.crowd();
  }
  private heard(m: Msg) {
    if (!this.in) { this.early.push(m); return; }
    if (m.para && m.para !== this.me) return;
    if (m.t === "condutor") { if (m.uid === this.leader) return; this.leader = m.uid; this.gone = 0; this.now = {}; this.dirty.clear(); void this.listen(); this.emit(m); if (!this.isLeader()) void this.sync().catch(() => undefined); return; }
    if (m.t === "estado") {
      if (this.isLeader() || m.versao <= this.rev) return;
      if (m.versao > this.rev + 1) { void this.sync().catch((e) => this.fail(e)); return; }
      this.rev = m.versao;
      if (m.chaves) void this.rpc<Msg>("sala_sincronizar", { p_chaves: m.chaves }).then((r) => { if (!this.isLeader()) this.emit({ t: "estado", partes: r.partes }); }).catch((e) => this.fail(e)); else this.emit(m);
      return;
    }
    this.emit(m); if (m.t === "fim") this.close();
  }
  private isLeader() { return !!this.leader && this.leader === this.me; }
  private async sync() { const r = await this.rpc<Msg>("sala_sincronizar"); this.rev = Math.max(this.rev, r.versao); this.emit({ t: "estado", partes: r.partes }); if (r.vista) this.emit({ t: "vista", v: r.vista }); this.emit({ t: "selecao", s: r.selecao }); }
  /** The channel where whoever conducts moves the others. */
  private async listen() {
    if (this.poseOf === this.leader) return;
    const old = this.pose, who = this.leader; this.pose = undefined; this.poseOn = false; this.poseOf = who; if (old) leave(this.sb, old); if (!who) return;
    await Promise.all(leaving); if (this.readyState !== 1 || this.poseOf !== who || this.pose) return;
    const ch = this.pose = this.sb.channel(`sala:${this.id}:${who}`, { config: { private: true } });
    ch.on("broadcast", { event: "p" }, ({ payload }) => { if (who !== this.leader || who === this.me) return; const p = payload as Msg; if (p.v) this.emit({ t: "vista", v: p.v }); if (p.tour) this.emit({ t: "tour", ...p.tour }); if ("s" in p) this.emit({ t: "selecao", s: p.s }); });
    ch.subscribe((st) => { if (ch !== this.pose) return; if (st === "SUBSCRIBED") { this.poseOn = true; this.again(); } else this.drop(1006); });
  }
  private again() { for (const k of Object.keys(this.now)) this.dirty.add(k); if (this.dirty.size) void this.flush(); }
  private touch(k: string) { this.dirty.add(k); this.changed = true; if (this.timer) return; this.timer = window.setTimeout(() => void this.flush(), Math.max(0, this.lastSent + this.pace() - Date.now())); }
  /** The free plan carries 100 messages a second, counting one for each person who receives: with more people, fewer positions a second. */
  private pace() { return Math.max(100, (1000 * Math.max(1, this.online.size)) / 60); }
  private async flush() {
    clearTimeout(this.timer); this.timer = 0; if (!this.isLeader() || !this.poseOn || !this.dirty.size || this.readyState !== 1) return;
    const p: Msg = {}; for (const k of this.dirty) if (k in this.now) p[k] = this.now[k]; this.dirty.clear(); this.lastSent = Date.now();
    await this.pose!.send({ type: "broadcast", event: "p", payload: p });
  }
  /** Every 5 s: whoever conducts leaves the position in the database, for those who come later, and shows to be here; the others notice when the conductor is gone. */
  private async beat() {
    if (this.isLeader()) {
      if (!this.changed && Date.now() - this.lastPulse < 9000) return; this.changed = false; this.lastPulse = Date.now(); const t = this.now.tour as Msg | undefined;
      this.chain = this.chain.then(() => this.mine("sala_pulso", { p_vista: this.now.v ?? null, p_selecao: this.now.s ?? null, p_tour: t?.id ?? null, p_tour_estado: t?.v ?? null })).catch((e) => { if (e instanceof ApiError && e.status === 410) this.fail(e); });
    } else if (this.leader && !this.online.has(this.leader)) { this.gone ||= Date.now(); if (Date.now() - this.gone > (this.host ? 15_000 : 20_000)) await this.mine("sala_vaga").catch(() => undefined); }
    else this.gone = 0;
  }
  private async crowd() {
    if (!this.in || !this.main) return;
    const st = this.main.presenceState<{ c: string; desde: number }>(), before = this.online; this.online = new Set(Object.keys(st).filter((k) => /^[0-9a-f]{12}$/.test(k)));
    if (st[this.me]?.some((x) => x.c !== this.con && x.desde > this.born)) { this.drop(4003); return; }
    if ([...this.online].some((u) => !this.people.some((p) => p.uid === u))) this.people = await this.rpc<typeof this.people>("sala_pessoas").catch(() => this.people);
    this.emit({ t: "pessoas", lista: this.people.filter((p) => this.online.has(p.uid)) });
    if (this.isLeader() && [...this.online].some((u) => !before.has(u))) setTimeout(() => this.again(), 1500); // who has just come sees the exact position
  }
  private drop(code: number) { if (this.readyState !== 1) return; this.close(); this.onclose?.({ code }); }
  close() {
    if (this.readyState === 3) return; this.readyState = 3; clearTimeout(this.timer); clearTimeout(this.end); clearInterval(this.pulse);
    for (const ch of [this.main, this.pose]) if (ch) leave(this.sb, ch);
  }
}

/** Everybody who opened the same link and is in the Tour virtual: "tour:<link>". Who is there comes from presence; positions and
 *  messages are only passed on, never stored. Drops reconnect by themselves. */
class CloudMeet implements Meet {
  readonly uid = Math.random().toString(36).slice(2, 14); private ch?: RealtimeChannel; private on = false; private over = false; private tries = 0; private again = 0; private n = 1;
  private at: GuestPose | null | undefined; private cars: CarPose[] | undefined; private due = false; private timer = 0; private last = 0; private known = ""; private readonly people = new Map<string, Guest>(); private mic: 0 | 1 | 2 = 0; private cam: 0 | 1 = 0; private tela: 0 | 1 = 0; private ve: 0 | 1 = 0; private heard = 0;
  constructor(private sb: SupabaseClient, private token: () => Promise<string>, private code: string, private me: { nome: string; who: string }, private ev: MeetEvents) { void this.open(); window.addEventListener("online", this.now); document.addEventListener("visibilitychange", this.now); }
  private now = () => { if (this.over || this.ch || document.visibilityState !== "visible") return; clearTimeout(this.again); this.tries = 0; void this.open(); };
  private async open() {
    try {
      await this.sb.realtime.setAuth(await this.token()); await Promise.all(leaving); if (this.over || this.ch) return;
      const ch = (this.ch = this.sb.channel(`tour:${this.code}`, { config: { private: true, broadcast: { self: false }, presence: { key: this.uid } } }));
      ch.on("presence", { event: "sync" }, () => this.crowd()).on("broadcast", { event: "p" }, ({ payload: m }) => { if (typeof m?.u === "string" && m.u !== this.uid) this.ev.pose(m.u, isPose(m.p) ? m.p : null, isCars(m.c) ? m.c : undefined); })
        .on("broadcast", { event: "f" }, ({ payload: m }) => { if (typeof m?.u !== "string" || m.u === this.uid || typeof m.t !== "string") return; this.ev.fala(m.u, this.people.get(m.u)?.nome ?? short(m.n), m.t.slice(0, 500)); })
        .on("broadcast", { event: "s" }, ({ payload: m }) => { if (typeof m?.u === "string" && m.d === this.uid && typeof m.x === "string" && m.x.length < 20_000) this.ev.sinal(m.u, m.x); })
        // From the database: an image center opened a way between two people who could not call each other.
        .on("broadcast", { event: "r" }, ({ payload: m }) => { const s = m?.a === this.uid ? "a" : m?.b === this.uid ? "b" : null, e = s === "a" ? m.ea : m?.eb; if (s && typeof m.id === "string" && Array.isArray(e)) this.ev.ponte(s === "a" ? m.b : m.a, m.id, s, e.filter((x: unknown) => typeof x === "string")); })
        .on("broadcast", { event: "a" }, ({ payload: m }) => { this.heard = Date.now(); if (typeof m?.u !== "string" || m.u === this.uid || !Array.isArray(m.d) || typeof m.b !== "string" || m.b.length > 20_000) return; try { this.ev.som(m.u, m.d.filter((x: unknown) => typeof x === "string"), Uint8Array.from(atob(m.b), (c) => c.charCodeAt(0))); } catch { /* not a sound */ } });
      ch.subscribe((st) => { if (ch !== this.ch) return; if (st === "SUBSCRIBED") { this.tries = 0; this.on = true; this.ev.ligado(true); this.here(); this.touch(); } else this.drop(); });
    } catch { this.drop(); }
  }
  private drop() {
    if (this.over) return; const ch = this.ch; this.ch = undefined; if (ch) leave(this.sb, ch); if (this.on) { this.on = false; this.ev.ligado(false); }
    clearTimeout(this.again); this.again = window.setTimeout(() => void this.open(), Math.min(20_000, 1000 * 2 ** this.tries++));
  }
  private here() { if (this.on) void this.ch!.track({ nome: this.me.nome, who: this.me.who, voz: this.mic, cam: this.cam, tela: this.tela, ve: this.ve }); }
  private crowd() {
    if (!this.on) return; const st = this.ch!.presenceState<{ nome: string; who: string; voz?: number; cam?: number; tela?: number; ve?: number }>(), before = [...this.people.keys()]; this.people.clear();
    for (const [uid, l] of Object.entries(st)) { const x = l[l.length - 1]; if (uid !== this.uid && x && uid.length < 40) this.people.set(uid, { uid, nome: short(x.nome), who: String(x.who ?? "").slice(0, 40), ...(x.voz === 0 || x.voz === 1 || x.voz === 2 ? { voz: x.voz } : {}), ...(x.cam === 0 || x.cam === 1 ? { cam: x.cam } : {}), ...(x.tela === 0 || x.tela === 1 ? { tela: x.tela } : {}), ...(x.ve === 1 ? { ve: 1 as const } : {}) }); if (this.people.size >= 40) break; }
    this.n = this.people.size + 1; const l = [...this.people.values()].sort((a, b) => (a.uid < b.uid ? -1 : 1)), k = JSON.stringify(l); if (k !== this.known) { this.known = k; this.ev.gente(l); }
    if (l.some((x) => !before.includes(x.uid))) setTimeout(() => this.touch(), 700); // who has just come learns where this one is
  }
  be(nome: string, who: string) { if (nome === this.me.nome && who === this.me.who) return; this.me = { nome, who }; this.here(); }
  pose(p: GuestPose | null, c?: CarPose[]) { this.at = p; this.cars = isCars(c) ? c : undefined; this.touch(); }
  /** 5 positions a second for two people, fewer with more of them: the free plan carries 100 messages a second, counting each one who receives. */
  private touch() { this.due = true; if (this.timer || this.over) return; this.timer = window.setTimeout(() => { this.timer = 0; if (!this.due || !this.on || this.at === undefined || this.n < 2) return; this.due = false; this.last = Date.now(); void this.ch!.send({ type: "broadcast", event: "p", payload: { u: this.uid, p: this.at, ...(this.cars ? { c: this.cars } : {}) } }); }, Math.max(0, this.last + Math.max(200, this.n * this.n * 20) * (Date.now() - this.heard < 3000 ? 2 : 1) - Date.now())); }
  say(texto: string) { if (this.on) void this.ch!.send({ type: "broadcast", event: "f", payload: { u: this.uid, n: this.me.nome, t: texto.slice(0, 500) } }); }
  voice(mic: 0 | 1 | 2, cam: 0 | 1, tela: 0 | 1, ve: 0 | 1) { if (mic === this.mic && cam === this.cam && tela === this.tela && ve === this.ve) return; this.ve = ve; this.mic = mic; this.cam = cam; this.tela = tela; this.here(); }
  signal(to: string, x: string) { if (this.on) void this.ch!.send({ type: "broadcast", event: "s", payload: { u: this.uid, d: to, x } }); }
  bridge(uid: string) { void this.sb.rpc("pedir_ponte", { p_link: this.code, p_a: this.uid, p_b: uid }).then(() => undefined, () => undefined); }
  punch(id: string, side: "a" | "b", at: string[]) { void this.sb.rpc("furar_ponte", { p_id: id, p_lado: side, p_enderecos: at }).then(() => undefined, () => undefined); }
  /** Voice for those out of reach of a direct call. While it passes, positions go half as often: the two share the messages of the plan. */
  sound(to: string[], b: Uint8Array) { if (!this.on) return; this.heard = Date.now(); void this.ch!.send({ type: "broadcast", event: "a", payload: { u: this.uid, d: to, b: btoa(String.fromCharCode(...b)) } }); }
  close() { if (this.over) return; this.over = true; clearTimeout(this.timer); clearTimeout(this.again); window.removeEventListener("online", this.now); document.removeEventListener("visibilitychange", this.now); if (this.ch) leave(this.sb, this.ch); this.ch = undefined; }
}
const short = (t: unknown) => String(t ?? "").trim().slice(0, 40) || "Visitante";
const isPose = (p: unknown): p is GuestPose => Array.isArray(p) && (p.length === 4 || p.length === 5) && p.every((n) => typeof n === "number" && Number.isFinite(n));
const isCars = (c: unknown): c is CarPose[] => Array.isArray(c) && c.length > 0 && c.length <= 8 && c.every((x) => Array.isArray(x) && (x.length === 7 || (x.length === 8 && typeof x[7] === "string" && x[7].length < 300)) && x.slice(0, 7).every((n) => typeof n === "number" && Number.isFinite(n) && Math.abs(n) < 1e6));
