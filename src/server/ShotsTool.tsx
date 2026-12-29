// Realistic pictures of the views of IFC Merger, by e-mail, as in the Tour virtual. While the person looks at the models, each view where
// the camera rests is kept by itself. The finishes, doors and ground come from the tour: its page, out of sight, builds the scene and packs it;
// then it follows the same way as the pictures of the tour (usePhotos.ts, folder imagens/).
import { FilmPick, filmOf, NO_FILM, withFilm, type FilmAsk } from "./flyover";
import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { createPortal } from "react-dom";
import type { Viewer } from "../viewer";
import type { Model } from "../model";
import type { SectionState } from "../SectionPanel";
import ToolIcon from "../ToolIcon";
import { defaultFilters, EMPTY_FILTERS } from "../lib/ifc-categories";
import { hintsOf } from "../lib/lean";
import { dropOtherTours, putTour, TOUR_VERSION, type FromVisit, type ToVisit, type PhotoView, type Quota, type Tour } from "../lib/tour-link";
import type { PhotoGate } from "./useTour";
import { joinScenes } from "../lib/join-scenes";
import { unsent } from "./unsent";
import { halfSpaces } from "../lib/section-geom";
import { About, Agree, AskExtras, auto, AutoKey, setAuto, extras, caught, agreed, Chooser, Count, Limits, Policy, Progress, room, SEND, setAgreed, spent, Watching, Where } from "./about-photos";

/** Kept by themselves (which ones go is chosen later); and, besides those, taken by hand with the camera. */
const KEPT = 60, EXTRA = SEND.mine;
interface Shot { id: number; mine: boolean; chosen: boolean; thumb: string; view: PhotoView; dist: number; /** the models on the screen as they were: files, place and what was switched off. They stay here even if the model leaves the project */ on: Model[]; /** the project then */ from: { id: string; title: string; site: Tour["site"] } }
type Ready = Extract<FromVisit, { passo: "enviar" }>;
type State = { s: "idle" | "asking" | "sent" | "denied" } | { s: "scene"; pct: number } | { s: "confirm"; email: string; largura?: number; servico?: string; publico?: number } | { s: "sending"; pct: number } | { s: "failed"; error: string };
interface Props { /** before it opens: the other tools go away */ onOpen?: () => void; viewer: MutableRefObject<Viewer | null>; models: Model[]; section: SectionState | null; site: () => Tour["site"]; title: string; /** id of the open project */ project: string; url?: string; gate: PhotoGate; offered: boolean; /** something else has the screen */ paused: boolean; say: (t: string, k?: "ok" | "warn" | "err") => void }

const sub = (a: readonly number[], b: readonly number[]) => [a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!], len = (a: readonly number[]) => Math.hypot(a[0]!, a[1]!, a[2]!);
/** A short name for each set of switched off elements. */
const cuts = new WeakMap<object, string>(), names = new Map<string, string>(), cutName = (f: object | null) => { if (!f) return "-"; let n = cuts.get(f); if (!n) { const j = JSON.stringify(f); n = names.get(j) ?? String(names.size); names.set(j, n); cuts.set(f, n); } return n; };
/** The same picture, for practical purposes: about the same direction, distance and place, with the same cut and the same models on. */
export function alike(a: PhotoView, b: PhotoView): boolean {
  const u = sub(a.alvo, a.p), v = sub(b.alvo, b.p), la = len(u) || 1, lb = len(v) || 1, cos = (u[0]! * v[0]! + u[1]! * v[1]! + u[2]! * v[2]!) / (la * lb);
  return a.vis === b.vis && cos > 0.94 && len(sub(a.p, b.p)) < 0.35 * Math.min(la, lb) && JSON.stringify(a.corte) === JSON.stringify(b.corte);
}
/** An old camera (the same of the Tour virtual, src/PhotoPanel.tsx). */
const Retro = () => <svg className="retro" viewBox="0 0 48 40" aria-hidden="true"><path d="M9 6h7v4H9z" fill="#aab0b8" /><path d="M17 3h14l2 7H15z" fill="#aab0b8" /><rect x="20" y="5" width="8" height="4" rx="1" fill="#2b3038" /><rect x="2" y="9" width="44" height="28" rx="4" fill="#c3c8ce" /><path d="M2 16h44v14H2z" fill="#3a2a22" /><circle cx="24" cy="23" r="11" fill="#c9ccd1" /><circle cx="24" cy="23" r="8.5" fill="#14181f" /><circle cx="24" cy="23" r="5" fill="#35506e" /><circle cx="22" cy="21" r="1.6" fill="#e8f1fa" /><rect x="35" y="11" width="7" height="3.4" rx="1" fill="#f7e6a8" /><circle cx="9" cy="12.7" r="1.7" fill="#d1433a" /></svg>;
export default function ShotsTool({ viewer, models, section, site, title, project, url, gate, offered, paused, say, onOpen }: Props) {
  const [open, setOpen] = useState(false), [list, setList] = useState<Shot[]>([]), [st, setSt] = useState<State>({ s: "idle" }), [page, setPage] = useState<{ id: string; src: string } | null>(null);
  useEffect(() => { const h = () => setOpen(false); addEventListener("ifm-tool", h); return () => removeEventListener("ifm-tool", h); }, []);
  const cur = useRef({ models, section, open, list, st, project, title }), n = useRef(0), frame = useRef<HTMLIFrameElement>(null), btn = useRef<HTMLButtonElement>(null), dropped = useRef(0), user = gate.user(), [, again] = useState(0), ok = agreed(user), watching = gate.watching(), self = auto(user) && !watching, [policy, setPolicy] = useState(ok), [how, setHow] = useState(false), [picking, setPicking] = useState(false), [agree, setAgree] = useState(false), [film, setFilm] = useState<FilmAsk>(NO_FILM), /** of the request being built */ filming = useRef(false), [flash, setFlash] = useState(0), [quota, setQuota] = useState<Quota>(), /** on their way, and the last one there was */ sending = useRef<Shot[]>([]), until = useRef(0), /** already sent: the same view is not kept again by itself */ gone = useRef<PhotoView[]>([]), /** scenes of this request, and the answer of the one being built */ parts = useRef(1), part = useRef({ k: 0, n: 1 }), /** all of the open project, whose link goes in the message */ alone = useRef(true), wait = useRef<{ ok: (m: Ready) => void; no: (e: Error) => void } | null>(null); cur.current = { models, section, open, list, st, project, title };
  const shown = models.filter((m) => m.visible && m.frag), ready = shown.length > 0 && models.every((m) => !m.status || !!m.frag);
  const lit = () => cur.current.models.filter((m) => m.visible && m.frag);
  const look = (): PhotoView | null => {
    const v = viewer.current; if (!v) return null; const c = v.camView(), b = cur.current.section?.box, entorno = v.around;
    return { vis: [...lit().map((m) => `${m.id}:${cutName(m.filters)}:${cutName(m.placement)}`), entorno].join(), entorno, p: c.position, alvo: c.target, campo: v.camera.fov, quadro: v.camera.aspect, alto: v.renderer.domElement.clientHeight, ...(v.sketches.length ? { notas: [...v.sketches] } : {}), ...(b ? { corte: { min: [...b.min], max: [...b.max], ...(b.tilt?.some((t) => t && (t[0] || t[1])) ? { faces: halfSpaces(b).map((h) => [...h.n, h.d] as [number, number, number, number]) } : {}) } } : {}) };
  };
  const keep = (mine: boolean) => {
    const view = look(), v = viewer.current; if (!view || !v) return; let l = cur.current.list;
    if (!mine && (l.some((x) => alike(x.view, view)) || gone.current.some((x) => alike(x, view)))) return;
    if (mine) { if (l.filter((x) => x.mine).length >= EXTRA) return say(`📷 As ${EXTRA} fotos já foram tiradas. Exclua uma para fazer outra.`, "warn"); setFlash((n) => n + 1); }
    else if (l.filter((x) => !x.mine).length >= KEPT) { const old = l.find((x) => !x.mine && !x.chosen); l = l.filter((x) => x !== old); }
    const id = ++n.current, thumb = v.thumb(480); if (!mine && Date.now() - dropped.current > 3500) { dropped.current = Date.now(); caught(btn.current, btn.current?.closest<HTMLElement>(".toolbar"), thumb); }
    setList([...l, { id, mine, chosen: room(l, mine), thumb, view, dist: len(sub(view.alvo, view.p)), on: lit(), from: { id: cur.current.project, title: cur.current.title, site: site() } }]);
    void v.wide().then((foto) => { if (foto) setList((x) => x.map((y) => (y.id === id ? { ...y, view: { ...y.view, foto } } : y))); });
  };
  // The camera moved and then rested: that view matters to somebody.
  useEffect(() => {
    if (!offered || !ready || paused || !ok || !self) return; let last = "", since = 0, done = true;
    const h = setInterval(() => { if (document.hidden || cur.current.open || cur.current.st.s === "scene" || cur.current.st.s === "sending") return; const v = look(); if (!v) return; const j = JSON.stringify(v, (_, x) => (typeof x === "number" ? Math.round(x * 100) / 100 : x)); if (j !== last) { if (last) done = false; last = j; since = Date.now(); return; } if (!done && Date.now() - since > 1600) { done = true; keep(false); } }, 400);
    return () => clearInterval(h);
  }, [offered, ready, paused, ok, self]); // eslint-disable-line react-hooks/exhaustive-deps
  // Nobody signed in, or did not agree: nothing is captured, and what was goes away.
  useEffect(() => { setPolicy(ok); if (!ok) setList([]); }, [ok, user]);

  const end = (s: State) => { setPage(null); setSt(s); void dropOtherTours("").catch(() => undefined); };
  useEffect(() => {
    if (!page) return;
    const hear = (e: MessageEvent) => {
      const m = e.data as FromVisit; if (!frame.current || e.source !== frame.current.contentWindow || e.origin !== location.origin || m?.ifcTour !== 1 || m.t !== "imagens") return;
      if (m.passo === "casar") { void (parts.current > 1 || !alone.current || filming.current /* the video needs the model */ ? Promise.resolve(null) : gate.match(m.grupo, m.det, m.larguras)).then((casadas) => frame.current?.contentWindow?.postMessage({ ifcTour: 1, t: "imagens", casadas } satisfies ToVisit, location.origin)); return; }
      if (m.passo === "preparo") { const { k, n } = part.current; setSt((x) => (x.s === "scene" ? { s: "scene", pct: Math.max(x.pct, ((k + m.pct / 100) / n) * 100) } : x)); } else if (m.passo === "falhou") wait.current?.no(new Error(m.erro)); else if (m.passo === "enviar") wait.current?.ok(m);
    };
    window.addEventListener("message", hear); return () => window.removeEventListener("message", hear);
  }, [page]); // eslint-disable-line react-hooks/exhaustive-deps
  const refresh = () => gate.quota().then((q) => { if (q) setQuota(q); }).catch(() => undefined);
  useEffect(() => { if (!open || !user || !ok) return; void refresh(); const h = setInterval(() => { if (!document.hidden) void refresh(); }, 30000); return () => clearInterval(h); }, [open, user, ok]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setQuota(undefined); gone.current = []; }, [user]);
  const enter = async () => { setSt({ s: "asking" }); const who = await gate.allowed().catch(() => null); setSt({ s: who ? "idle" : "denied" }); };
  const ask = async () => { setSt({ s: "asking" }); const who = await gate.allowed().catch(() => null); if (who?.envios) setQuota(who.envios); setSt(!who ? { s: "denied" } : spent(who.envios) ? { s: "idle" } : { s: "confirm", ...who }); };
  const going = list.filter((x) => x.chosen), shots = going.map((x) => { const d = sub(x.view.alvo, x.view.p); return { id: x.id, thumb: x.thumb, fits: !x.view.corte && d[1]! / (len(d) || 1) < -0.2 }; }), pick = (id: number, on: boolean) => setList((l) => l.map((x) => (x.id === id && (!on || room(l, x.mine)) ? { ...x, chosen: on } : x)));
  const send = async () => {
    // Each picture shows only what was on the screen when it was taken: one scene for each set of models, all in one request.
    const sets = new Map<string, { x: Shot; i: number }[]>(); going.forEach((x, i) => { const k = `${x.from.id}|${x.view.vis}`; sets.set(k, [...(sets.get(k) ?? []), { x, i }]); });
    const own = going.every((x) => x.from.id === project), names = [...new Set(going.map((x) => (x.from.id === project ? title : x.from.title)))]; // of the project open now, the name of now
    const video = filmOf(film, shots); alone.current = own; filming.current = !!video;
    sending.current = going; until.current = n.current; parts.current = sets.size; part.current = { k: 0, n: sets.size }; setSt({ s: "scene", pct: 0 }); const made: { m: Ready; vistas: number[] }[] = [];
    try {
      for (const set of sets.values()) {
        const id = `fotos${Date.now().toString(36)}`, base: Omit<Tour, "models" | "state"> = { v: TOUR_VERSION, id, made: Date.now(), title: set[0]!.x.from.id === project ? title : set[0]!.x.from.title, back: location.href, theme: "light", site: set[0]!.x.from.site, auto: { following: false }, photos: set.map(({ x }) => x.view), legenda: { ...extras(), mapa: false }, partes: sets.size };
        const answer = new Promise<Ready>((ok, no) => { wait.current = { ok, no }; }); void answer.catch(() => undefined);
        await putTour({ ...base, state: "preparing", models: [] }); setPage({ id, src: new URL(`${url ?? "ifc-visita-3d/"}?tour=${id}&dentro=1`, new URL(".", document.baseURI)).href });
        const l = []; for (const m of set[0]!.x.on) l.push({ key: m.id, name: m.name, size: m.size, frag: m.frag!, placement: m.placement, filters: m.filters ?? (m.meta ? defaultFilters(m.meta).filters : EMPTY_FILTERS), hints: await hintsOf(m) });
        await putTour({ ...base, state: "ready", models: l }); made.push({ m: await answer, vistas: set.map(({ i }) => i) }); setPage(null); part.current.k++; await dropOtherTours("").catch(() => undefined);
      }
      const one = made.length === 1 ? made[0]!.m : null, cena = one ? one.cena : await joinScenes(made.map(({ m, vistas }) => ({ cena: m.cena, vistas })), names.join(" + ").slice(0, 200));
      setSt({ s: "sending", pct: 0 }); const email = await gate.send(await withFilm(cena, video), names.join(" + ").slice(0, 200), going.length, (pct) => setSt((x) => (x.s === "sending" ? { s: "sending", pct } : x)), one?.iguais, own, one?.larguras);
      gone.current.push(...going.map(({ view: { foto: _, ...v } }) => v)); setList((l) => l.filter((x) => x.id > until.current)); setPicking(false); setFilm(NO_FILM); void refresh(); say(`📷 Pedido de ${going.length} imagem(ns) recebido. Elas chegam em ${email}.`, "ok"); end({ s: "sent" });
    } catch (e) { end({ s: "failed", error: e instanceof Error ? e.message : String(e) }); }
  };
  useEffect(() => { unsent.models = user ? list.length : 0; }, [list, user]);
  useEffect(() => { const h = () => { if (paused) return; setHow(false); setSt((x) => (x.s === "scene" || x.s === "sending" ? x : { s: "idle" })); setOpen(true); setPicking(true); }; window.addEventListener("ifm-photos", h); return () => window.removeEventListener("ifm-photos", h); }, [paused]);
  const stage = document.querySelector(".stage");
  const busy = st.s === "asking" || st.s === "scene" || st.s === "sending", one = going.length === 1, taken = list.filter((x) => x.mine).length, intro = !ok || how, decide = (on: boolean) => { if (user) setAgreed(user, on); again((x) => x + 1); };
  // Without an account, the account comes first; then the panel explains and asks.
  const need = () => { if (!offered) { say("As capturas precisam da conta na nuvem, que não está disponível agora. Tente de novo em alguns minutos.", "warn"); return true; } if (user) return false; setHow(false); setOpen(true); if (st.s !== "asking") void enter(); return true; };
  return <>
    <button className={open ? "on" : ""} aria-pressed={open} title="Imagens fotorrealistas" ref={btn} onClick={() => { const next = !open; onOpen?.(); if (!open && need()) return; setHow(false); setOpen(next); if (st.s !== "scene" && st.s !== "sending") setSt({ s: "idle" }); }}><ToolIcon name="imagens" />Capturas{list.length ? ` (${list.length})` : ""}</button>
    {offered && shown.length > 0 && !open && !paused && stage && createPortal(<button className="shot-camera" disabled={taken >= EXTRA} title={taken >= EXTRA ? `As ${EXTRA} fotos já foram tiradas. Exclua uma para fazer outra.` : `Fotografar esta vista · até ${EXTRA} fotos, além das automáticas`} aria-label="Fotografar esta vista" onClick={(e) => { e.stopPropagation(); if (need()) return; if (ok) keep(true); else setOpen(true); }}><Retro />{taken > 0 && <em>{taken}</em>}</button>, stage)}
    {flash > 0 && stage && createPortal(<i key={flash} className="shot-flash" aria-hidden="true" />, stage)}
    {open && stage && createPortal(<div className="card shots" role="dialog" aria-label="Imagens fotorrealistas" onClick={(e) => e.stopPropagation()}>
      <div className="line"><b>📷 Imagens fotorrealistas</b> <span className="free">Grátis por enquanto</span><button className="icon sm push" aria-label="Fechar" onClick={() => setOpen(false)}>✕</button></div>
      {intro && !["scene", "sending", "sent"].includes(st.s) ? <><div className="about small"><About /></div>
        {st.s === "denied" && <p className="small" role="status">Você ainda não entrou, ou a sua conta não tem este recurso.</p>}
        <div className={`row-btns ${user ? "start" : ""}`}>{user ? <><Policy on={policy} set={(on) => { setPolicy(on); if (!on && ok) decide(false); }} /><button className="primary sm" disabled={!policy} onClick={() => { decide(true); setHow(false); }}>{ok ? "Voltar às imagens" : "Iniciar capturas e ver imagens"}</button></>
          : <button className="primary sm" disabled={busy} onClick={() => void enter()}>{busy ? "Aguarde…" : "Entrar ou criar conta"}</button>}</div></>
      : <>
        {st.s === "sent" && <p className="small" role="status">✅ Pedido recebido. As imagens chegam no e-mail da sua conta quando ficarem prontas. A lista foi limpa: feche esta janela e continue, que as novas vistas são guardadas para o próximo envio.</p>}
        {st.s !== "scene" && st.s !== "sending" && <Limits q={quota} />}
        <p className="muted small">{list.length ? "Tire do envio as que não quiser, ou abra em tela grande para comparar e escolher." : self ? "Gire o modelo e pare: cada vista em que você parar é guardada aqui. Ou use a câmera, no canto da vista." : "Use a câmera, no canto da vista, para fotografar o que quiser enviar."} <button className="linkish" onClick={() => setHow(true)}>Como funciona</button></p>
        {st.s !== "confirm" && !busy && user && (watching ? <Watching email={user} /> : <AutoKey on={self} set={(on) => { setAuto(user, on); again((x) => x + 1); }} />)}
        {list.length > 0 && st.s !== "confirm" && <div className="pic-list">{[false, true].map((mine) => <div key={String(mine)}><Count list={list} mine={mine} />{going.some((x) => x.mine === mine) && <ul>{going.filter((x) => x.mine === mine).map((x, i) => <li key={x.id}><button className="see" aria-label={`Ver a imagem ${i + 1}`} disabled={busy} onClick={() => viewer.current?.setView(x.view.p, x.view.alvo)}><img src={x.thumb} alt={`Imagem ${i + 1}`} />{x.mine && <i title="Foto tirada por você"><Retro /></i>}</button><button className="del" aria-label={`Não enviar a imagem ${i + 1}`} title="Não enviar" disabled={busy} onClick={() => pick(x.id, false)}>✕</button></li>)}</ul>}</div>)}</div>}
        {list.length > 0 && !busy && <button className="see-all" onClick={() => setPicking(true)}>Ver em tela grande e escolher</button>}
        {picking && <Chooser list={list.map((x) => ({ ...x, big: x.view.foto }))} choose={pick} drop={(id) => setList((l) => l.filter((x) => x.id !== id))} close={() => setPicking(false)} />}
        {st.s === "confirm" && <p className="small"><Where n={going.length} to={st.servico} email={st.email} width={st.largura} others={st.publico} /></p>}
        {st.s === "confirm" && <AskExtras map={false} />}
        {st.s === "confirm" && <FilmPick list={shots} value={film} set={setFilm} max={st.largura} />}
        {st.s === "confirm" && <Agree on={agree} set={setAgree} />}
        {st.s === "asking" && <p className="small" role="status">Conferindo a sua conta…</p>}{(st.s === "scene" || st.s === "sending") && <Progress step={st.s} pct={st.pct} />}
        {st.s === "denied" && <p className="small">Sua conta ainda não tem este recurso.</p>}{st.s === "failed" && <p className="err-text small" role="alert">Não foi possível enviar: {st.error}</p>}
        <div className="row-btns">{st.s === "confirm" ? <><button className="primary sm" disabled={!going.length || !agree} onClick={() => { setAgree(false); void send(); }}>Enviar pedido</button><button className="ghost-btn" onClick={() => { setAgree(false); setSt({ s: "idle" }); }}>Cancelar</button></>
          : <><button className="primary sm" disabled={busy || !going.length || spent(quota)} onClick={() => void ask()}>{busy ? "Aguarde…" : `Enviar ${one ? "esta imagem" : going.length ? `estas ${going.length} imagens` : "imagens"}…`}</button></>}</div></>}
    </div>, stage)}
    {page && createPortal(<iframe key={page.id} ref={frame} src={page.src} title="Preparação das imagens" className="shots-page" tabIndex={-1} aria-hidden="true" />, document.body)}
  </>;
}
