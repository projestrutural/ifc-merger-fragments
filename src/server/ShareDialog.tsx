// "Compartilhar vista", translated from IFC Merger Online's ShareDialog.tsx; the links made in this browser stay listed,
// so they can be copied or deleted later.
import { useEffect, useState } from "react";
import { useQr } from "../lib/qr";
import { copyText, type ServerInfo } from "./api";
import { AccountLine, granted, NO_LINKS, noLinksLeft, useServer } from "./context";

export interface OwnLink { code: string; del: string; title: string; made: string; expires: string; /** made inside the Tour virtual: opens straight in it */ tour?: boolean; /** access code of the last presentation; the server keeps only its digest */ pin?: string; pinExpires?: string }
export interface Created { link: OwnLink; pin?: string; pinExpires?: string }
const KEY = "ifm-links";
export const ownLinks = (): OwnLink[] => { try { return (JSON.parse(localStorage.getItem(KEY) ?? "[]") as OwnLink[]).filter((l) => Date.parse(l.expires) > Date.now()); } catch { return []; } };
export const saveOwnLinks = (l: OwnLink[]) => { try { localStorage.setItem(KEY, JSON.stringify(l)); } catch { /* private mode */ } };
export const keepPin = (code: string, pin?: string, pinExpires?: string) => saveOwnLinks(ownLinks().map((l) => (l.code === code ? { ...l, pin, pinExpires } : l)));
export const linkUrl = (code: string, info: ServerInfo, tour?: boolean) => { const u = new URL(info.enderecoPublico ? `${info.enderecoPublico}/` : new URL(".", document.baseURI).href); u.searchParams.set("v", code); if (tour) u.searchParams.set("tour", "1"); return u.href; };
const day = (d: string) => new Date(d).toLocaleDateString("pt-BR");
export const hour = (d: string) => new Date(d).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

/** "às 11:37", with the day when it is not today. */
const until = (d: string) => `${new Date(d).toDateString() === new Date().toDateString() ? "" : `${new Date(d).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })}, `}${hour(d)}`;
export function CopyButton({ text, label, primary }: { text: string; label: string; primary?: boolean }) {
  const [st, setSt] = useState<"" | "ok" | "fail">("");
  return <button className={primary ? "primary sm" : "ghost-btn"} onClick={() => void copyText(text).then((ok) => { setSt(ok ? "ok" : "fail"); setTimeout(() => setSt(""), 1800); })}>{st === "ok" ? "✓ Copiado" : st === "fail" ? "Selecione e copie" : label}</button>;
}
/** The QR code of a link, to save, send or copy as a picture. */
export function QrBox({ url, title, until: end }: { url: string; title: string; until?: string }) {
  const qr = useQr(url, title, end ? `Vale até ${day(end)}` : undefined), [st, setSt] = useState(""); useEffect(() => setSt(""), [url]); if (!qr) return null;
  return <div className="qr-box"><img src={qr.src} alt={`QR code do link de ${title}`} /><div><button className="ghost-btn" onClick={qr.save}>Salvar QR code</button>{qr.send && <button className="ghost-btn" onClick={() => void qr.send!()}>Enviar QR code…</button>}{qr.copy && !qr.send && <button className="ghost-btn" onClick={() => void qr.copy!().then((ok) => setSt(ok ? "✓ Imagem copiada" : "Use Salvar QR code"))}>{st || "Copiar imagem"}</button>}</div></div>;
}
export default function ShareDialog({ info, count, left, busy: appBusy, onCreate, onDelete, onClose, noIfc, pinOf, tour }: {
  /** of the Tour virtual opened by itself */ tour?: boolean;
  /** code still held by this tab, for links made before the list kept it */ pinOf: (code: string) => { pin?: string; expira: string } | null;
  info: ServerInfo; count: number; /** models still without 3D, which stay out */ left: number; busy: boolean;
  onCreate: (step: (m: string) => void, live: boolean, ifc: boolean) => Promise<Created>; /** some model has no IFC here (it came by link) */ noIfc: boolean; onDelete: (l: OwnLink) => Promise<void>; onClose: () => void;
}) {
  const { refresh, premium } = useServer(), spent = noLinksLeft(info);
  useEffect(() => { void refresh(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [step, setStep] = useState(""), [busy, setBusy] = useState(false), [err, setErr] = useState(""), [live, setLive] = useState(false), [ifc, setIfc] = useState(false);
  const [made, setMade] = useState<Created | null>(null), [list, setList] = useState(ownLinks), [shown, setShown] = useState("");
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onClose(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose, busy]);
  const create = async () => {
    setBusy(true); setErr("");
    try { setMade(await onCreate(setStep, live, ifc && granted(info, "ifc"))); setList(ownLinks()); } catch (e) { setErr(e instanceof Error ? e.message : "Falha ao criar o link."); }
    await refresh();
    setBusy(false); setStep("");
  };
  const del = async (l: OwnLink) => {
    if (!window.confirm(`Apagar o link de "${l.title}"? Quem tem o link não vai mais conseguir abrir.`)) return;
    setBusy(true); setErr("");
    try { await onDelete(l); setList(ownLinks()); setMade((m) => (m?.link.code === l.code ? null : m)); } catch (e) { setErr(e instanceof Error ? e.message : "Não foi possível apagar o link."); }
    setBusy(false);
  };
  const others = list.filter((l) => l.code !== made?.link.code), url = made ? linkUrl(made.link.code, info, made.link.tour) : "";
  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label={tour ? "Compartilhar tour" : "Compartilhar vista"} onClick={() => !busy && onClose()}>
      <div className="card modal-box share-box" onClick={(e) => e.stopPropagation()}>
        <div className="line"><h3 className="push0">🔗 Compartilhar {tour ? "o tour" : "vista"}</h3><button className="icon sm push" aria-label="Fechar" disabled={busy} onClick={onClose}>✕</button></div>
        {!made && <>
          <p className="muted small">{tour ? <>Quem abrir o link entra direto no Tour virtual, no ponto em que você está agora, com {count === 1 ? "o modelo" : `os ${count} modelos`}, os acabamentos e os rascunhos, sem precisar de conta nem dos arquivos.</> : <>Quem abrir o link vê {count === 1 ? "o modelo" : `os ${count} modelos`}, com posições, filtros, transparências, texturas, chão, caixa de corte, rascunhos e a mesma vista (inclusive dentro do Tour virtual), sem precisar de conta nem dos arquivos.</>}</p>
          <p className="warn-box small">Os modelos ficam guardados no servidor enquanto o link valer ({info.diasLink} dias); qualquer pessoa com o link pode vê-los.</p>
          {left > 0 && <p className="warn-box small">{left} modelo(s) sem 3D ficam de fora do link. Use Gerar 3D antes, se precisar deles.</p>}
          {!tour && <label className="check small"><input type="checkbox" checked={live} disabled={busy} onChange={(e) => setLive(e.target.checked)} /><span><b>Com apresentação ao vivo</b><br /><span className="muted">Gera também um código de acesso para conduzir a vista em tempo real.</span></span></label>}
          <label className="check small"><input type="checkbox" checked={ifc && granted(info, "ifc")} disabled={busy || noIfc} onChange={(e) => { if (!e.target.checked) setIfc(false); else void premium("ifc").then(setIfc); }} /><span><b>Incluir os arquivos IFC</b> <span className="premium">⭐ Premium</span><br /><span className="muted">{noIfc ? "Um dos modelos veio de um link, sem o IFC." : "Quem receber poderá gerar o IFC final, comparar revisões e ler os perfis de aço. Sem isso, vai só o 3D otimizado, bem menor."}</span></span></label>
          <AccountLine />
          {spent && <p className="warn-box small">{NO_LINKS}</p>}
          <button className="primary sm wide" disabled={busy || appBusy || !count || spent} onClick={() => void create()}>{busy ? step || "Preparando…" : appBusy ? "Aguarde os modelos abrirem…" : "Criar link"}</button>
        </>}
        {made && <>
          <div className="share-url"><input readOnly value={url} aria-label="Link" onFocus={(e) => e.currentTarget.select()} /><CopyButton primary text={url} label="Copiar link" /></div>
          {"share" in navigator && <div className="row-btns"><button className="ghost-btn" onClick={() => void navigator.share({ title: made.link.title, url }).catch(() => undefined)}>Enviar link…</button></div>}
          <QrBox url={url} title={made.link.title} until={made.link.expires} />
          <p className="muted small">Vale até {day(made.link.expires)}.</p>
          {made.pin && <div className="pin-box"><span className="muted small">Código de acesso da apresentação</span><b className="pin" data-testid="share-pin">{made.pin}</b><CopyButton text={made.pin} label="Copiar código" />
            <span className="muted small">Envie o código por outro meio (WhatsApp, e-mail, mensagem privada). Quem tem só o link não entra.{made.pinExpires ? ` Vale até ${until(made.pinExpires)}.` : ""} Ele continua nesta janela enquanto valer.</span></div>}
          <div className="row-btns"><button className="ghost-btn danger" disabled={busy} onClick={() => void del(made.link)}>Apagar link</button>{!spent && <button className="ghost-btn" disabled={busy} onClick={() => setMade(null)}>Criar outro</button>}</div>
        </>}
        {err && <p role="alert" className="err-text small">{err}</p>}
        {others.length > 0 && <div className="own-links"><b className="small">Links criados neste navegador</b>{others.map((l) => <div key={l.code} className="own-link"><span className="txt"><span title={l.title}>{l.title}</span><small className="muted">criado {day(l.made)} · vale até {day(l.expires)}</small></span><CopyButton text={linkUrl(l.code, info, l.tour)} label="Copiar" /><button className="ghost-btn" aria-expanded={shown === l.code} onClick={() => setShown((c) => (c === l.code ? "" : l.code))}>QR code</button><button className="ghost-btn danger" disabled={busy} onClick={() => void del(l)}>Apagar</button>{shown === l.code && <QrBox url={linkUrl(l.code, info, l.tour)} title={l.title.replace(/^📤\s*/, "")} until={l.expires} />}<Access l={l} pinOf={pinOf} info={info} /></div>)}</div>}
      </div>
    </div>
  );
}
/** Second line of a link: the code of its presentation, or the way to start one. */
function Access({ l, pinOf, info }: { l: OwnLink; pinOf: (code: string) => { pin?: string; expira: string } | null; info: ServerInfo }) {
  if (l.title.startsWith("📤")) return null; // "Enviar…": only a file to download
  const held = l.pin && l.pinExpires ? { pin: l.pin, expira: l.pinExpires } : pinOf(l.code);
  if (held?.pin && Date.parse(held.expira) > Date.now()) return <div className="own-pin"><span>📡 Código de acesso <b>{held.pin}</b> <small className="muted">vale até {until(held.expira)}</small></span><CopyButton text={held.pin} label="Copiar" /></div>;
  return <div className="own-pin"><small className="muted">Sem código de apresentação neste navegador.</small><a className="ghost-btn" target="_blank" rel="noopener" href={`${linkUrl(l.code, info)}&apresentar=1`}>Gerar código</a></div>;
}
