/// <reference lib="webworker" />
// Automatic site fit off the main thread (copied from IFC Merger Online's geo-scan worker).
import { edgeDistance, scanRigid, type Grid, type XY } from "../lib/geo-fit";

export interface ScanReq { gray: Float32Array; grid: Grid; model: XY[]; centre: XY; half: number }
self.onmessage = (e: MessageEvent<ScanReq>) => {
  try {
    const { gray, grid, model, centre, half } = e.data;
    const d = edgeDistance(gray, grid.w, grid.h);
    (self as unknown as Worker).postMessage({ ok: true, hits: scanRigid(model, d, grid, centre, half) });
  } catch (err) {
    (self as unknown as Worker).postMessage({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
