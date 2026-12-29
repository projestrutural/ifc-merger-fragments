// Back to where one was. The page can be loaded again by accident, and then the models open as in the link, or not at all when they are of a project of this browser.
// What was on the screen stays here (camera, models on and off, see-through, filters, section box, chosen element) and is offered when the same link or project comes back.
// Who presents: while the question is open nothing goes out, so that the others stay with what they were seeing. The Tour virtual does the same for itself.
import { useEffect, useRef, useState, type MutableRefObject } from "react";
import type { Model } from "./model";
import type { SavedView } from "./lib/sketch";
import type { StoredProject } from "./lib/store";
import { keepPoint, lastPoint } from "./lib/tour-link";
import type { ViewsApi } from "./Views";

/** The models go by file name, size and turn: in a link their ids are new each time. */
interface Place { view: Omit<SavedView, "modelos">; modelos: Record<string, NonNullable<SavedView["modelos"]>[string]>; el?: { m: string; id: number }; tint: boolean }
const names = (l: Model[]) => { const n = new Map<string, number>(); return l.map((m) => { const k = `${m.name}|${m.size}`, i = n.get(k) ?? 0; n.set(k, i + 1); return `${k}|${i}`; }); };
interface Args {
  /** link this page came by */ code: string | null; project: string; /** last project of this browser, not open yet */ resume: StoredProject | null; reopen: (p: StoredProject) => Promise<void>;
  modelsRef: MutableRefObject<Model[]>; /** every model is on the screen */ loaded: boolean; /** in the Tour virtual */ tour: boolean; /** follows somebody else's presentation */ guest: boolean; presents: boolean;
  views: Pick<ViewsApi, "take" | "show">; picked: { modelId: string; localId: number } | null; pick: (modelId: string, localId: number) => Promise<void>; tint: boolean; applyTint: (on: boolean) => Promise<void>; held: MutableRefObject<boolean>; say: (t: string, k?: "ok" | "warn" | "err") => void;
}
export function useReturn(a: Args) {
  const ar = useRef(a); ar.current = a;
  const [point, setPoint] = useState<{ v: Place; project?: StoredProject } | null>(() => { const p = a.code ? lastPoint(`v:${a.code}`) : undefined; return p ? { v: p.v as Place } : null; }), [busy, setBusy] = useState(false), first = useRef(true);
  if (first.current) { first.current = false; a.held.current = !!point; }
  const close = () => { setPoint(null); ar.current.held.current = false; };
  // At the start page: the project that was open.
  useEffect(() => { if (a.code || busy) return; const p = a.resume ? lastPoint(`p:${a.resume.id}`) : undefined; if (p) { setPoint({ v: p.v as Place, project: a.resume! }); a.held.current = true; } else if (point?.project) close(); }, [a.resume?.id, a.code]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (a.guest && point) close(); }, [a.guest]); // eslint-disable-line react-hooks/exhaustive-deps
  // The tour asks for itself, and what it shows has to go out.
  useEffect(() => { if (a.tour) a.held.current = false; }, [a.tour]); // eslint-disable-line react-hooks/exhaustive-deps

  const key = a.code ? `v:${a.code}` : `p:${a.project}`, still = a.loaded && !a.tour && !a.guest && !point && !busy, now = useRef<() => void>(() => undefined);
  const read = (): Place | null => {
    const { views, modelsRef, picked, tint } = ar.current, s = views.take(false); if (!s?.modelos) return null; const l = modelsRef.current, k = names(l), { modelos, ...view } = s;
    return { view, modelos: Object.fromEntries(l.flatMap((m, i) => (modelos[m.id] ? [[k[i]!, modelos[m.id]!]] : []))), tint, ...(picked ? { el: { m: k[l.findIndex((m) => m.id === picked.modelId)] ?? "", id: picked.localId } } : {}) };
  };
  useEffect(() => {
    if (!still) return; let base = "", was = "";
    // What the link or the project opens with is not a place to go back to.
    const ready = setTimeout(() => { base = was = JSON.stringify(read()); }, 1800);
    const keep = now.current = () => { if (!base) return; const p = read(), j = JSON.stringify(p); if (!p || j === was) return; was = j; keepPoint(key, p); };
    const t = setInterval(keep, 1500); window.addEventListener("pagehide", keep); return () => { clearTimeout(ready); clearInterval(t); window.removeEventListener("pagehide", keep); now.current = () => undefined; };
  }, [still, key]); // eslint-disable-line react-hooks/exhaustive-deps

  const back = async () => {
    const p = point!; setBusy(true); setPoint(null);
    try {
      if (p.project) { await ar.current.reopen(p.project); await new Promise((ok) => setTimeout(ok, 400)); }
      const { modelsRef, views, applyTint, pick } = ar.current, l = modelsRef.current, k = names(l), id = (n: string) => l[k.indexOf(n)]?.id;
      await views.show({ ...p.v.view, modelos: Object.fromEntries(Object.entries(p.v.modelos).flatMap(([n, m]) => { const i = id(n); return i ? [[i, m]] : []; })) });
      if (ar.current.tint !== p.v.tint) await applyTint(p.v.tint);
      const e = p.v.el && id(p.v.el.m); if (e) { await new Promise((ok) => setTimeout(ok, 0)); await pick(e, p.v.el!.id); }
    } catch (e) { ar.current.say(`⚠️ Não foi possível voltar por completo: ${e instanceof Error ? e.message : e}`, "warn"); }
    ar.current.held.current = false; setBusy(false);
  };
  if (!point || a.tour || a.guest || (!point.project && !a.loaded)) return null;
  return <div className="card return-card" role="alertdialog" aria-label="Voltar ao último ponto">
    <b>Voltar ao último ponto{point.project ? ` de “${point.project.title}”` : ""}?</b>
    <p className="muted small">A página foi aberta de novo. Voltam a posição da câmera, os modelos ligados, as transparências, os cortes e o elemento selecionado.{a.presents ? " Quem acompanha a apresentação continua com o que estava vendo até você escolher." : ""}</p>
    <button className="primary sm wide" autoFocus onClick={() => void back()}>Voltar ao último ponto</button><button className="ghost-btn wide" onClick={close}>Começar do início</button>
  </div>;
}
