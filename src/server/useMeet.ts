// Tour virtual together: people who opened the same share link see each other walking and talk. The tour (in its frame) shows them; this
// side keeps the connection, because it has the link and the session. With or without a live presentation.
import { useEffect, useRef } from "react";
import type { Guest } from "../lib/tour-link";
import { canMeet, openMeet, usage, type Meet } from "./api";
import type { TourHook } from "./useTour";

export function useMeet(tour: TourHook, code: string | null | undefined) {
  const room = useRef<{ code: string; m: Meet; on: boolean; list: Guest[] } | null>(null), me = useRef<{ nome: string; who: string } | null>(null), c = useRef(code); c.current = code;
  const { post } = tour, run = tour.run?.id;
  const state = () => { const r = room.current; post({ ifcTour: 1, t: "juntos", pode: !!c.current && canMeet(), ligado: !!r?.on, ...(r?.m ? { eu: r.m.uid } : {}), tela: true }); };
  const leave = () => { room.current?.m.close(); room.current = null; };
  const enter = () => {
    const k = c.current, who = me.current; if (!k || !who) return; if (room.current?.code === k) { room.current.m.be(who.nome, who.who); return; }
    leave(); const r = { code: k, on: false, list: [] as Guest[] } as NonNullable<typeof room.current>, mine = () => room.current === r;
    const m = openMeet(k, who, {
      ligado: (on) => { r.on = on; if (mine()) state(); }, gente: (lista) => { r.list = lista; if (mine()) post({ ifcTour: 1, t: "gente", lista }); },
      pose: (uid, p, c) => { if (mine()) post({ ifcTour: 1, t: "pose", uid, p, ...(c ? { c } : {}) }); }, fala: (uid, nome, texto) => { if (mine()) post({ ifcTour: 1, t: "fala", uid, nome, texto }); },
      sinal: (uid, d) => { if (mine()) post({ ifcTour: 1, t: "sinal", uid, d }); }, som: (uid, para, b) => { if (mine()) post({ ifcTour: 1, t: "som", uid, para, b }); }, ponte: (uid, id, lado, e) => { if (mine()) post({ ifcTour: 1, t: "ponte", uid, id, lado, e }); },
    });
    if (m) { r.m = m; room.current = r; }
  };
  tour.onMeet.current = (m) => {
    if (m.t === "oi") { state(); if (room.current) post({ ifcTour: 1, t: "gente", lista: room.current.list }); }
    else if (m.t === "juntos") { me.current = { nome: String(m.nome).slice(0, 40), who: String(m.who).slice(0, 40) }; usage()?.called(me.current.nome); enter(); }
    else if (m.t === "pose") room.current?.m.pose(m.p, m.c);
    else if (m.t === "fala") room.current?.m.say(m.texto);
    else if (m.t === "voz") room.current?.m.voice(m.mic, m.cam ? 1 : 0, m.tela ? 1 : 0, m.ve ? 1 : 0);
    else if (m.t === "sinal") room.current?.m.signal(m.para, m.d);
    else if (m.t === "som") room.current?.m.sound(m.para, m.b);
    else if (m.t === "ponte") room.current?.m.bridge(m.com);
    else if (m.t === "consumo") { const k = m.c, n = (x: unknown) => typeof x === "number" && Number.isFinite(x) && x >= 0; if (k && [k.ini, k.s, k.up, k.down, k.direct, k.relay, k.server, k.people, k.rtt, k.loss].every(n)) usage()?.call(k); }
    else if (m.t === "furo") room.current?.m.punch(m.id, m.lado, m.e);
  };
  useEffect(() => { if (code) usage()?.open(code); }, [code]);
  useEffect(() => { usage()?.walking(!!run && !!code); }, [run, code]);
  // Another tour, or none; a link that began (presentation started here) or ended.
  useEffect(() => { me.current = null; return leave; }, [run]);
  useEffect(() => { if (!run) return; if (room.current && room.current.code !== code) { leave(); post({ ifcTour: 1, t: "gente", lista: [] }); } state(); if (me.current && code) enter(); }, [run, code]); // eslint-disable-line react-hooks/exhaustive-deps
}
