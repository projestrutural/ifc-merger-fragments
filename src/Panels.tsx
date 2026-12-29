// Resizable Log and side panel (IFC Merger Online: the Log grows by dragging its top edge; the side panel can be
// hidden and its width dragged). Sizes stay in this browser.
import ToolIcon from "./ToolIcon";
import { lazy, Suspense, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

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

/** Whether the window of the models was left open (a phone always starts with it folded, so the 3D has the screen). */
export const sideOpen = () => { if (typeof matchMedia === "function" && matchMedia("(max-width: 767px)").matches) return false; try { return localStorage.getItem("ifm-side-hidden") !== "1"; } catch { return true; } };
/** Floating window of the models, elements and materials. Folded, it is a floating "☰" button; it is dragged by its top bar. */
export function SideWindow({ open, setOpen, busy, children }: { open: boolean; setOpen: (o: boolean) => void; /** a model waits for its 3D: dot on the button */ busy: boolean; children: ReactNode }) {
  // Where it was dragged to. The styles keep it inside the view and always above the tool bar (--dx, --dy).
  const key = typeof matchMedia === "function" && matchMedia("(max-width: 767px)").matches ? "ifm-side-pos-m" : "ifm-side-pos";
  const [pos, setPos] = useState<[number, number]>(() => { try { const p = JSON.parse(localStorage.getItem(key) ?? "") as number[]; return [Number(p[0]) || 0, Number(p[1]) || 0]; } catch { return [0, 0]; } }), from = useRef(pos), now = useRef(pos); now.current = pos;
  const store = () => { try { localStorage.setItem(key, JSON.stringify(now.current)); } catch { /* private mode */ } };
  const move = useDrag((dx, dy) => { const b = el.current?.offsetParent as HTMLElement | null, W = b?.clientWidth ?? innerWidth, H = b?.clientHeight ?? innerHeight; now.current = [Math.max(-16, Math.min(W - 260, from.current[0] + dx)), Math.max(-50, Math.min(H - 300, from.current[1] + dy))]; setPos(now.current); }, store);
  const w = useRef(get("ifm-side-w", 300)), base = useRef(w.current), el = useRef<HTMLElement | null>(null);
  const apply = () => el.current?.style.setProperty("--side-w", `${w.current}px`);
  useEffect(apply);
  const down = useDrag((dx) => { w.current = Math.min(window.innerWidth * 0.6, Math.max(240, base.current + dx)); apply(); }, () => put("ifm-side-w", w.current));
  /** By its own buttons it is a choice to remember; folded by another tool, only for now. */
  const choose = (o: boolean) => { try { localStorage.setItem("ifm-side-hidden", o ? "0" : "1"); } catch { /* private mode */ } setOpen(o); };
  return (
    <>
      {!open && <button className="card side-btn" aria-expanded={false} aria-label="Abrir modelos, elementos e materiais" title="Modelos, elementos e materiais" onClick={(e) => { e.stopPropagation(); choose(true); }}>
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><path d="M4 6.5h16M4 12h16M4 17.5h16" /></svg>{busy && <i title="Há modelo sem 3D" />}</button>}
      <aside ref={el} style={{ "--dx": `${pos[0]}px`, "--dy": `${pos[1]}px` } as CSSProperties} className={`card side ${open ? "" : "closed"}`} onClick={(e) => e.stopPropagation()}>
        <div className="side-bar" title="Arraste para mover a janela · duplo clique: volta ao lugar" onPointerDown={(e) => { if ((e.target as HTMLElement).closest("button")) return; from.current = pos; move(e); }} onDoubleClick={() => { now.current = [0, 0]; setPos([0, 0]); store(); }}><span className="side-grab" aria-hidden /><button className="icon sm" aria-label="Recolher a janela" title="Recolher no botão ☰" onClick={() => choose(false)}>✕</button></div>
        <div className="side-grip" role="separator" aria-label="Redimensionar a janela" title="Arraste para mudar a largura" onPointerDown={(e) => { base.current = w.current; down(e); }} />
        {children}
      </aside>
    </>
  );
}

/** Phone: hides the bar, panel and Log to give the whole screen to the 3D; the same button brings them back. */
export function ZenButton() {
  const [on, setOn] = useState(false);
  useEffect(() => { document.body.classList.toggle("zen", on); }, [on]);
  return <button className={`card zen-btn ${on ? "on" : ""}`} aria-pressed={on} aria-label={on ? "Mostrar controles" : "Ampliar a vista"} title={on ? "Mostrar controles" : "Ampliar a vista"} onClick={(e) => { e.stopPropagation(); setOn((v) => !v); }}><ToolIcon name={on ? "reduzir" : "ampliar"} /></button>;
}
