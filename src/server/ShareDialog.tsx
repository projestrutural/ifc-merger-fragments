// "Compartilhar vista", translated from IFC Merger Online's ShareDialog.tsx; the links made in this browser stay listed,
// so they can be copied or deleted later.
import type { ShareRoom } from "../lib/tour-link";
import { findLive, type LiveSession } from "./useShare";
import { useEffect, useState } from "react";
import { useQr } from "../lib/qr";
import { copyText, type ServerInfo } from "./api";
import { AccountLine, granted, NO_LINKS, noLinksLeft, useServer } from "./context";
import { NoLinks } from "./shop";

export interface OwnLink { code: string; del: string; title: string; made: string; expires: string; /** made inside the Tour virtual: opens straight in it */ tour?: boolean; /** access code of the last presentation; the server keeps only its digest */ pin?: string; pinExpires?: string }
export interface Created { link: OwnLink; room?: ShareRoom }
const KEY = "ifm-links";
export const ownLinks = (): OwnLink[] => { try { return (JSON.parse(localStorage.getItem(KEY) ?? "[]") as OwnLink[]).filter((l) => Date.parse(l.expires) > Date.now()); } catch { return []; } };
export const saveOwnLinks = (l: OwnLink[]) => { try { localStorage.setItem(KEY, JSON.stringify(l)); } catch { /* private mode */ } };
export const keepPin = (code: string, pin?: string, pinExpires?: string) => saveOwnLinks(ownLinks().map((l) => (l.code === code ? { ...l, pin, pinExpires } : l)));
export const linkUrl = (code: string, info: ServerInfo, tour?: boolean) => { const u = new URL(info.enderecoPublico ? `${info.enderecoPublico}/` : new URL(".", document.baseURI).href); u.searchParams.set("v", code); if (tour) u.searchParams.set("tour", "1"); return u.href; };
const day = (d: string) => new Date(d).toLocaleDateString("pt-BR");
export const hour = (d: string) => new Date(d).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

/** "às 11:37", with the day when it is not today. */
const until = (d: string) => `${new Date(d).toDateString() === new Date().toDateString() ? "" : `${new Date(d).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })}, `}${hour(d)}`;
/** Copy the access code of a presentation, or send it by the apps of the device: apart from the link, so without it. */
export const CodeButtons = ({ code }: { code: string }) => <div className="row-btns"><CopyButton text={code} label="Copiar código" />{"share" in navigator && <button type="button" className="ghost-btn" onClick={() => void navigator.share({ text: `Código de apresentação: ${code}` }).catch(() => undefined)}>Enviar código…</button>}</div>;
export function CopyButton({ text, label, primary }: { text: string; label: string; primary?: boolean }) {
  const [st, setSt] = useState<"" | "ok" | "fail">("");
  return <button className={primary ? "primary sm" : "ghost-btn"} onClick={() => void copyText(text).then((ok) => { setSt(ok ? "ok" : "fail"); setTimeout(() => setSt(""), 1800); })}>{st === "ok" ? "✓ Copiado" : st === "fail" ? "Selecione e copie" : label}</button>;
}
/** A link, whole, to be read, copied by hand or by the button under it. */
export function LiveUrl({ url, label = "Link" }: { url: string; label?: string }) { return <div className="live-url"><span className="muted small">{label}</span><b>{url}</b></div>; }
/** The QR code of a link, to save, send or copy as a picture. */
export function QrBox({ url, title, until: end }: { url: string; title: string; until?: string }) {
  const qr = useQr(url, title, end ? `Vale até ${day(end)}` : undefined), [st, setSt] = useState(""); useEffect(() => setSt(""), [url]); if (!qr) return null;
  return <div className="qr-box"><img src={qr.src} alt={`QR code do link de ${title}`} /><div><button className="ghost-btn" onClick={qr.save}>Salvar QR code</button>{qr.send && <button className="ghost-btn" onClick={() => void qr.send!()}>Enviar QR code…</button>}{qr.copy && !qr.send && <button className="ghost-btn" onClick={() => void qr.copy!().then((ok) => setSt(ok ? "✓ Imagem copiada" : "Use Salvar QR code"))}>{st || "Copiar imagem"}</button>}</div></div>;
}
export default function ShareDialog({ info, count, left, busy: appBusy, onCreate, onDelete, onClose, noIfc, live, onRoom, onOther, tour }: {
  /** of the Tour virtual opened by itself */ tour?: boolean;
  /** presentation given by whoever is here */ live?: LiveSession | null; /** starts presenting a link just made, with what is open */ onRoom: (code: string) => Promise<ShareRoom>; /** another link, which has a scene of its own */ onOther: (code: string) => Promise<ShareRoom>;
  info: ServerInfo; count: number; /** models still without 3D, which stay out */ left: number; busy: boolean;
  onCreate: (step: (m: string) => void, ifc: boolean) => Promise<Created>; /** some model has no IFC here (it came by link) */ noIfc: boolean; onDelete: (l: OwnLink) => Promise<void>; onClose: () => void;
}) {
  const { refresh, premium } = useServer(), spent = noLinksLeft(info);
  useEffect(() => { void refresh(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [step, setStep] = useState(""), [busy, setBusy] = useState(false), [err, setErr] = useState(""), [ifc, setIfc] = useState(false);
  const [made, setMade] = useState<Created | null>(() => { const link = live && ownLinks().find((l) => l.code === live.code); return link ? { link, room: { codigo: live.pin, vale: live.expira } } : null; }), [asking, setAsking] = useState(false), [list, setList] = useState(ownLinks), [shown, setShown] = useState("");
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onClose(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose, busy]);
  /** The code of the link just made. */
  const room = async (code: string) => { const put = (room: ShareRoom) => setMade((m) => (m?.link.code === code ? { ...m, room } : m)); put({ etapa: "Gerando o código…" }); try { put(await onRoom(code)); } catch (e) { put({ erro: e instanceof Error ? e.message : "Não foi possível gerar o código." }); } setList(ownLinks()); };
  const create = async (withCode: boolean) => {
    setBusy(true); setAsking(withCode); setErr("");
    try { const c = await onCreate(setStep, ifc && granted(info, "ifc")); setMade(c); setList(ownLinks()); if (withCode) { setStep("Gerando o código…"); await room(c.link.code); } } catch (e) { setErr(e instanceof Error ? e.message : "Falha ao criar o link."); }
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
          <label className="check small"><input type="checkbox" checked={ifc && granted(info, "ifc")} disabled={busy || noIfc} onChange={(e) => { if (!e.target.checked) setIfc(false); else void premium("ifc").then(setIfc); }} /><span><b>Incluir os arquivos IFC</b> <span className="premium">⭐ Premium</span><br /><span className="muted">{noIfc ? "Um dos modelos veio de um link, sem o IFC." : "Quem receber poderá gerar o IFC final, comparar revisões e ler os perfis de aço. Sem isso, vai só o 3D otimizado, bem menor."}</span></span></label>
          <AccountLine />
          {spent && <NoLinks text={NO_LINKS} />}
          <button className="primary sm wide" disabled={busy || appBusy || !count || spent} onClick={() => void create(false)}>{busy && !asking ? step || "Preparando…" : appBusy ? "Aguarde os modelos abrirem…" : "Criar link"}</button>
          <button className="ghost-btn wide code-btn" disabled={busy || appBusy || !count || spent} title="Cria o link e já gera o código para apresentar ao vivo" onClick={() => void create(true)}>{busy && asking ? step || "Preparando…" : "📡 Link com código de apresentação"}</button>
        </>}
        {made && <>
          <LiveUrl url={url} />
          <div className="row-btns"><CopyButton primary text={url} label="Copiar link" />{"share" in navigator && <button className="ghost-btn" onClick={() => void navigator.share({ title: made.link.title, url }).catch(() => undefined)}>Enviar link…</button>}</div>
          <QrBox url={url} title={made.link.title} until={made.link.expires} />
          <p className="muted small">Vale até {day(made.link.expires)}.</p>
          <RoomBox room={made.room} here={!!live && live.code === made.link.code} onAsk={() => void room(made.link.code)} />
          <div className="row-btns"><button className="ghost-btn danger" disabled={busy} onClick={() => void del(made.link)}>Apagar link</button>{!spent && <button className="ghost-btn" disabled={busy} onClick={() => setMade(null)}>Criar outro</button>}</div>
        </>}
        {err && <p role="alert" className="err-text small">{err}</p>}
        {others.length > 0 && <div className="own-links"><b className="small">Links criados neste navegador</b>{others.map((l) => <div key={l.code} className="own-link"><span className="txt"><span title={l.title}>{l.title}</span><small className="muted">criado {day(l.made)} · vale até {day(l.expires)}</small></span><CopyButton text={linkUrl(l.code, info, l.tour)} label="Copiar" /><button className="ghost-btn" aria-expanded={shown === l.code} onClick={() => setShown((c) => (c === l.code ? "" : l.code))}>QR code</button><button className="ghost-btn danger" disabled={busy} onClick={() => void del(l)}>Apagar</button>{shown === l.code && <QrBox url={linkUrl(l.code, info, l.tour)} title={l.title.replace(/^📤\s*/, "")} until={l.expires} />}<Access l={l} live={live} onOther={onOther} /></div>)}</div>}
      </div>
    </div>
  );
}
/** The access code of a presentation, or the button that makes it: the same as in the Tour virtual. */
function RoomBox({ room, here, onAsk }: { room?: ShareRoom; here?: boolean; onAsk: () => void }) {
  if (!room?.codigo) return <div className="pin-box"><button className="primary sm wide" disabled={!!room?.etapa} onClick={onAsk}>{room?.etapa ?? "Gerar código de apresentação"}</button><span className={room?.erro ? "err-text small" : "muted small"} role={room?.erro ? "alert" : undefined}>{room?.erro ?? "Para conduzir ao vivo: quem tiver o link e o código acompanha o que você mostra."}</span></div>;
  return <div className="pin-box"><span className="muted small">Código de apresentação</span><b className="pin" data-testid="share-pin">{room.codigo}</b><CodeButtons code={room.codigo} />
    {room.ir && <button className="primary sm wide" onClick={() => window.open(room.ir!, "_blank")}>Começar a apresentação</button>}
    <span className="muted small">{room.ir ? "Abre em outra aba, com você conduzindo. " : here ? "Você está conduzindo. " : ""}Quem tiver o link e o código acompanha o que você mostra. Mande o código por outro meio, separado do link.{room.vale ? ` Vale até ${until(room.vale)}.` : ""}</span></div>;
}
/** Second line of a link of the list: its code, or the button that makes one. Its scene is not the one open here, so it is presented in another tab. */
function Access({ l, live, onOther }: { l: OwnLink; live?: LiveSession | null; onOther: (code: string) => Promise<ShareRoom> }) {
  const [room, setRoom] = useState<ShareRoom | undefined>(() => { const s = findLive((x) => x.code === l.code && !!x.pin), ok = l.pin && l.pinExpires && Date.parse(l.pinExpires) > Date.now(); return s ? { codigo: s.pin, vale: s.expira } : ok ? { codigo: l.pin, vale: l.pinExpires } : undefined; });
  if (l.title.startsWith("📤")) return null; // "Enviar…": only a file to download
  const ask = async () => { setRoom({ etapa: "Gerando…" }); try { setRoom(await onOther(l.code)); } catch (e) { setRoom({ erro: e instanceof Error ? e.message : "Não foi possível gerar o código." }); } };
  if (!room?.codigo) return <div className="own-pin"><small className={room?.erro ? "err-text" : "muted"}>{room?.erro ?? "Sem código de apresentação."}</small><button className="ghost-btn" disabled={!!room?.etapa} onClick={() => void ask()}>{room?.etapa ?? "Gerar código"}</button></div>;
  const mine = live?.code !== l.code && !!findLive((x) => x.code === l.code && !!x.pin);
  return <div className="own-pin"><span>📡 Código <b>{room.codigo}</b> {room.vale && <small className="muted">vale até {until(room.vale)}</small>}</span><span className="row-btns"><CopyButton text={room.codigo} label="Copiar" />{mine && <button className="ghost-btn" title="Abre em outra aba, com você conduzindo" onClick={() => { const u = new URL(".", document.baseURI); u.searchParams.set("v", l.code); if (l.tour) u.searchParams.set("tour", "1"); window.open(room.ir ?? u.href, "_blank"); }}>Começar</button>}</span></div>;
}
