// Realistic pictures of the Tour virtual, by e-mail, for whoever has an account (free for now: merger.config imagens_gratis). The tour keeps the views and packs the scene; here are the account and the
// sending. Another computer (folder imagens/) calculates them and writes to the person.
import { useEffect, useMemo, useRef } from "react";
import { api, audience, inAudience, samePictures, sendPictures, type ServerInfo } from "./api";
import { granted, useServer } from "./context";
import type { PhotoGate } from "./useTour";
import type { LiveSession } from "./useShare";

/** `code`: the share link of this view, which goes in the message. */
export function usePhotos(code: string | null | undefined, live: LiveSession | null, say: (t: string) => void): PhotoGate {
  const { info, premium } = useServer(), cur = useRef({ info, code, live }); cur.current = { info, code, live };
  // In a presentation with the account: the pictures the presenter asks for come to this address too.
  const me = info?.email ?? "", told = useRef("");
  useEffect(() => {
    if (!live || !me) return; let stop = false, n = 0;
    const go = async () => { const ok = await inAudience(live.id, live.sessao); if (stop) return; if (ok) { if (!live.dono && told.current !== live.id + me) { told.current = live.id + me; say(`📷 As imagens fotorrealistas que o apresentador enviar chegam também em ${me}.`); } } else if (ok === false && ++n < 12) setTimeout(() => { if (!stop) void go(); }, 2500); }; // the room may still be opening
    void go(); return () => { stop = true; };
  }, [live?.id, live?.sessao, me]); // eslint-disable-line react-hooks/exhaustive-deps
  /** The presentation this person gave in this window: the pictures may be sent after it ended. */
  const lastRoom = useRef(""); if (live?.dono) lastRoom.current = live.id;
  return useMemo(() => ({
    watching: () => !!cur.current.live && !cur.current.live.dono,
    offered: () => { const i = cur.current.info; return !!i && (!!i.imagens || i.equipe); },
    user: () => { const i = cur.current.info; return i?.email && granted(i, "imagens") ? i.email : null; },
    allowed: async () => { if (!await premium("imagens")) return null; const i = await api<ServerInfo>("conta").catch(() => null); const s = cur.current.live, publico = s?.dono ? await audience(s.id) : lastRoom.current ? await audience(lastRoom.current) : 0; return i?.email ? { email: i.email, ...(publico ? { publico } : {}), largura: i.imagensLargura, ...(i.imagensEnvios ? { envios: i.imagensEnvios } : {}), ...(i.imagensServico ? { servico: i.imagensServico } : {}) } : null; },
    quota: async () => (await api<ServerInfo>("conta").catch(() => null))?.imagensEnvios,
    send: (scene, title, views, onPct, same, own = true, larguras) => sendPictures(scene, title, views, own ? cur.current.code ?? null : null, onPct, same, cur.current.live ? (cur.current.live.dono ? cur.current.live.id : undefined) : lastRoom.current || undefined, larguras),
    match: (grupo, det, larguras) => (cur.current.code ? samePictures(cur.current.code, grupo, det, larguras) : Promise.resolve(null)),
  }), [premium]);
}
