// Sketches and measures made in the Tour virtual come back here: at once when the project is open in some tab, or when
// it is opened later. They join the project's list and are saved with it; only then does the box they came in go away.
import { useCallback, useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import type { Sketch } from "./lib/sketch";
import { clearNotes, readNotes, talk, type NotesTalk } from "./lib/tour-link";

export function useTourNotes({ project, ready, setSketches, say }: { project: string; /** the project's own list is already on the screen */ ready: boolean; setSketches: Dispatch<SetStateAction<Sketch[]>>; say: (t: string, k?: "ok" | "warn" | "err") => void }) {
  const got = useRef<{ project: string; rev: number } | null>(null), done = useRef(new Map<string, string>());
  const take = useCallback(async () => {
    if (!ready) return;
    try {
      const n = await readNotes(project); if (!n || (got.current?.project === project && got.current.rev === n.rev)) return;
      // What was already taken and has not changed since is left alone: it may have been edited here.
      const put = Object.values(n.put).filter((s) => { const k = `${project}/${s.id}`, j = JSON.stringify(s); if (done.current.get(k) === j) return false; done.current.set(k, j); return true; }), del = new Set(n.del);
      got.current = { project, rev: n.rev };
      setSketches((l) => { const by = new Map(put.map((s) => [s.id, s])), left = l.filter((s) => !del.has(s.id)).map((s) => { const x = by.get(s.id); by.delete(s.id); return x ?? s; }); return [...left, ...by.values()]; });
      const c = talk(); c?.postMessage({ got: project, rev: n.rev } satisfies NotesTalk); c?.close();
      const fresh = put.length; if (fresh) say(`🚶 ${fresh === 1 ? "1 anotação recebida" : `${fresh} anotações recebidas`} do Tour virtual (estão na lista de rascunhos).`);
    } catch { /* storage unavailable: nothing to take */ }
  }, [project, ready, setSketches, say]);
  useEffect(() => {
    void take(); const c = talk(), f = () => { if (!document.hidden) void take(); };
    if (c) c.onmessage = (e: MessageEvent<NotesTalk>) => { if ("notes" in e.data && e.data.notes === project) void take(); };
    window.addEventListener("focus", f); document.addEventListener("visibilitychange", f);
    return () => { c?.close(); window.removeEventListener("focus", f); document.removeEventListener("visibilitychange", f); };
  }, [take, project]);
  /** To be called when the project was written: `at` = what `mark()` said when the writing began. */
  const mark = useCallback(() => got.current, []);
  const saved = useCallback(async (at: { project: string; rev: number } | null) => { if (!at) return; try { await clearNotes(at.project, at.rev); } catch { /* tried again at the next save */ } }, []);
  return { mark, saved };
}
