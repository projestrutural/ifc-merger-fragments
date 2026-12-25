// The account for the Tour virtual opened by itself (ifc-visita-3d, same address): signing in, the quota and the sending of the
// pictures are the ones of IFC Merger, in a see-through page that the tour keeps in a frame and shows only when it has a question.
import { useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import type { FromVisit, ToVisit } from "./lib/tour-link";
import { ServerProvider, useServer } from "./server/context";
import { usePhotos } from "./server/usePhotos";
import { answerPhotos } from "./server/useTour";
import "./styles.css";

document.documentElement.dataset.theme = new URLSearchParams(location.search).get("tema") === "dark" ? "dark" : "light";
type Say<T> = T extends unknown ? Omit<T, "ifcTour"> : never;
const post = (m: Say<ToVisit>) => window.parent.postMessage({ ifcTour: 1, ...m }, location.origin);

function Account() {
  const { info, ready, open, signIn, leave } = useServer(), photos = usePhotos(null, null, () => undefined), user = photos.user();
  const tell = () => { if (ready && info) post({ t: "conta", email: info.email ?? null, aberta: open }); }; // without a server there is no account to offer
  const cur = useRef({ photos, signIn, leave, tell }); cur.current = { photos, signIn, leave, tell };
  useEffect(() => {
    if (!ready || !info) return; tell();
    post({ t: "imagens", mostra: photos.offered(), ...(user ? { conta: user } : {}) });
  }, [ready, info, open, user]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const hear = (e: MessageEvent) => {
      const m = e.data as FromVisit, c = cur.current; if (window.parent === window || e.source !== window.parent || e.origin !== location.origin || m?.ifcTour !== 1) return;
      if (m.t === "conta") { if (m.passo === "entrar") c.signIn(); else void c.leave(); }
      else if (m.t === "imagens") { if (m.passo === "ver") c.tell(); void answerPhotos(c.photos, m, (x) => post({ t: "imagens", ...x }), () => undefined, () => undefined); }
    };
    window.addEventListener("message", hear); return () => window.removeEventListener("message", hear);
  }, []);
  return null;
}
createRoot(document.getElementById("root")!).render(<ServerProvider><Account /></ServerProvider>);
