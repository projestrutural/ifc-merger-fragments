// "Tour virtual": opens IFC Visita 3D (a separate app, with its own repository and address) with the models of this
// project, already converted. Both apps are served from projestrutural.github.io, so they share this browser's storage:
// the package goes into IndexedDB (format in lib/tour-link.ts, the same file as in the visit) and the visit opens with
// ?tour=<id>. Nothing is uploaded, and each app keeps working on its own.
import ToolIcon from "./ToolIcon";
import type { Model } from "./model";
import type { Sketch } from "./lib/sketch";
import { dropOtherTours, putTour, TOUR_VERSION, type Tour, type TourModel } from "./lib/tour-link";
import { hintsOf } from "./lib/lean";
import { defaultFilters, EMPTY_FILTERS } from "./lib/ifc-categories";

const VISIT = "https://projestrutural.github.io/ifc-visita-3d/";
/** Where both apps are at the same address, side by side: GitHub Pages, Cloudflare Pages (cloudflare/), the domain of the company, or here. */
const SIDE_BY_SIDE = /^(projestrutural\.github\.io|([a-z0-9-]+\.)?ifc-merger-view\.pages\.dev|app\.projestrutural\.com\.br|localhost)$/;

export default function TourButton({ inside, models, site, project, projectId, sketches, say }: { /** with a server the tour opens on this screen, with link and presentation */ inside?: () => void; models: Model[]; site: () => Tour["site"]; project: string; projectId: string; sketches: Sketch[]; say: (t: string, k?: "ok" | "warn" | "err") => void }) {
  const shown = models.filter((m) => m.visible && m.frag);
  const go = async () => {
    if (!shown.length) return;
    if (inside) { inside(); return; }
    const here = new URL(location.href);
    // Only on the same site can the visit read the package (a copy on this computer opens the visit empty).
    if (!SIDE_BY_SIDE.test(here.hostname)) { window.open(VISIT, "_blank"); say("🚶 O Tour virtual só recebe os modelos quando o aplicativo está no site dele. Abri a visita sem modelos.", "warn"); return; }
    const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    const base: Omit<Tour, "models" | "state"> = {
      v: TOUR_VERSION, id, made: Date.now(), title: project, back: here.href,
      theme: document.documentElement.dataset.theme === "dark" ? "dark" : "light",
      site: site(), project: projectId, sketches,
    };
    const url = new URL("../ifc-visita-3d/", here); url.searchParams.set("tour", id);
    try {
      // "preparing" first, so the visit (opened at once, while the click still lets a tab open) waits for the models.
      await putTour({ ...base, state: "preparing", models: [] });
      const w = window.open(url.href, "_blank");
      if (!w) say("🚶 O navegador bloqueou a nova aba do Tour virtual: permita janelas deste site e toque de novo.", "warn");
      say(`🚶 Preparando o Tour virtual com ${shown.length} ${shown.length === 1 ? "modelo" : "modelos"}…`);
      const list: TourModel[] = [];
      for (const m of shown) list.push({
        key: m.id, name: m.name, size: m.size, frag: m.frag!, placement: m.placement,
        filters: m.filters ?? (m.meta ? defaultFilters(m.meta).filters : EMPTY_FILTERS),
        hints: await hintsOf(m),
      });
      await putTour({ ...base, state: "ready", models: list });
      await dropOtherTours(id);
      const left = models.filter((m) => m.visible && !m.frag).length;
      say(`🚶 Tour virtual aberto em outra aba com ${list.length} ${list.length === 1 ? "modelo" : "modelos"}, nas posições e com os filtros deste projeto.${left ? ` ${left} em carregamento leve ficaram de fora: use Gerar 3D antes.` : ""}`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      try { await putTour({ ...base, state: "failed", error: msg, models: [] }); } catch { /* storage unavailable */ }
      say(`⚠️ Não foi possível preparar o Tour virtual: ${msg}`, "err");
    }
  };
  return <button disabled={!shown.length} title={inside ? "Andar por dentro dos modelos" : "Andar por dentro dos modelos no IFC Visita 3D (abre em outra aba)"} onClick={() => void go()}><ToolIcon name="tour" />Tour virtual</button>;
}
