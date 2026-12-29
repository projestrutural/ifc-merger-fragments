// "Tour virtual" inside the merger, when the company's server also serves the tour (ifc-visita-3d). The tour is still a
// separate app: it runs in a frame and only says where the visitor is; link, access code and participants stay here.
// One tour can be this person's, the one kept in a share link, or the presenter's (following).
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import type { Model } from "../model";
import type { Sketch } from "../lib/sketch";
import { defaultFilters, EMPTY_FILTERS } from "../lib/ifc-categories";
import type { IfcHints } from "../lib/door-hints";
import { hintsOf } from "../lib/lean";
import { answerBus, type BusGate } from "./bus";
import { unsent } from "./unsent";
import { dropOtherTours, keepPoint, lastPoint, putTour, TOUR_VERSION, type FromVisit, type Quota, type SameViews, type ShareRoom, type Sharing, type ToVisit, type Tour, type TourModel, type ViewKey } from "../lib/tour-link";

/** What travels: `modelos` in the order of who opened it (the doors are numbered by it); `estado` = where the visitor is. */
export interface TourPart { id: string; modelos: { sha: string; camada: string; placement: TourModel["placement"]; filters: TourModel["filters"]; hints: IfcHints }[]; site?: Tour["site"]; estado?: unknown }
export interface TourRun { id: string; /** null: still choosing the models */ list: (Omit<TourPart["modelos"][number], "sha"> & { model: string })[] | null; site?: Tour["site"]; /** opened by a link or by the presenter */ start?: { estado?: unknown; following: boolean } }

export interface PhotoGate { offered: () => boolean; /** who receives them and how wide they are (pixels); null = not allowed */ allowed: () => Promise<{ email: string; largura?: number; servico?: string; publico?: number; envios?: Quota } | null>; /** requests made and left; undefined = not known */ quota: () => Promise<Quota | undefined>; /** watching somebody else present */ watching: () => boolean; /** already signed in, with the right to them */ user: () => string | null; send: (scene: Blob, title: string, views: number, onPct: (pct: number) => void, same?: SameViews, /** false: not of the project open now, so its link does not go */ own?: boolean, /** the resolution chosen for each picture (width of the 16:9 picture; 5120 = SUPERWIDE) */ larguras?: number[]) => Promise<string>; /** which of these views somebody else of the same link already asked for */ match: (grupo: string, det: ViewKey[], larguras?: number[]) => Promise<boolean[] | null> }
type Photos = Extract<FromVisit, { t: "imagens" }>;
/** What the tour asks about pictures: the same answers inside IFC Merger and in the tour opened by itself (conta.tsx). */
export async function answerPhotos(g: PhotoGate, m: Photos, back: (x: Omit<Extract<ToVisit, { t: "imagens" }>, "ifcTour" | "t">) => void, sent: (n: number, email: string) => void, left: (n: number) => void) {
  if (m.passo === "enviar") { try { const email = await g.send(m.cena, m.titulo, m.vistas, (envio) => back({ envio }), m.iguais, true, m.larguras); back({ envio: 101, email }); sent(m.vistas, email); } catch (e) { back({ erro: e instanceof Error ? e.message : String(e) }); } }
  else if (m.passo === "casar") back({ casadas: await g.match(m.grupo, m.det, m.larguras) });
  else if (m.passo === "guardadas") left(m.n);
  else if (m.passo === "ver") { const conta = g.user(); back({ mostra: g.offered(), assistindo: g.watching(), ...(conta ? { conta } : {}) }); if (conta) { const envios = await g.quota(); if (envios) back({ envios }); } }
  else { const x = await g.allowed(); back({ pode: !!x, ...x }); }
}
export interface UnrealGate { /** installed? null = no */ motor: () => Promise<string | null>; /** offered even before it is installed */ team: () => boolean; allowed: () => Promise<boolean> }
export function useTour(a: { modelsRef: MutableRefObject<Model[]>; site: () => Tour["site"]; title: string; /** address of the tour app, when not inside this one */ url?: string; project: string; sketches: Sketch[]; ensureIfc: () => Promise<void>; /** the visit was left */ closed: () => void; /** Unreal Engine, a Premium extra */ unreal: UnrealGate; /** realistic pictures by e-mail, another one */ photos: PhotoGate; /** the small bus with the brand of who presents */ bus: BusGate; /** a link of what is open; `link`: the one that brought it here */ share: { on: boolean; link?: string; dias?: number; open: () => void; /** makes one with the tour on the screen */ make: (back: (x: Sharing) => void) => Promise<void>; /** may present the link of this tour */ presents: boolean; /** the presentation under way, given by whoever is here */ room?: ShareRoom; /** starts it */ present: (link: string, back: (x: ShareRoom | null) => void) => Promise<void> }; say: (t: string, k?: "ok" | "warn" | "err") => void }) {
  const ar = useRef(a); ar.current = a;
  const [run, setRunS] = useState<TourRun | null>(null), cur = useRef<TourRun | null>(null), setRun = (r: TourRun | null) => { cur.current = r; setRunS(r); };
  const frame = useRef<HTMLIFrameElement>(null), last = useRef<unknown>(null), /** the visit asks whether to go back to the last point: until it is answered, nobody is taken to the start */ hold = useRef(false), follow = useRef(false), /** set by the live bar */ onLeft = useRef<() => void>(() => undefined), /** set by useMeet: the other people of the link */ onMeet = useRef<(m: FromVisit) => void>(() => undefined);
  const post = (m: ToVisit) => frame.current?.contentWindow?.postMessage(m, location.origin);
  // Signed in or out from the top bar with the tour open: it has to know.
  const user = a.photos.user(), watching = a.photos.watching(); useEffect(() => { if (cur.current) post({ ifcTour: 1, t: "imagens", mostra: ar.current.photos.offered(), assistindo: ar.current.photos.watching(), ...(user ? { conta: user } : {}) }); }, [user, watching]); // eslint-disable-line react-hooks/exhaustive-deps
  const me = a.bus.user(), presents = a.bus.presents(); useEffect(() => { if (cur.current) void answerBus(ar.current.bus, { t: "onibus", passo: "ver" }, (x) => post({ ifcTour: 1, t: "onibus", ...x })); }, [me, presents]);
  const tellShare = () => { const { on, link, dias, presents, room } = ar.current.share; post({ ifcTour: 1, t: "compartilhar", mostra: on, cria: true, apresenta: presents, ...(room ? { sala: room } : {}), ...(dias ? { dias } : {}), ...(link ? { link } : {}) }); }; useEffect(() => { if (cur.current) tellShare(); }, [a.share.on, a.share.link, a.share.presents, a.share.room?.codigo]); // eslint-disable-line react-hooks/exhaustive-deps
  /** From the bar of the merger: with pictures not sent, the tour asks first; a second click leaves. */
  const asked = useRef(0), quit = () => { if (unsent.tour && Date.now() - asked.current > 15000) { asked.current = Date.now(); post({ ifcTour: 1, t: "imagens", sair: true }); frame.current?.focus(); return; } const f = follow.current; close(); if (f) onLeft.current(); };
  useEffect(() => { const h = () => { if (cur.current) post({ ifcTour: 1, t: "imagens", abrir: true }); }; window.addEventListener("ifm-photos", h); return () => window.removeEventListener("ifm-photos", h); }, []);
  const close = useCallback(() => { if (!cur.current) return; if (!follow.current) { const k = cur.current.start ? cur.current.id : `p:${ar.current.project}`; keepPoint(`t:${k}`, null); setTimeout(() => keepPoint(`t:${k}`, null), 600); } /* left on purpose */ unsent.tour = 0; asked.current = 0; setRun(null); last.current = null; void dropOtherTours("").catch(() => undefined); ar.current.closed(); }, []);

  const open = async (r: TourRun, direct?: () => Promise<TourModel[]>, sketches?: Sketch[]) => {
    setRun(r); last.current = r.start?.estado ?? null; hold.current = !r.start?.following && !!lastPoint(`t:${r.start ? r.id : `p:${ar.current.project}`}`); follow.current = !!r.start?.following;
    const base: Omit<Tour, "models" | "state"> = { v: TOUR_VERSION, id: r.id, made: Date.now(), title: ar.current.title, back: location.href, theme: document.documentElement.dataset.theme === "dark" ? "dark" : "light", site: r.site, ...(direct ? { direct: true, sketches: sketches ?? [] } : {}), ...(r.start ? {} : { project: ar.current.project }), ...(direct ? {} : { sketches: ar.current.sketches }), ...(r.start ? { auto: { following: r.start.following, start: r.start.estado } } : {}) };
    try {
      await putTour({ ...base, state: "preparing", models: [] });
      const all = ar.current.modelsRef.current, models: TourModel[] = [];
      if (direct) models.push(...await direct());
      else if (r.list) for (const x of r.list) { const m = all.find((y) => y.id === x.model); if (m?.frag) models.push({ key: m.id, name: m.name, size: m.size, frag: m.frag, placement: x.placement, filters: x.filters, hints: x.hints, layer: x.camada }); }
      else { if (ar.current.modelsRef.current.some((m) => m.visible && m.awaitIfc && !m.hints)) await ar.current.ensureIfc(); /* only old links lack the hints */ for (const m of ar.current.modelsRef.current.filter((y) => y.visible && y.frag)) models.push(await pack(m)); }
      if (cur.current?.id !== r.id) return;
      packed.current = { id: r.id, models, ids: r.list ? r.list.map((x) => x.model) : ar.current.modelsRef.current.filter((y) => y.visible && y.frag).map((m) => m.id) };
      await putTour({ ...base, state: "ready", models }); await dropOtherTours(r.id);
    } catch (e) { const error = e instanceof Error ? e.message : String(e); await putTour({ ...base, state: "failed", error, models: [] }).catch(() => undefined); ar.current.say(`⚠️ Não foi possível preparar o Tour virtual: ${error}`, "err"); }
  };
  const packed = useRef<{ id: string; models: TourModel[]; ids: string[] } | null>(null);
  const pack = async (m: Model): Promise<TourModel> => ({ key: m.id, name: m.name, size: m.size, frag: m.frag!, placement: m.placement, filters: m.filters ?? (m.meta ? defaultFilters(m.meta).filters : EMPTY_FILTERS), hints: await hintsOf(m) });
  const openMine = () => void open({ id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`, list: null, site: ar.current.site() });
  /** From a link (`following` false) or from the presenter. */
  const openShared = (t: TourPart, modelIdOf: (sha: string) => string | undefined, following: boolean) => {
    if (cur.current?.id === t.id) return;
    const list = t.modelos.flatMap(({ sha, ...x }) => { const model = modelIdOf(sha); return model ? [{ ...x, model }] : []; });
    if (list.length !== t.modelos.length) { ar.current.say("⚠️ O Tour virtual não abriu: falta um dos modelos nesta tela.", "warn"); return; }
    void open({ id: t.id, list, site: t.site, start: { estado: t.estado, following } });
  };
  /** Straight from a link made in the tour: its models are not open in the merger, which knows them by `sha` until `rebind`. */
  const openDirect = (t: TourPart, load: () => Promise<TourModel[]>, sketches?: Sketch[]) => open({ id: t.id, list: t.modelos.map(({ sha, ...x }) => ({ ...x, model: sha })), site: t.site, start: { estado: t.estado, following: false } }, load, sketches);
  const rebind = (modelIdOf: (sha: string) => string | undefined) => { const r = cur.current; if (r?.list) setRun({ ...r, list: r.list.map((x) => ({ ...x, model: modelIdOf(x.model) ?? x.model })) }); };
  const part = (shaOf: (model: string) => string | undefined): TourPart | null => {
    const r = cur.current; if (!r?.list) return null;
    const modelos = r.list.map(({ model, ...x }) => ({ sha: shaOf(model) ?? "", ...x })); if (modelos.some((m) => !m.sha)) return null;
    return { id: r.id, modelos, ...(r.site ? { site: r.site } : {}), ...(last.current ? { estado: last.current } : {}) };
  };
  /** The presenter moved. */
  const show = (id: string, s: unknown) => { if (cur.current?.id !== id) return; last.current = s; post({ ifcTour: 1, t: "estado", s }); };
  /** True: this screen shows the presenter's visit. */
  const setFollowing = (on: boolean) => { follow.current = on; post({ ifcTour: 1, t: "seguir", on }); };

  useEffect(() => {
    const hear = (e: MessageEvent) => {
      const m = e.data as FromVisit; if (!frame.current || e.source !== frame.current.contentWindow || e.origin !== location.origin || m?.ifcTour !== 1) return;
      const r = cur.current; if (!r) return;
      if (m.t === "oi" || m.t === "juntos" || m.t === "pose" || m.t === "fala" || m.t === "voz" || m.t === "sinal" || m.t === "som" || m.t === "ponte" || m.t === "furo" || m.t === "consumo") { onMeet.current(m); return; }
      if (m.t === "compartilhar") { if (m.passo === "abrir") ar.current.share.open(); else if (m.passo === "criar") void ar.current.share.make((x) => { if (cur.current?.id === r.id) post({ ifcTour: 1, t: "compartilhar", ...x }); }); else if (m.passo === "apresentar") void ar.current.share.present(m.link, (sala) => { if (cur.current?.id === r.id) post({ ifcTour: 1, t: "compartilhar", sala }); }); else tellShare(); return; }
      if (m.t === "imagens") {
        const say = ar.current.say; void answerPhotos(ar.current.photos, m, (x) => { if (cur.current?.id === r.id) post({ ifcTour: 1, t: "imagens", ...x }); }, (n, email) => say(`📷 Pedido de ${n} imagem(ns) recebido. Elas chegam em ${email}.`, "ok"), (n) => { unsent.tour = n; });
        return;
      }
      if (m.t === "onibus") { void answerBus(ar.current.bus, m, (x) => { if (cur.current?.id === r.id) post({ ifcTour: 1, t: "onibus", ...x }); }); return; }
      if (m.t === "unreal") {
        const u = ar.current.unreal, ask = m.abrir;
        void (async () => { const motor = await u.motor(), mostra = !!motor || u.team(), pode = ask ? await u.allowed() : undefined; if (cur.current?.id === r.id) post({ ifcTour: 1, t: "unreal", mostra, motor, ...(ask ? { pode } : {}) }); })(); return;
      }
      if (m.t === "estado") { hold.current = false; if (!follow.current) last.current = m.s; }
      else if (m.t === "sair") { const f = follow.current; close(); if (f) onLeft.current(); }
      else if (m.t === "inicio" && !r.list) { const p = packed.current; if (p?.id === r.id) setRun({ ...r, list: m.modelos.map((x) => { const y = p.models[x.n]!; return { model: p.ids[x.n]!, camada: x.layer, placement: x.placement, filters: y.filters, hints: y.hints }; }) }); }
    };
    window.addEventListener("message", hear); return () => window.removeEventListener("message", hear);
  }, [close]);
  const view = run && <iframe key={run.id} ref={frame} className="tour-frame" title="Tour virtual" allow="fullscreen; microphone; camera; display-capture; autoplay" src={new URL(`${ar.current.url ?? "ifc-visita-3d/"}?tour=${run.id}&dentro=1`, new URL(".", document.baseURI)).href}
    onLoad={(e) => { e.currentTarget.focus(); if (run.start) post({ ifcTour: 1, t: "seguir", on: follow.current }); }} />;
  return { run, cur, last, hold, view, openMine, openShared, openDirect, rebind, part, show, setFollowing, close, quit, onLeft, onMeet, post };
}
export type TourHook = ReturnType<typeof useTour>;
