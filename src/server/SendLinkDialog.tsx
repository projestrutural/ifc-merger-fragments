// "Enviar…" when the device cannot hand the file to another app, translated from IFC Merger Online's SendFileDialog:
// with the person's agreement the file is kept on the server and a 30-day download link is made to send.
import type { Arrival } from "./useShare";
import { useEffect, useState } from "react";
import { CopyButton, QrBox, linkUrl, type OwnLink } from "./ShareDialog";
import type { ServerInfo } from "./api";
import { AccountLine, NO_LINKS, noLinksLeft, useServer } from "./context";

const mb = (n: number) => `${(n / 1024 / 1024).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB`;
export default function SendLinkDialog({ info, file, onCreate, onClose }: {
  info: ServerInfo; file: { bytes: Uint8Array; name: string };
  onCreate: (step: (t: string) => void) => Promise<OwnLink>; onClose: () => void;
}) {
  const { refresh } = useServer(), spent = noLinksLeft(info);
  const [busy, setBusy] = useState(false), [step, setStep] = useState(""), [err, setErr] = useState(""), [link, setLink] = useState<OwnLink | null>(null);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onClose(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose, busy]);
  const create = async () => {
    setBusy(true); setErr("");
    try { setLink(await onCreate(setStep)); } catch (e) { setErr(e instanceof Error ? e.message : "Não foi possível criar o link."); }
    await refresh();
    setBusy(false); setStep("");
  };
  const url = link ? linkUrl(link.code, info) : "";
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
  const share = () => { void navigator.share({ title: file.name, text: `Arquivo: ${file.name}`, url }).catch(() => undefined); };
  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label="Enviar arquivo" onClick={() => !busy && onClose()}>
      <div className="card modal-box share-box" onClick={(e) => e.stopPropagation()}>
        <div className="line"><h3 className="push0">📤 Enviar arquivo</h3><button className="icon sm push" aria-label="Fechar" disabled={busy} onClick={onClose}>✕</button></div>
        <p className="muted small">{file.name} · {mb(file.bytes.length)}</p>
        {!link && <>
          <p className="muted small">Este aparelho não consegue passar o arquivo direto para outro aplicativo. Posso guardar o arquivo no servidor e criar um link de download para enviar por WhatsApp, e-mail etc.</p>
          <p className="warn-box small">O arquivo fica guardado enquanto o link valer ({info.diasLink} dias); qualquer pessoa com o link pode baixá-lo.</p>
          <AccountLine />
          {spent && <p className="warn-box small">{NO_LINKS}</p>}
          <button className="primary sm wide" disabled={busy || spent} onClick={() => void create()}>{busy ? step || "Preparando…" : "Guardar no servidor e criar link"}</button>
        </>}
        {link && <>
          <div className="share-url"><input readOnly value={url} aria-label="Link de download" onFocus={(e) => e.currentTarget.select()} /><CopyButton primary text={url} label="Copiar link" /></div>
          <p className="muted small">Quem abrir o link baixa o arquivo. Vale até {new Date(link.expires).toLocaleDateString("pt-BR")}. O link fica na lista de Compartilhar vista, onde pode ser apagado.</p>
          <QrBox url={url} title={file.name} until={link.expires} />
          {canShare && <div className="row-btns"><button className="ghost-btn" onClick={share}>Compartilhar link…</button></div>}
        </>}
        {err && <p role="alert" className="err-text small">{err}</p>}
      </div>
    </div>
  );
}

/** What whoever opens a download link sees: the file's name and a button that saves it on this device. */
const STEP: Record<Arrival["passo"], (pct: number) => string> = { fila: () => "Na fila", baixando: (p) => `${p}%`, abrindo: () => "Abrindo…", pronto: () => "✓", falhou: () => "Não chegou" };
/** While the models of a link arrive: which ones, how far each one is, and all of them together. */
export function ArrivingScreen({ list, tour }: { list: Arrival[]; tour?: boolean }) {
  const n = list.length, got = list.filter((a) => a.passo === "pronto" || a.passo === "falhou").length, all = n ? Math.floor(list.reduce((s, a) => s + (a.passo === "falhou" ? 100 : a.passo === "abrindo" ? 96 : a.passo === "pronto" ? 100 : a.pct * 0.95), 0) / n) : 0;
  return <>
    <b>{tour ? "Abrindo o Tour virtual…" : "Abrindo a vista compartilhada…"}</b>
    <span className="muted">{n ? `Baixando ${n === 1 ? "o modelo" : `os modelos: ${Math.min(n, got + 1)} de ${n}`}` : "Procurando os modelos no servidor"}</span>
    <div className={`arr-bar${n ? "" : " wait"}`} role="progressbar" aria-label="Modelos recebidos" aria-valuemin={0} aria-valuemax={100} {...(n ? { "aria-valuenow": all } : {})}><i style={{ width: `${n ? all : 30}%` }} /></div>
    {n > 0 && <ul className="arr-list">{list.map((a) => <li key={a.sha} className={a.passo}><span title={a.nome}>{a.nome}</span><small>{STEP[a.passo](a.pct)}</small>{n > 1 && <div className="arr-bar"><i style={{ width: `${a.passo === "fila" ? 0 : a.passo === "baixando" ? a.pct : 100}%` }} /></div>}</li>)}</ul>}
  </>;
}
export function FileLinkScreen({ link, onFetch }: { link: { nome: string; expira: string }; onFetch: (onPct: (pct: number) => void) => Promise<void> }) {
  const [pct, setPct] = useState<number | null>(null), [err, setErr] = useState(""), [done, setDone] = useState(false);
  const go = async () => {
    setErr(""); setPct(0);
    try { await onFetch(setPct); setDone(true); } catch (e) { setErr(e instanceof Error ? e.message : "Não foi possível baixar o arquivo."); }
    setPct(null);
  };
  return <>
    <b>📄 {link.nome}</b>
    <span className="muted">Arquivo enviado pelo IFC Merger. Disponível até {new Date(link.expira).toLocaleDateString("pt-BR")}.</span>
    <button className="primary" disabled={pct !== null} onClick={() => void go()}>{pct !== null ? `Baixando… ${pct}%` : done ? "Baixar de novo" : "Baixar arquivo"}</button>
    {err && <span role="alert" className="err-text small">{err}</span>}
    <a className="ghost" href={location.pathname}>Abrir o aplicativo</a>
  </>;
}
