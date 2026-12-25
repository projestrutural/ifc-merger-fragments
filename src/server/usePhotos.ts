// Realistic pictures of the Tour virtual, by e-mail, for whoever has an account (free for now: merger.config imagens_gratis). The tour keeps the views and packs the scene; here are the account and the
// sending. Another computer (folder imagens/) calculates them and writes to the person.
import { useMemo, useRef } from "react";
import { api, sendPictures, type ServerInfo } from "./api";
import { granted, useServer } from "./context";
import type { PhotoGate } from "./useTour";

/** `code`: the share link of this view, which goes in the message. */
export function usePhotos(code: string | null | undefined): PhotoGate {
  const { info, premium } = useServer(), cur = useRef({ info, code }); cur.current = { info, code };
  return useMemo(() => ({
    offered: () => { const i = cur.current.info; return !!i?.nuvem && (!!i.imagens || i.equipe); },
    user: () => { const i = cur.current.info; return i?.nuvem && i.email && granted(i, "imagens") ? i.email : null; },
    allowed: async () => { if (!await premium("imagens")) return null; const i = await api<ServerInfo>("conta").catch(() => null); return i?.email ? { email: i.email, largura: i.imagensLargura, ...(i.imagensServico ? { servico: i.imagensServico } : {}) } : null; },
    send: (scene, title, views, onPct) => sendPictures(scene, title, views, cur.current.code ?? null, onPct),
  }), [premium]);
}
