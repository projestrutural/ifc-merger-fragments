// Map window of "Encaixar no mapa → Por pontos": the satellite on its own, north up, beside the 3D (which then shows
// only the model). Drag pans, the wheel or two fingers zoom, a click or tap marks the point. A press held still for a
// moment shows a magnifier and lets the aim be dragged to the exact spot before releasing.
import { useSatStatus } from "./SatSource";
import { useEffect, useRef } from "react";
import { tileImage, type SatTile } from "./lib/sat-layer";
import { tileSource, type TileSource } from "./lib/satellite";
import { toLocalEN } from "./lib/geo";
import type { XY } from "./lib/geo-fit";

export interface MapMark extends XY { n: number; color: string }
interface View { cx: number; cy: number; s: number } // centre (east/north metres) and pixels per metre

const LOUPE = 140, ZOOM = 4, HOLD = 280, SLOP = 6;

// Web-Mercator tile maths (the map fetches its own tiles for whatever it shows, so it fills the window at any zoom).
const R_EARTH = 6378137, LAT_MAX = 85.0511;
const tx = (lng: number, z: number) => ((lng + 180) / 360) * 2 ** z;
const ty = (lat: number, z: number) => { const r = (Math.max(-LAT_MAX, Math.min(LAT_MAX, lat)) * Math.PI) / 180; return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z; };
const lngOf = (x: number, z: number) => (x / 2 ** z) * 360 - 180;
const latOf = (y: number, z: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) * 180) / Math.PI;

export default function MapPickWindow({ tiles, start, marks, expect, onPick, site, centerRef, snapRef, aimOnly = false }: {
  /** Phone: the point is marked at the centre crosshair, so a touch only pans and zooms (no tap mark, no loupe). */
  aimOnly?: boolean;
  tiles: () => SatTile[]; start: { cx: number; cy: number; half: number }; marks: MapMark[]; site: { lat: number; lng: number };
  /** Phone: the point under the fixed crosshair (window centre), and a picture of the map around a point. */
  centerRef?: { current: (() => XY | null) | null }; snapRef?: { current: ((en: XY) => string | null) | null };
  expect: boolean; onPick: (en: XY) => void;
}) {
  const box = useRef<HTMLDivElement>(null), cv = useRef<HTMLCanvasElement>(null), lp = useRef<HTMLCanvasElement>(null);
  const view = useRef<View | null>(null), marksRef = useRef(marks); marksRef.current = marks;
  const pickRef = useRef(onPick); pickRef.current = onPick;
  const aimRef = useRef(aimOnly); aimRef.current = aimOnly;
  const drawRef = useRef<() => void>(() => {});

  useEffect(() => {
    const el = cv.current!, host = box.current!, ctx = el.getContext("2d")!;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const toPx = (v: View, e: number, n: number) => ({ x: el.clientWidth / 2 + (e - v.cx) * v.s, y: el.clientHeight / 2 - (n - v.cy) * v.s });
    const toEN = (v: View, x: number, y: number) => ({ x: v.cx + (x - el.clientWidth / 2) / v.s, y: v.cy - (y - el.clientHeight / 2) / v.s });
    // Own tiles: z/x/y → image (null while loading or failed); coarser tiles already in hand cover the gaps.
    const cache = new Map<string, CanvasImageSource | null>(); let src: TileSource | null = null;
    void tileSource().then((t) => { src = t; draw(); }, () => {});
    const latLngOf = (e: number, n: number) => { const k = Math.PI / 180; const lat = site.lat + n / (R_EARTH * k); return { lat, lng: site.lng + e / (R_EARTH * k * Math.cos(site.lat * k)) }; };
    const tileRect = (z: number, x: number, y: number) => { const a = toLocalEN(site, latOf(y, z), lngOf(x, z)), b = toLocalEN(site, latOf(y + 1, z), lngOf(x + 1, z)); return { e0: a.e, n1: a.n, e1: b.e, n0: b.n }; };
    const want = (z: number, x: number, y: number) => {
      const k = `${z}/${x}/${y}`; if (cache.has(k) || !src) return;
      cache.set(k, null);
      void tileImage(src, z, x, y).then(({ img }) => { cache.set(k, img); if (cache.size > 600) cache.delete(cache.keys().next().value!); draw(); }, () => {});
    };
    const paint = (c: CanvasRenderingContext2D, v: View, w: number, h: number, fetch = true) => {
      c.fillStyle = "#1e2531"; c.fillRect(0, 0, w, h);
      c.imageSmoothingQuality = "high";
      // The viewer's own satellite first (already loaded), then the map's tiles over the whole window.
      for (const t of tiles()) {
        const a = toPx(v, t.en.e0, t.en.n1), b = toPx(v, t.en.e1, t.en.n0);
        if (b.x < 0 || a.x > w || b.y < 0 || a.y > h) continue;
        try { c.drawImage(t.img, a.x, a.y, b.x - a.x, b.y - a.y); } catch { /* image not ready */ }
      }
      const tl = toEN(v, 0, 0), br = toEN(v, w, h), p0 = latLngOf(tl.x, tl.y), p1 = latLngOf(br.x, br.y);
      const mpp = 1 / (v.s * dpr), zWant = Math.max(1, Math.min(19, Math.ceil(Math.log2((156543.03 * Math.cos((site.lat * Math.PI) / 180)) / mpp))));
      for (let z = Math.max(1, zWant - 3); z <= zWant; z++) {
        const x0 = Math.floor(tx(p0.lng, z)), x1 = Math.floor(tx(p1.lng, z)), y0 = Math.floor(ty(p0.lat, z)), y1 = Math.floor(ty(p1.lat, z));
        if ((x1 - x0 + 1) * (y1 - y0 + 1) > 120) continue;
        for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
          const im = cache.get(`${z}/${x}/${y}`);
          if (im) { const r = tileRect(z, x, y), a = toPx(v, r.e0, r.n1), b = toPx(v, r.e1, r.n0); try { c.drawImage(im, a.x, a.y, b.x - a.x + 0.5, b.y - a.y + 0.5); } catch { /* not ready */ } }
          else if (fetch && z === zWant) want(z, x, y);
        }
      }
    };
    const draw = () => {
      const v = view.current; if (!v) return;
      const w = el.clientWidth, h = el.clientHeight;
      if (el.width !== Math.round(w * dpr) || el.height !== Math.round(h * dpr)) { el.width = Math.round(w * dpr); el.height = Math.round(h * dpr); }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      paint(ctx, v, w, h);
      if (!tiles().length && !cache.size) {
        ctx.fillStyle = "#e8ecf2"; ctx.font = "13px system-ui, sans-serif"; ctx.textAlign = "center";
        ctx.fillText("As imagens de satélite ainda não carregaram.", w / 2, h / 2);
        ctx.fillText("Confira se \"Mostrar satélite\" está ligado no menu Mapa.", w / 2, h / 2 + 18);
      }
      for (const m of marksRef.current) {
        const p = toPx(v, m.x, m.y);
        ctx.lineWidth = 2; ctx.strokeStyle = "#fff"; ctx.fillStyle = m.color;
        ctx.beginPath(); ctx.arc(p.x, p.y, 7, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.font = "bold 12px system-ui, sans-serif"; ctx.textAlign = "left"; ctx.lineWidth = 3; ctx.strokeStyle = "#000";
        ctx.strokeText(String(m.n), p.x + 9, p.y - 7); ctx.fillStyle = "#fff"; ctx.fillText(String(m.n), p.x + 9, p.y - 7);
      }
      // Scale bar.
      const steps = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000], len = steps.find((s) => s * v.s >= 60) ?? 1000;
      ctx.fillStyle = "rgba(0,0,0,.55)"; ctx.fillRect(8, h - 26, len * v.s + 50, 18);
      ctx.fillStyle = "#fff"; ctx.fillRect(12, h - 14, len * v.s, 3); ctx.font = "11px system-ui, sans-serif"; ctx.textAlign = "left";
      ctx.fillText(`${len} m`, 16 + len * v.s, h - 11);
    };
    drawRef.current = draw;
    const fit = () => { const s = Math.min(el.clientWidth, el.clientHeight) / (2 * Math.max(start.half, 10)); view.current = { cx: start.cx, cy: start.cy, s }; draw(); };
    if (!view.current) fit();
    const ro = new ResizeObserver(() => draw()); ro.observe(host);
    // Tiles may still be arriving: repaint while their number changes.
    let count = -1;
    const poll = setInterval(() => { const n = tiles().length; if (n !== count) { count = n; draw(); } }, 400);

    const zoomAt = (x: number, y: number, k: number) => {
      const v = view.current!, p = toEN(v, x, y), s = Math.min(Math.max(v.s * k, 0.02), 80);
      view.current = { s, cx: p.x - (x - el.clientWidth / 2) / s, cy: p.y + (y - el.clientHeight / 2) / s }; draw();
    };
    const onWheel = (e: WheelEvent) => { e.preventDefault(); const r = el.getBoundingClientRect(); zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0015)); };

    // Loupe: the same picture, ZOOM times closer, around the aim.
    const lctx = lp.current!.getContext("2d")!;
    const showLoupe = (x: number, y: number) => {
      const c = lp.current!, v = view.current!; c.style.display = "block";
      c.width = c.height = Math.round(LOUPE * dpr); lctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const p = toEN(v, x, y), lv: View = { cx: p.x, cy: p.y, s: v.s * ZOOM };
      const sx = el.clientWidth, sy = el.clientHeight;
      // paint() centres on the canvas size: shift so the aim lands in the middle of the loupe.
      lctx.save(); lctx.translate(LOUPE / 2 - sx / 2, LOUPE / 2 - sy / 2); paint(lctx, lv, sx, sy, false); lctx.restore();
      lctx.strokeStyle = "#22d3ee"; lctx.lineWidth = 2;
      lctx.beginPath(); lctx.moveTo(LOUPE / 2, LOUPE / 2 - 14); lctx.lineTo(LOUPE / 2, LOUPE / 2 + 14); lctx.moveTo(LOUPE / 2 - 14, LOUPE / 2); lctx.lineTo(LOUPE / 2 + 14, LOUPE / 2); lctx.stroke();
      c.style.left = `${Math.min(Math.max(x - LOUPE / 2, 4), sx - LOUPE - 4)}px`;
      c.style.top = `${y - 100 - LOUPE / 2 < 0 ? y + 40 : y - 100 - LOUPE / 2}px`;
    };
    const hideLoupe = () => { lp.current!.style.display = "none"; };

    const pts = new Map<number, { x: number; y: number }>();
    let start0: { x: number; y: number; t: number } | null = null, mode: "tap" | "pan" | "aim" | "pinch" = "tap", hold = 0, pinch0 = 0;
    const local = (e: PointerEvent) => { const r = el.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const onDown = (e: PointerEvent) => {
      if (e.pointerType === "mouse" && e.button !== 0 && e.button !== 1 && e.button !== 2) return;
      e.preventDefault(); el.setPointerCapture(e.pointerId);
      const p = local(e); pts.set(e.pointerId, p);
      if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch0 = Math.hypot(a!.x - b!.x, a!.y - b!.y); mode = "pinch"; clearTimeout(hold); hideLoupe(); return; }
      start0 = { ...p, t: performance.now() };
      mode = aimRef.current || (e.pointerType === "mouse" && e.button !== 0) ? "pan" : "tap";
      if (mode === "tap") hold = window.setTimeout(() => { if (mode === "tap" && start0) { mode = "aim"; showLoupe(start0.x, start0.y); } }, HOLD);
    };
    const onMove = (e: PointerEvent) => {
      const prev = pts.get(e.pointerId); if (!prev) return;
      const p = local(e); pts.set(e.pointerId, p);
      if (mode === "pinch" && pts.size === 2) {
        const [a, b] = [...pts.values()], d = Math.hypot(a!.x - b!.x, a!.y - b!.y);
        if (pinch0 > 0) zoomAt((a!.x + b!.x) / 2, (a!.y + b!.y) / 2, d / pinch0); pinch0 = d; return;
      }
      if (mode === "aim") { showLoupe(p.x, p.y); return; }
      if (mode === "tap" && start0 && Math.hypot(p.x - start0.x, p.y - start0.y) > SLOP) { mode = "pan"; clearTimeout(hold); }
      if (mode === "pan") { const v = view.current!; view.current = { ...v, cx: v.cx - (p.x - prev.x) / v.s, cy: v.cy + (p.y - prev.y) / v.s }; draw(); }
    };
    const onUp = (e: PointerEvent) => {
      const p = pts.get(e.pointerId); pts.delete(e.pointerId); clearTimeout(hold);
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
      if (mode === "pinch") { if (!pts.size) mode = "tap"; return; }
      hideLoupe();
      if (p && (mode === "tap" || mode === "aim")) pickRef.current(toEN(view.current!, p.x, p.y));
      start0 = null; mode = "tap";
    };
    const onCancel = (e: PointerEvent) => { pts.delete(e.pointerId); clearTimeout(hold); hideLoupe(); start0 = null; mode = "tap"; };
    const noMenu = (e: Event) => e.preventDefault();
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("pointerdown", onDown); el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp); el.addEventListener("pointercancel", onCancel); el.addEventListener("contextmenu", noMenu);
    (host as HTMLDivElement & { fitMap?: () => void }).fitMap = fit;
    if (centerRef) centerRef.current = () => (view.current ? toEN(view.current, el.clientWidth / 2, el.clientHeight / 2) : null);
    if (snapRef) snapRef.current = (en) => {
      try {
        const v = view.current; if (!v) return null;
        const S = 160, c = document.createElement("canvas"); c.width = c.height = S; const x = c.getContext("2d")!;
        const sx = el.clientWidth, sy = el.clientHeight;
        x.translate(S / 2 - sx / 2, S / 2 - sy / 2); paint(x, { cx: en.x, cy: en.y, s: v.s * 1.3 }, sx, sy, false); x.setTransform(1, 0, 0, 1, 0, 0);
        x.lineWidth = 3; x.strokeStyle = "#fff"; x.fillStyle = "#22d3ee"; x.beginPath(); x.arc(S / 2, S / 2, 8, 0, Math.PI * 2); x.fill(); x.stroke();
        return c.toDataURL("image/jpeg", 0.8);
      } catch { return null; }
    };
    return () => {
      ro.disconnect(); clearInterval(poll); clearTimeout(hold);
      el.removeEventListener("wheel", onWheel); el.removeEventListener("pointerdown", onDown); el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp); el.removeEventListener("pointercancel", onCancel); el.removeEventListener("contextmenu", noMenu);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => drawRef.current(), [marks]);

  const src3 = useSatStatus().using;
  const zoom = (k: number) => { const v = view.current; if (v) { view.current = { ...v, s: Math.min(Math.max(v.s * k, 0.02), 80) }; drawRef.current(); } };
  return (
    <div ref={box} className={`map-pick${expect ? " expect" : ""}`} onClick={(e) => e.stopPropagation()}>
      <canvas ref={cv} className="map-pick-cv" />
      <canvas ref={lp} className="map-pick-loupe" style={{ width: LOUPE, height: LOUPE }} />
      <div className="pane-tag">🛰️ Mapa{expect ? " — marque aqui o mesmo ponto" : ""}</div>
      <div className="map-pick-src" title="Fonte das imagens: troque em Mapa › Chaves">{src3 === "google" ? "Imagens ©Google" : "Imagens © Esri, Maxar, Earthstar Geographics"} · trocar em Mapa › Chaves</div>
      <div className="map-pick-zoom">
        <button className="icon sm" aria-label="Aproximar" onClick={() => zoom(1.5)}>+</button>
        <button className="icon sm" aria-label="Afastar" onClick={() => zoom(1 / 1.5)}>−</button>
        <button className="icon sm" aria-label="Enquadrar o mapa" onClick={() => (box.current as (HTMLDivElement & { fitMap?: () => void }) | null)?.fitMap?.()}>⌂</button>
      </div>
    </div>
  );
}
