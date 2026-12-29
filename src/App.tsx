import { useReturn } from "./useReturn";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Viewer, type Background, type Floor, type FloorImage, type GroundInfo, type Picked } from "./viewer";
import type { Placement } from "./lib/ifc-merge";
import { loadProject, newProjectId, saveProject, storageInfo, type StoredProject } from "./lib/store";
import ProjectsDialog from "./ProjectsDialog";
import { useExport } from "./useExport";
import { sha256Of } from "./lib/sha256";
import { findLive, useShare } from "./server/useShare";
import { answerRoom, answerShare, startHere } from "./server/make-link";
import ShareDialog, { ownLinks, linkUrl } from "./server/ShareDialog";
import { PALETTE } from "./server/make-link";
import { ToolBar } from "./ToolBar";
import ToolIcon from "./ToolIcon";
import SendLinkDialog, { ArrivingScreen, FileLinkScreen } from "./server/SendLinkDialog";
import { AccountButton, useServer } from "./server/context";
import LiveBar from "./server/LiveBar";
import { useTour, type TourHook } from "./server/useTour";
import { useMeet } from "./server/useMeet";
import { usePhotos } from "./server/usePhotos";
import ShotsTool from "./server/ShotsTool";
import { useUnreal } from "./server/useUnreal";
import { withoutIfc } from "./lib/lean";
import type { FloorPart } from "./server/useShare";
import { keepTextures, showTextures, type TexParts } from "./Textures";
import { chooseFloorTex, floorTexShown } from "./lib/floor-tex";
import { pictureOf, recipe } from "./server/texture-share";
import { texColor } from "./lib/tex-sources";
import { useGeo } from "./useGeo";
import ViewNotices from "./Notices";
import { downloadBlob } from "./lib/download";
import { sizeText, UNIT_NAME, unitDoubt, withUnit } from "./lib/unit-check";
import { HelpOverlay, LogBox, SideWindow, sideOpen, ZenButton } from "./Panels";
import GeoMenu from "./GeoMenu";
import GeoFitPanel from "./GeoFitPanel";
import MeasurePanel from "./MeasurePanel";
import TourButton from "./TourButton";
import { useTourNotes } from "./useTourNotes";
import ClashTool from "./ClashTool";
import Textures from "./Textures";
import { parseGeo } from "./lib/geo";
import { placementOrigin } from "./lib/ifc-merge";
import PackageDialog from "./Package";
import { useCompare } from "./useCompare";
import { parseReviews } from "./lib/review";
import { CompareDialog, ComparePanel, DiffElementCard, ReviewList } from "./Compare";
import BomPanel from "./BomPanel";
import { fmtN, type Model, WAIT3D } from "./model";
import { usePlacementTools } from "./usePlacement";
import AppearanceMenu, { type FloorState } from "./AppearanceMenu";
import { applyPlacement, type Footprint } from "./lib/alignment";
import type { PlanSeg } from "./lib/plan-match";
import { parseStoreys, type Storey } from "./lib/z-match";
import { hypotheses, type FullPlacement, type Hypothesis } from "./lib/placement-hypotheses";
import type { FitJob, FitReply } from "./workers/fit.worker";
import type { MetaJob, MetaReply } from "./workers/meta.worker";
import type { ConvertJob, ConvertReply } from "./workers/convert.worker";
import type { MergeJob, MergeReply } from "./workers/merge.worker";
import ElementsPanel from "./ElementsPanel";
import SelectionPanel, { type SelInfo, type V3 } from "./SelectionPanel";
import SectionPanel, { type SectionState } from "./SectionPanel";
import { useViews, ViewsPanel } from "./Views";
import SketchBar, { CommentViewCard, ImageViewDialog } from "./SketchBar";
import { attachSketch, detachSketch, inSectionBox, matchFilter, sketchFrom, sketchInWorld, sketchPath, type P3, type Sketch, type SketchFilter, type SketchKind } from "./lib/sketch";
import { prepareImage } from "./lib/sketch-image";
import type { PlacementReply } from "./workers/placement.worker";
import { BUILTIN_PROFILES, defaultFilters, EMPTY_FILTERS, excludedIds, LIGHT_MB, mergeExcludedIds, STRUCTURAL_TYPES, type ElementFilters, type ElementMeta, type FilterProfile } from "./lib/ifc-categories";

// Types that start hidden (out of the view and of the merge), as in IFC Merger Online.
// Spaces start hidden (rooms far away); they still go to the merged IFC.
// Same model colours as IFC Merger Online.
const ZERO: Placement = { dx: 0, dy: 0, dz: 0, angle: 0, cx: 0, cy: 0 };

interface Log { t: string; text: string; kind?: "ok" | "warn" | "err" }

const uid = () => Math.random().toString(36).slice(2, 10);
/** IFC point in the file's axes → scene, with the merge's placement (turn about the centre, then shift). */
const toScene = (q: V3, p: Placement): V3 => {
  const a = (p.angle * Math.PI) / 180, cx = p.cx ?? 0, cy = p.cy ?? 0, x = q[0] - cx, y = q[1] - cy;
  return [x * Math.cos(a) - y * Math.sin(a) + cx + p.dx, x * Math.sin(a) + y * Math.cos(a) + cy + p.dy, q[2] + (p.dz ?? 0)];
};
const mb = (n: number) => `${(n / 1e6).toFixed(1).replace(".", ",")} MB`;
const s = (ms: number) => `${(ms / 1000).toFixed(1).replace(".", ",")} s`;
const now = () => new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
const base = () => new URL(".", document.baseURI).href;

export default function App() {
  const host = useRef<HTMLDivElement>(null);
  const viewer = useRef<Viewer | null>(null);
  const [models, setModels] = useState<Model[]>([]);
  const [noGL, setNoGL] = useState(false);
  const [drag, setDrag] = useState(false);
  // Filter profiles: the two built-in ones plus the user's own, kept in this browser.
  const [own, setOwn] = useState<FilterProfile[]>(() => { try { return JSON.parse(localStorage.getItem("ifm-profiles") ?? "[]"); } catch { return []; } });
  const profiles = [...BUILTIN_PROFILES, ...own.filter((p) => !BUILTIN_PROFILES.some((b) => b.name === p.name))];
  const saveProfiles = (all: FilterProfile[]) => { const mine = all.filter((p) => !p.builtin); setOwn(mine); try { localStorage.setItem("ifm-profiles", JSON.stringify(mine)); } catch { /* private mode */ } };
  const modelsRef = useRef<Model[]>([]);
  modelsRef.current = models;
  const [sel, setSel] = useState<string | null>(null);
  const [tab, setTab] = useState<"models" | "elements" | "materials">("models");
  const [log, setLog] = useState<Log[]>([]);
  const [logOpen, setLogOpen] = useState(false);
  const [dark, setDark] = useState(() => localStorage.getItem("ifm-theme-set") !== "1" || localStorage.getItem("ifm-theme") === "dark"); // dark unless light is chosen; before this version every browser had "light" written down without asking
  const [bg, setBg] = useState<Background>(() => (localStorage.getItem("ifm-bg") as Background) || "theme");
  const [grid, setGrid] = useState(() => localStorage.getItem("ifm-grid") !== "0");
  const [tint, setTint] = useState(true);
  const tintRef = useRef(true);
  tintRef.current = tint;
  const [lookOpen, setLookOpen] = useState(false), [groundOpen, setGroundOpen] = useState(false);
  const pressed = useRef({ x: 0, y: 0 });
  // Move mode: drag a model in the 3D to change its DX/DY (Shift: DZ), as typing in Ajustes do modelo.
  const [moveOn, setMoveOn] = useState(false);
  const dragHandler = useRef<(id: string, d: { dx: number; dy: number; dz: number }, phase: "start" | "move" | "end") => void>(() => {});
  // Floor (view only, per browser), as in IFC Merger Online's Aparência menu.
  const [floor, setFloor] = useState<FloorState>(() => {
    try { const f = JSON.parse(localStorage.getItem("ifm-floor") || "null"); if (f?.kind) return { kind: f.img || f.kind !== "image" ? f.kind : "plain", show: !!f.show, img: f.img ?? null, opacity: typeof f.opacity === "number" ? f.opacity : 1 }; } catch { /* default */ }
    return { kind: "plain", show: false, img: null, opacity: 1 };
  });
  const guestFloor = useRef<FloorState | null>(null);
  // Ground level: automatic = lowest architecture point, or typed.
  const [groundLevel, setGroundLevel] = useState<number | null>(null);
  const [groundAuto, setGroundAuto] = useState<GroundInfo | null>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  const pickedRef = useRef<Picked | null>(null);
  const placeWorker = useRef<Worker | null>(null), placeSeq = useRef(0);
  const [props, setProps] = useState<[string, string][]>([]);
  const [selInfo, setSelInfo] = useState<SelInfo | null>(null);
  // Section box (view only), as in IFC Merger Online: the toolbar button turns it on fitted to the models.
  const [section, setSection] = useState<SectionState | null>(null);
  const [capsBusy, setCapsBusy] = useState(false);
  // Sketches: view only, never merged; a sketch on a model follows it.
  const [sketches, setSketches] = useState<Sketch[]>([]);
  const [drawOn, setDrawOn] = useState(false);
  const [tool, setTool] = useState<SketchKind | null>("line");
  const [skColor, setSkColor] = useState("#ef4444");
  const skPts = useRef<P3[]>([]);
  const skOwner = useRef<string | null>(null);
  useEffect(() => { skPts.current = []; }, [tool, drawOn]);
  const [skSel, setSkSel] = useState<string | null>(null);
  const [skImage, setSkImage] = useState<{ data: string; aspect: number } | null>(null);
  const [viewImg, setViewImg] = useState<string | null>(null);
  const [viewCmt, setViewCmt] = useState<string | null>(null);
  const [focusComment, setFocusComment] = useState(0);
  useEffect(() => { viewer.current?.setSection(section?.box ?? null, section?.show, section?.fill, section?.hatch); }, [section]);
  const [secFace, setSecFace] = useState<number | null>(null);
  useEffect(() => { viewer.current?.setSectionFace(section ? secFace : null); }, [secFace, section]);
  const toggleSection = () => {
    if (section) { setSection(null); return; }
    const box = viewer.current?.sectionFit();
    if (box) setSection({ box, show: true, fill: true, hatch: false });
    else say("Adicione um modelo para usar a caixa de corte.", "warn");
  };
  const fitSection = () => { const box = viewer.current?.sectionFit(); if (box) setSection((s) => (s ? { ...s, box: { ...box, ...(s.box.tilt ? { tilt: s.box.tilt } : {}) } } : s)); };
  // Tool whose options are in the tool bar's row, and the place there for the controls of that tool.
  const [use, setUse] = useState<"corte" | "mover" | "medir" | "desenhar" | null>(null), [slot, setSlot] = useState<HTMLElement | null>(null);
  const endDraw = () => { setSkSel(null); setTool(null); setDrawOn(false); };
  /** One tool at a time: entering one, or changing tab, puts the others away (the section box keeps cutting). */
  const swap = (k: typeof use) => {
    setUse(k); setMoveOn(k === "mover"); setMeasureOn(k === "medir"); if (k === "desenhar") setDrawOn(true); else endDraw();
    geoS.setMenu(false); setGroundOpen(false); if (k !== "corte") views.setOpen(false); window.dispatchEvent(new Event("ifm-tool"));
  };
  const [project, setProject] = useState<{ id: string; title: string; created?: number; saved?: string }>({ id: newProjectId(), title: "Novo projeto" });
  const [projOpen, setProjOpen] = useState(false);
  const [resume, setResume] = useState<StoredProject | null>(null);
  const [help, setHelp] = useState(false);
  const [sheet, setSheet] = useState(sideOpen);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const inShare = useRef(new URLSearchParams(location.search).has("v"));
  const [shareOpen, setShareOpen] = useState(false), [sendLink, setSendLink] = useState<{ bytes: Uint8Array; name: string } | null>(null), server = useServer(), srvInfo = server.info;

  const say = useCallback((text: string, kind?: Log["kind"]) => setLog((l) => [...l.slice(-199), { t: now(), text, kind }]), []);
  const patch = useCallback((id: string, p: Partial<Model>) => setModels((ms) => ms.map((m) => (m.id === id ? { ...m, ...p } : m))), []);
  const setPlacement = (m: Model, p: Placement) => { patch(m.id, { placement: p }); viewer.current?.place(m.id, p); setMerged(null); };
  /** Removes a model without questions (comparison endings). */
  const removeQuiet = async (id: string) => {
    await viewer.current?.remove(id);
    setModels((ms) => ms.filter((x) => x.id !== id));
    setSel((s) => (s === id ? modelsRef.current.find((x) => x.id !== id)?.id ?? null : s));
    setMerged(null);
  };
  const cmp = useCompare({ viewer, models, modelsRef, setModels, patch, setPlacement, say, removeModel: removeQuiet, setSketches, tint, wasm: new URL("wasm/", base()).href, projectTitle: project.title,
    select: (modelId, localId) => { void viewer.current?.pickById(modelId, localId).then((p) => showPickedRef.current(p)); } });
  const showPickedRef = useRef<(p: Picked | null) => Promise<void>>(async () => {});
  const viewsReset = useRef<() => void>(() => undefined);
  const worldSketchesRef = useRef<Sketch[]>([]);
  const geoS = useGeo({ viewer, models, modelsRef, setPlacement, say });
  useEffect(() => { if (geoS.fit) setSection(null); }, [geoS.fit]); // the map fit starts without the section box
  const [measureOn, setMeasureOn] = useState(false);
  const geoPick = useRef<((e: { clientX: number; clientY: number }) => Promise<boolean>) | null>(null);
  const exp = useExport({ viewer, models, modelsRef, say, title: project.title, getSketches: () => worldSketchesRef.current, reviews: cmp.reviews, reviewTopics: cmp.reviewTopics, wasm: new URL("wasm/", base()).href, mergeGeo: geoS.mergeGeo, offerLink: (bytes, name) => { if (!srvInfo) return false; setSendLink({ bytes, name }); return true; } });
  // Models dim while the map menu or fit panel is open.
  useEffect(() => { for (const m of modelsRef.current) if (m.frag) void viewer.current?.setOpacity(m.id, Math.min(m.opacity, geoS.dim)); }, [geoS.dim]); // eslint-disable-line react-hooks/exhaustive-deps
  const { merged, merging } = exp;
  const setMerged = exp.setMerged;

  useEffect(() => {
    let v: Viewer;
    try { v = new Viewer(host.current!, new URL("fragments-worker.mjs", base()).href); }
    catch { setNoGL(true); return; }
    storageInfo().catch(() => {});
    viewer.current = v;
    v.onSectionChange = (box) => setSection((s) => (s ? { ...s, box } : s));
    v.onSectionFace = (i) => setSecFace(i);
    v.onCapsBusy = setCapsBusy;
    v.onGround = setGroundAuto;
    v.onModelDrag = (id, d, phase) => dragHandler.current(id, d, phase);
    if (new URLSearchParams(location.search).has("debug")) (window as unknown as { viewer: Viewer }).viewer = v; // for automated checks
    // The last project's name is kept apart so "Continuar" shows at once; its files load only when chosen.
    try { const last = JSON.parse(localStorage.getItem("ifm-last") || "null") as { id: string; title: string; n: number } | null; if (last?.n) setResume({ id: last.id, title: last.title, updated: 0, models: Array(last.n) } as StoredProject); } catch { /* no saved project */ }
    return () => v.dispose();
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    localStorage.setItem("ifm-theme", dark ? "dark" : "light"); localStorage.setItem("ifm-theme-set", "1");
    localStorage.setItem("ifm-bg", bg);
    localStorage.setItem("ifm-grid", grid ? "1" : "0");
    viewer.current?.setLook(bg, dark, grid);
  }, [dark, bg, grid]);
  useEffect(() => {
    viewer.current?.setFloor(floor.kind, floor.show, floor.img, floor.opacity);
    if (floor === guestFloor.current) return; // the floor of a shared view does not replace the person's own
    try { localStorage.setItem("ifm-floor", JSON.stringify(floor)); }
    catch { say("O navegador não tem espaço para guardar a imagem do chão; ela vale só até fechar a página.", "warn"); }
  }, [floor, say]);
  // Architecture: "ARQ"/"ARC" in the file name, or doors and windows among its elements.
  const archKey = models.filter((m) => /AR[QC]/i.test(m.name) || m.meta?.some((x) => x.type === "IFCDOOR" || x.type === "IFCWINDOW")).map((m) => m.id).join(",");
  const groundKey = models.map((m) => `${m.id}:${m.visible ? 1 : 0}:${m.frag ? 1 : 0}:${JSON.stringify(m.placement)}`).join("|");
  // Foundations: footings and pile caps (IfcFooting); piles only where a model has no footings.
  const foundKey = models.map((m) => `${m.id}:${m.meta?.length ?? 0}`).join("|");
  const foundations = useMemo(() => {
    const r: Record<string, number[]> = {};
    for (const m of models) {
      const f = m.meta?.filter((x) => x.type === "IFCFOOTING" && x.geom !== false).map((x) => x.id) ?? [];
      const ids = f.length ? f : m.meta?.filter((x) => x.type === "IFCPILE" && x.geom !== false).map((x) => x.id) ?? [];
      if (ids.length) r[m.id] = ids;
    }
    return r;
  }, [foundKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const v = viewer.current; if (!v) return;
    v.setGround(archKey ? archKey.split(",") : [], groundLevel, foundations);
  }, [archKey, groundKey, groundLevel, foundations]);

  // Sketches and measures made in the Tour virtual join this project's list.
  const [opening, setOpening] = useState(false);
  const { mark: tourMark, saved: tourSaved } = useTourNotes({ project: project.id, ready: !opening && models.length > 0, setSketches, say });
  // Autosave a few seconds after the last change; the .frag is saved so reopening skips the conversion.
  // A view opened from a share link is not saved by itself: the link is the project ("Salvar cópia nos meus projetos").
  const saveNow = useRef<() => Promise<void>>(async () => {});
  const stored = useRef<(id: string, title: string, created: number) => StoredProject>(null!);
  stored.current = (id, title, created) => ({ id, title, created, updated: Date.now(), models: modelsRef.current.filter((m) => m.frag).map((m) => ({ id: m.id, name: m.name, ifc: m.ifc, frag: m.frag!, placement: m.placement, hiddenCats: m.filters?.types ?? [], filters: m.filters ?? undefined, ghost: m.ghost, color: m.color, visible: m.visible, opacity: m.opacity, ...(m.light ? { light: true, skipTypes: m.skipTypes, meta: m.meta } : {}), ...(m.lean ? { lean: m.lean, size: m.size } : {}), ...(m.unitSet ? { unitSet: m.unitSet } : {}) })), section: section ?? undefined, sketches, groundLevel, reviews: cmp.reviews, geo: geoS.geo ?? undefined });
  useEffect(() => {
    if (inShare.current || !models.length || models.some((m) => !m.frag)) { saveNow.current = async () => {}; return; }
    const fromTour = tourMark();
    const run = async () => {
      try {
        await saveProject(stored.current(project.id, project.title, project.created ?? Date.now()));
        localStorage.setItem("ifm-last", JSON.stringify({ id: project.id, title: project.title, n: models.length }));
        setProject((p) => ({ ...p, saved: now() }));
        void tourSaved(fromTour);
      } catch (e) {
        const st = await storageInfo();
        say(`Não foi possível salvar o projeto neste navegador (${e instanceof Error ? e.message : e}). Espaço usado ${st.usedMB} de ${st.quotaMB} MB. O trabalho continua aberto; só a reabertura rápida fica indisponível.`, "err");
      }
    };
    // Kept for switching projects: the pending change is written before the scene is cleared.
    let pending = true;
    saveNow.current = async () => { if (pending) { pending = false; clearTimeout(h); await run(); } };
    const h = setTimeout(() => { pending = false; void run(); }, 2500);
    return () => clearTimeout(h);
  }, [models, project.id, project.title, project.created, say, section, sketches, groundLevel, cmp.reviews, geoS.geo]);

  // What is switched off leaves the view and the merged IFC (spaces: only the view).
  const applyFilters = useCallback(async (m: Model, f: ElementFilters, meta = m.meta) => {
    if (!meta) return;
    const out = excludedIds(meta, f);
    await viewer.current!.setHidden(m.id, [...out]);
    patch(m.id, { filters: f, excluded: [...mergeExcludedIds(meta, f)], out: out.size });
    setMerged(null);
  }, [patch]);

  const show = useCallback(async (m: Model, frag: Uint8Array, first: boolean) => {
    const v = viewer.current!;
    const t0 = performance.now();
    const model = await v.load(m.id, frag, m.placement);
    // Light models keep the IFC list (classes without 3D still merge).
    const meta = m.light && m.meta?.length ? m.meta : await v.elementMeta(m.id);
    let f = m.filters;
    if (!f) {
      const d = defaultFilters(meta);
      f = d.filters;
      if (d.proxiesKept) say(`${m.name}: todos os elementos são genéricos (IfcBuildingElementProxy), então foram mantidos ligados.`, "warn");
    }
    patch(m.id, { meta, elements: meta.length, status: "", pct: undefined });
    await applyFilters(m, f, meta);
    if (!m.visible) v.setVisible(m.id, false);
    if (m.ghost.length) await v.setGhost(m.id, m.ghost);
    if (m.opacity < 1) await v.setOpacity(m.id, m.opacity);
    if (tint) await v.tint(m.id, m.color);
    if (first) v.fit();
    say(`${m.name}: aberto em ${s(performance.now() - t0)} · ${meta.length.toLocaleString("pt-BR")} elementos com geometria.`, "ok");
  }, [applyFilters, patch, say, tint]);

  /** Does the size make sense? True when the unit of the file is in doubt: a notice asks what to do. */
  const checkUnit = useCallback(async (m: Model) => {
    if (inShare.current || m.unitSet || m.lean || m.awaitIfc || !m.ifc.size) return false;
    const x = viewer.current?.model(m.id), meta = modelsRef.current.find((y) => y.id === m.id)?.meta; if (!x || !meta?.length) return false;
    const d = await unitDoubt(m.ifc, x, meta).catch(() => null); if (!d) return false;
    patch(m.id, { unit: d }); say(`⚠️ ${m.name}: o arquivo diz que está em ${d.said}, mas assim o modelo mede ${sizeText(d.now)}. Parece estar em ${UNIT_NAME[d.to]} (${sizeText(d.then)}).`, "warn"); return true;
  }, [patch, say]);

  const convert = useCallback((m: Model, skipTypes: string[] = []) => {
    queue.current = queue.current.then(() => new Promise<void>((done) => {
      const w = new Worker(new URL("./workers/convert.worker.ts", import.meta.url), { type: "module" });
      patch(m.id, { status: "Convertendo", pct: 0 });
      m.ifc.arrayBuffer().then((buf) => {
        w.onmessage = async (ev: MessageEvent<ConvertReply>) => {
          const r = ev.data;
          if (r.kind === "progress") { patch(m.id, { pct: r.pct }); return; }
          w.terminate();
          if (r.kind === "error") { patch(m.id, { status: "Falhou" }); say(`${m.name}: a conversão falhou — ${r.message}`, "err"); done(); return; }
          say(`${m.name}: convertido em ${s(r.ms)} · ${mb(m.size)} de IFC → ${mb(r.frag.length)} de .frag.`, "ok");
          const frag = new Blob([r.frag]);
          patch(m.id, { frag, status: "Abrindo" });
          try {
            const first = modelsRef.current.filter((x) => x.frag || x.id === m.id).length <= 1;
            await show({ ...m, frag }, r.frag, first);
            const cur = modelsRef.current.find((x) => x.id === m.id);
            const doubt = await checkUnit({ ...m, frag });
            if (!doubt && !first && cur && modelsRef.current[0]?.id !== m.id) await autoFitRef.current({ ...cur, frag });
            viewer.current?.fit(); // in its place: everything in view again, as with "Enquadrar"
          } catch (e) { say(`${m.name}: não abriu — ${e instanceof Error ? e.message : e}`, "err"); }
          done();
        };
        w.postMessage({ id: m.id, bytes: new Uint8Array(buf), wasmPath: new URL("wasm/", base()).href, skipTypes } satisfies ConvertJob, [buf]);
      });
    }));
  }, [patch, say, show, checkUnit]);

  // Light loading: the element list comes first (web-ifc, no geometry); the 3D waits for "Gerar 3D".
  const readMeta = useCallback((m: Model) => {
    queue.current = queue.current.then(() => new Promise<void>((done) => {
      const w = new Worker(new URL("./workers/meta.worker.ts", import.meta.url), { type: "module" });
      patch(m.id, { status: "Lendo tipos e pavimentos", pct: undefined });
      m.ifc.arrayBuffer().then((buf) => {
        w.onmessage = (ev: MessageEvent<MetaReply>) => {
          const r = ev.data; w.terminate();
          if (r.kind !== "done") { patch(m.id, { status: "Falhou" }); say(`${m.name}: não foi possível ler o arquivo — ${r.kind === "error" ? r.message : "resposta inesperada"}`, "err"); done(); return; }
          const d = defaultFilters(r.meta);
          const f = m.filters ?? d.filters;
          patch(m.id, { meta: r.meta, elements: r.meta.length, status: WAIT3D, filters: f, excluded: [...mergeExcludedIds(r.meta, f)], out: excludedIds(r.meta, f).size });
          say(`🪶 ${m.name} (${mb(m.size)}) aguarda: escolha o que manter na guia Elementos e toque em "Gerar 3D".`, "warn");
          done();
        };
        w.postMessage({ id: m.id, bytes: new Uint8Array(buf), wasmPath: new URL("wasm/", base()).href } satisfies MetaJob, [buf]);
      });
    }));
  }, [patch, say]);
  /** Builds the 3D leaving out the classes switched off now (light loading and reloads). */
  const generate3d = useCallback(async (m: Model) => {
    if (m.lean) { say(`⚠️ ${m.name} veio de um link, que traz só o 3D. Para recarregar com outros elementos, adicione o arquivo IFC original.`, "warn"); return; }
    const types = new Set(m.meta?.map((x) => x.type) ?? []);
    const skip = (m.filters?.types ?? []).filter((t) => types.has(t));
    if (m.frag) await viewer.current?.remove(m.id);
    patch(m.id, { frag: undefined, skipTypes: skip, status: "Na fila" });
    say(`🧱 Gerando 3D de ${m.name}${skip.length ? ` sem ${skip.length} categoria(s) desligada(s)` : ""}…`);
    convert({ ...m, frag: undefined, skipTypes: skip }, skip);
  }, [convert, patch, say]);

  /** Declares the right unit in the copy of the file that is in the project, and opens it again. */
  const fixUnit = useCallback(async (m: Model) => {
    const d = m.unit; if (!d) return; patch(m.id, { unit: undefined, status: "Corrigindo a unidade" });
    try {
      const ifc = await withUnit(m.ifc, d.to), next: Partial<Model> = { ifc, size: ifc.size, frag: undefined, placement: { ...ZERO }, unit: undefined, unitSet: "fixed", justFixed: true, status: "Na fila" };
      await viewer.current?.remove(m.id); patch(m.id, next); setMerged(null); say(`📏 ${m.name}: unidade corrigida de ${d.said} para ${UNIT_NAME[d.to]}. O arquivo no seu computador não muda.`, "ok");
      convert({ ...m, ...next } as Model, m.skipTypes);
    } catch (e) { patch(m.id, { unit: d, status: "" }); say(`${m.name}: não foi possível corrigir a unidade — ${e instanceof Error ? e.message : e}`, "err"); }
  }, [convert, patch, say]);

  const addFiles = useCallback(async (files: FileList | File[]) => {
    const list = [...files].filter((f) => /\.ifc$/i.test(f.name));
    if (!list.length) { say("Só arquivos .ifc podem ser adicionados.", "warn"); return; }
    setResume(null);
    const existing = modelsRef.current;
    const added: Model[] = [];
    // Same file already open: compared by contents (equal sizes only).
    const seen: { name: string; size: number; blob: Blob; sha?: string }[] = existing.map((m) => ({ name: m.name, size: m.size, blob: m.ifc }));
    const shaFor = async (e: { blob: Blob; sha?: string }) => (e.sha ??= await sha256Of(e.blob));
    for (const f of list) {
      const me = { name: f.name, size: f.size, blob: f as Blob, sha: undefined as string | undefined };
      let of: string | null = null;
      for (const o of seen) if (o.size === f.size && (await shaFor(o)) === (await shaFor(me))) { of = o.name; break; }
      if (of !== null) { say(`⏭️ ${f.name} já está aberto (igual a ${of}); não foi carregado de novo.`, "warn"); continue; }
      seen.push(me);
      const i = existing.length + added.length;
      const light = f.size > LIGHT_MB * 1024 * 1024;
      added.push({ id: uid(), name: f.name, size: f.size, ifc: f, placement: { ...ZERO }, color: PALETTE[i % PALETTE.length], visible: true, opacity: 1, ghost: [], filters: null, excluded: [], out: 0, elements: 0, status: "Na fila", light });
    }
    if (!added.length) return;
    if (!existing.length) setProject((p) => ({ ...p, title: added[0].name.replace(/\.ifc$/i, "") }));
    setModels((ms) => [...ms, ...added]);
    if (!sel) setSel(added[0].id);
    setMerged(null);
    say(`${added.length} arquivo(s) adicionado(s). Espaços, mobiliário, louças e genéricos começam desligados e o terreno não é desenhado; ligue na guia Elementos se precisar.`);
    added.forEach((m) => (m.light ? readMeta(m) : convert(m)));
    cmp.checkRevision(added, existing);
  }, [convert, readMeta, say, sel, cmp]);

  const reopen = useCallback(async (meta: StoredProject) => {
    setResume(null);
    const p = await loadProject(meta.id);
    if (!p) { say("O projeto salvo não foi encontrado neste navegador.", "err"); return; }
    setOpening(true);
    setProject({ id: p.id, title: p.title, created: p.created ?? p.updated });
    const ms: Model[] = p.models.map((m) => ({ ...m, ghost: m.ghost ?? [], opacity: m.opacity ?? 1, filters: m.filters ?? { ...EMPTY_FILTERS, types: m.hiddenCats }, size: m.size ?? m.ifc.size, excluded: [], out: 0, elements: 0, status: "Abrindo" }));
    setModels(ms);
    setSel(ms[0]?.id ?? null);
    const t0 = performance.now();
    for (const [i, m] of ms.entries()) { const frag = new Uint8Array(await m.frag!.arrayBuffer()); await show(m, frag, i === 0); }
    void (async () => { for (const m of ms) await checkUnit(m); })();
    setSection(p.section ?? null);
    setSketches(p.sketches ?? []); viewsReset.current();
    setOpening(false);
    setGroundLevel(p.groundLevel ?? null);
    geoS.setGeo(parseGeo(p.geo));
    cmp.setReviews(parseReviews(p.reviews));
    // The whole project in view: the camera of another visit may look at an empty place.
    viewer.current?.fit();
    say(`Projeto reaberto em ${s(performance.now() - t0)}, sem reconverter os IFC.`, "ok");
  }, [show, say, checkUnit]);

  const setOpacity = (m: Model, opacity: number) => {
    patch(m.id, { opacity });
    void viewer.current?.setOpacity(m.id, opacity);
  };
  // "Ver só este": only this model stays visible and the camera frames it.
  const soloModel = (m: Model) => {
    for (const x of modelsRef.current) { patch(x.id, { visible: x.id === m.id }); viewer.current?.setVisible(x.id, x.id === m.id); }
    setSel(m.id);
    viewer.current?.fit();
  };

  const remove = async (m: Model) => {
    if (!window.confirm(`Excluir o modelo ${m.name} do projeto?\nO arquivo IFC no seu computador não é apagado.`)) return;
    const mine = sketches.filter((x) => x.model === m.id);
    if (mine.length) {
      const del = window.confirm(`${mine.length} rascunho(s) estão presos a ${m.name}. OK apaga os rascunhos; Cancelar mantém soltos na posição atual.`);
      setSketches((l) => (del ? l.filter((x) => !mine.includes(x)) : l.map((x) => (mine.includes(x) ? detachSketch(x, m.placement) : x))));
    }
    await viewer.current?.remove(m.id);
    setModels((ms) => ms.filter((x) => x.id !== m.id));
    if (sel === m.id) setSel(models.find((x) => x.id !== m.id)?.id ?? null);
    setMerged(null);
  };

  const { estimate, fitByRefs, autoFit, refs, setRefs, zStep, estimating, hasPlacement, snapNote, onDrag, moveUndo, resetPlacementTools } = usePlacementTools({ viewer, models, modelsRef, say, setPlacement, patch });
  const autoFitRef = useRef(autoFit); autoFitRef.current = autoFit;
  dragHandler.current = onDrag;
  // Ctrl+Z (Cmd+Z on a Mac) puts back the model moved last; not while typing in a field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "z") return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      const last = moveUndo.current.pop();
      if (!last) return;
      e.preventDefault();
      const m = modelsRef.current.find((x) => x.id === last.id);
      if (!m) return;
      setPlacement(m, last.placement);
      say(`Movimento desfeito: ${m.name} voltou para DX ${fmtN(last.placement.dx)} · DY ${fmtN(last.placement.dy)} · DZ ${fmtN(last.placement.dz ?? 0)} m.`);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  useEffect(() => { if (viewer.current) viewer.current.moveTarget = sel; }, [sel]);
  useEffect(() => {
    const v = viewer.current; if (!v) return;
    v.moveMode = moveOn;
    if (!moveOn) (host.current?.querySelector("canvas") as HTMLCanvasElement | null)?.style.setProperty("cursor", "");
    if (moveOn) setDrawOn(false);
  }, [moveOn]);
  useEffect(() => { if (drawOn) { setMoveOn(false); setMeasureOn(false); setUse("desenhar"); } }, [drawOn]);

  const applyTint = async (on: boolean) => {
    setTint(on);
    for (const m of modelsRef.current) await viewer.current?.tint(m.id, on ? m.color : null);
  };

  const clearPick = useCallback(async () => {
    const v = viewer.current;
    if (!v || !pickedRef.current) return;
    await v.select(null, pickedRef.current, new Map(modelsRef.current.map((m) => [m.id, tintRef.current ? m.color : null])));
    pickedRef.current = null;
    setPicked(null);
    setSelInfo(null);
  }, []);
  // Projects window: the current work is saved first, then the scene is emptied.
  const clearScene = useCallback(async () => {
    await saveNow.current();
    await clearPick();
    for (const m of modelsRef.current) await viewer.current?.remove(m.id);
    resetPlacementTools(); cmp.setReviews([]); cmp.setCompare(null); cmp.setRevAsk(null);
    setModels([]); setSel(null); setSection(null); setSketches([]); viewsReset.current(); setGroundLevel(null); setSkSel(null); setMerged(null); setDrawOn(false); geoS.setGeo(null); geoS.setFit(false);
    setProject({ id: newProjectId(), title: "Novo projeto" });
  }, [clearPick]);
  /** Out of a shared view: from here on the work is saved in this browser again. */
  const closeShare = () => { const was = inShare.current; if (was) share.leaveShare(); tourRef.current?.close(); inShare.current = false; };
  const openProject = async (id: string) => {
    setProjOpen(false);
    await clearScene(); closeShare(); share.setLive(null);
    await reopen({ id } as StoredProject);
  };
  const newProject = async () => {
    setProjOpen(false);
    await clearScene(); closeShare(); share.setLive(null);
    say("Novo projeto: adicione arquivos IFC.");
  };

  // Esc clears the selection, as in IFC Merger Online.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { void clearPick(); setMoveOn(false); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [clearPick]);

  /** With Mapa, Terreno or Aparência open, a click on the model only closes the menu; dragging still turns the view. */
  const closeMenus = (e: React.MouseEvent) => {
    if ((!lookOpen && !groundOpen && !geoS.menu) || !(e.target instanceof HTMLCanvasElement) || Math.hypot(e.clientX - pressed.current.x, e.clientY - pressed.current.y) > 5) return;
    e.stopPropagation(); setLookOpen(false); setGroundOpen(false); geoS.setMenu(false);
  };
  /** The models panel makes room for the view (or comes back). */
  const tuck = setSheet;
  const onPick = async (e: React.MouseEvent) => {
    const v = viewer.current;
    if (v && !moveOn && (e.target as HTMLElement).tagName === "CANVAS" && v.isClick(e)) tuck(false);
    if (!v || moveOn || (e.target as HTMLElement).tagName !== "CANVAS" || !v.isClick(e)) return; // moving models: clicks do not select
    if (geoPick.current && await geoPick.current(e)) return; // marking points of the map fit
    // Drawing: clicks place points; editing: clicks pick a sketch.
    if (drawOn && tool) { const q = await v.sketchPoint(e); if (q) onSketchClick(q.p, q.basis, q.modelId); return; }
    const sid = v.pickSketch(e, drawOn);
    if (drawOn) { setSkSel(sid); if (sid && sketches.find((x) => x.id === sid)?.kind === "image") setViewImg(sid); if (sid) return; }
    else if (sid) { const k = sketches.find((x) => x.id === sid); if (k?.kind === "image") setViewImg(sid); else if (k) setViewCmt(sid); return; }
    const p = await v.pick(e);
    if (p) cmp.onPickElement(p.modelId, p.localId);
    await showPicked(p);
  };
  /** Selects an element (click in the 3D, "Ir até" of a verdict): highlight, panel, coordinates and properties. */
  const showPicked = async (p: Picked | null) => {
    const v = viewer.current;
    if (!v) return;
    await v.select(p, pickedRef.current, new Map(models.map((m) => [m.id, tint ? m.color : null])));
    pickedRef.current = p;
    setPicked(p);
    setProps([]);
    setSelInfo(null);
    if (!p) return;
    const model = models.find((m) => m.id === p.modelId);
    const data = await v.model(p.modelId)?.getItemsData([p.localId], { attributesDefault: true, relations: { IsDefinedBy: { attributes: true, relations: true }, DefinesOcurrence: { attributes: false, relations: false } } } as never);
    const rows: [string, string][] = [];
    type Node = Record<string, unknown>;
    const val = (n: Node, k: string) => { const x = n[k] as { value?: unknown } | undefined; return x && typeof x === "object" && "value" in x ? String(x.value) : undefined; };
    const label: Record<string, string> = { _guid: "GlobalId", Description: "Descrição", ObjectType: "Tipo", Tag: "Tag" };
    const top = (data?.[0] ?? {}) as Node;
    const c = await v.coordinates(p);
    if (c && model) {
      const info: SelInfo = { type: val(top, "_category") ?? "", name: val(top, "Name") ?? "", id: p.localId, model: model.name, ...c, insertionLocal: null, insertionScene: null };
      setSelInfo(info);
      // Insertion point: read from the IFC text in a worker (the .frag has no placements).
      // One worker for the whole session: it indexes each IFC once and then answers every click in milliseconds.
      const w = model.awaitIfc || model.lean ? null : (placeWorker.current ??= new Worker(new URL("./workers/placement.worker.ts", import.meta.url), { type: "module" }));
      const seq = ++placeSeq.current;
      if (w) w.onmessage = (ev: MessageEvent<PlacementReply>) => {
        if (ev.data.seq !== seq || pickedRef.current !== p) return;
        if (!ev.data.ok) { setSelInfo((s) => (s ? { ...s, insertionError: ev.data.ok ? undefined : ev.data.message } : s)); return; }
        const q = ev.data.point;
        setSelInfo((s) => (s ? { ...s, insertionLocal: q, insertionScene: toScene(q, model.placement) } : s));
      };
      w?.postMessage({ file: model.ifc, id: p.localId, seq });
    }
    for (const k of Object.keys(label)) { const v = val(top, k); if (v) rows.push([label[k], v]); }
    // Property sets: one heading per set, then "property: value" (single values only).
    const sets = (top.IsDefinedBy as Node[] | undefined) ?? [];
    for (const set of sets) {
      const props = (set.HasProperties as Node[] | undefined) ?? (set.Quantities as Node[] | undefined) ?? [];
      if (!props.length) continue;
      rows.push([`§ ${val(set, "Name") ?? "Propriedades"}`, ""]);
      for (const p of props) {
        const v = val(p, "NominalValue") ?? val(p, "LengthValue") ?? val(p, "AreaValue") ?? val(p, "VolumeValue") ?? val(p, "CountValue") ?? val(p, "WeightValue");
        if (v !== undefined) rows.push([val(p, "Name") ?? "", v]);
      }
    }
    setProps(rows.slice(0, 200));
  };
  showPickedRef.current = showPicked;

  const centerAt = (q: V3) => {
    const m = modelsRef.current.find((x) => x.id === pickedRef.current?.modelId);
    if (!m) return;
    const r = (n: number) => Math.round(n * 1000) / 1000;
    setPlacement(m, { ...m.placement, cx: r(q[0]), cy: r(q[1]) });
    say(`🎯 Centro de rotação definido em (${fmtN(q[0])}, ${fmtN(q[1])})`);
  };
  const sameFamily = (m: Model, id: number, st?: boolean) => {
    const me = m.meta?.find((x) => x.id === id);
    return me ? { key: `${me.type}|${me.family}`, ids: m.meta!.filter((x) => x.type === me.type && x.family === me.family && (!st || x.storey === me.storey)).map((x) => x.id) } : null;
  };
  const hideSel = async (all: boolean | 2) => { // 2: same type, same storey
    const p = pickedRef.current, m = modelsRef.current.find((x) => x.id === p?.modelId);
    if (!p || !m) return;
    const f = m.filters ?? EMPTY_FILTERS, fam = all ? sameFamily(m, p.localId, all === 2) : null;
    const nf = fam && all !== 2 ? { ...f, families: [...new Set([...f.families, fam.key])] } : { ...f, ids: [...new Set([...(f.ids ?? []), ...(fam?.ids ?? [p.localId])])] };
    await clearPick();
    await applyFilters(m, nf);
    const left = (p.stacked ?? []).filter((x) => !(m.meta ? excludedIds(m.meta, nf).has(x) : false));
    if (left.length) say(`   ↳ Ainda há ${left.length} elemento(s) sobreposto(s) neste ponto, que podem parecer o mesmo. Clique de novo para selecionar o próximo ou use "Ocultar tudo neste ponto".`);
    say(all ? `🙈 Ocultados: todos do tipo ${selInfo?.type ?? ""} ${selInfo?.name ?? ""}${all === 2 ? " no pavimento" : ""}` : `🙈 Ocultado: ${selInfo?.type ?? ""} ${selInfo?.name ?? ""}`);
  };
  const setGhost = (m: Model, ids: number[]) => { patch(m.id, { ghost: ids }); void viewer.current?.setGhost(m.id, ids); };
  const ghostSel = async (all: boolean | 2) => {
    const p = pickedRef.current, m = modelsRef.current.find((x) => x.id === p?.modelId);
    if (!p || !m) return;
    const ids = all ? (sameFamily(m, p.localId, all === 2)?.ids ?? [p.localId]) : [p.localId];
    await clearPick();
    setGhost(m, [...new Set([...m.ghost, ...ids])]);
  };

  const ownerOf = (key?: string) => (key ? models.find((m) => m.id === key) : undefined);
  const ownSketch = (sk: Sketch, modelId: string | null) => { const m = modelId ? models.find((x) => x.id === modelId) : undefined; return m ? attachSketch(sk, m.id, m.placement) : sk; };
  const [skFilter, setSkFilter] = useState<SketchFilter>({});
  const allWorld = useMemo(() => sketches.filter((x) => !x.model || ownerOf(x.model)?.visible !== false).map((x) => sketchInWorld(x, ownerOf(x.model)?.placement)), [sketches, models]);
  const worldSketches = useMemo(() => allWorld.filter((x) => !x.view && matchFilter(x, skFilter) && inSectionBox(x, section?.box)), [allWorld, skFilter, section]);
  worldSketchesRef.current = allWorld; // the package always carries every comment, whatever the filter
  useEffect(() => { viewer.current?.setSketches(cmp.diffMarks.length ? [...worldSketches, ...cmp.diffMarks] : worldSketches, drawOn ? skSel : null); }, [worldSketches, drawOn, skSel, cmp.diffMarks]);
  const onImage = useCallback(async (f: Blob) => {
    try {
      const im = await prepareImage(f);
      setSkImage(im);
      if (im.note) say(`🖼️ ${im.note} — a imagem foi reduzida para caber no limite de 2 MB; a qualidade pode ficar menor.`);
      else say("🖼️ Imagem pronta: toque em dois cantos no 3D");
    } catch { say("⚠️ Não foi possível ler esta imagem (use BMP, JPG ou PNG)", "warn"); }
  }, [say]);
  const onSketchClick = (p: P3, basis: { right: P3; up: P3 }, modelId: string | null) => {
    if (!tool) return;
    if (tool === "image" && !skImage) { say("🖼️ Cole ou escolha uma imagem antes de tocar no 3D"); return; }
    if (!skPts.current.length) skOwner.current = modelId;
    skPts.current = [...skPts.current, p];
    const text = tool === "text" ? window.prompt("Texto do rascunho") ?? "" : undefined;
    const done = sketchFrom(tool, skPts.current, skColor, text, basis, skImage ?? undefined);
    if (done) { const d = ownSketch(done, skOwner.current); setSketches((l) => [...l, d]); setSkSel(done.id); skPts.current = []; if (tool === "image") setSkImage(null); }
    else if (tool === "text") skPts.current = [];
  };
  const updateSketch = (id: string, patchS: Partial<Sketch>) => setSketches((l) => l.map((x) => (x.id === id ? { ...x, ...patchS } : x)));
  const deleteSketch = (id: string) => { setSketches((l) => l.filter((x) => x.id !== id)); setSkSel(null); };
  const focusSketch = (id: string) => {
    if (sketches.some((x) => x.id === id && x.view)) { views.go(id); return; }
    const sk = worldSketches.find((x) => x.id === id);
    if (!sk) return;
    const pts = sketchPath(sk), c = [0, 1, 2].map((i) => pts.reduce((a, q) => a + q[i]!, 0) / pts.length) as P3;
    viewer.current?.lookAt(c, Math.max(2, ...pts.map((q) => Math.hypot(q[0] - c[0], q[1] - c[1], q[2] - c[2]))) * 3);
  };
  const cloudFromSel = async () => {
    const p = pickedRef.current;
    if (!p || !selInfo) return;
    const o = await viewer.current?.outline(p.modelId, p.localId);
    const raw = o && sketchFrom("cloud", [o.a, o.b], skColor, undefined, o.basis);
    const sk = raw && ownSketch(raw, p.modelId);
    if (!sk) { say("⚠️ Não foi possível contornar este elemento", "warn"); return; }
    sk.ref = p.localId;
    sk.comment = `${selInfo.type}${selInfo.name ? ` · ${selInfo.name}` : ""} — `;
    setSketches((l) => [...l, sk]); setDrawOn(true); setTool(null); setSkSel(sk.id); setFocusComment((n) => n + 1);
    await clearPick();
  };

  // Textures and floor of the scene, as recipes for the link and the presentation.
  const [texShare, setTexShare] = useState<TexParts>({}), [floorPart, setFloorPart] = useState<FloorPart | null>(null), shownFloor = useRef<string | null>(null);
  useEffect(() => {
    if (!floor.show) { setFloorPart(null); return; } const tex = floor.kind === "texture" ? floorTexShown() : null; if (!tex) { setFloorPart({ piso: floor }); return; }
    let on = true; const lib = tex.lib ?? `ph:${tex.slug}`, set = (x: Pick<Awaited<ReturnType<typeof recipe>>, "simples" | "cor">) => { if (on) setFloorPart({ piso: floor, tex: { ...tex, lib, simples: x.simples, cor: x.cor } }); };
    void texColor(lib).then((image) => recipe({ lib, label: tex.name, image })).then(set, () => set({ simples: "concreto", cor: [154, 160, 166] })); return () => { on = false; };
  }, [floor]);
  const showFloor = async (f: FloorPart | null) => {
    const k = JSON.stringify(f); if (shownFloor.current === k) return; shownFloor.current = k;
    const put = (x: FloorState) => { guestFloor.current = x; setFloor(x); };
    if (!f) { if (floor.show) put({ ...floor, show: false }); return; }
    if (f.tex) { const p = await pictureOf(f.tex); if (shownFloor.current !== k) return; await chooseFloorTex(f.tex, false, p.image); if (p.plain) say(`🧱 O site das texturas não respondeu; o chão usa a versão simplificada de ${f.tex.name}.`, "warn"); }
    put({ ...f.piso });
  };
  const tourRef = useRef<TourHook | null>(null);
  // Server (Supabase): share links, "Salvar cópia nos meus projetos" and the live presentation.
  const share = useShare({ viewer, models, modelsRef, setModels, patch, say, show, applyFilters, setPlacement, setOpacity, setGhost, removeQuiet,
    title: project.title, setTitle: (title) => setProject((p) => ({ ...p, title })), section, setSection, sketches, setSketches, geo: geoS.geo, setGeo: geoS.setGeo,
    reviews: cmp.reviews, setReviews: cmp.setReviews, tint, applyTint, groundLevel, setGroundLevel,
    textures: texShare, showTextures: (t) => showTextures(t, say), floor: floorPart, showFloor, tour: tourRef });
  const unreal = useUnreal(), photos = usePhotos(share.code ?? share.live?.code, share.live, say);
  const mailNow = useRef<string | null>(null); mailNow.current = srvInfo?.email ?? null; const infoNow = useRef(srvInfo); infoNow.current = srvInfo;
  const tour = useTour({ modelsRef, site: geoS.tourSite, title: project.title, url: share.info?.tourUrl, project: project.id, sketches, ensureIfc: share.ensureIfc, closed: share.leaveTour, unreal, photos, bus: { user: () => mailNow.current, presents: () => !!share.live?.dono, enter: server.account }, share: { on: !!share.info, link: share.info && (share.code ?? share.live?.code) ? linkUrl((share.code ?? share.live!.code)!, share.info, true) : undefined, presents: !share.live && (!share.code || !!share.info?.equipe || ownLinks().some((l) => l.code === share.code)), room: share.live?.dono && share.live.pin ? { codigo: share.live.pin, vale: share.live.expira } : undefined,
    present: (link, back) => answerRoom(link, { info: () => infoNow.current, enter: server.account, start: async (code) => { const s = await share.start(code, share.code ? undefined : project.id); return { codigo: s.pin, vale: s.expira }; } }, back), dias: srvInfo?.diasLink, open: () => setShareOpen(true), make: (back) => answerShare({ info: () => infoNow.current, enter: server.account, make: async (step) => (await share.create(step)).link }, back).then(() => server.refresh()) }, say }); tourRef.current = tour;
  const views = useViews({ viewer, modelsRef, patch, sketches, setSketches, section, setSection, applyFilters, setOpacity, setGhost, say, guest: inShare.current, loaded: !share.opening && !share.direct && !tour.run && models.length > 0, ready: async () => { if (exp.view === "result") exp.setView("models"); await clearPick(); } });
  viewsReset.current = views.reset;
  const held = useRef(false), comeBack = useReturn({ code: share.code, project: project.id, resume, reopen, modelsRef, held, say, views, picked, tint, applyTint,
    loaded: models.length > 0 && !opening && !share.opening && !share.direct && !share.loading() && models.every((m) => m.frag || m.status === "Falhou" || m.status === WAIT3D), tour: !!tour.run || share.direct, guest: !!share.live && !share.live.dono, presents: !!share.live?.dono,
    pick: async (m, id) => showPickedRef.current(await viewer.current!.pickById(m, id)) });
  const saveView = () => { const id = views.save(); if (!id) return; setTool(null); setSkSel(id); setFocusComment((n) => n + 1); say("🔖 Vista salva. Dê um nome e, se quiser, um comentário.", "ok"); };
  useMeet(tour, share.code ?? share.live?.code);
  useEffect(() => { if (!share.direct) return; const was = document.title; document.title = `${project.title} · Tour virtual IFC 3D`; return () => { document.title = was; }; }, [share.direct, project.title]);
  const saveCopy = async (title: string) => {
    await share.ensureIfc();
    const id = newProjectId();
    await saveProject(stored.current(id, title, Date.now())); await keepTextures(modelsRef.current, id);
    try { localStorage.setItem("ifm-last", JSON.stringify({ id, title, n: modelsRef.current.length })); } catch { /* private mode */ }
    say(`💾 Cópia salva nos seus projetos: “${title}”.`, "ok");
  };
  const mergeRef = useRef(exp.merge); mergeRef.current = exp.merge;
  const runMerge = async () => { const none = withoutIfc(modelsRef.current); if (none) { say(`⚠️ Este projeto veio de um link, que traz só o 3D. Para gerar o IFC final, adicione os arquivos IFC originais de ${none}.`, "warn"); return; } try { await share.ensureIfc(); setTimeout(() => void mergeRef.current(), 0); } catch (e) { say(`⚠️ ${e instanceof Error ? e.message : e}`, "warn"); } };
  // The presenter reloaded the page and reopened the same project: back to the room.
  useEffect(() => { if (inShare.current || share.live || !share.info || !models.length || models.some((m) => !m.frag || m.status)) return; const s = findLive((x) => x.projeto === project.id); if (s) share.setLive(s); }, [project.id, models, share.info]); // eslint-disable-line react-hooks/exhaustive-deps

  const selModel = picked ? models.find((m) => m.id === picked.modelId) : undefined;
  const selStorey = picked ? selModel?.meta?.find((x) => x.id === picked.localId)?.storey : undefined;
  const cutStorey = async () => {
    if (!picked || !selStorey || !selModel?.meta || !section) return;
    const ids = selModel.meta.filter((x) => x.storey === selStorey).map((x) => x.id);
    const z = await viewer.current?.zRange(selModel.id, ids);
    if (!z) return;
    setSection({ ...section, box: { ...section.box, min: [section.box.min[0], section.box.min[1], z[0] - 0.02], max: [section.box.max[0], section.box.max[1], z[1] + 0.02] } });
    say(`✂️ Caixa de corte limitada ao pavimento ${selStorey}`);
  };
  const hideStack = async () => {
    const p = pickedRef.current, m = modelsRef.current.find((x) => x.id === p?.modelId);
    if (!p || !m) return;
    const f = m.filters ?? EMPTY_FILTERS, ids = [p.localId, ...(p.stacked ?? [])];
    await clearPick();
    await applyFilters(m, { ...f, ids: [...new Set([...(f.ids ?? []), ...ids])] });
    say(`🙈 Ocultados ${ids.length} elementos sobrepostos neste ponto`);
  };

  const cur = models.find((m) => m.id === sel) ?? null;
  const step = merged ? 3 : models.length ? 2 : 1;
  // Materiais: volumes and sizes from the 3D, steel profiles from the IFC.
  const [measuring, setMeasuring] = useState<string | null>(null);
  const measureModel = useCallback(async (id: string) => {
    if (modelsRef.current.find((x) => x.id === id)?.awaitIfc) { setMeasuring(id); await share.ensureIfc().catch(() => undefined); }
    const m = modelsRef.current.find((x) => x.id === id), v = viewer.current;
    if (!m?.meta || !v) { setMeasuring(null); return; }
    setMeasuring(id);
    try {
      const ids = m.meta.filter((x) => STRUCTURAL_TYPES.has(x.type) && x.geom !== false).map((x) => x.id);
      const stats = m.frag ? await v.measure(id, ids) : new Map();
      let steel = new Map<number, ElementMeta>();
      if (m.lean) say(`ℹ️ ${m.name} veio de um link, que traz só o 3D: os volumes são medidos, mas os perfis de aço dependem do arquivo IFC original.`, "warn");
      if (!m.light && !m.awaitIfc && !m.lean) {
        const r = await new Promise<MetaReply>((ok) => {
          const w = new Worker(new URL("./workers/meta.worker.ts", import.meta.url), { type: "module" });
          w.onmessage = (e: MessageEvent<MetaReply>) => { w.terminate(); ok(e.data); };
          void m.ifc.arrayBuffer().then((buf) => w.postMessage({ id, bytes: new Uint8Array(buf), wasmPath: new URL("wasm/", base()).href } satisfies MetaJob, [buf]));
        });
        if (r.kind === "done") steel = new Map(r.meta.map((x) => [x.id, x]));
      }
      const meta = m.meta.map((x) => {
        const st = stats.get(x.id), sp = steel.get(x.id);
        return { ...x, ...(st ?? {}), ...(sp?.profile ? { profile: sp.profile, shape: sp.shape, length: sp.length, section: sp.section } : {}), ...(sp?.material ? { material: sp.material } : {}), ...(!st && !x.dims ? { dims: [0, 0, 0] as [number, number, number] } : {}) };
      });
      patch(id, { meta });
    } finally { setMeasuring(null); }
  }, [patch]);
  const busy = models.some((m) => !m.frag && m.status !== "Falhou" && m.status !== WAIT3D);

  if (noGL) return (
    <div className="nogl"><div className="drop">
      <b>Este navegador não está mostrando 3D</b>
      <span>O IFC Merger precisa de WebGL. Ative a aceleração por hardware nas configurações do navegador ou abra em Chrome, Edge ou Firefox atualizados.</span>
    </div></div>
  );

  const arriving = share.arriving.some((a) => a.passo !== "pronto" && a.passo !== "falhou");
  return (
    <div
      className={`app ${share.info ? "has-server" : ""} ${share.live ? "live-on" : ""} ${tour.run ? "touring" : ""} ${share.direct ? "tour-direct" : ""}`}
      onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDrag(true); } }}
      onDragLeave={(e) => { if (!e.relatedTarget) setDrag(false); }}
      onDrop={(e) => { e.preventDefault(); setDrag(false); if (e.dataTransfer.files.length) void addFiles(e.dataTransfer.files); }}
    >
      {drag && <div className="dropzone">Solte os arquivos IFC para adicionar</div>}
      <header className="top">
        <div className="brand">
          <div className="logo">JB</div>
          <div>
            <input className="title" value={project.title} onChange={(e) => setProject((p) => ({ ...p, title: e.target.value }))} aria-label="Título do projeto" readOnly={share.direct} />
            <div className="muted small">{share.direct ? "Tour virtual IFC 3D" : project.saved ? `Salvo às ${project.saved}` : "IFC Merger"}</div>
          </div>
        </div>
        <nav className="steps" aria-label="Etapas">
          {["Arquivos", "Ajustar", "Exportar"].map((t, i) => (
            <div key={t} className={`step ${step === i + 1 ? "on" : step > i + 1 ? "done" : ""}`}><span>{step > i + 1 ? "✓" : i + 1}</span>{t}</div>
          ))}
        </nav>
        <div className="actions">
          <button className="ghost-btn" onClick={() => setProjOpen(true)} aria-label="Projetos">📂<span className="lbl"> Projetos</span></button>
          <div className="pop-wrap">
            <button className="ghost-btn" onClick={() => { setLookOpen((o) => !o); setGroundOpen(false); geoS.setMenu(false); }} aria-label="Aparência">🎨<span className="lbl"> Aparência</span></button>
            {lookOpen && <AppearanceMenu part="look" dark={dark} setDark={setDark} bg={bg} setBg={setBg} grid={grid} setGrid={setGrid} floor={floor} setFloor={setFloor} groundLevel={groundLevel} setGroundLevel={setGroundLevel} groundAuto={groundAuto} say={say} modelsCenter={() => viewer.current?.modelsCenter() ?? [0, 0]} />}
          </div>
          <button className="primary" disabled={!models.length || busy || merging} onClick={() => void runMerge()} aria-label="Gerar IFC">⚙<span className="lbl"> {merging ? "Gerando…" : models.length === 1 ? "Gerar IFC" : "Iniciar merge"}</span></button>
          {merged && <button className="accent" onClick={exp.download} aria-label="Baixar IFC">⬇<span className="lbl"> Baixar IFC</span></button>}
          {merged && <button className="ghost-btn" onClick={exp.send} aria-label="Enviar arquivo">📤<span className="lbl"> Enviar…</span></button>}
          {share.info && models.length > 0 && !share.code && tour.run && <button className="ghost-btn" onClick={() => setShareOpen(true)} aria-label="Compartilhar">🔗<span className="lbl"> Compartilhar</span></button>}
          {tour.run && !share.direct && <button className="ghost-btn tour-back" onClick={tour.quit} aria-label="Voltar aos modelos">✕<span className="lbl"> Voltar aos modelos</span></button>}
          <LiveBar held={held} tour={tour} share={share} inputs={[models, section, sketches, geoS.geo, cmp.reviews, tint, groundLevel, texShare, floorPart, tour.run]} selKey={picked ? `${picked.modelId}:${picked.localId}` : ""} say={say}
            setCamera={(v) => viewer.current?.setView(v.position, v.target)} getSel={() => share.selOf(pickedRef.current)}
            applySel={async (s) => { const m = s && share.modelIdOf(s.sha); if (!m) { await clearPick(); return; } if (pickedRef.current?.modelId === m && pickedRef.current.localId === s.id) return; await showPickedRef.current(await viewer.current!.pickById(m, s.id)); }}
            onEnded={() => { if (inShare.current) void saveCopy(`${project.title} · apresentação de ${new Date().toLocaleDateString("pt-BR")}`).catch((e) => say(`⚠️ O estado final está no link, mas não foi salvo neste navegador: ${e instanceof Error ? e.message : e}`, "warn")); }} />
          <AccountButton />
          <button className="ghost-btn help-btn" onClick={() => setHelp(true)} aria-label="Ajuda">❔<span className="lbl"> Ajuda</span></button>
        </div>
      </header>

      <main className="stage" onClick={onPick} onPointerDownCapture={(e) => { pressed.current = { x: e.clientX, y: e.clientY }; }} onClickCapture={closeMenus}>
        <div ref={host} className="canvas" />
        {tour.view}
        {share.direct && !share.openErr && (!tour.run || arriving) && <div className="tour-frame tour-wait"><div className="drop share-msg"><ArrivingScreen list={share.arriving} tour /></div></div>}
        {geoS.credit && <div className="sat-credit">{geoS.credit}</div>}
        {geoS.fit && geoS.geo?.show && <GeoFitPanel run={geoS.fitRun} geo={geoS.geo} onChange={(g) => { geoS.setGeoTurn(g); geoS.recenter(); }} onUndo={geoS.undoFit} onLog={say} onClose={() => geoS.setFit(false)}
          transp={geoS.transp} onTransp={geoS.setTransp} mapTransp={geoS.mapTransp} onMapTransp={geoS.setMapTransp} siteElev={geoS.siteElev} viewer={() => viewer.current} models={models} setPick={(f) => { geoPick.current = f; }} />}
        {(!models.length || arriving) && share.code && (!share.direct || share.openErr) && (
          <div className={`empty${share.openErr || share.fileLink ? "" : " arr"}`}><div className="drop share-msg" role="status">{share.fileLink ? <FileLinkScreen link={share.fileLink} onFetch={share.fetchFileLink} /> : share.openErr
            ? <><b>Não foi possível abrir este link</b><span className="muted">{share.openErr}</span><a className="ghost" href={location.pathname}>Abrir o aplicativo</a></>
            : <ArrivingScreen list={share.arriving} />}</div></div>
        )}
        {!models.length && !share.code && (
          <div className="empty">
            <label className="drop">
              <input type="file" accept=".ifc,.IFC" multiple hidden onChange={(e) => e.target.files && addFiles(e.target.files)} />
              <b>Adicionar arquivos IFC</b>
              <span className="muted">clique ou arraste aqui · o 1º é a base</span>
            </label>
            {resume && <button className="ghost" onClick={() => reopen(resume)}>Continuar “{resume.title}” ({resume.models.length} modelo(s))</button>}
          </div>
        )}

        {models.length > 0 && (
          <SideWindow open={sheet} setOpen={setSheet} busy={models.some((m) => !m.frag && m.status !== "Falhou")}>
            <div className="seg tabs"><button className={tab === "models" ? "on" : ""} onClick={() => setTab("models")}>Modelos</button><button className={tab === "elements" ? "on" : ""} onClick={() => setTab("elements")}>Elementos</button><button className={tab === "materials" ? "on" : ""} onClick={() => setTab("materials")}>Materiais</button></div>
            {tab === "models" && cmp.compare && cmp.showPanel && (
              <ComparePanel
                discardLabel={cmp.compare.origin === "manual" ? "Remover a nova" : "Descartar a nova"}
                oldName={models.find((i) => i.id === cmp.compare!.oldId)?.name ?? ""} newName={models.find((i) => i.id === cmp.compare!.newId)?.name ?? ""}
                result={cmp.diff} error={cmp.compare.error ?? null} busy={cmp.compare.busy ?? null}
                noGeom={models.some((i) => (i.id === cmp.compare!.oldId || i.id === cmp.compare!.newId) && !i.frag)}
                show={cmp.compare.show} onShow={(v) => cmp.setCompare((c) => (c ? { ...c, show: v } : c))}
                equal={cmp.compare.equal} onEqual={(m) => cmp.setCompare((c) => (c ? { ...c, equal: m } : c))}
                ignored={cmp.compare.ignored} onIgnored={(k) => cmp.setCompare((c) => (c ? { ...c, ignored: k } : c))}
                onGo={(r) => void cmp.goToDiff(r)}
                onReplace={() => void cmp.endCompare("replace")} onKeep={() => void cmp.endCompare("keep")} onDiscard={() => void cmp.endCompare("discard")}
                verdictOf={(r) => cmp.reviewOf(r)?.verdict ?? null} onApproveRest={cmp.approveRest} onExportBcf={() => void cmp.exportReviewBcf()}
                colorByVerdict={cmp.colorByVerdict} onColorByVerdict={cmp.setColorByVerdict} onExport={cmp.exportExcel} />
            )}
            {tab === "models" && !(cmp.compare && cmp.showPanel) && (
              <div className="list">
                {cmp.compare && <button className="ghost-btn" onClick={() => cmp.setShowPanel(true)}>Voltar à comparação</button>}
                {models.length >= 2 && !cmp.compare && <button className="ghost-btn" onClick={() => cmp.setCmpAsk(true)}>⇄ Comparar revisões</button>}
                <ReviewList reviews={cmp.reviews} canGo={(e) => !!cmp.reviewModel(e)} onGo={(e) => void cmp.goReview(e)} />
                {models.map((m, i) => (
                  <div key={m.id} className={`row ${sel === m.id ? "sel" : ""}`} onClick={() => setSel(m.id)}>
                    <div className="line">
                      <span className="dot" style={{ background: m.color }} />
                      <span className="name" title={m.name}>{m.name}</span>
                      {i === 0 && <span className="tag">BASE</span>}
                      <button className="icon sm" title={m.visible ? "Ocultar" : "Mostrar"} onClick={(e) => { e.stopPropagation(); patch(m.id, { visible: !m.visible }); viewer.current?.setVisible(m.id, !m.visible); }}>{m.visible ? "👁" : "◌"}</button>
                      <button className="icon sm" title="Ver só este" aria-label="Ver só este" onClick={(e) => { e.stopPropagation(); soloModel(m); }}>◎</button>
                      <button className="icon sm" title="Excluir modelo" onClick={(e) => { e.stopPropagation(); void remove(m); }}>✕</button>
                    </div>
                    <div className="muted small">{mb(m.size)} · {m.status && m.status !== WAIT3D ? `${m.status}${m.pct != null ? ` ${m.pct}%` : "…"}` : `${m.elements.toLocaleString("pt-BR")} elementos${m.out ? ` · ${m.out.toLocaleString("pt-BR")} fora` : ""}`}</div>
                    {m.status === WAIT3D && (
                      <div className="light-box" onClick={(e) => e.stopPropagation()}>
                        <div className="muted small">Carregamento leve: desligue na guia Elementos o que não precisa (mobiliário, espaços, aberturas…) e gere o 3D só do resto.</div>
                        <div className="row"><button className="primary sm" onClick={() => void generate3d(m)}>Gerar 3D{m.out ? ` (sem ${m.out.toLocaleString("pt-BR")} desligados)` : ""}</button><button className="ghost-btn" onClick={() => { setSel(m.id); setTab("elements"); setSheet(true); }}>Escolher elementos</button></div>
                      </div>
                    )}
                    {m.frag && !m.status && (m.skipTypes ?? []).some((t) => !(m.filters?.types ?? []).includes(t)) && (
                      <div className="light-box" onClick={(e) => e.stopPropagation()}>
                        <div className="small accent-text">Elementos religados ainda sem 3D.</div>
                        <div className="row"><button className="ghost-btn" onClick={() => void generate3d(m)}>Recarregar 3D</button></div>
                      </div>
                    )}
                    {m.pct != null && <div className="bar"><i style={{ width: `${m.pct}%` }} /></div>}
                    <div className="summary">
                      <div>DX {fmtN(m.placement.dx)} · DY {fmtN(m.placement.dy)} · DZ {fmtN(m.placement.dz ?? 0)} m</div>
                      <div>Ângulo {fmtN(m.placement.angle)}° · Centro X {fmtN(m.placement.cx ?? 0)} · Y {fmtN(m.placement.cy ?? 0)} m</div>
                    </div>
                    {m.frag && (
                      <div className="opacity" title="Duplo clique volta para 0%" onClick={(e) => e.stopPropagation()} onDoubleClick={() => setOpacity(m, 1)}>
                        <span>Transparência</span>
                        <input type="range" min={0} max={90} step={5} aria-label={`Transparência de ${m.name}`} value={Math.round((1 - m.opacity) * 100)} onChange={(e) => setOpacity(m, 1 - Number(e.target.value) / 100)} />
                        <span className="pct">{Math.round((1 - m.opacity) * 100)}%</span>
                      </div>
                    )}
                    {sel === m.id && m.frag && (
                      <div className="adjust" onClick={(e) => e.stopPropagation()}>
                        <b>Ajustes do modelo</b>
                        <div className="grid3">
                          {([["dx", "DX (m)"], ["dy", "DY (m)"], ["dz", "DZ (m)"], ["angle", "Ângulo (°)"], ["cx", "Centro X (m)"], ["cy", "Centro Y (m)"]] as const).map(([k, label]) => (
                            <label key={k}><span>{label}</span><input type="number" step={k === "angle" ? 0.1 : 0.01} value={m.placement[k] ?? 0} onChange={(e) => setPlacement(m, { ...m.placement, [k]: Number(e.target.value) || 0 })} /></label>
                          ))}
                        </div>
                        {refs[m.id] && <div className="mono small muted">Referência: ({fmtN(refs[m.id]!.x)}, {fmtN(refs[m.id]!.y)}) · {fmtN(refs[m.id]!.sx)}×{fmtN(refs[m.id]!.sy)} m</div>}
                        {models[0]?.id !== m.id && zStep[m.id] !== undefined && (
                          <div className="row-btns">
                            {([1, -1] as const).map((sg) => (
                              <button key={sg} className="ghost-btn" onClick={() => { const v = Math.round(((m.placement.dz ?? 0) + sg * zStep[m.id]!) * 1000) / 1000; setPlacement(m, { ...m.placement, dz: v }); say(`↕️ ${m.name}: DZ ${sg > 0 ? "subiu" : "desceu"} 1 pavimento → ${fmtN(v)} m`); }}>
                                {sg > 0 ? "Subir" : "Descer"} 1 pavimento ({sg > 0 ? "+" : "−"}{fmtN(zStep[m.id]!)} m)
                              </button>
                            ))}
                          </div>
                        )}
                        {models[0]?.id !== m.id && (
                          <div className="row-btns">
                            <button className="primary sm" disabled={estimating === m.id} onClick={() => void estimate(m)}>{estimating === m.id ? "Estimando…" : "🪄 Estimar encaixe"}</button>
                            <button className="ghost-btn" disabled={!refs[m.id] || !models[0] || !refs[models[0].id]} title="Selecione um elemento neste modelo e o correspondente no modelo base e marque-os como referência" onClick={() => void fitByRefs(m)}>🧲 Encaixar por elementos</button>
                          </div>
                        )}
                        {models.length > 1 && (
                          <select value="" onChange={(e) => { const src = models.find((x) => x.id === e.target.value); if (src) { setPlacement(m, { ...src.placement }); say(`📋 Encaixe copiado de ${src.name} para ${m.name}: DX ${fmtN(src.placement.dx)}, DY ${fmtN(src.placement.dy)}, DZ ${fmtN(src.placement.dz ?? 0)}, ${fmtN(src.placement.angle)}°, centro (${fmtN(src.placement.cx ?? 0)}, ${fmtN(src.placement.cy ?? 0)})`); } }}>
                            <option value="">Copiar encaixe de…</option>
                            {models.filter((x) => x.id !== m.id).map((x) => <option key={x.id} value={x.id} disabled={!hasPlacement(x)}>{x.name}{hasPlacement(x) ? "" : " (sem encaixe)"}</option>)}
                          </select>
                        )}
                      </div>
                    )}
                  </div>
                ))}
                <label className="add">
                  <input type="file" accept=".ifc,.IFC" multiple hidden onChange={(e) => e.target.files && addFiles(e.target.files)} />
                  + Adicionar arquivos IFC
                </label>
              </div>
            )}
            {tab === "materials" && <BomPanel models={models.filter((m) => m.meta).map((m) => ({ id: m.id, name: m.name, meta: m.meta, excluded: m.excluded }))} measure={measureModel} measuring={measuring} />}
            {tab === "elements" && (
              <ElementsPanel
                models={models.filter((m) => m.frag || m.status === WAIT3D).map((m) => ({ id: m.id, name: m.name, meta: m.meta, filters: m.filters ?? EMPTY_FILTERS, ghost: m.ghost }))}
                onGhost={(id, ids) => { const m = modelsRef.current.find((x) => x.id === id); if (m) setGhost(m, ids); }}
                onSelect={(m, l) => { void viewer.current?.pickById(m, l).then((p) => showPickedRef.current(p)); }} selected={picked}
                picked={sel} onPick={setSel} profiles={profiles}
                onChange={(id, f) => { const m = modelsRef.current.find((x) => x.id === id); if (m) void applyFilters(m, f); }}
                onSaveProfile={(p) => saveProfiles([...profiles.filter((x) => x.name !== p.name), p])}
                onDeleteProfile={(name) => saveProfiles(profiles.filter((x) => x.name !== name))}
              />
            )}
          </SideWindow>
        )}

        {drawOn && (
          <SketchBar focusComment={focusComment} tool={tool} onTool={setTool} color={skColor} onColor={setSkColor} sketches={sketches} modelName={(k) => ownerOf(k)?.name}
            selected={skSel} onSelect={setSkSel} onUpdate={updateSketch} onDelete={deleteSketch} onFocus={focusSketch}
            onUndo={() => { setSketches((l) => l.slice(0, -1)); setSkSel(null); }} onClear={() => { setSketches([]); setSkSel(null); }}
            slot={use === "desenhar" ? slot : null} onDone={endDraw} pendingImage={skImage?.data ?? null} onImage={(f) => void onImage(f)} onView={setViewImg} filter={skFilter} onFilter={setSkFilter} onSaveView={models.some((m) => m.frag) ? saveView : undefined} onRenew={views.renew} />
        )}
        {!drawOn && !tour.run && !share.direct && <ViewsPanel api={views} onEdit={(id) => { setDrawOn(true); setTool(null); setSkSel(id); }} />}
        <ImageViewDialog sketch={sketches.find((x) => x.id === viewImg) ?? null} onClose={() => setViewImg(null)} />
        <CommentViewCard sketch={sketches.find((x) => x.id === viewCmt) ?? null} modelName={(k) => ownerOf(k)?.name} onClose={() => setViewCmt(null)} onGo={focusSketch}
          onEdit={(id) => { setViewCmt(null); setDrawOn(true); setTool(null); setSkSel(id); setFocusComment((n) => n + 1); }} />
        {section && use === "corte" && (
          <SectionPanel s={section} busy={capsBusy} face={secFace} onFace={setSecFace} onChange={setSection} />
        )}
        {cmp.compare && cmp.cmpFocus && (
          <DiffElementCard row={cmp.cmpFocus} view={cmp.compare.focusView} onView={cmp.setFocusView}
            index={cmp.cmpRows.indexOf(cmp.cmpFocus)} total={cmp.cmpRows.length} onStep={cmp.stepDiff} table={cmp.table}
            onClose={() => cmp.setCompare((c) => { if (!c) return c; const { focus: _f, ...rest } = c; return rest; })}
            verdict={cmp.reviewOf(cmp.cmpFocus)?.verdict ?? null} note={cmp.reviewOf(cmp.cmpFocus)?.note ?? ""}
            onVerdict={(v) => cmp.giveVerdict(cmp.cmpFocus!, v)}
            onNote={(t) => { const e = cmp.reviewOf(cmp.cmpFocus!); if (e) cmp.giveVerdict(cmp.cmpFocus!, e.verdict, t); else if (t.trim()) cmp.giveVerdict(cmp.cmpFocus!, "review", t); }}
            autoNext={cmp.autoNext} onAutoNext={cmp.setAutoNext} />
        )}
        {cmp.revAsk && (
          <div className="card rev-ask" role="alertdialog" aria-label="Nova revisão" onClick={(e) => e.stopPropagation()}>
            <p><b>🔁 Nova revisão?</b> {models.find((i) => i.id === cmp.revAsk!.newId)?.name} tem o mesmo nome de {models.find((i) => i.id === cmp.revAsk!.oldId)?.name}, a não ser pelos dois últimos números.</p>
            <div className="row-btns">
              <button className="primary sm" disabled={!models.find((i) => i.id === cmp.revAsk!.newId)?.frag || !models.find((i) => i.id === cmp.revAsk!.oldId)?.frag} onClick={() => void cmp.startCompare(cmp.revAsk!.oldId, cmp.revAsk!.newId)}>{models.find((i) => i.id === cmp.revAsk!.newId)?.frag ? "Comparar e substituir" : "Aguarde o 3D…"}</button>
              <button className="ghost-btn" onClick={() => cmp.setRevAsk(null)}>Adicionar como modelo separado</button>
              <button className="ghost-btn" onClick={() => { const id = cmp.revAsk!.newId; cmp.setRevAsk(null); void removeQuiet(id); say("Nova revisão cancelada."); }}>Cancelar</button>
            </div>
          </div>
        )}
        {exp.pkgOpen && <PackageDialog count={exp.extras} onClose={() => exp.setPkgOpen(false)} build={exp.buildPackage} onDownload={exp.onPkgDownload} onSend={exp.onPkgSend} />}
        {cmp.cmpAsk && <CompareDialog onClose={() => cmp.setCmpAsk(false)} onCompare={(a, b) => void cmp.startCompare(a, b, "manual")} models={models.map((i) => ({ id: i.id, name: i.name, ready: !!i.frag, types: [...new Set((i.meta ?? []).map((x) => x.type))] }))} />}
        {picked && selInfo && !cmp.cmpFocus && (
          <SelectionPanel sel={selInfo} props={props} latLng={geoS.latLng} onReference={() => { const b = selInfo.boxLocal; setRefs((r) => ({ ...r, [picked.modelId]: { x: b.center[0]!, y: b.center[1]!, sx: b.max[0]! - b.min[0]!, sy: b.max[1]! - b.min[1]! } })); say(`📌 Referência de encaixe marcada: ${selInfo.type} ${selInfo.name}`); }} onCloud={() => void cloudFromSel()} stacked={picked.stacked?.length ?? 0} onHideStack={() => void hideStack()} onCenter={centerAt} onHide={(all) => void hideSel(all)} onGhost={(all) => void ghostSel(all)} onClose={() => void clearPick()} />
        )}

        {moveOn && <div className="card move-hint" onClick={(e) => e.stopPropagation()}>{models.find((m) => m.id === sel)
          ? <>{snapNote ? <b className="snap">🧲 {snapNote} · </b> : null}Arraste no 3D para mover <b>{models.find((m) => m.id === sel)!.name}</b> na horizontal · <b>Shift</b> ao começar: na vertical · <b>Ctrl+Z</b> desfaz · <b>Esc</b> sai</>
          : <>Escolha na lista de modelos qual mover · <b>Esc</b> sai</>}</div>}
        {(groundOpen || geoS.menu) && <div className="tool-pop" onClick={(e) => e.stopPropagation()}>
          {groundOpen && <AppearanceMenu part="ground" onClose={() => setGroundOpen(false)} dark={dark} setDark={setDark} bg={bg} setBg={setBg} grid={grid} setGrid={setGrid} floor={floor} setFloor={setFloor} groundLevel={groundLevel} setGroundLevel={setGroundLevel} groundAuto={groundAuto} say={say} modelsCenter={() => viewer.current?.modelsCenter() ?? [0, 0]} />}
          {geoS.menu && <GeoMenu value={geoS.geo} onChange={geoS.setGeoTurn} onLog={say} selPoint={selInfo ? { x: selInfo.pointScene[0], y: selInfo.pointScene[1] } : null}
              models={models.filter((m) => m.status !== "Falhou").map((m) => { const o = placementOrigin(m.placement); return { id: m.id, name: m.name, bytes: async () => new Uint8Array(await m.ifc.arrayBuffer()), origin: { x: o.x, y: o.y } }; })}
              mapTransp={geoS.mapTransp} onMapTransp={geoS.setMapTransp} margin={geoS.margin} onMargin={geoS.setMargin} quality={geoS.quality} onQuality={geoS.setQuality}
              transp={geoS.transp} onTransp={geoS.setTransp} onRecenter={() => geoS.recenter()} onFit={geoS.startFit} writeProps={geoS.writeProps} onWriteProps={geoS.setWriteProps}
              onClose={() => geoS.setMenu(false)} onKey={geoS.keyChanged} cesium={{ ...geoS, refit: geoS.refit3d }} />}
        </div>}
        <ZenButton />
        <ToolBar slot={setSlot} onTool={() => tuck(false)} leave={() => swap(null)}
          use={use === "corte" && section ? { tab: "ver", name: "Caixa de corte", icon: "corte", stop: () => { setSection(null); setUse(null); }, stopName: "Remover corte", node: <>
              <button onClick={fitSection}>Ajustar aos modelos</button>
              <button disabled={!selStorey} title={selStorey ? `Pavimento: ${selStorey}` : "Selecione um elemento"} onClick={() => void cutStorey()}>Cortar no pavimento</button>
              <button aria-pressed={section.show} className={section.show ? "on" : ""} onClick={() => setSection((s) => (s ? { ...s, show: !s.show } : s))}>Mostrar caixa</button></> }
            : use === "mover" && moveOn ? { tab: "montar", name: "Mover modelo", icon: "mover", stop: () => swap(null) }
            : use === "medir" && measureOn ? { tab: "conferir", name: "Medir", icon: "medir", stop: () => swap(null) }
            : use === "desenhar" && drawOn ? { tab: "conferir", name: "Desenhar", icon: "desenhar", stop: () => swap(null) } : null}
          tabs={[
            { id: "ver", name: "Visualização", icon: "olho", live: !!section || (views.open && !drawOn), node: <>
              {exp.resultReady && <button data-keep="" className={exp.view === "result" ? "on" : ""} aria-pressed={exp.view === "result"} title={exp.view === "result" ? "Voltar a ver os modelos" : "Ver o arquivo já unido"} onClick={() => exp.setView(exp.view === "result" ? "models" : "result")}><ToolIcon name="resultado" />Resultado</button>}
              <button onClick={() => viewer.current?.fit()}><ToolIcon name="enquadrar" />Enquadrar</button>
              <button data-keep="" className={tint ? "on" : ""} aria-pressed={tint} title="Cada modelo com uma cor; desligada, as cores do próprio arquivo" onClick={() => void applyTint(!tint)}><ToolIcon name="cor" />Cor por modelo</button>
              <button className={section ? "on" : ""} aria-pressed={!!section} onClick={() => { if (!section) toggleSection(); swap("corte"); }}><ToolIcon name="corte" />Caixa de corte</button>
              {views.list.length > 0 && <button className={views.open && !drawOn ? "on" : ""} aria-pressed={views.open && !drawOn} title="Vistas salvas: ir direto a cada uma" onClick={() => { const on = !views.open || drawOn; swap(null); views.setOpen(on); }}><ToolIcon name="vistas" />Vistas ({views.list.length})</button>}
              <button data-keep="" className={floor.show ? "on" : ""} aria-pressed={floor.show} title="Mostrar ou esconder o chão" onClick={() => setFloor((f) => ({ ...f, show: !f.show }))}><ToolIcon name="chao" />Chão</button>
              <button data-keep="" className={grid ? "on" : ""} aria-pressed={grid} title="Mostrar ou esconder o grid" onClick={() => setGrid(!grid)}><ToolIcon name="grid" />Grid</button></> },
            { id: "montar", name: "Montar", icon: "mover", live: moveOn || geoS.menu || groundOpen, node: <>
              <button data-keep="" onClick={() => { setTab("models"); tuck(true); exp.setView("models"); }}><ToolIcon name="modelos" />Modelos</button>
              <button className={moveOn ? "on" : ""} aria-pressed={moveOn} disabled={!models.length} onClick={() => { if (!moveOn && !models.some((m) => m.id === sel)) setTimeout(() => { setTab("models"); tuck(true); }); /* the model to move is chosen there */ swap("mover"); }} title="Arraste um modelo no 3D para reposicioná-lo"><ToolIcon name="mover" />Mover modelo</button>
              <button className={geoS.menu || geoS.geo?.show ? "on" : ""} aria-pressed={geoS.menu} title="Localização da obra" onClick={() => { swap(null); geoS.setMenu(!geoS.menu); setGroundOpen(false); setLookOpen(false); }}><ToolIcon name="mapa" />Mapa</button>
              <button className={groundOpen ? "on" : ""} aria-pressed={groundOpen} title="Nível e acabamento do chão" onClick={() => { swap(null); setGroundOpen(!groundOpen); geoS.setMenu(false); setLookOpen(false); }}><ToolIcon name="terreno" />Terreno</button></> },
            { id: "conferir", name: "Conferir", icon: "medir", live: measureOn || drawOn, node: <>
              <button className={measureOn ? "on" : ""} aria-pressed={measureOn} disabled={!models.length} onClick={() => swap("medir")}><ToolIcon name="medir" />Medir</button>
              <ClashTool onOpen={() => swap(null)} viewer={() => viewer.current} models={models} tint={tint} say={say} onSave={(l) => setSketches((x) => [...x, ...l])} />
              <button className={drawOn ? "on" : ""} aria-pressed={drawOn} onClick={() => swap("desenhar")}><ToolIcon name="desenhar" />Desenhar</button></> },
            { id: "apresentar", name: "Apresentar", icon: "tour", node: <>
              <TourButton inside={share.info?.tour ? tour.openMine : undefined} models={models} site={geoS.tourSite} project={project.title} projectId={project.id} sketches={sketches} say={say} />
              <ShotsTool onOpen={() => swap(null)} viewer={viewer} models={models} section={section} site={geoS.tourSite} title={project.title} project={project.id} url={share.info?.tourUrl} gate={photos} offered={!!share.info?.tour && photos.offered()} paused={!!tour.run || share.direct} say={say} />
              {share.info && !share.code && <button disabled={!models.length} title="Criar um link para mostrar os modelos" onClick={() => setShareOpen(true)}><ToolIcon name="compartilhar" />Compartilhar</button>}</> },
          ]} />
        <Textures viewer={() => viewer.current} models={models} project={project.id} onShare={share.info ? setTexShare : undefined} />

        {measureOn && <MeasurePanel slot={use === "medir" ? slot : null} viewer={() => viewer.current} setPick={(f) => { geoPick.current = f; }} onClose={() => setMeasureOn(false)} onSave={(l) => { setSketches((x) => [...x, ...l.map((k) => ownSketch({ ...k, model: undefined }, k.model ?? null))]); say(`📏 ${l.length} medida(s) salva(s) como comentário.`); }} />}
        {!share.live && <LogBox log={log} open={logOpen} setOpen={setLogOpen} />}
        <ViewNotices models={models} onUnit={(m, fix) => { if (fix) void fixUnit(m); else { patch(m.id, { unit: undefined, unitSet: "kept" }); say(`${m.name}: unidade mantida como está no arquivo.`); } }} onSaveIfc={(m) => downloadBlob(m.ifc, m.name.replace(/\.ifc$/i, "") + "_unidade-corrigida.ifc")} onGenerate={(m) => void generate3d(m)} onChoose={(m) => { setSel(m.id); setTab("elements"); tuck(true); }} />
        {comeBack}
        {help && <HelpOverlay onClose={() => setHelp(false)} />}
      </main>
      {sendLink && share.info && <SendLinkDialog info={share.info} file={sendLink} onCreate={(step) => share.createFileLink(sendLink.bytes, sendLink.name, step)} onClose={() => setSendLink(null)} />}
      {shareOpen && share.info && <ShareDialog live={share.live?.dono ? share.live : null} onRoom={async (code) => { const l = await share.start(code, share.code ? undefined : project.id); return { codigo: l.pin, vale: l.expira }; }} onOther={(code) => startHere(server.team, code)} info={share.info} count={models.filter((m) => m.frag).length} left={models.filter((m) => m.status === WAIT3D).length} busy={busy || models.some((m) => m.status !== "" && m.status !== WAIT3D && m.status !== "Falhou")} onClose={() => setShareOpen(false)}
        noIfc={models.some((m) => m.lean)} onCreate={(step, ifc) => share.create(step, ifc)} onDelete={share.remove} />}
      {projOpen && (
        <ProjectsDialog onSaveCopy={share.code ? () => saveCopy(project.title) : undefined} current={project.id} busy={busy} onClose={() => setProjOpen(false)}
          onOpen={(id) => void openProject(id)} onNew={() => void newProject()}
          onRenamed={(id, title) => {
            if (id === project.id) setProject((p) => ({ ...p, title }));
            try { const last = JSON.parse(localStorage.getItem("ifm-last") || "null"); if (last?.id === id) localStorage.setItem("ifm-last", JSON.stringify({ ...last, title })); } catch { /* ignore */ }
            setResume((r) => (r?.id === id ? { ...r, title } : r));
          }}
          onDeleted={(id) => {
            try { const last = JSON.parse(localStorage.getItem("ifm-last") || "null"); if (last?.id === id) localStorage.removeItem("ifm-last"); } catch { /* ignore */ }
            setResume((r) => (r?.id === id ? null : r));
          }} />
      )}
    </div>
  );
}
