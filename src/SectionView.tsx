// Section window of "Encaixar no mapa → Por pontos": the visible models seen from the side (orthographic, no
// perspective), with the level where the terrain (satellite and relief) will be placed drawn across them.
import { useEffect, useRef } from "react";
import * as THREE from "three";
import type { Viewer } from "./viewer";

export default function SectionView({ viewer, levelY, label, redraw }: {
  viewer: () => Viewer | null; /** World Y of the terrain plane, or null when the map has no Z yet. */ levelY: number | null;
  label: string; redraw: unknown;
}) {
  const box = useRef<HTMLDivElement>(null), cv = useRef<HTMLCanvasElement>(null);
  const side = useRef<"front" | "right">("front");
  const drawRef = useRef<() => void>(() => {});

  useEffect(() => {
    const draw = () => {
      const v = viewer(), el = cv.current, host = box.current; if (!v || !el || !host) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2), w = host.clientWidth, h = host.clientHeight;
      if (w < 20 || h < 20) return;
      const W = Math.round(w * dpr), H = Math.round(h * dpr);
      el.width = W; el.height = H;
      const bb = new THREE.Box3();
      for (const [, m] of v.geoTools.h.models()) if (m.object.visible) bb.union(m.box.clone());
      if (bb.isEmpty()) return;
      const lo = Math.min(bb.min.y, levelY ?? bb.min.y), hi = Math.max(bb.max.y, levelY ?? bb.max.y);
      const front = side.current === "front";
      const a0 = front ? bb.min.x : bb.min.z, a1 = front ? bb.max.x : bb.max.z;
      const spanA = a1 - a0, spanY = hi - lo, k = Math.max(spanA / w, spanY / h) * 1.15, cx = (a0 + a1) / 2, cy = (lo + hi) / 2;
      const cam = new THREE.OrthographicCamera(-w * k / 2, w * k / 2, h * k / 2, -h * k / 2, 0.1, 100000);
      const far = Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z) + 50;
      if (front) cam.position.set(cx, cy, bb.max.z + far); else cam.position.set(bb.max.x + far, cy, cx);
      cam.lookAt(front ? cx : bb.min.x - 1e3, cy, front ? bb.min.z - 1e3 : cx);
      cam.far = far * 3; cam.updateProjectionMatrix(); cam.layers.set(0);
      const R = v.renderer, rt = new THREE.WebGLRenderTarget(W, H), buf = new Uint8Array(W * H * 4);
      rt.texture.colorSpace = THREE.SRGBColorSpace;
      const prevT = R.getRenderTarget(), prevA = R.autoClear, prevC = R.getClearColor(new THREE.Color()), prevAl = R.getClearAlpha(), bg = v.scene.background, clip = R.clippingPlanes;
      R.autoClear = true; R.setClearColor(0x161c24, 1); v.scene.background = null; R.clippingPlanes = [];
      R.setRenderTarget(rt); R.render(v.scene, cam); R.readRenderTargetPixels(rt, 0, 0, W, H, buf);
      R.setRenderTarget(prevT); R.autoClear = prevA; R.setClearColor(prevC, prevAl); v.scene.background = bg; R.clippingPlanes = clip;
      rt.dispose();
      const ctx = el.getContext("2d")!, img = ctx.createImageData(W, H);
      for (let row = 0; row < H; row++) img.data.set(buf.subarray((H - 1 - row) * W * 4, (H - row) * W * 4), row * W * 4);
      ctx.putImageData(img, 0, 0);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (levelY !== null) {
        const y = h / 2 - (levelY - cy) / k;
        ctx.fillStyle = "rgba(146,94,46,.28)"; ctx.fillRect(0, y, w, h - y); // the ground below the level
        ctx.strokeStyle = "#d97706"; ctx.lineWidth = 2; ctx.setLineDash([8, 5]);
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); ctx.setLineDash([]);
        ctx.font = "bold 12px system-ui, sans-serif"; ctx.textAlign = "left";
        const tw = ctx.measureText(label).width;
        ctx.fillStyle = "rgba(0,0,0,.65)"; ctx.fillRect(6, y - 22, tw + 12, 18);
        ctx.fillStyle = "#fbbf24"; ctx.fillText(label, 12, y - 9);
      }
    };
    drawRef.current = draw;
    const t = setTimeout(draw, 60);
    const ro = new ResizeObserver(() => draw()); if (box.current) ro.observe(box.current);
    return () => { clearTimeout(t); ro.disconnect(); };
  }, [levelY, label, redraw]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div ref={box} className="section-view" onClick={(e) => e.stopPropagation()}>
      <canvas ref={cv} style={{ width: "100%", height: "100%", display: "block" }} />
      <div className="pane-tag">✂️ Corte · nível do terreno</div>
      <button className="ghost sm sv-side" onClick={() => { side.current = side.current === "front" ? "right" : "front"; drawRef.current(); }} title="Trocar o lado do corte">⟲ Outro lado</button>
    </div>
  );
}
