import { showUnsent, unsentCount } from "./unsent";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import AccountUse from "./AccountUse";
import { openShop } from "./shop";
import { api, ApiError, CONTACT, findServer, type Premium, type ServerInfo } from "./api";

interface Ctx {
  /** null: no server behind this page (or still looking, see `ready`). */
  info: ServerInfo | null; ready: boolean;
  /** Call that needs an account: asks for it when needed and repeats. */
  team: <T>(path: string, body?: unknown, method?: string) => Promise<T>;
  /** Reads again how many links the account made; `leave` signs out. */
  refresh: () => Promise<void>; leave: () => Promise<void>; signIn: () => void; /** a window of the account is on the screen */ open: boolean;
  /** May this person use a Premium extra? Asks for the account first, and explains when it was not granted. */
  premium: (r: Premium) => Promise<boolean>;
  /** Is there an account in use? Asks for it when there is none. */
  account: () => Promise<boolean>;
}
const none = () => Promise.reject(new Error("Sem servidor."));
const C = createContext<Ctx>({ info: null, ready: true, team: none, refresh: none, leave: none, signIn: () => undefined, open: false, premium: () => Promise.resolve(false), account: () => Promise.resolve(false) });
export const useServer = () => useContext(C);

/** What the links of the account e-mails bring back in the address (#type=signup…, #type=recovery…, #error=…). Read once, and taken off the address at once. */
const landed = (() => {
  const q = new URLSearchParams(location.hash.slice(1)), type = q.get("type"), error = q.get("error_code") ?? q.get("error");
  if (!error && !(q.get("access_token") && (type === "signup" || type === "recovery"))) return null;
  history.replaceState(null, "", location.pathname + location.search);
  return error ? { type: "error" as const } : type === "recovery" ? { type, acesso: q.get("access_token")!, renova: q.get("refresh_token") ?? "" } : { type: "signup" as const };
})();
const PREMIUM: Record<Premium, string> = { ifc: "Incluir o arquivo IFC no link", unreal: "O Tour virtual com o Unreal Engine", imagens: "Fotografar e receber imagens fotorrealistas por e-mail" };
/** The team has everything. */
export const granted = (i: ServerInfo | null, r: Premium) => !!i && (i.recursos ? !!i.recursos[r] : i.equipe);
type Mode = "entrar" | "criar" | "esqueci" | "nova";
const MIN = 8;
/** Where the browser keeps the session of the account (cloud.ts). */
const ACCOUNT_KEY = "ifm-nuvem-equipe";

export function ServerProvider({ children }: { children: ReactNode }) {
  const [info, setInfo] = useState<ServerInfo | null>(null), [ready, setReady] = useState(false);
  const [asking, setAsking] = useState(false), [mode, setMode] = useState<Mode>("entrar"), [pw, setPw] = useState(""), [mail, setMail] = useState(() => { try { return localStorage.getItem("ifm-equipe-email") ?? ""; } catch { return ""; } });
  const [err, setErr] = useState(""), [note, setNote] = useState(""), [resend, setResend] = useState(false), [busy, setBusy] = useState(false);
  const waiting = useRef<((ok: boolean) => void)[]>([]);
  const refresh = useCallback(async () => { const i = await api<ServerInfo>("conta").catch(() => null); if (i) setInfo(i); }, []);
  // Signed in or out in another tab, or in the Tour virtual: the account is the same.
  useEffect(() => { const h = (e: StorageEvent) => { if (e.key === ACCOUNT_KEY && !!e.newValue !== !!e.oldValue) void refresh(); }; window.addEventListener("storage", h); return () => window.removeEventListener("storage", h); }, [refresh]);
  const go = (m: Mode) => { setMode(m); setErr(""); setNote(""); setResend(false); setPw(""); };
  useEffect(() => {
    void findServer().then((i) => {
      setInfo(i); setReady(true); if (!i || !landed) return;
      setAsking(true); if (landed.type === "recovery") setMode("nova"); else if (landed.type === "signup") setNote("✅ E-mail confirmado. Entre com a sua senha."); else setErr("Este link venceu ou já foi usado. Entre com a sua senha ou peça outro.");
    });
  }, []);
  const team = useCallback(async <T,>(path: string, body?: unknown, method?: string): Promise<T> => {
    try { return await api<T>(path, body, method); }
    catch (e) {
      if (!(e instanceof ApiError) || !e.needsAccount) throw e;
      const ok = await new Promise<boolean>((r) => { waiting.current.push(r); setAsking(true); });
      if (!ok) throw e;
      return api<T>(path, body, method);
    }
  }, []);
  const [locked, setLocked] = useState<{ r: Premium; email?: string | null } | null>(null), cur = useRef(info); cur.current = info;
  const premium = useCallback(async (r: Premium) => {
    let i = await api<ServerInfo>("conta").catch(() => cur.current); // granted a moment ago: no need to reload the page
    if (!i) return false;
    if (!i.equipe && !i.email) { if (!await new Promise<boolean>((ok) => { waiting.current.push(ok); setAsking(true); })) return false; i = await api<ServerInfo>("conta").catch(() => cur.current); }
    if (i) setInfo(i); if (granted(i, r)) return true; setLocked({ r, email: i?.email }); return false;
  }, []);
  const account = useCallback(async () => {
    if (cur.current?.email) return true; if (!cur.current) return false; if (!await new Promise<boolean>((ok) => { waiting.current.push(ok); setAsking(true); })) return false;
    const i = await api<ServerInfo>("conta").catch(() => null); if (i) { cur.current = i; setInfo(i); } return !!i?.email;
  }, []);
  const finish = (ok: boolean) => { setAsking(false); go("entrar"); waiting.current.splice(0).forEach((r) => r(ok)); };
  const email = mail.trim();
  const entered = async () => { try { localStorage.setItem("ifm-equipe-email", email); } catch { /* private mode */ } await refresh(); finish(true); };
  const run = async (f: () => Promise<void>) => { setBusy(true); setErr(""); setNote(""); try { await f(); } catch (e) { setErr(e instanceof Error ? e.message : "Falhou."); setResend(e instanceof Error && /não foi confirmado/.test(e.message)); } setBusy(false); };
  const submit = () => run(async () => {
    if (mode === "entrar") { await api("entrar", { senha: pw, email }); await entered(); }
    else if (mode === "criar") {
      const r = await api<{ entrou: boolean }>("conta/criar", { senha: pw, email }); if (r.entrou) { await entered(); return; }
      try { localStorage.setItem("ifm-equipe-email", email); } catch { /* private mode */ }
      go("entrar"); setNote(`📧 Enviamos uma mensagem para ${email}. Abra o link dela para confirmar e depois entre aqui com a sua senha. Se não chegar, olhe o spam.`); setResend(true);
    } else if (mode === "esqueci") { await api("conta/esqueci", { email }); go("entrar"); setNote(`📧 Se ${email} tiver conta, chega uma mensagem com o link para trocar a senha.`); }
    else if (landed?.type === "recovery") { await api("conta/nova-senha", { senha: pw, acesso: landed.acesso, renova: landed.renova }); await refresh(); finish(true); }
  });
  const leave = useCallback(async () => { await api("conta/sair", {}); await refresh(); }, [refresh]);
  const title = { entrar: "🔒 Entrar", criar: "👤 Criar conta", esqueci: "🔑 Trocar a senha", nova: "🔑 Escolha uma senha nova" }[mode], fresh = mode === "criar" || mode === "nova";
  return (
    <C.Provider value={{ info, ready, team, refresh, leave, signIn: () => setAsking(true), open: asking || !!locked, premium, account }}>
      {children}
      {locked && <div className="modal" style={{ zIndex: 80 }} role="dialog" aria-modal="true" aria-label="Recurso Premium"><div className="card modal-box">
        <h3>⭐ Recurso Premium</h3>
        <p className="small">{PREMIUM[locked.r]} precisa de liberação para cada usuário.{locked.email ? <> A conta <b>{locked.email}</b> ainda não tem.</> : null}{info?.loja && locked.r !== "ifc" ? " Você pode comprar na loja." : <> Peça a liberação em <a href={`mailto:${CONTACT}`}>{CONTACT}</a>.</>}</p>
        <div className="row-btns end">{info?.loja && locked.r !== "ifc" ? <><button className="ghost-btn" onClick={() => setLocked(null)}>Agora não</button><button className="primary sm" autoFocus onClick={() => { setLocked(null); openShop(refresh); }}>🛒 Ver na loja</button></> : <button className="primary sm" autoFocus onClick={() => setLocked(null)}>Entendi</button>}</div>
      </div></div>}
      {asking && <div className="modal" style={{ zIndex: 80 }} role="dialog" aria-modal="true" aria-label="Conta">
        <form className="card modal-box" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <h3>{title}</h3>
          {note ? <p role="status" className="small">{note}</p>
            : mode === "entrar" ? <p className="muted small">Entre para criar links, apresentar e receber imagens fotorrealistas. Quem só recebe um link não precisa de conta.</p>
            : mode === "criar" ? <p className="muted small">Use o seu e-mail. Cada conta começa com <b>1 link</b>; para criar mais, peça a liberação em <a href={`mailto:${CONTACT}`}>{CONTACT}</a>. <a href="privacidade/index.html" target="_blank" rel="noopener">Privacidade</a></p>
            : mode === "esqueci" ? <p className="muted small">Enviamos um link para você escolher outra senha.</p> : null}
          {mode !== "nova" && <input type="email" required aria-label="E-mail" placeholder="E-mail" autoComplete="username" autoFocus={!mail} value={mail} onChange={(e) => setMail(e.target.value)} />}
          {mode !== "esqueci" && <input key={mode} type="password" aria-label="Senha" autoComplete={fresh ? "new-password" : "current-password"} placeholder={fresh ? `Senha (${MIN} caracteres ou mais)` : "Senha"} autoFocus={!!mail} value={pw} onChange={(e) => setPw(e.target.value)} />}
          {err && <p role="alert" className="err-text small">{err}</p>}
          <div className="row-btns end"><button type="button" className="ghost-btn" onClick={() => finish(false)}>Cancelar</button><button className="primary sm" disabled={busy || (mode !== "esqueci" && (!pw || (fresh && pw.length < MIN))) || (mode !== "nova" && !email)}>{busy ? "Aguarde…" : { entrar: "Entrar", criar: "Criar conta", esqueci: "Enviar link", nova: "Salvar senha" }[mode]}</button></div>
          {mode !== "nova" && <div className="row-btns">
            {mode === "entrar" ? <button type="button" className="ghost-btn" onClick={() => go("criar")}>Criar conta</button> : <button type="button" className="ghost-btn" onClick={() => go("entrar")}>Já tenho conta</button>}
            {resend ? <button type="button" className="ghost-btn" disabled={busy || !email} onClick={() => void run(async () => { await api("conta/reenviar", { email }); setNote(`📧 Mensagem enviada de novo para ${email}.`); })}>Enviar de novo</button>
              : mode === "entrar" && <button type="button" className="ghost-btn" onClick={() => go("esqueci")}>Esqueci a senha</button>}
          </div>}
        </form>
      </div>}
    </C.Provider>
  );
}
/** Which account is in use and how many links it can still make. */
export function AccountLine() {
  const { info, leave, signIn } = useServer(); if (!info) return null;
  if (!info.email) return <p className="muted small account-line">Para criar um link, entre ou crie uma conta com o seu e-mail. <button type="button" className="ghost-btn" onClick={signIn}>Entrar ou criar conta</button></p>;
  return <p className="muted small account-line"><span>👤 {info.email}{info.equipe && info.limiteLinks == null ? " · equipe" : ` · links criados: ${info.linksCriados ?? 0} de ${info.limiteLinks ?? 1}`}</span> <button type="button" className="ghost-btn" onClick={() => void leave()}>Sair</button></p>;
}
/** Sign in, or see the account in use, from the top bar. */
export function AccountButton() {
  const { info, leave, signIn, refresh } = useServer(), [open, setOpen] = useState(false), [left, setLeft] = useState(0), box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (open) void refresh(); /* the numbers of now */ else setLeft(0); }, [open, refresh]);
  useEffect(() => { if (!open) return; const out = (e: Event) => { if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) setOpen(false); }; const away = () => setOpen(false); document.addEventListener("pointerdown", out); document.addEventListener("keydown", out); window.addEventListener("blur", away); /* a click inside the tour */ return () => { document.removeEventListener("pointerdown", out); document.removeEventListener("keydown", out); window.removeEventListener("blur", away); }; }, [open]);
  if (!info) return null;
  if (!info.email) return <button className="ghost-btn account-btn" onClick={signIn} aria-label="Entrar ou criar conta" title="Entrar ou criar conta">👤<span className="lbl"> Entrar</span></button>;
  const w = info.imagensLargura;
  return <div className="account-wrap" ref={box}><button className="ghost-btn account-btn" aria-haspopup="true" aria-expanded={open} aria-label={`Conta: ${info.email}`} title={info.email} onClick={() => setOpen((o) => !o)}><i className="account-dot" aria-hidden="true">{info.email[0]!.toUpperCase()}</i><span className="lbl">{info.email.split("@")[0]}</span></button>
    {open && <div className="card account-menu" role="group" aria-label="Conta"><header><b>{info.email}</b>{info.equipe && <em>Equipe</em>}</header>
      <AccountUse info={info} resolution={w ? nomeResolucao(w) : undefined} />
      {info.loja && <button className="primary sm" onClick={() => { setOpen(false); openShop(refresh); }}>Abrir a loja</button>}
      {left ? <div className="account-left" role="alert"><p>Você tem {left === 1 ? "1 imagem não enviada, que será descartada" : `${left} imagens não enviadas, que serão descartadas`} ao sair da conta. Quer escolher e enviar agora?</p><button className="primary sm" autoFocus onClick={() => { setOpen(false); showUnsent(); }}>Escolher e enviar</button><button className="ghost-btn" onClick={() => { setOpen(false); void leave(); }}>Sair sem enviar</button></div>
        : <button className="ghost-btn" onClick={() => { const n = unsentCount(); if (n) { setLeft(n); return; } setOpen(false); void leave(); }}>Sair da conta</button>}</div>}</div>;
}
/** The resolution names of the Recursos Premium tab: the number is the short side of a 16:9 picture; SUPERWIDE is 5120 × 1440 (32:9). */
const nomeResolucao = (w: number) => w >= 5120 ? "SUPERWIDE, 5120 × 1440" : `${({ 1138: "Muito baixa", 1422: "Baixa", 1707: "HD", 1920: "FULL HD", 2276: "FULL HD+", 2560: "QHD 2K", 3840: "4K" } as Record<number, string>)[w] ?? "Personalizada"}, ${w} × ${Math.round((w * 9) / 16)}`;
/** The account has no links left to make. */
export const noLinksLeft = (i: ServerInfo | null) => !!i?.email && !(i.equipe && i.limiteLinks == null) && (i.linksCriados ?? 0) >= (i.limiteLinks ?? 1);
export const NO_LINKS = `Sua conta já criou os links permitidos. Peça a liberação de mais links em ${CONTACT}.`;
