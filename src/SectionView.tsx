// Section window of "Encaixar no mapa → Por pontos": the visible models seen from the side (orthographic, no
// perspective), with the level where the terrain (satellite and relief) will be placed drawn across them.
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import type { SectionBox, Viewer } from "./viewer";
import { useDraggable } from "./lib/drag";

export default function SectionView({ viewer, levelY, label, redraw, onLevel, terrain, onPair, liftCut }: {
  /** The plan shows one storey through a cut: lift it while drawing the whole building. */ liftCut: boolean;
  /** Map elevation (m) at the site, when known. */ terrain: number | null; /** Model Z (m) to sit at map elevation cota (m). */ onPair: (z: number, cota: number) => void;
  viewer: () => Viewer | null; /** World Y of the terrain plane, or null when the map has no Z yet. */ levelY: number | null;
  label: string; redraw: unknown; /** The terrain line was dragged to this world Y. */ onLevel: (y: number) => void;
}) {
  const dg = useDraggable("sv-pair", typeof matchMedia === "undefined" || !matchMedia("(max-width: 767px)").matches);
  const map = useRef<{ k: number; cy: number; h: number; base: ImageData | null; dpr: number } | null>(null);
  const dragY = useRef<number | null>(null);
  const onLevelRef = useRef(onLevel); onLevelRef.current = onLevel;
  const labelRef = useRef(label); labelRef.current = label;
  const overlayRef = useRef<(y: number | null, text: string) => void>(() => {});
  const box = useRef<HTMLDivElement>(null), cv = useRef<HTMLCanvasElement>(null);
  const side = useRef(0); // 0 front (from +Z), 1 right (+X), 2 back (−Z), 3 left (−X): turns of 90°
  const [, setSideN] = useState(0);
  const drawRef = useRef<() => void>(() => {});
  const liftCutRef = useRef(liftCut); liftCutRef.current = liftCut;
  /** Zoom (1 = whole building) and pan of the section, in metres along the view's right and up. */
  const vw = useRef({ zoom: 1, offX: 0, offY: 0 });
  const later = useRef(0);
  const redrawSoon = () => { clearTimeout(later.current); later.current = window.setTimeout(() => drawRef.current(), 90); };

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
      const spanA = a1 - a0, spanY = hi - lo, z = vw.current, k = (Math.max(spanA / w, spanY / h) * 1.15) / z.zoom, cy = (lo + hi) / 2 + z.offY;
      const cam = new THREE.OrthographicCamera(-w * k / 2, w * k / 2, h * k / 2, -h * k / 2, 0.1, 100000);
      const far = Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z) + 50;
      const mid = bb.getCenter(new THREE.Vector3()), dir = [[0, 0, 1], [1, 0, 0], [0, 0, -1], [-1, 0, 0]][side.current]!;
      const right = [[1, 0, 0], [0, 0, -1], [-1, 0, 0], [0, 0, 1]][side.current]!, ax = mid.x + right[0]! * z.offX, az = mid.z + right[2]! * z.offX;
      cam.position.set(ax + dir[0]! * far, cy, az + dir[2]! * far);
      cam.lookAt(ax, cy, az);
      cam.far = far * 3; cam.updateProjectionMatrix(); cam.layers.set(0);
      const R = v.renderer, rt = new THREE.WebGLRenderTarget(W, H), buf = new Uint8Array(W * H * 4);
      rt.texture.colorSpace = THREE.SRGBColorSpace;
      // The whole building, whatever cut the plan uses.
      const vv = v as unknown as { section: SectionBox | null; sectionShow: boolean; sectionFill: boolean; sectionHatch: boolean };
      const cut = liftCutRef.current && vv.section ? { b: vv.section, s: vv.sectionShow, f: vv.sectionFill, h: vv.sectionHatch } : null;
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
        // Right side: the Z / elevation fields sit bottom-left, the zoom buttons top-right.
        const lx = Math.max(6, w - tw - 56), ly = y < 70 ? y + 22 : y - 9;
        ctx.fillStyle = "rgba(0,0,0,.65)"; ctx.fillRect(lx, ly - 13, tw + 12, 18);
        ctx.fillStyle = "#fbbf24"; ctx.fillText(label, lx + 6, ly);
      }
    };
    drawRef.current = () => void draw(); overlayRef.current = overlay;
    const t = setTimeout(() => void draw(), 60);
    const ro = new ResizeObserver(() => void draw()); if (box.current) ro.observe(box.current);
    const el = cv.current!;
    const onWheel = (e: WheelEvent) => { e.preventDefault(); const r = el.getBoundingClientRect(); zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0015)); };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => { clearTimeout(t); ro.disconnect(); el.removeEventListener("wheel", onWheel); };
  }, [levelY, label, redraw]); // eslint-disable-line react-hooks/exhaustive-deps

  // Zoom about a point of the window (the point under it stays put); pan by dragging off the terrain line.
  const zoomAt = (x: number, y: number, f: number) => {
    const m = map.current, el = cv.current; if (!m || !el) return;
    const z = vw.current, nz = Math.min(Math.max(z.zoom * f, 1), 200), k2 = (m.k * z.zoom) / nz, dx = x - el.clientWidth / 2, dy = y - m.h / 2;
    vw.current = { zoom: nz, offX: z.offX + dx * (m.k - k2), offY: z.offY - dy * (m.k - k2) };
    map.current = { ...m, k: k2, cy: m.cy - dy * (m.k - k2) };
    redrawSoon();
  };
  const pts = useRef(new Map<number, { x: number; y: number }>()), pinch = useRef(0);
  const local = (e: React.PointerEvent) => { const r = cv.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const yOf = (e: React.PointerEvent) => { const r = cv.current!.getBoundingClientRect(), m = map.current!; return m.cy - (e.clientY - r.top - m.h / 2) * m.k; };
  const near = (e: React.PointerEvent) => { const m = map.current; if (!m || levelY === null) return false; const r = cv.current!.getBoundingClientRect(); return Math.abs(e.clientY - r.top - (m.h / 2 - (levelY - m.cy) / m.k)) < 10; };
  const step = (y: number) => Math.round(y * 100) / 100; // centimetres
  const [zIn, setZIn] = useState(""), [cIn, setCIn] = useState("");
  const num = (t: string) => Number(t.replace(",", ".")), ok = zIn.trim() !== "" && cIn.trim() !== "" && Number.isFinite(num(zIn)) && Number.isFinite(num(cIn));
  useEffect(() => { if (terrain !== null && !cIn) setCIn(String(Math.round(terrain * 100) / 100)); }, [terrain]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={box} className="section-view" onClick={(e) => e.stopPropagation()}>
      <canvas ref={cv} style={{ width: "100%", height: "100%", display: "block", touchAction: "none" }}
        onDoubleClick={() => { vw.current = { zoom: 1, offX: 0, offY: 0 }; drawRef.current(); }}
        onPointerDown={(e) => {
          e.preventDefault(); cv.current!.setPointerCapture(e.pointerId);
          pts.current.set(e.pointerId, local(e));
          if (pts.current.size === 2) { const [a, b] = [...pts.current.values()]; pinch.current = Math.hypot(a!.x - b!.x, a!.y - b!.y); dragY.current = null; return; }
          if (near(e)) dragY.current = step(yOf(e));
        }}
        onPointerMove={(e) => {
          const prev = pts.current.get(e.pointerId);
          if (prev && pts.current.size === 2) {
            pts.current.set(e.pointerId, local(e)); const [a, b] = [...pts.current.values()], d = Math.hypot(a!.x - b!.x, a!.y - b!.y);
            if (pinch.current > 0) zoomAt((a!.x + b!.x) / 2, (a!.y + b!.y) / 2, d / pinch.current); pinch.current = d; return;
          }
          if (prev && dragY.current === null) {
            const p = local(e), m = map.current; pts.current.set(e.pointerId, p); if (!m) return;
            vw.current = { ...vw.current, offX: vw.current.offX - (p.x - prev.x) * m.k, offY: vw.current.offY + (p.y - prev.y) * m.k };
            map.current = { ...m, cy: m.cy + (p.y - prev.y) * m.k }; cv.current!.style.cursor = "grabbing"; redrawSoon(); return;
          }
          if (dragY.current === null) { cv.current!.style.cursor = near(e) ? "ns-resize" : "grab"; return; }
          dragY.current = step(yOf(e));
          const o = viewer()?.geoTools.h.origin();
          overlayRef.current(dragY.current, o ? `Terreno locado em Z = ${(dragY.current - o.y).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} m — solte para aplicar` : labelRef.current);
        }}
        onPointerUp={(e) => { pts.current.delete(e.pointerId); if (pts.current.size) return; const y = dragY.current; dragY.current = null; if (cv.current!.hasPointerCapture(e.pointerId)) cv.current!.releasePointerCapture(e.pointerId); if (y !== null) onLevelRef.current(y); }}
        onPointerCancel={(e) => { pts.current.delete(e.pointerId); dragY.current = null; overlayRef.current(levelY, labelRef.current); }} />
      <div className="sv-zoom">
        <button className="icon sm" aria-label="Aproximar o corte" onClick={() => { const el = cv.current; if (el) zoomAt(el.clientWidth / 2, el.clientHeight / 2, 1.5); }}>+</button>
        <button className="icon sm" aria-label="Afastar o corte" onClick={() => { const el = cv.current; if (el) zoomAt(el.clientWidth / 2, el.clientHeight / 2, 1 / 1.5); }}>−</button>
        <button className="icon sm" aria-label="Enquadrar o corte" onClick={() => { vw.current = { zoom: 1, offX: 0, offY: 0 }; drawRef.current(); }}>⌂</button>
      </div>
      <div className="pane-tag">✂️ Corte · roda/dois dedos: zoom · arraste: mover · linha: nível</div>
      <form ref={dg.ref} style={dg.style} className="sv-pair" onSubmit={(e) => { e.preventDefault(); if (ok) onPair(num(zIn), num(cIn)); }}>
        <b className="sv-grip" {...dg.handle} aria-hidden>⠿</b>
        <label title="Cota Z do modelo (m) que deve ficar na elevação do mapa">Z do modelo<input inputMode="decimal" value={zIn} placeholder="ex.: 0" onChange={(e) => setZIn(e.target.value)} /></label>
        <span>=</span>
        <label title="Elevação do mapa (m) onde esse Z deve ficar">Elevação do mapa<input inputMode="decimal" value={cIn} placeholder="ex.: 760" onChange={(e) => setCIn(e.target.value)} /></label>
        <button className="primary sm" disabled={!ok}>Ajustar</button>
      </form>
      <button className="ghost sm sv-side" onClick={() => { side.current = (side.current + 1) % 4; setSideN(side.current); vw.current = { zoom: 1, offX: 0, offY: 0 }; drawRef.current(); }} title="Girar o corte 90° (mostra as 4 faces)">⟳ 90° · {["Frente", "Direita", "Fundos", "Esquerda"][side.current]}</button>
    </div>
  );
}
