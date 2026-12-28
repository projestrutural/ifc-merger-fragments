// The account for the Tour virtual opened by itself (ifc-visita-3d, same address): signing in, the quota and the sending of the
// pictures are the ones of IFC Merger, in a see-through page that the tour keeps in a frame and shows only when it has a question.
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { FromVisit, SharePack, ToVisit } from "./lib/tour-link";
import { ServerProvider, useServer } from "./server/context";
import { answerRoom, answerShare, dropLink, linkOfTour } from "./server/make-link";
import ShareDialog, { keepPin } from "./server/ShareDialog";
import { findLive, newSession, storeLive, type LiveSession } from "./server/useShare";
import { answerBus, type BusGate } from "./server/bus";
import { usePhotos } from "./server/usePhotos";
import { answerPhotos } from "./server/useTour";
import "./styles.css";

document.documentElement.dataset.theme = new URLSearchParams(location.search).get("tema") === "dark" ? "dark" : "light";
type Say<T> = T extends unknown ? Omit<T, "ifcTour"> : never;
const post = (m: Say<ToVisit>) => window.parent.postMessage({ ifcTour: 1, ...m }, location.origin);

/** This page has no scene to conduct: the presentation is made here, kept for this tab and goes on where the link opens. */
async function startHere(team: ReturnType<typeof useServer>["team"], code: string) {
  let s = findLive((x) => x.code === code && !!x.pin); if (!s) { s = { code, ...await team<Omit<LiveSession, "code" | "sessao">>(`links/${code}/apresentar`, {}), sessao: newSession() }; storeLive(s); keepPin(code, s.pin, s.expira); }
  const u = new URL(".", document.baseURI); u.searchParams.set("v", code); u.searchParams.set("tour", "1"); return { codigo: s.pin, vale: s.expira, ir: u.href };
}
function Account() {
  const { info, ready, open, signIn, leave, team, account, refresh } = useServer(), [pack, setPack] = useState<SharePack | null>(null), photos = usePhotos(null, null, () => undefined), user = photos.user();
  const tell = () => { if (ready && info) { post({ t: "conta", email: info.email ?? null, aberta: open || !!pack }); post({ t: "compartilhar", mostra: true, cria: true, apresenta: true, dias: info.diasLink }); } }; // without a server there is no account to offer
  const now = useRef(info); now.current = info; const bus: BusGate = { user: () => now.current?.email ?? null, presents: () => false, enter: account }, cur = useRef({ photos, signIn, leave, tell, bus, account, team, refresh }); cur.current = { photos, signIn, leave, tell, bus, account, team, refresh };
  useEffect(() => {
    if (!ready || !info) return; tell();
    post({ t: "imagens", mostra: photos.offered(), ...(user ? { conta: user } : {}) });
  }, [ready, info, open, user, !!pack]); // eslint-disable-line react-hooks/exhaustive-deps
  const me = info?.email ?? null; useEffect(() => { if (ready && info) void answerBus(cur.current.bus, { t: "onibus", passo: "ver" }, (x) => post({ t: "onibus", ...x })); }, [ready, !!info, me]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const hear = (e: MessageEvent) => {
      const m = e.data as FromVisit, c = cur.current; if (window.parent === window || e.source !== window.parent || e.origin !== location.origin || m?.ifcTour !== 1) return;
      if (m.t === "conta") { if (m.passo === "entrar") c.signIn(); else void c.leave(); }
      else if (m.t === "compartilhar") { const p = m.passo === "apresentar" ? undefined : m.pacote; if (m.passo === "abrir") setPack(p ?? null); else if (m.passo === "criar" && p) void answerShare({ info: () => now.current, enter: c.account, make: (step) => linkOfTour(cur.current.team, p, step, false) }, (x) => post({ t: "compartilhar", ...x })).then(() => cur.current.refresh()); else if (m.passo === "apresentar") void answerRoom(m.link, { info: () => now.current, enter: c.account, start: (code) => startHere(cur.current.team, code) }, (sala) => post({ t: "compartilhar", sala })); else c.tell(); }
      else if (m.t === "onibus") { if (now.current) void answerBus(c.bus, m, (x) => post({ t: "onibus", ...x })); }
      else if (m.t === "imagens") { if (m.passo === "ver") c.tell(); void answerPhotos(c.photos, m, (x) => post({ t: "imagens", ...x }), () => undefined, () => undefined); }
    };
    window.addEventListener("message", hear); return () => window.removeEventListener("message", hear);
  }, []);
  if (!pack || !info) return null;
  return <ShareDialog tour info={info} count={pack.modelos.length} left={0} busy={false} noIfc={pack.modelos.some((m) => !m.ifc)} pinOf={() => null} onClose={() => setPack(null)} onDelete={dropLink} onCreate={async (step, _live, ifc) => ({ link: await linkOfTour(team, pack, step, ifc) })} />;
}
createRoot(document.getElementById("root")!).render(<ServerProvider><Account /></ServerProvider>);
