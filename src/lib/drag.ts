// Floating windows: drag a panel by its title bar; the place is remembered per panel (localStorage) and kept inside
// its parent. Double-click on the bar puts it back where it started.
import { useCallback, useEffect, useRef, useState, type PointerEvent as RPE } from "react";

export function useDraggable(key: string, on = true) {
  const [pos, setPos] = useState<{ x: number; y: number }>(() => { try { return JSON.parse(localStorage.getItem(`ifm-drag-${key}`) ?? "") as { x: number; y: number }; } catch { return { x: 0, y: 0 }; } });
  const ref = useRef<HTMLElement | null>(null), drag = useRef<{ sx: number; sy: number; x: number; y: number } | null>(null);
  const clamp = useCallback((x: number, y: number) => {
    const el = ref.current, par = el?.offsetParent as HTMLElement | null;
    if (!el || !par) return { x, y };
    const l = el.offsetLeft, t = el.offsetTop, w = el.offsetWidth, h = el.offsetHeight;
    return { x: Math.min(Math.max(x, -l), par.clientWidth - l - Math.min(w, 120)), y: Math.min(Math.max(y, -t), par.clientHeight - t - 32) + 0 * h };
  }, []);
  useEffect(() => { try { localStorage.setItem(`ifm-drag-${key}`, JSON.stringify(pos)); } catch { /* private mode */ } }, [key, pos]);
  useEffect(() => { if (on) setPos((p) => clamp(p.x, p.y)); }, [on, clamp]);
  const onDown = (e: RPE<HTMLElement>) => {
    if (!on || e.button !== 0 || (e.target as HTMLElement).closest("button, input, select, a, label")) return;
    drag.current = { sx: e.clientX, sy: e.clientY, x: pos.x, y: pos.y };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); e.preventDefault();
  };
  const onMove = (e: RPE<HTMLElement>) => { const d = drag.current; if (d) setPos(clamp(d.x + e.clientX - d.sx, d.y + e.clientY - d.sy)); };
  const onUp = () => { drag.current = null; };
  return {
    ref: (el: HTMLElement | null) => { ref.current = el; },
    style: on && (pos.x || pos.y) ? { transform: `translate(${pos.x}px, ${pos.y}px)` } : undefined,
    handle: on ? { onPointerDown: onDown, onPointerMove: onMove, onPointerUp: onUp, onPointerCancel: onUp, onDoubleClick: () => setPos({ x: 0, y: 0 }), style: { cursor: "move", touchAction: "none" as const }, title: "Arraste para mover a janela · duplo clique: volta ao lugar" } : {},
  };
}
