// Revision comparison, translated from IFC Merger Online's MergerApp: new-revision prompt, comparison of two models
// by GUID (then type/name/position), view rules, before/after card, verdicts, Excel and BCF export, and the three
// endings (replace, keep both, discard the new one). View only: the merge is never touched.
import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { Viewer } from "./viewer";
import type { Placement } from "./lib/ifc-merge";
import { excludedIds, typeLabel, type ElementMeta } from "./lib/ifc-categories";
import { diffModels, type DiffInfo, type DiffRow } from "./lib/model-diff";
import { downloadDiffXlsx } from "./lib/model-diff-client";
import { beforeAfter, compareView, rowKey, COLORS, type CompareShow, type FocusView } from "./lib/diff-view";
import { compensateShift, findPreviousRevision } from "./lib/revision";
import { reviewKey, reviewTopicFields, samePair, setVerdict, VERDICT_COLOR, VERDICT_LABEL, type ReviewEntry, type Verdict } from "./lib/review";
import { buildBcf, dataUrlBytes, sketchCamera, type BcfTopic } from "./lib/bcf";
import { sketchFrom, type P3, type Sketch } from "./lib/sketch";
import { cm } from "./lib/units";
import { downloadBlob } from "./lib/download";
import type { MetaJob, MetaReply } from "./workers/meta.worker";
import type { Model } from "./model";

interface CompareState { origin: "upload" | "manual"; oldId: string; newId: string; prevVis: Record<string, boolean>; info?: { old: DiffInfo[]; neu: DiffInfo[] }; error?: string; busy?: string; equal: "ghost" | "hide"; ignored: string[]; show: CompareShow; focus?: string; focusView: FocusView; shifted?: boolean; measured?: boolean }
interface Args {
  viewer: MutableRefObject<Viewer | null>; models: Model[]; modelsRef: MutableRefObject<Model[]>; setModels: Dispatch<SetStateAction<Model[]>>;
  patch: (id: string, p: Partial<Model>) => void; setPlacement: (m: Model, p: Placement) => void; say: (t: string, k?: "ok" | "warn" | "err") => void;
  removeModel: (id: string) => Promise<void>; setSketches: Dispatch<SetStateAction<Sketch[]>>; tint: boolean; wasm: string; projectTitle: string;
  select: (modelId: string, localId: number) => void;
}

/** GUID, tag and properties of each element, read from the IFC in a worker. */
function readInfo(m: Model, wasm: string): Promise<DiffInfo[]> {
  if (m.lean) return Promise.reject(new Error(`${m.name} veio de um link, que traz só o 3D. Para comparar, adicione o arquivo IFC original.`));
  return new Promise((ok, fail) => {
    const w = new Worker(new URL("./workers/meta.worker.ts", import.meta.url), { type: "module" });
    w.onmessage = (e: MessageEvent<MetaReply>) => { w.terminate(); const r = e.data; if (r.kind === "diff") ok(r.info); else fail(new Error(r.kind === "error" ? r.message : "resposta inesperada")); };
    w.onerror = (e) => { w.terminate(); fail(new Error(e.message)); };
    void m.ifc.arrayBuffer().then((buf) => w.postMessage({ id: m.id, bytes: new Uint8Array(buf), wasmPath: wasm, mode: "diff" } satisfies MetaJob, [buf]));
  });
}

export function useCompare(a: Args) {
  const { viewer, models, modelsRef, setModels, patch, setPlacement, say } = a;
  const [compare, setCompare] = useState<CompareState | null>(null);
  const [revAsk, setRevAsk] = useState<{ oldId: string; newId: string } | null>(null);
  const [cmpAsk, setCmpAsk] = useState(false);
  const [showPanel, setShowPanel] = useState(true);
  const [reviews, setReviews] = useState<ReviewEntry[]>([]);
  const [autoNext, setAutoNext] = useState(true);
  const [colorByVerdict, setColorByVerdict] = useState(false);
  const metaOf = (id: string) => models.find((m) => m.id === id)?.meta;
  const diff = useMemo(() => {
    if (!compare?.info || !compare.measured) return null;
    const mo = metaOf(compare.oldId), mn = metaOf(compare.newId);
    return mo && mn ? diffModels(mo, compare.info.old, mn, compare.info.neu, new Set(compare.ignored)) : null;
  }, [compare, models]); // eslint-disable-line react-hooks/exhaustive-deps
  const infoById = useMemo(() => (compare?.info ? { old: new Map(compare.info.old.map((d) => [d.id, d])), neu: new Map(compare.info.neu.map((d) => [d.id, d])) } : null), [compare?.info]);
  const nameOf = (id: string) => models.find((m) => m.id === id)?.name ?? "";
  const cmpNames = compare ? { o: nameOf(compare.oldId), n: nameOf(compare.newId) } : null;
  const guidOfRow = (r: DiffRow) => (r.newId !== undefined ? infoById?.neu.get(r.newId)?.guid : undefined) || (r.oldId !== undefined ? infoById?.old.get(r.oldId)?.guid : undefined);
  const cmpReviews = useMemo(() => new Map(cmpNames ? reviews.filter((e) => samePair(e, cmpNames.o, cmpNames.n)).map((e) => [e.key, e]) : []), [reviews, cmpNames?.o, cmpNames?.n]); // eslint-disable-line react-hooks/exhaustive-deps
  const reviewOf = (r: DiffRow) => cmpReviews.get(reviewKey(r, guidOfRow(r)));
  const entryFor = (r: DiffRow) => ({ key: reviewKey(r, guidOfRow(r)), oldName: cmpNames?.o ?? "", newName: cmpNames?.n ?? "", status: r.status as ReviewEntry["status"], type: r.type, name: r.name, storey: r.storey, ref: (r.newId ?? r.oldId)!, side: (r.newId !== undefined ? "new" : "old") as ReviewEntry["side"] });
  const giveVerdict = (r: DiffRow, v: Verdict | null, note?: string) => setReviews((l) => { const old = reviewOf(r); const n = note ?? old?.note; return setVerdict(l, { ...entryFor(r), verdict: v, ...(n ? { note: n } : {}) }); });
  const cmpRows = useMemo(() => (diff ? diff.rows.filter((r) => r.status !== "same") : []), [diff]);
  const cmpFocus = compare?.focus ? cmpRows.find((r) => rowKey(r) === compare.focus) : undefined;
  const cmpView = useMemo(() => {
    if (!compare || !diff) return null;
    const v = compareView(diff.rows, compare.oldId, compare.newId, compare.show, compare.equal, cmpFocus ? { row: cmpFocus, view: compare.focusView } : undefined);
    if (colorByVerdict && cmpReviews.size) for (const r of diff.rows) {
      if (r.status === "same" || (cmpFocus && r === cmpFocus)) continue;
      const e = reviewOf(r);
      if (!e) continue;
      if (r.oldId !== undefined && v.col[compare.oldId]?.has(r.oldId)) v.col[compare.oldId]!.set(r.oldId, VERDICT_COLOR[e.verdict]);
      if (r.newId !== undefined && v.col[compare.newId]?.has(r.newId)) v.col[compare.newId]!.set(r.newId, VERDICT_COLOR[e.verdict]);
    }
    return v;
  }, [compare, diff, cmpFocus, colorByVerdict, cmpReviews]); // eslint-disable-line react-hooks/exhaustive-deps

  // The view of the two models follows the comparison: hidden, see-through and coloured elements on top of the user's.
  const viewKey = useRef("");
  useEffect(() => {
    const v = viewer.current;
    if (!v || !compare || !cmpView) return;
    const t = window.setTimeout(() => {
      for (const id of [compare.oldId, compare.newId]) {
        const m = modelsRef.current.find((x) => x.id === id);
        if (!m?.meta) continue;
        const own = excludedIds(m.meta, m.filters ?? { types: [], storeys: [], families: [] });
        void v.setHidden(id, [...new Set([...own, ...(cmpView.hide[id] ?? [])])]);
        void v.setGhost(id, [...new Set([...m.ghost, ...(cmpView.gh[id] ?? [])])]);
        void v.setColors(id, cmpView.col[id] ?? null);
      }
      viewKey.current = "on";
    }, cmpFocus ? 0 : 60);
    return () => window.clearTimeout(t);
  }, [cmpView]); // eslint-disable-line react-hooks/exhaustive-deps
  /** The user's own hidden, see-through and colours come back when the comparison ends. */
  const restoreView = useCallback(async (ids: string[]) => {
    const v = viewer.current; if (!v) return;
    for (const id of ids) {
      const m = modelsRef.current.find((x) => x.id === id);
      if (!m?.meta) continue;
      await v.setHidden(id, [...excludedIds(m.meta, m.filters ?? { types: [], storeys: [], families: [] })]);
      await v.setGhost(id, m.ghost);
      await v.setColors(id, null);
      if (a.tint) await v.tint(id, m.color);
    }
  }, [a.tint, modelsRef, viewer]);

  // Arrow and outlines between the old and new place of the focused element (view only, never stored).
  const [diffMarks, setDiffMarks] = useState<Sketch[]>([]);
  useEffect(() => {
    const v = viewer.current;
    if (!compare || !cmpFocus || !v) { setDiffMarks([]); return; }
    let live = true;
    void (async () => {
      const out: Sketch[] = [];
      const o1 = cmpFocus.oldId !== undefined ? await v.outline(compare.oldId, cmpFocus.oldId) : null;
      const o2 = cmpFocus.newId !== undefined ? await v.outline(compare.newId, cmpFocus.newId) : null;
      if (o1) { const k = sketchFrom("rect", [o1.a, o1.b], COLORS.removed, undefined, o1.basis); if (k) out.push(k); }
      if (o2) { const k = sketchFrom("rect", [o2.a, o2.b], COLORS.changed, undefined, o2.basis); if (k) out.push(k); }
      if (o1 && o2 && (cmpFocus.move ?? 0) > 0.001) {
        const mid = (o: { a: P3; b: P3 }) => [0, 1, 2].map((i) => (o.a[i]! + o.b[i]!) / 2) as P3;
        const k = sketchFrom("arrow", [mid(o1), mid(o2)], "#ffffff", undefined, o2.basis);
        if (k) out.push(k, { id: `${k.id}-t`, kind: "text", points: [mid(o2)], color: "#ffffff", text: `${cm(cmpFocus.move ?? 0)} cm` });
      }
      if (live) setDiffMarks(out);
    })();
    return () => { live = false; };
  }, [compare?.oldId, compare?.newId, cmpFocus]); // eslint-disable-line react-hooks/exhaustive-deps
  const setFocusView = useCallback((v: FocusView) => setCompare((c) => (c ? { ...c, focusView: v } : c)), []);
  const focusDiff = (r: DiffRow) => { setCompare((c) => (c ? { ...c, focus: rowKey(r), focusView: c.focusView === "overlay" && r.oldId !== undefined && r.newId !== undefined ? "overlay" : r.newId !== undefined ? "new" : "old" } : c)); };
  const goToDiff = async (r: DiffRow) => {
    if (!compare) return;
    const mid = r.newId !== undefined ? compare.newId : compare.oldId, eid = r.newId ?? r.oldId;
    const v = viewer.current;
    if (eid === undefined || !v) return;
    const o = await v.outline(mid, eid);
    if (o) {
      const c = [0, 1, 2].map((i) => (o.a[i]! + o.b[i]!) / 2) as P3;
      const size = Math.max(2, Math.hypot(o.a[0] - o.b[0], o.a[1] - o.b[1], o.a[2] - o.b[2])) * 2.5;
      v.lookAt(c, size);
    }
    focusDiff(r);
  };
  const stepDiff = (d: 1 | -1) => {
    if (!cmpRows.length) return;
    const k = cmpFocus ? cmpRows.indexOf(cmpFocus) : -1;
    const r = cmpRows[(k + d + cmpRows.length) % cmpRows.length];
    if (r) void goToDiff(r);
  };
  /** In a comparison, clicking a changed/new/removed element opens its before/after card. */
  const onPickElement = (modelId: string, localId: number) => {
    if (!compare || !diff) return false;
    const r = cmpRows.find((x) => (modelId === compare.newId && x.newId === localId) || (modelId === compare.oldId && x.oldId === localId));
    if (r) focusDiff(r);
    return !!r;
  };

  const startCompare = async (oldId: string, newId: string, origin: "upload" | "manual" = "upload") => {
    const o = modelsRef.current.find((i) => i.id === oldId), n = modelsRef.current.find((i) => i.id === newId);
    setRevAsk(null);
    if (!o || !n) return;
    const prevVis = Object.fromEntries(modelsRef.current.map((i) => [i.id, i.visible]));
    for (const m of modelsRef.current) if (m.id !== oldId && m.id !== newId && m.visible) { patch(m.id, { visible: false }); viewer.current?.setVisible(m.id, false); }
    patch(oldId, { visible: true }); viewer.current?.setVisible(oldId, true);
    patch(newId, { visible: true }); viewer.current?.setVisible(newId, true);
    setPlacement(n, { ...o.placement });
    setCompare({ origin, oldId, newId, prevVis, equal: "ghost", ignored: [], show: "new", focusView: "new", busy: "Lendo GUIDs e propriedades…" });
    setShowPanel(true);
    viewer.current?.fit();
    say(`🔍 Comparando ${o.name} com ${n.name}: a nova revisão recebeu o mesmo encaixe; os outros modelos foram ocultados.`);
    try {
      const [ia, ib] = await Promise.all([readInfo(o, a.wasm), readInfo(n, a.wasm)]);
      setCompare((c) => (c && c.newId === newId ? { ...c, info: { old: ia, neu: ib }, busy: "Medindo os elementos…" } : c));
      // Sizes, volumes and centres of both revisions (the .frag has the geometry; measured once).
      for (const m of [o, n]) {
        const cur = modelsRef.current.find((x) => x.id === m.id);
        if (!cur?.meta || !cur.frag || cur.meta.some((x) => x.center)) continue;
        const ids = cur.meta.filter((x) => x.geom !== false).map((x) => x.id);
        const st = await viewer.current!.measure(m.id, ids);
        const meta: ElementMeta[] = (modelsRef.current.find((x) => x.id === m.id)?.meta ?? []).map((x) => { const s = st.get(x.id); return s ? { ...x, ...s } : x; });
        patch(m.id, { meta });
      }
      setCompare((c) => (c && c.newId === newId ? { ...c, measured: true, busy: undefined } : c));
    } catch (e) {
      setCompare((c) => (c && c.newId === newId ? { ...c, error: e instanceof Error ? e.message : String(e) } : c));
    }
  };
  const endCompare = async (how: "replace" | "keep" | "discard") => {
    const c = compare;
    if (!c) return;
    const o = modelsRef.current.find((i) => i.id === c.oldId), n = modelsRef.current.find((i) => i.id === c.newId);
    setCompare(null); setDiffMarks([]);
    for (const m of modelsRef.current) if (m.id in c.prevVis && m.id !== c.newId) { const v = c.prevVis[m.id] ?? true; patch(m.id, { visible: v }); viewer.current?.setVisible(m.id, v); }
    await restoreView([c.oldId, c.newId]);
    if (!o || !n) return;
    if (how === "discard") { await a.removeModel(n.id); say(`🗑️ Nova revisão descartada: ${n.name}`); return; }
    if (how === "keep") { say(`📚 As duas revisões ficaram abertas: ${o.name} e ${n.name}`); return; }
    // Replace: the new file takes the old one's place, filters, see-through elements and sketches (same placement).
    const guidOf = new Map((c.info?.old ?? []).map((d) => [d.id, d.guid]));
    const idOfGuid = new Map((c.info?.neu ?? []).map((d) => [d.guid, d.id]));
    const mapIds = (ids: number[]) => ids.map((id) => idOfGuid.get(guidOf.get(id) ?? "")).filter((x): x is number => x !== undefined);
    const f = o.filters;
    const nf = f ? { ...f, ...(f.ids ? { ids: mapIds(f.ids) } : {}) } : n.filters;
    const ng = o.ghost.length ? mapIds(o.ghost) : n.ghost;
    const sh = c.shifted ? diff?.shift ?? null : null;
    a.setSketches((l) => l.map((x) => (x.model === o.id ? { ...x, model: n.id, ...(sh ? { points: x.points.map((q) => [q[0] + sh[0], q[1] + sh[2], q[2] - sh[1]] as P3) } : {}) } : x.view?.modelos?.[o.id] ? { ...x, view: { ...x.view, modelos: Object.fromEntries(Object.entries(x.view.modelos).map(([k, v]) => (k === o.id ? [n.id, { ...v, ...(v.filters?.ids ? { filters: { ...v.filters, ids: mapIds(v.filters.ids) } } : {}), ...(v.ghost ? { ghost: mapIds(v.ghost) } : {}) }] : [k, v]))) } } : x)));
    const vis = c.prevVis[o.id] ?? true;
    setModels((s) => { const k = s.findIndex((i) => i.id === o.id), nn = s.find((i) => i.id === n.id); if (k < 0 || !nn) return s; const rest = s.filter((i) => i.id !== n.id); rest.splice(k, 0, { ...nn, visible: vis, filters: nf, ghost: ng }); return rest; });
    viewer.current?.setVisible(n.id, vis);
    const meta = n.meta;
    if (meta && nf) await viewer.current?.setHidden(n.id, [...excludedIds(meta, nf)]);
    await viewer.current?.setGhost(n.id, ng);
    await a.removeModel(o.id);
    say(`✅ ${o.name} substituído por ${n.name} (filtros, transparências, rascunhos e encaixe mantidos).`, "ok");
  };
  useEffect(() => { if (compare && !models.some((i) => i.id === compare.newId)) setCompare(null); }, [models, compare]);
  // The new revision's coordinates moved as a whole: compensate its placement once so it lands on the old one.
  useEffect(() => {
    const sh = diff?.shift;
    if (!compare || compare.shifted || !sh) return;
    const o = modelsRef.current.find((i) => i.id === compare.oldId), n = modelsRef.current.find((i) => i.id === compare.newId);
    if (!o || !n) return;
    setCompare((c) => (c ? { ...c, shifted: true } : c));
    setPlacement(n, { ...n.placement, ...compensateShift({ dx: o.placement.dx, dy: o.placement.dy, dz: o.placement.dz ?? 0, cx: o.placement.cx ?? 0, cy: o.placement.cy ?? 0 }, sh) });
    say(`📐 A nova revisão está com a origem deslocada em X ${sh[0].toFixed(3)} · Y ${sh[1].toFixed(3)} · Z ${sh[2].toFixed(3)} m. O encaixe foi ajustado para ela ficar sobre a anterior, e esse deslocamento não conta como mudança de posição.`);
  }, [diff, compare]); // eslint-disable-line react-hooks/exhaustive-deps

  /** A new file whose name differs from an open one only by the last two digits: ask "Nova revisão?". */
  const checkRevision = (added: Model[], before: Model[]) => {
    if (compare) return;
    for (const m of added) { const prev = findPreviousRevision(before, m.name); if (prev) { setRevAsk({ oldId: prev.id, newId: m.id }); say(`🔁 ${m.name} parece uma nova revisão de ${prev.name}.`); return; } }
  };

  // Verdicts as BCF topics (a rectangle around the element, its camera and a picture).
  const reviewModel = (e: ReviewEntry) => modelsRef.current.find((i) => i.name === (e.side === "new" ? e.newName : e.oldName) && i.frag);
  const reviewSketch = async (e: ReviewEntry): Promise<Sketch> => {
    const m = reviewModel(e), o = m ? await viewer.current?.outline(m.id, e.ref) : null;
    const id = `rv-${e.oldName}-${e.newName}-${e.key}`;
    const k = o ? sketchFrom("rect", [o.a, o.b], VERDICT_COLOR[e.verdict], undefined, o.basis) : null;
    return k ? { ...k, id } : { id, kind: "text", points: [[0, 0, 0]], color: VERDICT_COLOR[e.verdict], text: "" };
  };
  const reviewTopics = async (list: ReviewEntry[], step?: (m: string) => void): Promise<BcfTopic[]> => {
    const out: BcfTopic[] = [];
    for (const [k, e] of list.entries()) {
      step?.(`Parecer ${k + 1}/${list.length}…`);
      const f = reviewTopicFields(e, typeLabel), sk = { ...(await reviewSketch(e)), comment: f.comment };
      const cam = sketchCamera(sk), png = sk.kind === "rect" ? await viewer.current?.snapshot({ position: cam.position, target: cam.target }) : undefined;
      out.push({ sketch: sk, status: f.status, type: f.type, labels: f.labels, title: f.title, ...(e.key.length === 22 ? { guid: e.key } : {}), ...(png ? { snapshot: dataUrlBytes(png) } : {}) });
      await new Promise((res) => setTimeout(res, 0));
    }
    return out;
  };
  const goReview = async (e: ReviewEntry) => {
    const m = reviewModel(e), v = viewer.current;
    if (!m || !v) return;
    const sk = await reviewSketch(e);
    if (sk.kind === "rect") { const c = sketchCamera(sk); v.lookFrom(c.position, c.target); }
    a.select(m.id, e.ref);
  };
  const exportReviewBcf = async () => {
    if (!cmpNames) return;
    const list = reviews.filter((e) => samePair(e, cmpNames.o, cmpNames.n));
    const base = `pareceres_${cmpNames.n.replace(/\.ifc$/i, "")}`;
    const bytes = buildBcf(await reviewTopics(list), cmpNames.n, a.projectTitle || base);
    downloadBlob(new Blob([bytes as BlobPart], { type: "application/octet-stream" }), `${base}.bcf`);
    say(`🗂️ ${base}.bcf com ${list.length} parecer(es).`);
  };
  const exportExcel = () => { if (diff && cmpNames) void downloadDiffXlsx(diff, cmpNames.o, cmpNames.n, compare?.ignored ?? [], (r) => { const e = reviewOf(r); return e ? { verdict: VERDICT_LABEL[e.verdict], note: e.note, date: e.date } : undefined; }); };
  const approveRest = () => setReviews((l) => { let n = l; for (const r of cmpRows) if (!reviewOf(r)) n = setVerdict(n, { ...entryFor(r), verdict: "approved" }); return n; });
  const table = (all: boolean) => (cmpFocus && infoById && compare ? beforeAfter(cmpFocus, cmpFocus.oldId !== undefined ? infoById.old.get(cmpFocus.oldId) : undefined, cmpFocus.newId !== undefined ? infoById.neu.get(cmpFocus.newId) : undefined, compare.ignored, all) : []);

  return {
    compare, setCompare, revAsk, setRevAsk, cmpAsk, setCmpAsk, showPanel, setShowPanel, reviews, setReviews, autoNext, setAutoNext, colorByVerdict, setColorByVerdict,
    diff, cmpRows, cmpFocus, diffMarks, reviewOf, giveVerdict, setFocusView, goToDiff, stepDiff, onPickElement, startCompare, endCompare, checkRevision,
    goReview, reviewModel, exportReviewBcf, exportExcel, approveRest, table, reviewTopics,
  };
}
