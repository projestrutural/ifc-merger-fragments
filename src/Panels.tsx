// Resizable Log and side panel (IFC Merger Online: the Log grows by dragging its top edge; the side panel can be
// hidden and its width dragged). Sizes stay in this browser.
import ToolIcon from "./ToolIcon";
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";

const Manual = lazy(() => import("./ManualPage"));
/** Ajuda inside the app, over the 3D: the models stay loaded and "Aplicativo" closes it. */
export function HelpOverlay({ onClose }: { onClose: () => void }) {
  return <div className="help-overlay"><Suspense fallback={<div className="muted" style={{ padding: 24 }}>Abrindo o manual…</div>}><Manual onClose={onClose} /></Suspense></div>;
}

export interface LogLine { t: string; text: string; kind?: "ok" | "warn" | "err" }
const get = (k: string, d: number) => { try { const v = Number(localStorage.getItem(k)); return Number.isFinite(v) && v > 0 ? v : d; } catch { return d; } };
const put = (k: string, v: number) => { try { localStorage.setItem(k, String(Math.round(v))); } catch { /* private mode */ } };

/** Drag on an edge: calls move with the pointer delta (px) from where the drag began. */
function useDrag(move: (dx: number, dy: number) => void, end: () => void) {
  return (e: React.PointerEvent) => {
    e.preventDefault(); e.stopPropagation();
    const x0 = e.clientX, y0 = e.clientY, el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const mv = (ev: PointerEvent) => move(ev.clientX - x0, ev.clientY - y0);
    const up = () => { el.removeEventListener("pointermove", mv); el.removeEventListener("pointerup", up); end(); };
    el.addEventListener("pointermove", mv); el.addEventListener("pointerup", up);
  };
}

export function LogBox({ log, open, setOpen }: { log: LogLine[]; open: boolean; setOpen: (f: (o: boolean) => boolean) => void }) {
  const phone = typeof matchMedia === "function" && matchMedia("(max-width: 767px)").matches;
  // Phone: the open Log rises from the bottom like a sheet, half the screen by default; its top edge is dragged.
  const [h, setH] = useState(() => get(phone ? "ifm-log-h-m" : "ifm-log-h", phone ? Math.round(window.innerHeight * 0.5) : 220));
  const key = phone ? "ifm-log-h-m" : "ifm-log-h", def = phone ? Math.round(window.innerHeight * 0.5) : 220;
  const start = useRef(h); start.current = h;
  const base = useRef(h);
  const down = useDrag((_dx, dy) => setH(Math.min(window.innerHeight * (phone ? 0.85 : 0.7), Math.max(80, base.current - dy))), () => put(key, start.current));
  return (
    <div className={`card log ${open ? "open" : ""}`} onClick={(e) => e.stopPropagation()}>
      {open && <div className="log-grip" role="separator" aria-label="Redimensionar o Log" title="Arraste para mudar a altura do Log" onPointerDown={(e) => { base.current = h; down(e); }} onDoubleClick={() => { setH(def); put(key, def); }} />}
      <button className="loghead" onClick={() => setOpen((o) => !o)}>{open ? "▾" : "▸"} Log · {log.length} mensagens{!open && log.length ? ` — ${log[log.length - 1]!.text}` : ""}</button>
      {!open && log.length > 0 && <div className="log-last" onClick={() => setOpen(() => true)}>{log.slice(-2).reverse().map((l, i) => <div key={i} className={l.kind}>{l.text}</div>)}</div>}
      {open && <div className="logbody" style={phone ? { height: h, maxHeight: "none" } : { maxHeight: h }}>{[...log].reverse().map((l, i) => <div key={i} className={l.kind}>{l.t} · {l.text}</div>)}</div>}
    </div>
  );
}

/** Folds or opens the side panel from elsewhere. */
export const foldSide = (on: boolean) => window.dispatchEvent(new CustomEvent("ifm-side", { detail: on }));
/** Width grip and hide button for the side panel (desktop); acts on the panel that contains it. */
export function SideGrip() {
  const ref = useRef<HTMLDivElement>(null);
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem("ifm-side-hidden") === "1"; } catch { return false; } });
  // Folded by another tool (foldSide): only for now, not a choice to remember.
  useEffect(() => { const h = (e: Event) => { const on = (e as CustomEvent<boolean>).detail; setHidden((v) => (v === on ? v : on)); }; window.addEventListener("ifm-side", h); return () => window.removeEventListener("ifm-side", h); }, []);
  const w = useRef(get("ifm-side-w", 300)), base = useRef(w.current);
  const apply = () => { const p = ref.current?.parentElement; if (p) p.style.setProperty("--side-w", `${w.current}px`); };
  useEffect(() => { apply(); ref.current?.parentElement?.classList.toggle("side-hidden", hidden); }, [hidden]);
  const down = useDrag((dx) => { w.current = Math.min(window.innerWidth * 0.6, Math.max(240, base.current + dx)); apply(); }, () => put("ifm-side-w", w.current));
  return (
    <div ref={ref} className="side-grip-wrap">
      {!hidden && <div className="side-grip" role="separator" aria-label="Redimensionar o painel" title="Arraste para mudar a largura" onPointerDown={(e) => { base.current = w.current; down(e); }} />}
      <button className="side-hide" aria-label={hidden ? "Mostrar painel" : "Ocultar painel"} title={hidden ? "Mostrar painel" : "Ocultar painel"} onClick={() => { try { localStorage.setItem("ifm-side-hidden", hidden ? "0" : "1"); } catch { /* private mode */ } setHidden(!hidden); }}>{hidden ? "»" : "«"}</button>
    </div>
  );
}

/** Tool bar. On a phone it folds into one "☰ Ferramentas" button that opens a vertical list; picking a tool
 *  folds it again so the 3D stays free (the "Cor por modelo" box keeps it open). */
export function ToolDock({ children, onTool }: { children: ReactNode; /** any tool but the models one */ onTool: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`card toolbar${open ? " open" : ""}`} onClick={(e) => {
      e.stopPropagation();
      const b = (e.target as HTMLElement).closest("button");
      if (b && !b.classList.contains("dock-btn") && !b.classList.contains("zen-btn")) { setOpen(false); if (!b.dataset["models"]) onTool(); }
    }}>
      <button className="dock-btn" aria-expanded={open} aria-label={open ? "Recolher ferramentas" : "Abrir ferramentas"} onClick={() => setOpen((o) => !o)}>{open ? "✕ Fechar" : "☰ Ferramentas"}</button>
      {children}
    </div>
  );
}

/** Phone: hides the bar, panel and Log to give the whole screen to the 3D; the same button brings them back. */
export function ZenButton() {
  const [on, setOn] = useState(false);
  useEffect(() => { document.body.classList.toggle("zen", on); }, [on]);
  return <button className={`zen-btn ${on ? "on" : ""}`} aria-pressed={on} aria-label={on ? "Mostrar controles" : "Ampliar a vista"} title={on ? "Mostrar controles" : "Ampliar a vista"} onClick={() => setOn((v) => !v)}><ToolIcon name={on ? "reduzir" : "ampliar"} /></button>;
}
