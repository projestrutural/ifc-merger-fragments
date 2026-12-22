/// <reference lib="webworker" />
// Placement estimates of IFC Merger Online, run off the main thread (big models take seconds).
import { alignByPair, estimateAlignment, type Footprint } from "../lib/alignment";
import { estimateByGeometry, type PlanSeg } from "../lib/plan-match";
import { estimateDz, type Storey, type ZFit } from "../lib/z-match";
import { composePlacement, hypotheses, rankHypotheses, scorePlacement, type FullPlacement, type Hypothesis, type Scored } from "../lib/placement-hypotheses";

export interface FitJob {
  kind: "best" | "pair"; withEstimate: boolean;
  mc: Footprint[]; ms: PlanSeg[]; bc: Footprint[]; bs: PlanSeg[]; pb: FullPlacement; curDz: number;
  current: Hypothesis[]; history: Hypothesis[]; mStoreys: Storey[]; bStoreys: Storey[];
  mRef?: Footprint; bRef?: Footprint;
}
export type Est = ReturnType<typeof scorePlacement> & { p: FullPlacement; label: string; z: ZFit | null };
export interface FitReply { ranked: Scored[]; est: Est | null; pair?: { p: FullPlacement; matched: number; total: number; confidence: number } | null }

const scope = self as unknown as DedicatedWorkerGlobalScope;
scope.onmessage = (ev: MessageEvent<FitJob>) => {
  const j = ev.data;
  if (j.kind === "pair") {
    const a = j.mRef && j.bRef ? alignByPair(j.mRef, j.bRef, j.mc.length ? j.mc : [j.mRef], j.bc.length ? j.bc : [j.bRef]) : null;
    if (!a || a.matched === 0) { scope.postMessage({ ranked: [], est: null, pair: null } satisfies FitReply); return; }
    const z = estimateDz(j.mc, j.ms, j.bc, j.bs, a, 0, j.mStoreys, j.bStoreys);
    const p = composePlacement({ dx: a.dx, dy: a.dy, angle: a.angle, cx: a.cx, cy: a.cy, dz: z ? z.dz : j.curDz }, j.pb);
    scope.postMessage({ ranked: [], est: null, pair: { p, matched: a.matched, total: a.total, confidence: a.confidence } } satisfies FitReply);
    return;
  }
  const ranked = rankHypotheses(hypotheses(j.current, j.history), j.mc, j.ms, j.bc, j.bs, j.pb);
  let est: Est | null = null;
  if (j.withEstimate) {
    const byCols = j.mc.length && j.bc.length ? estimateAlignment(j.mc, j.bc) : null;
    const geoA = byCols && byCols.matched > 0 && byCols.confidence >= 0.3 ? null : estimateByGeometry(j.ms, j.mc, j.bs, j.bc);
    const rel = geoA && (!byCols || geoA.confidence >= byCols.confidence) ? geoA : byCols && byCols.matched > 0 ? byCols : null;
    if (rel) {
      const z = estimateDz(j.mc, j.ms, j.bc, j.bs, rel, 0, j.mStoreys, j.bStoreys);
      const p = composePlacement({ dx: rel.dx, dy: rel.dy, angle: rel.angle, cx: rel.cx, cy: rel.cy, dz: z ? z.dz : j.curDz }, j.pb);
      est = { ...scorePlacement(j.mc, j.ms, j.bc, j.bs, p, j.pb), p, label: `estimativa ${rel === byCols ? "por pilares" : "por vigas/paredes"}`, z };
    }
  }
  scope.postMessage({ ranked: ranked.slice(0, 8), est } satisfies FitReply);
};
