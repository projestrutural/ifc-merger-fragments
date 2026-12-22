// Point picking with a magnifier: press on the 3D, drag to the exact spot while a loupe shows the area under the
// finger enlarged (with a crosshair), and release to mark. A plain click or tap still marks at once. While it is
// attached the camera does not orbit, so the drag only moves the aim.
import * as THREE from "three";
import type { Viewer } from "../viewer";

const SIZE = 150, ZOOM = 4, LIFT = 110;

export function attachPointPicker(v: Viewer, onPick: (e: { clientX: number; clientY: number }) => void, color = "#f97316"): () => void {
  const el = v.renderer.domElement, host = el.parentElement ?? document.body;
  const dpr = Math.min(window.devicePixelRatio || 1, 2), px = Math.round(SIZE * dpr);
  const wrap = document.createElement("div");
  wrap.className = "loupe";
  wrap.style.cssText = `position:absolute;width:${SIZE}px;height:${SIZE}px;border-radius:50%;overflow:hidden;pointer-events:none;display:none;z-index:40;border:3px solid ${color};box-shadow:0 6px 20px rgba(0,0,0,.35);background:var(--bg)`;
  const cv = document.createElement("canvas");
  cv.width = cv.height = px; cv.style.cssText = "width:100%;height:100%;display:block";
  const cross = document.createElement("div");
  cross.style.cssText = `position:absolute;inset:0;background:linear-gradient(${color},${color}) center/2px 28px no-repeat,linear-gradient(${color},${color}) center/28px 2px no-repeat`;
  wrap.append(cv, cross); host.appendChild(wrap);
  const ctx = cv.getContext("2d")!, img = ctx.createImageData(px, px), buf = new Uint8Array(px * px * 4);
  const rt = new THREE.WebGLRenderTarget(px, px);
  rt.texture.colorSpace = THREE.SRGBColorSpace;
  const cam = new THREE.PerspectiveCamera();
  let down = false, raf = 0, last: { x: number; y: number } | null = null;

  const draw = () => {
    raf = 0; if (!last) return;
    const r = el.getBoundingClientRect(), x = last.x - r.left, y = last.y - r.top, w = SIZE / ZOOM;
    cam.copy(v.camera); cam.layers.enableAll();
    cam.setViewOffset(r.width, r.height, x - w / 2, y - w / 2, w, w); cam.updateProjectionMatrix();
    const R = v.renderer, prevT = R.getRenderTarget(), prevA = R.autoClear, prevC = R.getClearColor(new THREE.Color()), prevAl = R.getClearAlpha(), bg = v.scene.background;
    R.autoClear = true; R.setClearColor(0x000000, 0); v.scene.background = null;
    R.setRenderTarget(rt); R.render(v.scene, cam); R.readRenderTargetPixels(rt, 0, 0, px, px, buf);
    R.setRenderTarget(prevT); R.autoClear = prevA; R.setClearColor(prevC, prevAl); v.scene.background = bg;
    for (let row = 0; row < px; row++) img.data.set(buf.subarray((px - 1 - row) * px * 4, (px - row) * px * 4), row * px * 4);
    ctx.putImageData(img, 0, 0);
    // Above the finger (below it near the top edge), so the finger never hides the loupe.
    const top = y - LIFT - SIZE / 2 < 0 ? y + LIFT - SIZE / 2 : y - LIFT - SIZE / 2;
    wrap.style.left = `${Math.min(Math.max(x - SIZE / 2 + el.offsetLeft, 4), host.clientWidth - SIZE - 4)}px`;
    wrap.style.top = `${top + el.offsetTop}px`;
    v.request();
  };
  const at = (e: PointerEvent) => { last = { x: e.clientX, y: e.clientY }; if (!raf) raf = requestAnimationFrame(draw); };
  const onDown = (e: PointerEvent) => {
    if (e.pointerType === "mouse" && e.button !== 0) return; // right/middle buttons still move the view
    e.stopImmediatePropagation(); e.preventDefault();
    down = true; el.setPointerCapture(e.pointerId);
    wrap.style.display = "block"; at(e);
  };
  const onMove = (e: PointerEvent) => { if (down) { e.stopImmediatePropagation(); at(e); } };
  const onUp = (e: PointerEvent) => {
    if (!down) return;
    e.stopImmediatePropagation(); down = false; wrap.style.display = "none";
    if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
    onPick({ clientX: e.clientX, clientY: e.clientY });
  };
  const onCancel = () => { down = false; wrap.style.display = "none"; };
  el.addEventListener("pointerdown", onDown, { capture: true });
  el.addEventListener("pointermove", onMove, { capture: true });
  el.addEventListener("pointerup", onUp, { capture: true });
  el.addEventListener("pointercancel", onCancel, { capture: true });
  const prevCursor = el.style.cursor; el.style.cursor = "crosshair";
  return () => {
    el.removeEventListener("pointerdown", onDown, { capture: true });
    el.removeEventListener("pointermove", onMove, { capture: true });
    el.removeEventListener("pointerup", onUp, { capture: true });
    el.removeEventListener("pointercancel", onCancel, { capture: true });
    if (raf) cancelAnimationFrame(raf);
    el.style.cursor = prevCursor; wrap.remove(); rt.dispose();
  };
}
