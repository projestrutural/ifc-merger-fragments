// Tour virtual drawn by Unreal Engine 5.9 in the browser: a Premium extra, off by default. The engine is a separate site (built on Windows
// from ifc-visita-3d/unreal) at the same address, so it reads the scene the tour leaves in this browser. This side only says whether it
// is installed and whether the person may use it.
import { useMemo, useRef } from "react";
import { useServer } from "./context";
import type { UnrealGate } from "./useTour";

const HOME = () => new URL("../ifc-tour-unreal/", document.baseURI);
let found: Promise<string | null> | null = null;
/** The engine leaves a small file saying it is there and which scenes it reads. */
const find = () => (found ??= (async () => {
  try { const r = await fetch(new URL("ifc-tour.json", HOME()), { cache: "no-cache" }); if (!r.ok) return null; const j = await r.json() as { cena?: number; pagina?: string }; return j.cena === 1 ? new URL(j.pagina ?? "index.html", HOME()).href : null; }
  catch { return null; }
})());
export function useUnreal(): UnrealGate {
  const { info, premium } = useServer(), cur = useRef(info); cur.current = info;
  return useMemo(() => ({ motor: find, team: () => !!cur.current?.equipe, allowed: () => premium("unreal") }), [premium]);
}
