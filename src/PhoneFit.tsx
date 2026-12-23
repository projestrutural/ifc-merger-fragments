import type React from "react";
// Phone layout of "Encaixar no mapa → Por pontos" (proposal A): one view at a time, full screen, chosen by tabs
// (Planta | Mapa | Corte). A fixed crosshair sits in the middle and "Marcar aqui" marks under it, so the finger never
// hides the point. A thumbnail shows the other view's point of the pair in progress; tapping it swaps the views.
import { useEffect, useState } from "react";
import * as THREE from "three";
import type { Viewer } from "./viewer";

export type PhoneView = "plan" | "map" | "cut";
export interface PairLite { model?: unknown; map?: unknown }

export function usePhone() {
  const q = "(max-width: 767px)";
  const [on, setOn] = useState(() => typeof matchMedia !== "undefined" && matchMedia(q).matches);
  useEffect(() => { const m = matchMedia(q), f = () => setOn(m.matches); m.addEventListener("change", f); return () => m.removeEventListener("change", f); }, []);
  return on;
}

/** Picture of the 3D around a screen point (canvas pixels), a little closer, as a data URL with the point marked. */
export function snapCanvas(v: Viewer, x: number, y: number, color = "#f97316"): string | null {
  try {
    const el = v.renderer.domElement, w = el.clientWidth, h = el.clientHeight, S = 160, span = 140;
    const cam = v.camera.clone(); cam.setViewOffset(w, h, x - span / 2, y - span / 2, span, span); cam.aspect = 1; cam.updateProjectionMatrix();
    const rt = new THREE.WebGLRenderTarget(S, S); rt.texture.colorSpace = THREE.SRGBColorSpace;
    const R = v.renderer, prev = R.getRenderTarget(), auto = R.autoClear, buf = new Uint8Array(S * S * 4);
    R.autoClear = true; R.setRenderTarget(rt); R.render(v.scene, cam); R.readRenderTargetPixels(rt, 0, 0, S, S, buf);
    R.setRenderTarget(prev); R.autoClear = auto; rt.dispose(); v.request();
    const c = document.createElement("canvas"); c.width = c.height = S;
    const ctx = c.getContext("2d")!, img = ctx.createImageData(S, S);
    for (let r = 0; r < S; r++) img.data.set(buf.subarray((S - 1 - r) * S * 4, (S - r) * S * 4), r * S * 4);
    ctx.putImageData(img, 0, 0);
    dot(ctx, S / 2, S / 2, color);
    return c.toDataURL("image/jpeg", 0.8);
  } catch { return null; }
}
export function dot(ctx: CanvasRenderingContext2D, x: number, y: number, color: string) {
  ctx.lineWidth = 3; ctx.strokeStyle = "#fff"; ctx.fillStyle = color;
  ctx.beginPath(); ctx.arc(x, y, 8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
}

export default function PhoneFit({ view, setView, pairs, current, thumb, canApply, onMark, onUndoPoint, onApply, onStop, onClose, rms, coord }: {
  /** Box to give the map point as "lat, lng". */ coord?: React.ReactNode;
  view: PhoneView; setView: (v: PhoneView) => void; pairs: PairLite[]; /** Index of the pair in progress. */ current: number;
  /** The other view's point of the pair in progress, as a picture. */ thumb: string | null; canApply: boolean; rms: string | null;
  onMark: () => void; onUndoPoint: () => void; onApply: () => void; onStop: () => void; onClose: () => void;
}) {
  const tab = (k: PhoneView, label: string) => (
    <button className={view === k ? "on" : ""} aria-pressed={view === k} onClick={() => setView(k)}>{label}</button>
  );
  const done = pairs.filter((p) => p.model && p.map).length;
  const hint = view === "plan" ? `Arraste a planta até a mira ficar sobre o ponto ${current + 1}` : view === "map" ? `Mova o mapa até a mira ficar sobre o ponto ${current + 1}` : "";
  return (
    <>
      <div className="pf-top" onClick={(e) => e.stopPropagation()}>
        <div className="seg pf-tabs" role="tablist" aria-label="Vista">
          {tab("plan", pairs[current]?.model ? "Planta ✓" : "Planta")}{tab("map", pairs[current]?.map ? "Mapa ✓" : "Mapa")}{tab("cut", "Corte")}
        </div>
        <button className="icon sm pf-close" aria-label="Fechar encaixe" onClick={onClose}>✕</button>
      </div>
      {view !== "cut" && <>
        <div className={`pf-cross ${view}`} aria-hidden="true"><span /></div>
        {hint && <div className="pf-hint">{hint}</div>}
        {thumb && <button className={`pf-thumb ${view === "map" ? "plan" : "map"}`} aria-label={view === "map" ? "Ver a planta" : "Ver o mapa"} onClick={(e) => { e.stopPropagation(); setView(view === "map" ? "plan" : "map"); }}><img src={thumb} alt="" /></button>}
      </>}
      <div className="pf-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="pf-pairs">
          {pairs.map((p, i) => {
            const full = !!(p.model && p.map);
            return <span key={i} className={`pf-pair${full ? " ok" : i === current ? " now" : ""}`}>{i + 1}{full ? " ✓" : p.model || p.map ? " ½" : ""}</span>;
          })}
          {current >= pairs.length && <span className="pf-pair now">{pairs.length + 1}</span>}
          <span className="pf-info small">{done >= 2 ? `${done} pares${rms ? ` · erro ${rms} m` : ""}` : "Use 2 ou mais pares, bem afastados"}</span>
        </div>
        {coord}
        {view === "cut" ? (
          <div className="pf-actions">
            <button className="ghost-btn" onClick={() => setView("plan")}>Voltar aos pontos</button>
            <button className="primary" disabled={!canApply} onClick={onApply}>✓ Aplicar</button>
          </div>
        ) : (
          <div className="pf-actions">
            <button className={`primary pf-mark ${view}`} onClick={onMark}>📍 Marcar aqui</button>
            <button className="ghost-btn" disabled={!pairs.length} onClick={onUndoPoint}>Desfazer</button>
            {canApply ? <button className="primary" onClick={onApply}>✓ Aplicar</button> : <button className="ghost-btn" onClick={onStop}>Parar</button>}
          </div>
        )}
      </div>
    </>
  );
}
