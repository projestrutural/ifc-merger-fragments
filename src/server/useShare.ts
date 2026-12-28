// Share links (30 days) and the scene that travels with them and with the live presentation, translated from
// IFC Merger Online's MergerApp (makeLink, applyScene, applyLive, sendModel). Models are matched by the SHA-256 of the IFC.
// Here the converted .frag travels too, so whoever opens the link sees the 3D without converting anything.
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import type { Viewer } from "../viewer";
import { WAIT3D, type Model } from "../model";
import type { Placement } from "../lib/ifc-merge";
import { EMPTY_FILTERS, type ElementFilters, type ElementMeta } from "../lib/ifc-categories";
import { fitAspect, viewKeys, type CameraView, type Sketch } from "../lib/sketch";
import type { ReviewEntry } from "../lib/review";
import { parseReviews } from "../lib/review";
import { parseGeo, type Geo } from "../lib/geo";
import type { SectionState } from "../SectionPanel";
import { sha256Of } from "../lib/sha256";
import { downloadBlob } from "../lib/download";
import { leanOf, type LeanInfo } from "../lib/lean";
import { api, downloadFile, type Access, type FileRef } from "./api";
import { keepPin, ownLinks, saveOwnLinks, type Created, type OwnLink } from "./ShareDialog";
import { useServer } from "./context";
import { dropLink, refsOf, sendFiles } from "./make-link";
import type { TourHook, TourPart } from "./useTour";
import type { TexParts } from "../Textures";
import type { TexShare } from "./texture-share";
import type { FloorState } from "../AppearanceMenu";
import type { FloorTex } from "../lib/floor-tex";

/** `sha` tells the models apart: it is that of the .frag, the only file sent. In links made before 24/12/2026 it is that of the IFC, which was sent too. `meta`: what else is needed (LeanFile). */
export interface SceneModel { nome: string; sha: string; frag: string; meta?: string; tamanho: number; cor: string; placement: Placement; visible: boolean; opacity: number; light?: boolean; skipTypes?: string[]; filters: ElementFilters; ghost: number[] }
export interface Parts { modelos?: SceneModel[]; corte?: SectionState | null; rascunhos?: Sketch[]; geo?: Geo | null; pareceres?: ReviewEntry[]; tint?: boolean; nivel?: number | null; /** textures of each model, by its `sha` */ texturas?: Record<string, TexShare[]>; chao?: FloorPart | null; tour?: TourPart | null }
/** Floor of the scene; the realistic one goes as a recipe, like the other textures. */
export interface FloorPart { piso: FloorState; tex?: FloorTex & Pick<TexShare, "simples" | "cor"> }
export interface LiveSession { code: string; id: string; chave: string; expira: string; sessao: string; dono?: string; pin?: string; projeto?: string }
export interface Sel { sha: string; id: number }
/** A model of a link on its way to this screen. */
export interface Arrival { sha: string; nome: string; pct: number; passo: "fila" | "baixando" | "abrindo" | "pronto" | "falhou" }
/** A download link ("Enviar…"): the generated IFC or the package, nothing to show in 3D. */
export interface FileLink { nome: string; sha: string; expira: string }

interface LeanFile { v: 2; info: LeanInfo; /** light loading: the element list */ meta?: ElementMeta[] }
interface Known { frag: Blob; sha: string; /** computed once */ ifcSha?: string; fragSha: string; metaSha?: string; metaBlob?: Blob; /** already on the server */ up: boolean }
interface Args {
  viewer: MutableRefObject<Viewer | null>; models: Model[]; modelsRef: MutableRefObject<Model[]>; setModels: (f: (m: Model[]) => Model[]) => void;
  patch: (id: string, p: Partial<Model>) => void; say: (t: string, k?: "ok" | "warn" | "err") => void;
  show: (m: Model, frag: Uint8Array, first: boolean) => Promise<void>; applyFilters: (m: Model, f: ElementFilters) => Promise<void>;
  setPlacement: (m: Model, p: Placement) => void; setOpacity: (m: Model, o: number) => void; setGhost: (m: Model, ids: number[]) => void; removeQuiet: (id: string) => Promise<void>;
  title: string; setTitle: (t: string) => void;
  section: SectionState | null; setSection: (s: SectionState | null) => void; sketches: Sketch[]; setSketches: (s: Sketch[]) => void;
  geo: Geo | null; setGeo: (g: Geo | null) => void; reviews: ReviewEntry[]; setReviews: (r: ReviewEntry[]) => void;
  tint: boolean; applyTint: (on: boolean) => Promise<void>; groundLevel: number | null; setGroundLevel: (n: number | null) => void;
  textures: TexParts; showTextures: (t: TexParts) => Promise<void>; floor: FloorPart | null; showFloor: (f: FloorPart | null) => Promise<void>;
  tour: MutableRefObject<TourHook | null>;
}
const codeInUrl = () => { const c = new URLSearchParams(location.search).get("v"); return c && /^[A-Za-z0-9_-]{10,64}$/.test(c) ? c : null; };
const newId = () => Math.random().toString(36).slice(2, 10);
const LIVE = "ifm-live-";
export const storeLive = (s: LiveSession) => { try { sessionStorage.setItem(LIVE + s.code, JSON.stringify(s)); } catch { /* private mode */ } };
export const dropLive = (code: string) => { try { sessionStorage.removeItem(LIVE + code); } catch { /* private mode */ } };
/** A presentation this tab was in before a reload. */
export function findLive(f: (s: LiveSession) => boolean): LiveSession | null {
  try { for (let i = 0; i < sessionStorage.length; i++) { const k = sessionStorage.key(i)!; if (!k.startsWith(LIVE)) continue; const s = JSON.parse(sessionStorage.getItem(k)!) as LiveSession; if (Date.parse(s.expira) > Date.now() && f(s)) return s; } } catch { /* none */ }
  return null;
}

export function useShare(a: Args) {
  const srv = useServer();
  const ar = useRef(a); ar.current = a;
  const [code, setCode] = useState<string | null>(codeInUrl);
  const [opening, setOpening] = useState(!!codeInUrl()), [openErr, setOpenErr] = useState("");
  const [live, setLive] = useState<LiveSession | null>(null), [fileLink, setFileLink] = useState<FileLink | null>(null), [liveRunning, setLiveRunning] = useState(false);
  const known = useRef(new Map<string, Known>());
  const [rev, setRev] = useState(0); const bump = () => setRev((n) => n + 1);
  const ifcChain = useRef<Promise<void>>(Promise.resolve());
  const valid = (m: Model) => { const k = known.current.get(m.id); return k && k.frag === m.frag ? k : undefined; };
  const upOf = (m: Model) => { const k = valid(m); return k?.up ? k : undefined; };
  const bySha = (sha: string) => ar.current.modelsRef.current.find((m) => valid(m)?.sha === sha);

  /** Fingerprints of a model's files (computed once). */
  const describe = async (m: Model): Promise<Known> => {
    const k = valid(m); if (k) return k;
    const metaBlob = new Blob([JSON.stringify({ v: 2, info: await leanOf(m), ...(m.light && m.meta ? { meta: m.meta } : {}) } satisfies LeanFile)]), sha = await sha256Of(m.frag!);
    const d: Known = { frag: m.frag!, sha, fragSha: sha, metaBlob, metaSha: await sha256Of(metaBlob), up: false };
    known.current.set(m.id, d); return d;
  };
  /** By default the IFC stays here: the .frag shows the same, in a small part of the space. With it (Premium) the model is known by its IFC. */
  const filesOf = (m: Model, k: Known): (FileRef & { blob: Blob })[] => [
    ...(k.sha !== k.fragSha ? [{ sha: k.sha, tipo: "ifc" as const, tamanho: m.size, blob: m.ifc }] : []),
    { sha: k.fragSha, tipo: "frag", tamanho: k.frag.size, blob: k.frag },
    ...(k.metaSha && k.metaBlob ? [{ sha: k.metaSha, tipo: "meta" as const, tamanho: k.metaBlob.size, blob: k.metaBlob }] : [])];
  const send = sendFiles, refs = refsOf;
  const sceneModel = (m: Model, k: Known): SceneModel => ({ nome: m.name, sha: k.sha, frag: k.fragSha, ...(k.metaSha ? { meta: k.metaSha } : {}), tamanho: m.size, cor: m.color, placement: m.placement, visible: m.visible, opacity: m.opacity, ...(m.light ? { light: true, skipTypes: m.skipTypes ?? [] } : {}), filters: m.filters ?? EMPTY_FILTERS, ghost: m.ghost });
  const camera = useCallback((): CameraView | null => { const v = ar.current.viewer.current; return v ? { ...v.camView(), aspect: v.camera.aspect, fov: v.camera.fov } : null; }, []);
  /** The scene as it is now; only models that are on the server. */
  const texKey = (m: { name: string; size: number }) => `${m.name}|${m.size}`;
  const parts = (withModel: (m: Model) => Known | undefined = upOf): Required<Parts> => {
    const x = ar.current, ks = x.modelsRef.current.flatMap((m) => { const k = withModel(m); return k ? [{ m, k }] : []; });
    const sha = new Map(ks.map(({ m, k }) => [m.id, k.sha]));
    return { modelos: ks.map(({ m, k }) => sceneModel(m, k)), corte: x.section, rascunhos: x.sketches.filter((s) => !s.model || sha.has(s.model)).map((s) => viewKeys(s.model ? { ...s, model: sha.get(s.model)! } : s, (k) => sha.get(k))), geo: x.geo, pareceres: x.reviews, tint: x.tint, nivel: x.groundLevel,
      texturas: Object.fromEntries(ks.map(({ m, k }) => [k.sha, x.textures[texKey(m)] ?? []])), chao: x.floor, tour: x.tour.current?.part((id) => sha.get(id)) ?? null };
  };

  const create = async (step: (t: string) => void, withLive: boolean, projectId: string, withIfc = false): Promise<Created> => {
    const x = ar.current;
    await ensureIfc();
    const ms = x.modelsRef.current.filter((m) => m.frag);
    if (!ms.length) throw new Error("Não há modelos com 3D para compartilhar.");
    if (ms.length > 20) throw new Error("O link aceita até 20 modelos. Junte alguns com o merge e tente de novo.");
    step("Identificando arquivos…");
    if (withIfc && ms.some((m) => m.lean)) throw new Error("Um dos modelos veio de um link, sem o IFC. Adicione o arquivo original ou crie o link só com o 3D.");
    const ks = new Map<string, Known>();
    for (const m of ms) { const k = await describe(m); ks.set(m.id, { ...k, sha: withIfc ? (k.ifcSha ??= await sha256Of(m.ifc)) : k.fragSha, up: false }); }
    const of = (m: Model) => (valid(m) ? ks.get(m.id) : undefined);
    const cena = { ...parts(of), vista: camera() };
    const files = ms.flatMap((m) => filesOf(m, ks.get(m.id)!).map((f) => ({ ...f, name: m.name })));
    const r = await srv.team<{ codigo: string; apagar: string; expira: string; envio: string; faltam: string[] }>("links", { titulo: x.title, arquivos: refs(files), cena });
    const link: OwnLink = { code: r.codigo, del: r.apagar, title: x.title, made: new Date().toISOString(), expires: r.expira, ...(cena.tour ? { tour: true } : {}) };
    try { await send(files, r, step); step("Finalizando…"); await api(`links/${link.code}/concluir`, { apagar: link.del }); }
    catch (e) { void api(`links/${link.code}/apagar`, { apagar: link.del }).catch(() => undefined); throw e; }
    if (!live) ms.forEach((m) => { const k = of(m); if (k) { k.up = true; known.current.set(m.id, k); } }); bump(); // a presentation under way keeps the names it gave its models
    saveOwnLinks([link, ...ownLinks()]);
    x.say(`🔗 Link criado (vale ${srv.info?.diasLink ?? 30} dias).${r.faltam.length < new Set(files.map((f) => f.sha)).size ? " Parte dos arquivos já estava no servidor." : ""}`, "ok");
    if (!withLive) return { link };
    step("Iniciando apresentação…");
    try { const s = await start(link.code, projectId); return { link, pin: s.pin, pinExpires: s.expira }; }
    catch (e) { x.say(`⚠️ O link foi criado, mas a apresentação não começou: ${e instanceof Error ? e.message : e}`, "warn"); return { link }; }
  };
  const start = async (c: string, projectId?: string) => {
    await openScene();
    const r = await srv.team<{ id: string; pin: string; chave: string; dono: string; expira: string }>(`links/${c}/apresentar`, {});
    const s: LiveSession = { code: c, ...r, sessao: newSession(), ...(projectId ? { projeto: projectId } : {}) };
    storeLive(s); setLeft(null); setLive(s); keepPin(c, s.pin, s.expira);
    ar.current.say(`📡 Apresentação iniciada. Código de acesso: ${r.pin} (vale 12 horas). Envie por outro meio, não junto com o link.`, "ok");
    return s;
  };
  const join = async (c: string, pin: string) => {
    await openScene();
    const r = await api<{ id: string; chave: string; expira: string }>(`links/${c}/entrar`, { pin });
    const s: LiveSession = { code: c, ...r, sessao: newSession() }; storeLive(s); setLeft(null); setLive(s);
  };
  /** A guest left: the way back stays at hand, without the access code, while the presentation lasts. */
  const [left, setLeft] = useState<LiveSession | null>(null);
  const stepOut = () => { if (live && !live.dono) setLeft(live); endLive(); };
  const rejoin = () => { if (!left) return; const s = { ...left, sessao: newSession() }; setLeft(null); if (Date.parse(s.expira) < Date.now()) return ar.current.say("📴 A apresentação já terminou.", "warn"); storeLive(s); setLive(s); };
  const endLive = useCallback(() => setLive((s) => { if (s) { dropLive(s.code); if (s.dono) keepPin(s.code); } return null; }), []);
  const remove = async (l: OwnLink) => {
    await dropLink(l); ar.current.say("🗑️ Link apagado.");
  };

  /** "Enviar…" when this device cannot hand the file to another app: the file goes to the server and a download link comes back. */
  const createFileLink = async (bytes: Uint8Array, name: string, step: (t: string) => void): Promise<OwnLink> => {
    step("Identificando o arquivo…");
    const blob = new Blob([bytes as BlobPart]), f = { sha: await sha256Of(blob), tipo: (/\.zip$/i.test(name) ? "zip" : "ifc") as FileRef["tipo"], tamanho: blob.size, blob, name };
    const r = await srv.team<{ codigo: string; apagar: string; expira: string; envio: string; faltam: string[] }>("links", { titulo: name, arquivos: refs([f]), cena: { arquivo: { sha: f.sha, nome: name } } });
    const link: OwnLink = { code: r.codigo, del: r.apagar, title: `📤 ${name}`, made: new Date().toISOString(), expires: r.expira };
    try { await send([f], r, step); step("Finalizando…"); await api(`links/${link.code}/concluir`, { apagar: link.del }); }
    catch (e) { void api(`links/${link.code}/apagar`, { apagar: link.del }).catch(() => undefined); throw e; }
    saveOwnLinks([link, ...ownLinks()]);
    ar.current.say(`🔗 Link de download de ${name} criado (vale ${srv.info?.diasLink ?? 30} dias).`, "ok");
    return link;
  };
  /** Receives the file of a download link and saves it on this device. */
  const fetchFileLink = async (onPct: (pct: number) => void) => {
    if (!fileLink || !code) return;
    downloadBlob(await downloadFile(fileLink.sha, { code }, onPct), fileLink.nome);
  };

  // ---- receiving ----
  /** The IFC files come after the 3D is on the screen; merge, materials and "Salvar cópia" wait for them. */
  const ensureIfc = useCallback(async () => {
    // Asked right after the 3D appeared, a file may not even be in the queue yet: only gives up after 3 s with nothing on the way.
    let left: Model[] = [];
    for (let idle = 0; idle < 20;) { const c = ifcChain.current; await c; await new Promise((ok) => setTimeout(ok, 0)); left = ar.current.modelsRef.current.filter((m) => m.awaitIfc); if (!left.length) return; await new Promise((ok) => setTimeout(ok, 150)); idle = c !== ifcChain.current || left.some((m) => m.status) ? 0 : idle + 1; }
    if (left.length) throw new Error(`O IFC de ${left.map((m) => m.name).join(", ")} não chegou do servidor. Recarregue a página e tente de novo.`);
  }, []);
  /** Files already received for the tour, which the merger takes when the person goes to it. */
  const got3d = useRef(new Map<string, Promise<Blob>>());
  const receive = (sha: string, access: Access, pct?: (p: number) => void) => { const c = got3d.current.get(sha); if (c) got3d.current.delete(sha); return c ?? downloadFile(sha, access, pct); };
  /** The models of a link on their way, for the screen that waits for them. */
  const [arriving, setArriving] = useState<Arrival[]>([]);
  const coming = (l: SceneModel[]) => setArriving(l.map((m) => ({ sha: m.frag, nome: m.nome, pct: 0, passo: "fila" })));
  const arrive = (sha: string, x: Partial<Arrival>) => setArriving((l) => { const o = l.find((a) => a.sha === sha); return !o || Object.entries(x).every(([k, v]) => o[k as keyof Arrival] === v) ? l : l.map((a) => (a === o ? { ...a, ...x } : a)); });
  const addShared = async (sm: SceneModel, access: Access, first: boolean) => {
    const x = ar.current, id = newId();
    const old = sm.sha !== sm.frag; // link from the time when the IFC was sent too
    const m: Model = { id, name: sm.nome, size: sm.tamanho, ifc: new Blob([]), awaitIfc: old, placement: sm.placement, color: sm.cor, visible: sm.visible, opacity: sm.opacity, ghost: sm.ghost ?? [], filters: sm.filters, excluded: [], out: 0, elements: 0, status: "Baixando", pct: 0, ...(sm.light ? { light: true, skipTypes: sm.skipTypes ?? [] } : {}) };
    x.setModels((l) => [...l, m]);
    try {
      arrive(sm.frag, { passo: "baixando" }); const frag = await receive(sm.frag, access, (pct) => { x.patch(id, { pct }); arrive(sm.frag, { pct }); }); arrive(sm.frag, { passo: "abrindo", pct: 100 });
      const metaBlob = sm.meta ? await downloadFile(sm.meta, access) : undefined, got = metaBlob ? JSON.parse(await metaBlob.text()) as ElementMeta[] | LeanFile : undefined, meta = Array.isArray(got) ? got : got?.meta;
      const lean = old ? undefined : (got && !Array.isArray(got) ? got.info : { hints: { doors: {}, site: {} }, storeys: [], elev: null }), more = { ...(meta ? { meta } : {}), ...(lean ? { lean } : {}), ...(old && got && !Array.isArray(got) ? { hints: got.info.hints } : {}) };
      known.current.set(id, { frag, sha: sm.sha, fragSha: sm.frag, ...(sm.meta ? { metaSha: sm.meta, metaBlob } : {}), up: true });
      x.patch(id, { frag, status: "Abrindo", pct: undefined, ...more });
      await ar.current.show({ ...m, frag, ...more }, new Uint8Array(await frag.arrayBuffer()), first); arrive(sm.frag, { passo: "pronto" });
    } catch (e) { arrive(sm.frag, { passo: "falhou" }); known.current.delete(id); x.patch(id, { status: "Falhou", pct: undefined, awaitIfc: false }); x.say(`⚠️ ${sm.nome}: não foi possível receber — ${e instanceof Error ? e.message : e}`, "err"); return; }
    if (old) ifcChain.current = ifcChain.current.then(async () => {
      if (!known.current.has(id)) return;
      for (let k = 0; k < 3; k++) try { const ifc = await downloadFile(sm.sha, access); ar.current.patch(id, { ifc, awaitIfc: false }); return; } catch { await new Promise((ok) => setTimeout(ok, 1500 * (k + 1))); }
      ar.current.say(`⚠️ O IFC de ${sm.nome} não chegou; a vista funciona, mas merge, materiais e cópia deste modelo não.`, "warn");
    });
  };
  const same = (p: unknown, q: unknown) => JSON.stringify(p) === JSON.stringify(q);
  const modelIdOf = (sha: string) => bySha(sha)?.id;
  const settle = () => new Promise<void>((ok) => setTimeout(ok, 0));
  const applyParts = async (p: Parts, access: Access, liveNow: boolean) => {
    if (p.modelos) {
      const want = new Set(p.modelos.map((m) => m.sha));
      // Models already open here (the presenter came back after a reload): recognised by their contents, not received twice.
      for (const m of ar.current.modelsRef.current) if (m.frag && !m.awaitIfc && !valid(m) && p.modelos.some((sm) => sm.tamanho === m.size && !bySha(sm.sha))) { const k = await describe(m), sm = p.modelos.find((x) => x.frag === k.fragSha); if (sm) { k.sha = sm.sha; if (sm.meta) k.metaSha = sm.meta; k.up = true; } }
      for (const m of ar.current.modelsRef.current.slice()) { const k = valid(m); if (k?.up && !want.has(k.sha)) { known.current.delete(m.id); await ar.current.removeQuiet(m.id); if (liveNow) ar.current.say(`🗑️ O apresentador removeu ${m.name}.`); } }
      await settle();
      if (!liveNow) coming(p.modelos.filter((sm) => { const m = bySha(sm.sha); return !m || valid(m)!.fragSha !== sm.frag; }));
      for (const sm of p.modelos) {
        let m = bySha(sm.sha);
        if (m && valid(m)!.fragSha !== sm.frag) { known.current.delete(m.id); await ar.current.removeQuiet(m.id); await settle(); m = undefined; } // 3D generated again by the presenter
        if (!m) { if (liveNow) ar.current.say(`⬇️ Recebendo ${sm.nome} do apresentador…`); await addShared(sm, access, !ar.current.modelsRef.current.length); await settle(); continue; }
        if (!same(m.placement, sm.placement)) ar.current.setPlacement(m, sm.placement);
        if (m.visible !== sm.visible) { ar.current.patch(m.id, { visible: sm.visible }); ar.current.viewer.current?.setVisible(m.id, sm.visible); }
        if (m.opacity !== sm.opacity) ar.current.setOpacity(m, sm.opacity);
        if (!same(m.filters ?? EMPTY_FILTERS, sm.filters)) await ar.current.applyFilters(m, sm.filters);
        if (!same(m.ghost, sm.ghost)) ar.current.setGhost(m, sm.ghost);
      }
      const order = new Map(p.modelos.map((m, i) => [m.sha, i]));
      ar.current.setModels((l) => { const at = (m: Model) => order.get(known.current.get(m.id)?.sha ?? "") ?? 999; const s = [...l].sort((x, y) => at(x) - at(y)); return s.every((m, i) => m === l[i]) ? l : s; });
    }
    if (p.corte !== undefined) ar.current.setSection(p.corte);
    if (p.rascunhos) { const ids = new Map([...known.current].map(([id, k]) => [k.sha, id])); ar.current.setSketches(p.rascunhos.map((s) => viewKeys(s.model ? { ...s, model: ids.get(s.model) ?? s.model } : s, (k) => ids.get(k) ?? k))); }
    if (p.geo !== undefined) ar.current.setGeo(parseGeo(p.geo));
    if (p.pareceres) ar.current.setReviews(parseReviews(p.pareceres));
    if (p.nivel !== undefined) ar.current.setGroundLevel(p.nivel);
    if (p.tint !== undefined && p.tint !== ar.current.tint) { await settle(); await ar.current.applyTint(p.tint); }
    // Pictures come from the texture sites: the scene does not wait for them.
    if (p.texturas) { const t: TexParts = {}; for (const [sha, l] of Object.entries(p.texturas)) { const m = bySha(sha); if (m) t[texKey(m)] = l; } void ar.current.showTextures(t).catch(() => undefined); }
    if (p.chao !== undefined) void ar.current.showFloor(p.chao).catch(() => undefined);
    if (p.tour !== undefined) { const t = ar.current.tour.current; await settle(); if (!p.tour) { if (liveNow) t?.close(); } else if (srv.info?.tour) t?.openShared(p.tour, modelIdOf, liveNow); }
  };

  /** A link made inside the Tour virtual opens straight in it; the scene waits here until the person goes to IFC Merger or joins a presentation. */
  const [direct, setDirect] = useState(() => !!code && new URLSearchParams(location.search).has("tour"));
  const rest = useRef<(Parts & { vista?: CameraView | null }) | null>(null), scene = useRef<Promise<void>>(Promise.resolve());
  const openScene = () => {
    const c = rest.current; if (!c || !code) return scene.current; rest.current = null; setOpening(true);
    return (scene.current = applyParts({ ...c, tour: undefined }, { code }, false).then(async () => { await settle(); ar.current.tour.current?.rebind(modelIdOf); lookAt(c.vista); }).finally(() => { got3d.current.clear(); setOpening(false); }));
  };
  const lookAt = (v?: CameraView | null) => { const c = camera(); if (v && c) setTimeout(() => { const g = fitAspect(v, c.aspect ?? 1, c.fov ?? 45); ar.current.viewer.current?.setView(g.position, g.target); }, 300); else ar.current.viewer.current?.fit(); };
  const leaveTour = () => { setDirect(false); void openScene().catch((e) => ar.current.say(`⚠️ ${e instanceof Error ? e.message : e}`, "err")); };
  const straight = async (c: Parts, t: TourPart, access: Access) => {
    const list = t.modelos.map((x) => ({ x, sm: c.modelos?.find((m) => m.sha === x.sha) })); if (!list.length || list.some((l) => !l.sm)) return false;
    rest.current = c; setDirect(true); coming([...new Map(list.map((l) => [l.sm!.frag, l.sm!])).values()]); await settle();
    await ar.current.tour.current?.openDirect(t, () => Promise.all(list.map(async ({ x, sm }) => {
      const sha = sm!.frag; arrive(sha, { passo: "baixando" }); const f = downloadFile(sha, access, (pct) => arrive(sha, { pct })); f.then(() => arrive(sha, { passo: "pronto", pct: 100 }), () => arrive(sha, { passo: "falhou" })); got3d.current.set(sm!.frag, f); f.catch(() => got3d.current.delete(sm!.frag));
      return { name: sm!.nome, size: sm!.tamanho, frag: await f, placement: x.placement, filters: x.filters, hints: x.hints, layer: x.camada, key: x.sha };
    })), c.rascunhos);
    return true;
  };

  // Opens the link of the address once the 3D view is ready.
  const started = useRef(false);
  useEffect(() => {
    if (!code || started.current || !srv.ready) return;
    started.current = true;
    if (!srv.info) { setOpening(false); setOpenErr("O servidor deste link não respondeu. Confira a internet e tente de novo em alguns minutos."); return; }
    void (async () => {
      try {
        const r = await api<{ titulo: string; expira: string; cena: Parts & { vista: CameraView | null; arquivo?: { sha: string; nome: string } }; aoVivo?: boolean }>(`links/${code}`);
        if (r.cena.arquivo) { setFileLink({ ...r.cena.arquivo, expira: r.expira }); setOpening(false); return; }
        ar.current.setTitle(r.titulo);
        if (r.cena.tour && srv.info?.tour && !findLive((x) => x.code === code) && await straight(r.cena, r.cena.tour, { code })) { if (r.aoVivo) setLiveRunning(true); setOpening(false); return; }
        setDirect(false);
        await applyParts(r.cena, { code }, false);
        lookAt(r.cena.vista);
        ar.current.say(`🔗 Vista compartilhada aberta (vale até ${new Date(r.expira).toLocaleDateString("pt-BR")}). Para guardar no seu navegador: Projetos → Salvar cópia nos meus projetos.`, "ok");
        const s = findLive((x) => x.code === code); if (s) setLive(s); else if (r.aoVivo) setLiveRunning(true);
      } catch (e) { setOpenErr(e instanceof Error ? e.message : "Não foi possível abrir o link."); }
      setOpening(false);
    })();
  }, [code, srv.ready, srv.info]); // eslint-disable-line react-hooks/exhaustive-deps
  const leaveShare = useCallback(() => { rest.current = null; got3d.current.clear(); setArriving([]); setDirect(false); setLive(null); setLeft(null); setCode(null); setOpenErr(""); setOpening(false); history.replaceState(null, "", location.pathname); }, []);

  // ---- live presentation ----
  const queue = useRef<Promise<void>>(Promise.resolve());
  const applyLive = (p: Parts, s: LiveSession) => { queue.current = queue.current.then(() => applyParts(p, { room: s.id, key: s.chave }, true)).catch((e) => ar.current.say(`⚠️ Falha ao atualizar a vista: ${e instanceof Error ? e.message : e}`, "warn")); return queue.current; };
  /** Models on this screen the others do not have yet. */
  const pending = () => ar.current.modelsRef.current.filter((m) => m.frag && !m.status && !upOf(m));
  const loading = () => ar.current.modelsRef.current.some((m) => m.status && m.status !== WAIT3D && m.status !== "Falhou");
  const sendModel = async (m: Model, s: LiveSession) => {
    await ensureIfc().catch(() => undefined);
    const k = await describe(m), files = filesOf(m, k).map((f) => ({ ...f, name: m.name }));
    const r = await api<{ envio: string; faltam: string[] }>(`apresentacoes/${s.id}/arquivos`, { chave: s.chave, sessao: s.sessao, arquivos: refs(files) });
    if (r.faltam.length) ar.current.say(`⬆️ Enviando ${m.name} aos participantes…`);
    await send(files, r, () => undefined);
    k.up = true; bump();
    if (r.faltam.length) ar.current.say(`✅ ${m.name} enviado; os participantes vão recebê-lo.`, "ok");
  };
  const selOf = (p: { modelId: string; localId: number } | null): Sel | null => { const m = p && ar.current.modelsRef.current.find((x) => x.id === p.modelId), k = m && upOf(m); return k ? { sha: k.sha, id: p!.localId } : null; };
  return { info: srv.info, code, direct, leaveTour, opening, openErr, arriving, fileLink, createFileLink, fetchFileLink, liveRunning, live, setLive, rev, create, remove, start, join, endLive, left, stepOut, rejoin, forget: () => setLeft(null), ensureIfc, leaveShare, camera, parts, applyLive, pending, loading, sendModel, selOf, modelIdOf };
}
export type Share = ReturnType<typeof useShare>;
export const newSession = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
