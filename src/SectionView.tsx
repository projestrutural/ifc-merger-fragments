// Section window of "Encaixar no mapa → Por pontos": the visible models seen from the side (orthographic, no
// perspective), with the level where the terrain (satellite and relief) will be placed drawn across them.
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import type { SectionBox, Viewer } from "./viewer";

export default function SectionView({ viewer, levelY, label, redraw, onLevel, terrain, onPair }: {
  /** Map elevation (m) at the site, when known. */ terrain: number | null; /** Model Z (m) to sit at map elevation cota (m). */ onPair: (z: number, cota: number) => void;
  viewer: () => Viewer | null; /** World Y of the terrain plane, or null when the map has no Z yet. */ levelY: number | null;
  label: string; redraw: unknown; /** The terrain line was dragged to this world Y. */ onLevel: (y: number) => void;
}) {
  const map = useRef<{ k: number; cy: number; h: number; base: ImageData | null; dpr: number } | null>(null);
  const dragY = useRef<number | null>(null);
  const onLevelRef = useRef(onLevel); onLevelRef.current = onLevel;
  const labelRef = useRef(label); labelRef.current = label;
  const overlayRef = useRef<(y: number | null, text: string) => void>(() => {});
  const box = useRef<HTMLDivElement>(null), cv = useRef<HTMLCanvasElement>(null);
  const side = useRef(0); // 0 front (from +Z), 1 right (+X), 2 back (−Z), 3 left (−X): turns of 90°
  const [, setSideN] = useState(0);
  const drawRef = useRef<() => void>(() => {});

  useEffect(() => {
    let seq = 0;
    const draw = async () => {
      const my = ++seq;
      const v = viewer(), el = cv.current, host = box.current; if (!v || !el || !host) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2), w = host.clientWidth, h = host.clientHeight;
      if (w < 20 || h < 20) return;
      const W = Math.round(w * dpr), H = Math.round(h * dpr);
      el.width = W; el.height = H;
      const bb = new THREE.Box3();
      for (const [, m] of v.geoTools.h.models()) if (m.object.visible) bb.union(m.box.clone());
      if (bb.isEmpty()) return;
      const lo = Math.min(bb.min.y, levelY ?? bb.min.y), hi = Math.max(bb.max.y, levelY ?? bb.max.y);
      const front = side.current % 2 === 0;
      const a0 = front ? bb.min.x : bb.min.z, a1 = front ? bb.max.x : bb.max.z;
      const spanA = a1 - a0, spanY = hi - lo, k = Math.max(spanA / w, spanY / h) * 1.15, cx = (a0 + a1) / 2, cy = (lo + hi) / 2;
      const cam = new THREE.OrthographicCamera(-w * k / 2, w * k / 2, h * k / 2, -h * k / 2, 0.1, 100000);
      const far = Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z) + 50;
      const mid = bb.getCenter(new THREE.Vector3()), dir = [[0, 0, 1], [1, 0, 0], [0, 0, -1], [-1, 0, 0]][side.current]!;
      cam.position.set(mid.x + dir[0]! * far, cy, mid.z + dir[2]! * far);
      cam.lookAt(mid.x, cy, mid.z);
      cam.far = far * 3; cam.updateProjectionMatrix(); cam.layers.set(0);
      const R = v.renderer, rt = new THREE.WebGLRenderTarget(W, H), buf = new Uint8Array(W * H * 4);
      rt.texture.colorSpace = THREE.SRGBColorSpace;
      // The whole building, whatever cut the plan uses.
      const vv = v as unknown as { section: SectionBox | null; sectionShow: boolean; sectionFill: boolean; sectionHatch: boolean };
      const cut = vv.section ? { b: vv.section, s: vv.sectionShow, f: vv.sectionFill, h: vv.sectionHatch } : null;
      // Fragments leaves out what a cut hides: lift the cut, let the models reload, draw, put the cut back.
      if (cut) { v.setSection(null, cut.s, cut.f, cut.h); await v.fragments.update(true); await new Promise((r) => setTimeout(r, 300)); }
      if (my !== seq) { if (cut) v.setSection(cut.b, cut.s, cut.f, cut.h); rt.dispose(); return; }
      const prevT = R.getRenderTarget(), prevA = R.autoClear, prevC = R.getClearColor(new THREE.Color()), prevAl = R.getClearAlpha(), bg = v.scene.background, clip = R.clippingPlanes;
      R.autoClear = true; R.setClearColor(0x161c24, 1); v.scene.background = null; R.clippingPlanes = [];
      R.setRenderTarget(rt); R.render(v.scene, cam); R.readRenderTargetPixels(rt, 0, 0, W, H, buf);
      if (cut) { v.setSection(cut.b, cut.s, cut.f, cut.h); void v.fragments.update(true); }
      R.setRenderTarget(prevT); R.autoClear = prevA; R.setClearColor(prevC, prevAl); v.scene.background = bg; R.clippingPlanes = clip;
      rt.dispose();
      const ctx = el.getContext("2d")!, img = ctx.createImageData(W, H);
      for (let row = 0; row < H; row++) img.data.set(buf.subarray((H - 1 - row) * W * 4, (H - row) * W * 4), row * W * 4);
      map.current = { k, cy, h, base: img, dpr };
      overlay(levelY, label);
    };
    // Picture as rendered, then the terrain line over it (redrawn alone while it is dragged).
    const overlay = (lvl: number | null, text: string) => {
      const el = cv.current, m = map.current; if (!el || !m?.base) return;
      const ctx = el.getContext("2d")!, w = el.width / m.dpr, h = m.h, k = m.k, cy = m.cy, label = text;
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.putImageData(m.base, 0, 0);
      ctx.setTransform(m.dpr, 0, 0, m.dpr, 0, 0);
      if (lvl !== null) {
        const y = h / 2 - (lvl - cy) / k;
        ctx.fillStyle = "rgba(146,94,46,.28)"; ctx.fillRect(0, y, w, h - y); // the ground below the level
        ctx.strokeStyle = "#d97706"; ctx.lineWidth = 2; ctx.setLineDash([8, 5]);
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); ctx.setLineDash([]);
        ctx.font = "bold 12px system-ui, sans-serif"; ctx.textAlign = "left";
        const tw = ctx.measureText(label).width;
        ctx.fillStyle = "rgba(0,0,0,.65)"; ctx.fillRect(6, y - 22, tw + 12, 18);
        ctx.fillStyle = "#fbbf24"; ctx.fillText(label, 12, y - 9);
      }
    };
    drawRef.current = () => void draw(); overlayRef.current = overlay;
    const t = setTimeout(() => void draw(), 60);
    const ro = new ResizeObserver(() => void draw()); if (box.current) ro.observe(box.current);
    return () => { clearTimeout(t); ro.disconnect(); };
  }, [levelY, label, redraw]); // eslint-disable-line react-hooks/exhaustive-deps

  const yOf = (e: React.PointerEvent) => { const r = cv.current!.getBoundingClientRect(), m = map.current!; return m.cy - (e.clientY - r.top - m.h / 2) * m.k; };
  const near = (e: React.PointerEvent) => { const m = map.current; if (!m || levelY === null) return false; const r = cv.current!.getBoundingClientRect(); return Math.abs(e.clientY - r.top - (m.h / 2 - (levelY - m.cy) / m.k)) < 10; };
  const step = (y: number) => Math.round(y * 100) / 100; // centimetres
  const [zIn, setZIn] = useState(""), [cIn, setCIn] = useState("");
  const num = (t: string) => Number(t.replace(",", ".")), ok = zIn.trim() !== "" && cIn.trim() !== "" && Number.isFinite(num(zIn)) && Number.isFinite(num(cIn));
  useEffect(() => { if (terrain !== null && !cIn) setCIn(String(Math.round(terrain * 100) / 100)); }, [terrain]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={box} className="section-view" onClick={(e) => e.stopPropagation()}>
      <canvas ref={cv} style={{ width: "100%", height: "100%", display: "block", touchAction: "none" }}
        onPointerDown={(e) => { if (!near(e)) return; e.preventDefault(); cv.current!.setPointerCapture(e.pointerId); dragY.current = step(yOf(e)); }}
        onPointerMove={(e) => {
          if (dragY.current === null) { cv.current!.style.cursor = near(e) ? "ns-resize" : "default"; return; }
          dragY.current = step(yOf(e));
          const o = viewer()?.geoTools.h.origin();
          overlayRef.current(dragY.current, o ? `Terreno locado em Z = ${(dragY.current - o.y).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} m — solte para aplicar` : labelRef.current);
        }}
        onPointerUp={(e) => { const y = dragY.current; dragY.current = null; if (cv.current!.hasPointerCapture(e.pointerId)) cv.current!.releasePointerCapture(e.pointerId); if (y !== null) onLevelRef.current(y); }}
        onPointerCancel={() => { dragY.current = null; overlayRef.current(levelY, labelRef.current); }} />
      <div className="pane-tag">✂️ Corte · arraste a linha do terreno</div>
      <form className="sv-pair" onSubmit={(e) => { e.preventDefault(); if (ok) onPair(num(zIn), num(cIn)); }}>
        <label title="Cota Z do modelo (m) que deve ficar na elevação do mapa">Z do modelo<input inputMode="decimal" value={zIn} placeholder="ex.: 0" onChange={(e) => setZIn(e.target.value)} /></label>
        <span>=</span>
        <label title="Elevação do mapa (m) onde esse Z deve ficar">Elevação do mapa<input inputMode="decimal" value={cIn} placeholder="ex.: 760" onChange={(e) => setCIn(e.target.value)} /></label>
        <button className="primary sm" disabled={!ok}>Ajustar</button>
      </form>
      <button className="ghost sm sv-side" onClick={() => { side.current = (side.current + 1) % 4; setSideN(side.current); drawRef.current(); }} title="Girar o corte 90° (mostra as 4 faces)">⟳ 90° · {["Frente", "Direita", "Fundos", "Esquerda"][side.current]}</button>
    </div>
  );
}
