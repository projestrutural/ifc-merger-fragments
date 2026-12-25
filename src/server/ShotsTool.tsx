// Realistic pictures of the views of IFC Merger, by e-mail, as in the Tour virtual. While the person looks at the models, each view where
// the camera rests is kept by itself. The finishes, doors and ground come from the tour: its page, out of sight, builds the scene and packs it;
// then it follows the same way as the pictures of the tour (usePhotos.ts, folder imagens/).
import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { createPortal } from "react-dom";
import type { Viewer } from "../viewer";
import type { Model } from "../model";
import type { SectionState } from "../SectionPanel";
import ToolIcon from "../ToolIcon";
import { defaultFilters, EMPTY_FILTERS } from "../lib/ifc-categories";
import { hintsOf } from "../lib/lean";
import { dropOtherTours, putTour, TOUR_VERSION, type FromVisit, type PhotoView, type Tour } from "../lib/tour-link";
import type { PhotoGate } from "./useTour";
import { About, Agree, AskExtras, extras, caught, setRead, wasRead } from "./about-photos";

/** Kept by themselves; and, besides those, taken by hand with the camera. */
const MOST = 12, EXTRA = 12;
interface Shot { id: number; mine: boolean; thumb: string; view: PhotoView; dist: number }
type State = { s: "idle" | "asking" | "scene" | "sent" | "denied" } | { s: "confirm"; email: string; largura?: number } | { s: "sending"; pct: number } | { s: "failed"; error: string };
interface Props { viewer: MutableRefObject<Viewer | null>; models: Model[]; section: SectionState | null; site: () => Tour["site"]; title: string; url?: string; gate: PhotoGate; offered: boolean; /** something else has the screen */ paused: boolean; say: (t: string, k?: "ok" | "warn" | "err") => void }

const sub = (a: readonly number[], b: readonly number[]) => [a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!], len = (a: readonly number[]) => Math.hypot(a[0]!, a[1]!, a[2]!);
/** The same picture, for practical purposes: about the same direction, distance and place, with the same cut. */
export function alike(a: PhotoView, b: PhotoView): boolean {
  const u = sub(a.alvo, a.p), v = sub(b.alvo, b.p), la = len(u) || 1, lb = len(v) || 1, cos = (u[0]! * v[0]! + u[1]! * v[1]! + u[2]! * v[2]!) / (la * lb);
  return cos > 0.94 && len(sub(a.p, b.p)) < 0.35 * Math.min(la, lb) && JSON.stringify(a.corte) === JSON.stringify(b.corte);
}
/** An old camera (the same of the Tour virtual, src/PhotoPanel.tsx). */
const Retro = () => <svg className="retro" viewBox="0 0 48 40" aria-hidden="true"><path d="M9 6h7v4H9z" fill="#aab0b8" /><path d="M17 3h14l2 7H15z" fill="#aab0b8" /><rect x="20" y="5" width="8" height="4" rx="1" fill="#2b3038" /><rect x="2" y="9" width="44" height="28" rx="4" fill="#c3c8ce" /><path d="M2 16h44v14H2z" fill="#3a2a22" /><circle cx="24" cy="23" r="11" fill="#c9ccd1" /><circle cx="24" cy="23" r="8.5" fill="#14181f" /><circle cx="24" cy="23" r="5" fill="#35506e" /><circle cx="22" cy="21" r="1.6" fill="#e8f1fa" /><rect x="35" y="11" width="7" height="3.4" rx="1" fill="#f7e6a8" /><circle cx="9" cy="12.7" r="1.7" fill="#d1433a" /></svg>;
export default function ShotsTool({ viewer, models, section, site, title, url, gate, offered, paused, say }: Props) {
  const [open, setOpen] = useState(false), [list, setList] = useState<Shot[]>([]), [st, setSt] = useState<State>({ s: "idle" }), [page, setPage] = useState<{ id: string; src: string } | null>(null);
  const cur = useRef({ models, section, open, list, st }), n = useRef(0), frame = useRef<HTMLIFrameElement>(null), btn = useRef<HTMLButtonElement>(null), dropped = useRef(0), [read, setR] = useState(wasRead), [how, setHow] = useState(false), [agree, setAgree] = useState(false), [flash, setFlash] = useState(0); cur.current = { models, section, open, list, st };
  const shown = models.filter((m) => m.visible && m.frag), ready = shown.length > 0 && models.every((m) => !m.status || !!m.frag);
  const look = (): PhotoView | null => {
    const v = viewer.current; if (!v) return null; const c = v.camView(), b = cur.current.section?.box;
    return { p: c.position, alvo: c.target, campo: v.camera.fov, ...(b ? { corte: { min: [...b.min], max: [...b.max] } } : {}) };
  };
  const keep = (mine: boolean) => {
    const view = look(), v = viewer.current; if (!view || !v) return; let l = cur.current.list;
    if (!mine && l.some((x) => alike(x.view, view))) return;
    if (mine) { if (l.filter((x) => x.mine).length >= EXTRA) return say(`📷 As ${EXTRA} fotos já foram tiradas. Tire uma da lista para fazer outra.`, "warn"); setFlash((n) => n + 1); }
    else if (l.filter((x) => !x.mine).length >= MOST) { const old = l.find((x) => !x.mine); l = l.filter((x) => x !== old); }
    const id = ++n.current, thumb = v.thumb(); if (!mine && Date.now() - dropped.current > 3500) { dropped.current = Date.now(); caught(btn.current, btn.current?.closest<HTMLElement>(".toolbar"), thumb); }
    setList([...l, { id, mine, thumb, view, dist: len(sub(view.alvo, view.p)) }]);
    void v.wide().then((foto) => { if (foto) setList((x) => x.map((y) => (y.id === id ? { ...y, view: { ...y.view, foto } } : y))); });
  };
  // The camera moved and then rested: that view matters to somebody.
  useEffect(() => {
    if (!offered || !ready || paused) return; let last = "", since = 0, done = true;
    const h = setInterval(() => { if (document.hidden || cur.current.open || cur.current.st.s === "scene" || cur.current.st.s === "sending") return; const v = look(); if (!v) return; const j = JSON.stringify(v, (_, x) => (typeof x === "number" ? Math.round(x * 100) / 100 : x)); if (j !== last) { if (last) done = false; last = j; since = Date.now(); return; } if (!done && Date.now() - since > 1600) { done = true; keep(false); } }, 400);
    return () => clearInterval(h);
  }, [offered, ready, paused]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!models.length) { setList([]); setOpen(false); setSt({ s: "idle" }); } }, [models.length]);

  const end = (s: State) => { setPage(null); setSt(s); void dropOtherTours("").catch(() => undefined); };
  useEffect(() => {
    if (!page) return;
    const hear = (e: MessageEvent) => {
      const m = e.data as FromVisit; if (!frame.current || e.source !== frame.current.contentWindow || e.origin !== location.origin || m?.ifcTour !== 1 || m.t !== "imagens") return;
      if (m.passo === "falhou") end({ s: "failed", error: m.erro });
      else if (m.passo === "enviar") { setSt({ s: "sending", pct: 0 }); void gate.send(m.cena, m.titulo, m.vistas, (pct) => setSt((x) => (x.s === "sending" ? { s: "sending", pct } : x))).then((email) => { say(`📷 Pedido de ${m.vistas} imagem(ns) recebido. Elas chegam em ${email}.`, "ok"); end({ s: "sent" }); }).catch((x) => end({ s: "failed", error: x instanceof Error ? x.message : String(x) })); }
    };
    window.addEventListener("message", hear); return () => window.removeEventListener("message", hear);
  }, [page]); // eslint-disable-line react-hooks/exhaustive-deps
  const enter = async () => { setSt({ s: "asking" }); const who = await gate.allowed().catch(() => null); setSt({ s: who ? "idle" : "denied" }); if (!who) return; setRead(); setR(true); };
  const ask = async () => { setSt({ s: "asking" }); const who = await gate.allowed().catch(() => null); setSt(who ? { s: "confirm", ...who } : { s: "denied" }); };
  const send = async () => {
    const id = `fotos${Date.now().toString(36)}`, base: Omit<Tour, "models" | "state"> = { v: TOUR_VERSION, id, made: Date.now(), title, back: location.href, theme: "light", site: site(), auto: { following: false }, photos: list.map((x) => x.view), legenda: extras() };
    setSt({ s: "scene" });
    try {
      await putTour({ ...base, state: "preparing", models: [] }); setPage({ id, src: new URL(`${url ?? "ifc-visita-3d/"}?tour=${id}&dentro=1`, new URL(".", document.baseURI)).href });
      const l = []; for (const m of shown) l.push({ key: m.id, name: m.name, size: m.size, frag: m.frag!, placement: m.placement, filters: m.filters ?? (m.meta ? defaultFilters(m.meta).filters : EMPTY_FILTERS), hints: await hintsOf(m) });
      await putTour({ ...base, state: "ready", models: l });
    } catch (e) { end({ s: "failed", error: e instanceof Error ? e.message : String(e) }); }
  };
  if (!offered) return null;
  const stage = document.querySelector(".stage");
  const busy = st.s === "asking" || st.s === "scene" || st.s === "sending", one = list.length === 1, taken = list.filter((x) => x.mine).length, user = gate.user(), intro = !user || !read || how;
  return <>
    <button className={open ? "on" : ""} aria-pressed={open} disabled={!shown.length} title="Imagens fotorrealistas" ref={btn} onClick={() => { setHow(false); setOpen((o) => !o); if (st.s !== "scene" && st.s !== "sending") setSt({ s: "idle" }); }}><ToolIcon name="imagens" />Capturas{list.length ? ` (${list.length})` : ""}</button>
    {user && shown.length > 0 && !open && !paused && stage && createPortal(<button className="shot-camera" disabled={taken >= EXTRA} title={taken >= EXTRA ? `As ${EXTRA} fotos já foram tiradas. Tire uma da lista para fazer outra.` : `Fotografar esta vista · até ${EXTRA} fotos, além das automáticas`} aria-label="Fotografar esta vista" onClick={(e) => { e.stopPropagation(); keep(true); }}><Retro />{taken > 0 && <em>{taken}</em>}</button>, stage)}
    {flash > 0 && stage && createPortal(<i key={flash} className="shot-flash" aria-hidden="true" />, stage)}
    {open && stage && createPortal(<div className="card shots" role="dialog" aria-label="Imagens fotorrealistas" onClick={(e) => e.stopPropagation()}>
      <div className="line"><b>📷 Imagens fotorrealistas</b> <span className="free">Grátis por enquanto</span><button className="icon sm push" aria-label="Fechar" onClick={() => setOpen(false)}>✕</button></div>
      {intro && !["scene", "sending", "sent"].includes(st.s) ? <><div className="about small"><About /></div>
        {st.s === "denied" && <p className="small" role="status">Você ainda não entrou, ou a sua conta não tem este recurso.</p>}
        <div className="row-btns">{user ? <button className="primary sm" onClick={() => { setRead(); setR(true); setHow(false); }}>{how ? "Voltar às imagens" : "Entendi, ver as imagens"}</button>
          : <button className="primary sm" disabled={busy} onClick={() => void enter()}>{busy ? "Aguarde…" : "Entrar ou criar conta"}</button>}</div></>
      : st.s === "sent" ? <p className="small" role="status">✅ Pedido recebido. As imagens chegam no e-mail da sua conta quando ficarem prontas.</p> : <>
        <p className="muted small">{list.length ? "As vistas em que você parou e as fotos que você tirou. Exclua as que não quiser enviar." : "Gire o modelo e pare: cada vista em que você parar é guardada aqui. Ou use a câmera, no canto da vista."} <button className="linkish" onClick={() => setHow(true)}>Como funciona</button></p>
        {list.length > 0 && <ul>{list.map((x, i) => <li key={x.id}><button className="see" aria-label={`Ver a imagem ${i + 1}`} disabled={busy} onClick={() => viewer.current?.setView(x.view.p, x.view.alvo)}><img src={x.thumb} alt={`Imagem ${i + 1}`} />{x.mine && <i title="Foto tirada por você"><Retro /></i>}</button><button className="del" aria-label={`Tirar a imagem ${i + 1}`} disabled={busy} onClick={() => setList((l) => l.filter((y) => y.id !== x.id))}>✕</button></li>)}</ul>}
        {st.s === "confirm" && <p className="small">{one ? "A imagem vai" : `As ${list.length} imagens vão`} para <b>{st.email}</b>{st.largura ? `, com ${st.largura} × ${Math.round((st.largura * 9) / 16)} pixels` : ""}, com os modelos visíveis e os acabamentos do Tour virtual. O modelo visível vai junto, sem criptografia, e é apagado do servidor no fim.</p>}
        {st.s === "confirm" && <AskExtras />}
        {st.s === "confirm" && <Agree on={agree} set={setAgree} />}
        {busy && <p className="small" role="status">{st.s === "asking" ? "Conferindo a sua conta…" : st.s === "scene" ? "Preparando a cena. Em modelos grandes, pode levar um minuto…" : `Enviando… ${st.s === "sending" ? st.pct : 0}%`}</p>}
        {st.s === "denied" && <p className="small">Sua conta ainda não tem este recurso.</p>}{st.s === "failed" && <p className="err-text small" role="alert">Não foi possível enviar: {st.error}</p>}
        <div className="row-btns">{st.s === "confirm" ? <><button className="primary sm" disabled={!list.length || !agree} onClick={() => { setAgree(false); void send(); }}>Enviar pedido</button><button className="ghost-btn" onClick={() => { setAgree(false); setSt({ s: "idle" }); }}>Cancelar</button></>
          : <><button className="primary sm" disabled={busy || !list.length} onClick={() => void ask()}>{busy ? "Aguarde…" : `Enviar ${one ? "esta imagem" : list.length ? `estas ${list.length} imagens` : "imagens"}…`}</button></>}</div></>}
    </div>, stage)}
    {page && createPortal(<iframe key={page.id} ref={frame} src={page.src} title="Preparação das imagens" className="shots-page" tabIndex={-1} aria-hidden="true" />, document.body)}
  </>;
}
