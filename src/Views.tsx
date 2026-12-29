// "Salvar vista": a place and angle of the camera with what was in sight, kept in the list of sketches without any drawing.
// Applying one changes the models on the screen (on or off, see-through, filters, section box); "Voltar como estava" undoes it.
import { useCallback, useEffect, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { Model } from "./model";
import type { Viewer } from "./viewer";
import type { SectionState } from "./SectionPanel";
import { EMPTY_FILTERS, type ElementFilters } from "./lib/ifc-categories";
import { fitAspect, isView, STATUS_COLOR, viewSketch, type SavedView, type Sketch } from "./lib/sketch";
import ToolIcon from "./ToolIcon";

interface Args {
  viewer: MutableRefObject<Viewer | null>; modelsRef: MutableRefObject<Model[]>; patch: (id: string, p: Partial<Model>) => void;
  sketches: Sketch[]; setSketches: Dispatch<SetStateAction<Sketch[]>>; section: SectionState | null; setSection: (s: SectionState | null) => void;
  applyFilters: (m: Model, f: ElementFilters) => Promise<void>; setOpacity: (m: Model, o: number) => void; setGhost: (m: Model, ids: number[]) => void; /** the models, not the result, on the screen and nothing selected */ ready: () => Promise<void>;
  say: (t: string, k?: "ok" | "warn" | "err") => void; /** opened by a link: the list shows by itself */ guest: boolean; /** the scene of the link is complete */ loaded: boolean;
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function useViews(a: Args) {
  const ar = useRef(a); ar.current = a;
  const [open, setOpen] = useState(false), [at, setAt] = useState<string | null>(null), before = useRef<SavedView | null>(null), [away, setAway] = useState(false), queue = useRef<Promise<void>>(Promise.resolve());
  const list = a.sketches.filter(isView);
  const take = (mini: boolean): SavedView | null => {
    const { viewer, modelsRef, section } = ar.current, v = viewer.current; if (!v) return null;
    return { cam: { ...v.camView(), aspect: v.camera.aspect, fov: v.camera.fov }, ...(mini ? { mini: v.mini() } : {}), corte: section,
      modelos: Object.fromEntries(modelsRef.current.filter((m) => m.frag).map((m) => [m.id, { on: m.visible, opacity: m.opacity, filters: m.filters ?? EMPTY_FILTERS, ghost: m.ghost }])) };
  };
  const apply = async (s: SavedView) => {
    const { viewer, modelsRef, patch } = ar.current; await ar.current.ready();
    for (const m of modelsRef.current.slice()) {
      const k = s.modelos?.[m.id]; if (!k || !m.frag) continue; // models added later stay as they are
      if (m.visible !== k.on) { patch(m.id, { visible: k.on }); viewer.current?.setVisible(m.id, k.on); }
      if (m.opacity !== k.opacity) ar.current.setOpacity(m, k.opacity);
      if (k.filters && !same(m.filters ?? EMPTY_FILTERS, k.filters)) await ar.current.applyFilters(m, k.filters);
      if (k.ghost && !same(m.ghost, k.ghost)) ar.current.setGhost(m, k.ghost);
    }
    if (s.modelos) ar.current.setSection((s.corte as SectionState | null | undefined) ?? null);
    // A place inside the building keeps its spot: backing off to fit a narrow screen would go through the walls.
    const v = viewer.current; if (v) { const f = s.cam.fov; if (f && Math.abs(v.camera.fov - f) > 0.01) { v.camera.fov = Math.max(20, Math.min(90, f)); v.camera.updateProjectionMatrix(); } const g = s.tour ? s.cam : fitAspect(s.cam, v.camera.aspect, v.camera.fov); v.setView(g.position, g.target); }
  };
  const run = (f: () => Promise<void>) => (queue.current = queue.current.then(f).catch((e) => ar.current.say(`⚠️ A vista não abriu por completo: ${e instanceof Error ? e.message : e}`, "warn")));
  const go = useCallback((id: string) => { void run(async () => { const s = ar.current.sketches.find((x) => x.id === id); if (!s || !isView(s)) return; if (!before.current) { before.current = take(false); setAway(true); } setAt(id); await apply(s.view); }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const back = () => run(async () => { const b = before.current; before.current = null; setAway(false); setAt(null); if (b) await apply(b); });
  const save = (): string | null => { const v = take(true); if (!v) return null; const s = viewSketch(v, ar.current.sketches); ar.current.setSketches((l) => [...l, s]); setAt(s.id); before.current = null; setAway(false); return s.id; };
  const renew = (id: string) => { const v = take(true); if (v) { ar.current.setSketches((l) => l.map((x) => (x.id === id ? { ...x, points: [v.cam.target], view: v } : x))); setAt(id); before.current = null; setAway(false); ar.current.say("🔖 Vista atualizada.", "ok"); } };
  /** Another project: what was before belongs to the old one. */
  const reset = () => { before.current = null; setAway(false); setAt(null); setOpen(false); };
  // Whoever comes by a link finds the list open, once.
  const shown = useRef(false), n = list.length;
  useEffect(() => { if (!a.guest || !a.loaded || shown.current || !n) return; shown.current = true; setOpen(true); }, [a.guest, a.loaded, n]);
  useEffect(() => { if (!n) setOpen(false); if (at && !list.some((s) => s.id === at)) setAt(null); }, [n, at]); // eslint-disable-line react-hooks/exhaustive-deps
  return { list, open, setOpen, at, away, go, back, save, renew, reset, take, /** the same, for a place that is not in the list */ show: (s: SavedView) => run(() => apply(s)) };
}
export type ViewsApi = ReturnType<typeof useViews>;

/** What a saved view hides, in few words. */
function what(v: SavedView): string {
  const l = Object.values(v.modelos ?? {}), off = l.filter((m) => !m.on).length, thin = l.filter((m) => m.on && (m.opacity < 1 || m.ghost?.length)).length;
  return [v.tour ? "Tour virtual" : "", off ? `${off} ${off > 1 ? "modelos ocultos" : "modelo oculto"}` : "", thin ? "transparências" : "", v.corte ? "corte" : ""].filter(Boolean).join(" · ");
}
export function ViewsPanel({ api, onEdit }: { api: ViewsApi; onEdit: (id: string) => void }) {
  const { list, at } = api, i = list.findIndex((s) => s.id === at), box = useRef<HTMLUListElement>(null);
  const step = (d: number) => api.go(list[i < 0 ? (d > 0 ? 0 : list.length - 1) : (i + d + list.length) % list.length]!.id);
  useEffect(() => { box.current?.querySelector(".on")?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [at]);
  if (!api.open || !list.length) return null;
  return (
    <div className="card views-panel" role="region" aria-label="Vistas salvas" onClick={(e) => e.stopPropagation()}>
      <div className="sel-head"><b>Vistas salvas <span className="muted">{i < 0 ? list.length : `${i + 1} de ${list.length}`}</span></b>
        <span className="views-nav"><button className="icon sm" aria-label="Vista anterior" onClick={() => step(-1)}>‹</button><button className="icon sm" aria-label="Próxima vista" onClick={() => step(1)}>›</button><button className="icon sm" aria-label="Fechar a lista de vistas" onClick={() => api.setOpen(false)}>✕</button></span></div>
      <ul ref={box}>
        {list.map((s) => (
          <li key={s.id} className={s.id === at ? "on" : ""}>
            <button className="views-go" aria-current={s.id === at} onClick={() => api.go(s.id)}>
              {s.view.mini ? <img src={s.view.mini} alt="" /> : <span className="views-none"><ToolIcon name="vistas" /></span>}
              <span className="views-txt"><b>{s.text || "Vista"}</b>{s.comment?.trim() && <span className="views-cmt">{s.comment}</span>}<small className="muted">{s.status && <i style={{ background: STATUS_COLOR[s.status] }} />}{[s.status, what(s.view)].filter(Boolean).join(" · ")}</small></span>
            </button>
            <button className="icon sm" title="Editar nome e comentário" aria-label={`Editar ${s.text || "vista"}`} onClick={() => onEdit(s.id)}>✎</button>
          </li>
        ))}
      </ul>
      {api.away && <button className="ghost views-back" title="Volta aos modelos, transparências, corte e posição de antes de abrir as vistas" onClick={() => void api.back()}>↶ Voltar como estava</button>}
    </div>
  );
}
