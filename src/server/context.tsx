import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api, ApiError, findServer, type ServerInfo } from "./api";

interface Ctx {
  /** null: no server behind this page (or still looking, see `ready`). */
  info: ServerInfo | null; ready: boolean;
  /** Call that only the team may make: asks for the team password when needed (from outside the office) and repeats. */
  team: <T>(path: string, body?: unknown, method?: string) => Promise<T>;
}
const C = createContext<Ctx>({ info: null, ready: true, team: () => Promise.reject(new Error("Sem servidor.")) });
export const useServer = () => useContext(C);

export function ServerProvider({ children }: { children: ReactNode }) {
  const [info, setInfo] = useState<ServerInfo | null>(null), [ready, setReady] = useState(false);
  const [asking, setAsking] = useState(false), [pw, setPw] = useState(""), [mail, setMail] = useState(() => { try { return localStorage.getItem("ifm-equipe-email") ?? ""; } catch { return ""; } }), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  const waiting = useRef<((ok: boolean) => void)[]>([]);
  useEffect(() => { void findServer().then((i) => { setInfo(i); setReady(true); }); }, []);
  const team = useCallback(async <T,>(path: string, body?: unknown, method?: string): Promise<T> => {
    try { return await api<T>(path, body, method); }
    catch (e) {
      if (!(e instanceof ApiError) || !e.needsPassword) throw e;
      const ok = await new Promise<boolean>((r) => { waiting.current.push(r); setAsking(true); });
      if (!ok) throw e;
      return api<T>(path, body, method);
    }
  }, []);
  const finish = (ok: boolean) => { setAsking(false); setPw(""); setErr(""); waiting.current.splice(0).forEach((r) => r(ok)); };
  const enter = async () => {
    setBusy(true); setErr("");
    try { await api("entrar", { senha: pw, email: mail }); try { if (info?.nuvem) localStorage.setItem("ifm-equipe-email", mail.trim()); } catch { /* private mode */ } setInfo((i) => (i ? { ...i, equipe: true } : i)); finish(true); } catch (e) { setErr(e instanceof Error ? e.message : "Falhou."); }
    setBusy(false);
  };
  return (
    <C.Provider value={{ info, ready, team }}>
      {children}
      {asking && <div className="modal" style={{ zIndex: 80 }} role="dialog" aria-modal="true" aria-label="Senha da equipe">
        <form className="card modal-box" onSubmit={(e) => { e.preventDefault(); void enter(); }}>
          <h3>🔒 {info?.nuvem ? "Entrar com a conta da equipe" : "Senha da equipe"}</h3>
          {info?.nuvem ? <><p className="muted small">Criar links, apresentar e usar a IA pedem a conta da equipe. Quem só recebe um link não precisa de conta.</p>
            <input type="email" aria-label="E-mail" placeholder="E-mail" autoComplete="username" autoFocus={!mail} value={mail} onChange={(e) => setMail(e.target.value)} /></> : <p className="muted small">Fora da rede do escritório, criar links, apresentar e usar a IA pedem a senha da equipe. Este aparelho fica liberado por 30 dias.</p>}
          <input type="password" aria-label="Senha da equipe" autoComplete="current-password" placeholder={info?.nuvem ? "Senha" : undefined} autoFocus={!info?.nuvem || !!mail} value={pw} onChange={(e) => setPw(e.target.value)} />
          {err && <p role="alert" className="err-text small">{err}</p>}
          <div className="row-btns end"><button type="button" className="ghost-btn" onClick={() => finish(false)}>Cancelar</button><button className="primary sm" disabled={!pw || busy || (!!info?.nuvem && !mail.trim())}>Entrar</button></div>
        </form>
      </div>}
    </C.Provider>
  );
}
