// Placement tools translated from IFC Merger Online (Estimar encaixe, encaixe automático, Encaixar por elementos,
// Subir/Descer 1 pavimento, rotation axis) plus the drag-to-move with live snapping of the Fragments version.
import { useEffect, useRef, useState, type MutableRefObject } from "react";
import type { Viewer } from "./viewer";
import type { Placement } from "./lib/ifc-merge";
import { applyPlacement, type Footprint } from "./lib/alignment";
import type { PlanSeg } from "./lib/plan-match";
import { parseStoreys, type Storey } from "./lib/z-match";
import { hypotheses, type FullPlacement, type Hypothesis } from "./lib/placement-hypotheses";
import { EMPTY_FILTERS, excludedIds } from "./lib/ifc-categories";
import type { FitJob, FitReply } from "./workers/fit.worker";
import { fmtN, type Model } from "./model";

interface Args {
  viewer: MutableRefObject<Viewer | null>; models: Model[]; modelsRef: MutableRefObject<Model[]>;
  say: (text: string, kind?: "ok" | "warn" | "err") => void; setPlacement: (m: Model, p: Placement) => void; patch: (id: string, p: Partial<Model>) => void;
}

export function usePlacementTools({ viewer, models, modelsRef, say, setPlacement, patch }: Args) {
  // Placement estimates (IFC Merger Online): plan data per model, storeys, used placements, references, storey step.
  const planCache = useRef(new Map<string, Promise<{ cols: Footprint[]; segs: PlanSeg[] }>>());
  const storeyCache = useRef(new Map<string, Promise<Storey[]>>());
  const placeHistory = useRef<Hypothesis[]>([]);
  const [refs, setRefs] = useState<Record<string, Footprint>>({});
  const [zStep, setZStep] = useState<Record<string, number>>({});
  const dragStart = useRef<Placement | null>(null);
  const moveUndo = useRef<{ id: string; placement: Placement }[]>([]); // Ctrl+Z: last moves first
  const fullOf = (m: Model): FullPlacement => ({ dx: m.placement.dx, dy: m.placement.dy, dz: m.placement.dz ?? 0, angle: m.placement.angle, cx: m.placement.cx ?? 0, cy: m.placement.cy ?? 0 });
  const hasPlacement = (m: Model) => { const p = fullOf(m); return !!(p.dx || p.dy || p.dz || p.angle || p.cx || p.cy); };
  const pctS = (n: number) => `${Math.round(n * 100)}%`;
  /** Columns and beam/wall axes of a model's visible elements (what is switched off does not count). */
  const planOf = async (m: Model) => {
    let p = planCache.current.get(m.id);
    if (!p) {
      const meta = m.meta ?? [];
      const cols = meta.filter((x) => x.type === "IFCCOLUMN").map((x) => x.id);
      const segs = meta.filter((x) => x.type === "IFCBEAM" || x.type === "IFCWALL" || x.type === "IFCWALLSTANDARDCASE").map((x) => ({ id: x.id, kind: x.type === "IFCBEAM" ? "beam" as const : "wall" as const }));
      p = viewer.current!.planData(m.id, cols, segs);
      planCache.current.set(m.id, p);
    }
    const r = await p, out = new Set(excludedIds(m.meta ?? [], m.filters ?? EMPTY_FILTERS));
    return { cols: r.cols.filter((c) => c.id === undefined || !out.has(c.id)), segs: r.segs.filter((c) => c.id === undefined || !out.has(c.id)) };
  };
  const storeysOf = (m: Model) => { let p = storeyCache.current.get(m.id); if (!p) { p = m.ifc.arrayBuffer().then((b) => parseStoreys(new Uint8Array(b))); storeyCache.current.set(m.id, p); } return p; };
  /**
   * Tries the original position and every placement already used (other models now, earlier moves in this session),
   * plus a fresh estimate against the base in its own file coordinates composed with the base's placement.
   */
  const runFit = (job: FitJob) => new Promise<FitReply>((ok, fail) => {
    const w = new Worker(new URL("./workers/fit.worker.ts", import.meta.url), { type: "module" });
    const t0 = performance.now();
    w.onmessage = (e: MessageEvent<FitReply>) => { w.terminate(); if (location.search.includes("debug")) console.log(`T:fit ${Math.round(performance.now() - t0)} ms`); ok(e.data); };
    w.onerror = (e) => { w.terminate(); console.log(`T:fit error ${e.message}`); fail(new Error(e.message || "falha no cálculo do encaixe")); };
    if (location.search.includes("debug")) console.log(`T:fit job ${job.mc.length}/${job.ms.length} × ${job.bc.length}/${job.bs.length}`);
    w.postMessage(job);
  });
  const fitJob = async (m: Model, base: Model, kind: FitJob["kind"], withEstimate: boolean): Promise<FitJob | null> => {
    const [{ cols: mc, segs: ms }, { cols: bc, segs: bs }] = await Promise.all([planOf(m), planOf(base)]);
    if (kind === "best" && (!mc.length || !bc.length) && (ms.length < 3 || bs.length < 3)) return null;
    const current: Hypothesis[] = modelsRef.current.filter((x) => x.id !== m.id).map((x) => ({ label: `encaixe de ${x.name}`, p: fullOf(x) }));
    return { kind, withEstimate, mc, ms, bc, bs, pb: fullOf(base), curDz: (m.placement.dz ?? 0) - (base.placement.dz ?? 0), current, history: placeHistory.current, mStoreys: await storeysOf(m), bStoreys: await storeysOf(base) };
  };
  /**
   * Tries the original position and every placement already used (other models now, earlier moves in this session),
   * plus a fresh estimate against the base in its own file coordinates composed with the base's placement.
   */
  const bestFit = async (m: Model, withEstimate: boolean) => {
    const base = modelsRef.current[0];
    if (!base || base.id === m.id || !base.frag || !m.frag) return null;
    const job = await fitJob(m, base, "best", withEstimate);
    if (!job) return null;
    const r = await runFit(job);
    if (r.est?.z?.storeyStep) setZStep((x) => ({ ...x, [m.id]: r.est!.z!.storeyStep! }));
    if (r.est) {
      const z = r.est.z;
      r.est.label += z ? ` · DZ por ${z.source === "storeys" ? `${z.storeys} pavimentos com o mesmo nome e ` : ""}${z.agree}/${z.total} elementos${z.alt !== undefined ? ` (outra opção: ${fmtN(z.alt + (base.placement.dz ?? 0))} m)` : ""}` : " · DZ mantido (sem elementos coincidentes)";
    }
    return r;
  };
  const applyFull = (m: Model, p: FullPlacement) => {
    const r = (v: number) => Math.round(v * 1000) / 1000;
    setPlacement(m, { dx: r(p.dx), dy: r(p.dy), dz: r(p.dz), angle: Math.round(p.angle * 1000) / 1000, cx: r(p.cx), cy: r(p.cy) });
  };
  const copyHint = (m: Model) => {
    const src = modelsRef.current.find((x) => x.id !== m.id && hasPlacement(x));
    if (src) say(`💡 Nenhum encaixe confiável. Modelos da mesma origem podem usar o encaixe de ${src.name} — use Copiar encaixe de…`);
  };
  const [estimating, setEstimating] = useState<string | null>(null);
  const estimate = async (m: Model) => {
    setEstimating(m.id);
    try {
      const r = await bestFit(m, true);
      if (!r) { say(`⚠️ Estimativa: nenhum encaixe encontrado para ${m.name}. É preciso ter pilares, vigas ou paredes carregados nos dois modelos.`, "warn"); return; }
      say(`🔎 Hipóteses para ${m.name}: ${r.ranked.slice(0, 4).map((h) => `${h.label} ${pctS(h.score)}`).join(" · ")}${r.est ? ` · ${r.est.label.split(" · ")[0]} ${pctS(r.est.score)}` : ""}`);
      const top = r.ranked[0];
      const win = r.est && (!top || r.est.score > top.score + 0.02) ? r.est : top;
      if (!win || win.score <= 0) { say(`⚠️ Estimativa: nenhum encaixe encontrado para ${m.name}.`, "warn"); copyHint(m); return; }
      applyFull(m, win.p);
      say(`🧲 ${m.name} · ${win.label}: DX ${fmtN(win.p.dx)}, DY ${fmtN(win.p.dy)}, DZ ${fmtN(win.p.dz)}, ${fmtN(win.p.angle)}°, centro (${fmtN(win.p.cx)}, ${fmtN(win.p.cy)}) · ${win.cols ? `${win.colsOk}/${win.cols} pilares` : ""}${win.cols && win.segLen ? " e " : ""}${win.segLen ? `${fmtN(win.segOk)} de ${fmtN(win.segLen)} m de vigas/paredes` : ""} coincidem (${pctS(win.score)})${win.score < 0.3 ? " — confiança baixa, confira" : ""}`, win.score < 0.3 ? "warn" : "ok");
    } finally { setEstimating(null); }
  };
  /** A model added after others moved: apply the best placement already in use (or keep the original). */
  const autoFit = async (m: Model) => {
    if (hasPlacement(m)) return;
    const r = await bestFit(m, false), top = r?.ranked[0];
    if (!r || !top) return;
    if (top.score >= 0.3 && top.label !== "posição original") { applyFull(m, top.p); say(`📐 ${m.name} recebeu o mesmo ${top.label} (${pctS(top.score)} coincide; na posição original ${pctS(r.ranked.find((h) => h.label === "posição original")?.score ?? 0)}).`); }
    else if (top.score < 0.3) say(`💡 ${m.name} não coincide com a base na posição original nem com os encaixes já usados; use Estimar encaixe.`);
  };
  /** Pair fit against the base in its own file coordinates, then composed with the base placement. */
  const fitByRefs = async (m: Model) => {
    const base = modelsRef.current[0];
    const mr = refs[m.id], br = base ? refs[base.id] : undefined;
    if (!base || !mr || !br) return;
    const job = await fitJob(m, base, "pair", false);
    const r = job ? await runFit({ ...job, mRef: mr, bRef: br }) : null;
    const a = r?.pair;
    if (!a) { say(`⚠️ Encaixe por elementos: nenhum encaixe encontrado para ${m.name}.`, "warn"); return; }
    applyFull(m, a.p);
    say(`🧲 Encaixe por elementos · ${m.name}: DX ${fmtN(a.p.dx)}, DY ${fmtN(a.p.dy)}, DZ ${fmtN(a.p.dz)}, ${fmtN(a.p.angle)}°, centro (${fmtN(a.p.cx)}, ${fmtN(a.p.cy)}) · ${a.matched}/${a.total} pilares coincidem (${pctS(a.confidence)})`, "ok");
  };
  // Every placement used in this session stays a hypothesis for later models.
  useEffect(() => {
    for (const m of models) {
      if (!hasPlacement(m)) continue;
      placeHistory.current = hypotheses([], [{ label: `deslocamento anterior de ${m.name}`, p: fullOf(m) }, ...placeHistory.current]).slice(1, 31);
    }
  }); // eslint-disable-line react-hooks/exhaustive-deps
  // Rotation axis: dashed line at the centre of each visible model with a centre or an angle.
  const axisKey = models.map((m) => `${m.id}:${m.frag ? 1 : 0}:${m.visible ? 1 : 0}:${m.color}:${JSON.stringify(m.placement)}`).join("|");
  useEffect(() => {
    for (const m of modelsRef.current) viewer.current?.setRotationAxis(m.id, !!m.frag && m.visible && !!(m.placement.cx || m.placement.cy || m.placement.angle), m.color);
  }, [axisKey]);

  // Dragging: the model follows at screen rate (viewer only; the fields update a few times a second) and is
  // pulled onto a likely fit: columns and beam/wall ends that land near those of the other models, or matching storeys.
  const dragCtx = useRef<{ id: string; pts: { x: number; y: number }[]; targets: { x: number; y: number }[]; grid: Map<string, { x: number; y: number }[]>; mStoreys: number[]; bStoreys: number[]; ready: boolean } | null>(null);
  const [snapNote, setSnapNote] = useState("");
  const lastUi = useRef(0);
  const snap = (p0: Placement, d: { dx: number; dy: number; dz: number }) => {
    const r2 = (v: number) => Math.round(v * 100) / 100;
    let p: Placement = { ...p0, dx: r2(p0.dx + d.dx), dy: r2(p0.dy + d.dy), dz: r2((p0.dz ?? 0) + d.dz) };
    const c = dragCtx.current;
    let note = "";
    if (c?.ready) {
      if (d.dz) {
        // Vertical: a storey of this model meets a storey of the others (within 30 cm).
        let best: number | null = null;
        for (const m of c.mStoreys) for (const b of c.bStoreys) { const dz = b - m; if (Math.abs(dz - (p.dz ?? 0)) < Math.max(0.3, 12 * (viewer.current?.metresPerPixel() ?? 0.025)) && (best === null || Math.abs(dz - (p.dz ?? 0)) < Math.abs(best - (p.dz ?? 0)))) best = dz; }
        if (best !== null) { p = { ...p, dz: Math.round(best * 1000) / 1000 }; note = "Pavimentos alinhados"; }
      } else if (c.pts.length && c.targets.length) {
        // Plan: every target near a moved point votes for the shift that would make them coincide (in 5 cm bins);
        // the true fit collects a vote from almost every point, chance matches stay scattered.
        const R = Math.max(0.3, 15 * (viewer.current?.metresPerPixel() ?? 0.04)), cells = Math.ceil(R);
        const bins = new Map<string, { ox: number; oy: number; n: number }>();
        for (const q of c.pts) {
          const w = applyPlacement(q, { dx: p.dx, dy: p.dy, angle: p.angle, cx: p.cx ?? 0, cy: p.cy ?? 0 });
          const gx = Math.floor(w.x), gy = Math.floor(w.y), seen = new Set<string>();
          for (let ix = gx - cells; ix <= gx + cells; ix++) for (let iy = gy - cells; iy <= gy + cells; iy++) for (const t of c.grid.get(`${ix},${iy}`) ?? []) {
            const ox = t.x - w.x, oy = t.y - w.y;
            if (Math.hypot(ox, oy) > R) continue;
            const k = `${Math.round(ox / 0.05)},${Math.round(oy / 0.05)}`;
            if (seen.has(k)) continue; seen.add(k); // one vote per point and bin
            const v = bins.get(k); if (v) v.n++; else bins.set(k, { ox, oy, n: 1 });
          }
        }
        const votes = [...bins.values()];
        votes.sort((a, b) => b.n - a.n);
        const top = votes[0];
        // Only a real fit grabs: at least 15% of the points (3 or more) must coincide, not a chance match in a dense grid.
        if (top && (c.pts.length < 4 ? top.n >= 1 : top.n >= Math.max(3, Math.ceil(c.pts.length * 0.15)))) { p = { ...p, dx: Math.round((p.dx + top.ox) * 1000) / 1000, dy: Math.round((p.dy + top.oy) * 1000) / 1000 }; note = `Encaixado: ${top.n} ponto(s) coincidem`; }
      }
    }
    return { p, note };
  };
  const onDrag = (id: string, d: { dx: number; dy: number; dz: number }, phase: "start" | "move" | "end") => {
    const m = modelsRef.current.find((x) => x.id === id); if (!m) return;
    if (phase === "start") {
      dragStart.current = { ...m.placement };
      const ctx = { id, pts: [] as { x: number; y: number }[], targets: [] as { x: number; y: number }[], grid: new Map<string, { x: number; y: number }[]>(), mStoreys: [] as number[], bStoreys: [] as number[], ready: false };
      dragCtx.current = ctx;
      void (async () => {
        const others = modelsRef.current.filter((x) => x.id !== id && x.frag && x.visible);
        const mine = await planOf(m);
        const pointsOf = (pl: { cols: Footprint[]; segs: PlanSeg[] }) => [...pl.cols.map((f) => ({ x: f.x, y: f.y })), ...pl.segs.flatMap((sg) => [{ x: sg.x1, y: sg.y1 }, { x: sg.x2, y: sg.y2 }])];
        ctx.pts = pointsOf(mine).slice(0, 600);
        for (const o of others) { const pl = await planOf(o), fp = fullOf(o); for (const q of pointsOf(pl)) ctx.targets.push(applyPlacement(q, fp)); }
        for (const t of ctx.targets) { const k = `${Math.floor(t.x)},${Math.floor(t.y)}`; const l = ctx.grid.get(k); if (l) l.push(t); else ctx.grid.set(k, [t]); }
        ctx.mStoreys = (await storeysOf(m)).map((x) => x.elev);
        for (const o of others) for (const st of await storeysOf(o)) ctx.bStoreys.push(st.elev + (o.placement.dz ?? 0));
        ctx.ready = true;
        if (location.search.includes("debug")) console.log(`T:snap ready ${ctx.pts.length} pts, ${ctx.targets.length} targets`);
      })().catch((e) => console.log(`T:snap error ${e}`));
      return;
    }
    const p0 = dragStart.current; if (!p0) return;
    const { p, note } = snap(p0, d);
    if (phase === "move") {
      viewer.current?.place(id, p, true);
      const t = performance.now();
      if (t - lastUi.current > 120) { lastUi.current = t; patch(id, { placement: p }); setSnapNote(note); }
      return;
    }
    dragStart.current = null; dragCtx.current = null; setSnapNote("");
    setPlacement(m, p);
    const moved = p.dx !== p0.dx || p.dy !== p0.dy || (p.dz ?? 0) !== (p0.dz ?? 0);
    if (moved) {
      moveUndo.current = [...moveUndo.current.slice(-49), { id, placement: p0 }];
      say(`${m.name} movido: DX ${fmtN(p.dx)} · DY ${fmtN(p.dy)} · DZ ${fmtN(p.dz ?? 0)} m${note ? ` · ${note.toLowerCase()}` : ""}.`);
    }
  };
  const resetPlacementTools = () => { moveUndo.current = []; planCache.current.clear(); storeyCache.current.clear(); setRefs({}); setZStep({}); };
  return { estimate, fitByRefs, autoFit, refs, setRefs, zStep, estimating, hasPlacement, snapNote, onDrag, moveUndo, resetPlacementTools };
}
