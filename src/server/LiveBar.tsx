// Live presentation, translated from IFC Merger Online's PresentationBar.tsx. The room lives in the server, which
// keeps the last state: whoever enters or reconnects gets everything at once, and only who conducts moves the others.
import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { fitAspect, type CameraView } from "../lib/sketch";
import { openRoom, type Room } from "./api";
import { CopyButton, hour, linkUrl, LiveUrl, ownLinks, QrBox } from "./ShareDialog";
import { type Parts, type Sel, type Share } from "./useShare";
import type { TourHook } from "./useTour";

interface Person { uid: string; nome: string; anfitriao: boolean }
const NAME = "ifm-pres-name";
const dist = (p: readonly number[], q: readonly number[]) => Math.hypot(p[0]! - q[0]!, p[1]! - q[1]!, p[2]! - q[2]!);
const far = (a: CameraView, b: CameraView, tol = 0.01) => { const s = Math.max(1, dist(b.position, b.target)) * tol; return dist(a.position, b.position) > s || dist(a.target, b.target) > s; };
const lerp = (a: CameraView, b: CameraView, t: number): CameraView => ({ position: a.position.map((v, i) => v + (b.position[i]! - v) * t) as CameraView["position"], target: a.target.map((v, i) => v + (b.target[i]! - v) * t) as CameraView["target"] });

export default function LiveBar({ held, tour, share, inputs, selKey, setCamera, getSel, applySel, say, onEnded }: {
  /** the page was loaded again and it is not decided yet where to go on from: nothing goes out */ held: MutableRefObject<boolean>; tour: TourHook; share: Share; /** state the scene is made of: compared by identity, so an idle scene costs nothing */ inputs: unknown[]; selKey: string;
  setCamera: (v: CameraView) => void; getSel: () => Sel | null; applySel: (s: Sel | null) => Promise<void>;
  say: (t: string, k?: "ok" | "warn" | "err") => void; /** creator only: the presentation ended */ onEnded: () => void;
}) {
  const s = share.live, code = share.code ?? s?.code;
  const [qr, setQr] = useState(false);
  const [dialog, setDialog] = useState<null | "join" | "room">(() => (new URLSearchParams(location.search).has("apresentar") ? "join" : null)); // "Gerar código", in Compartilhar
  // A link opened while its presentation is running asks for the access code at once.
  const askedPin = useRef(false);
  useEffect(() => { if (share.liveRunning && !s && !askedPin.current) { askedPin.current = true; setDialog("join"); } }, [share.liveRunning, s]);
  const [name, setName] = useState(() => { try { return localStorage.getItem(NAME) ?? ""; } catch { return ""; } });
  const [pin, setPin] = useState(""), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  const [on, setOn] = useState(false), [me, setMe] = useState(""), [leader, setLeader] = useState<string | null>(null), [people, setPeople] = useState<Person[]>([]);
  const [paused, setPausedS] = useState(false), [ask, setAsk] = useState<Person | null>(null), [asked, setAsked] = useState(false);
  const r = useRef({ held, tour, share, inputs, setCamera, getSel, applySel, say, onEnded, name, s, me: "", leader: null as string | null, paused: false });
  Object.assign(r.current, { tour, share, inputs, setCamera, getSel, applySel, say, onEnded, name, s });
  const setPaused = (p: boolean) => { r.current.paused = p; setPausedS(p); };
  const ws = useRef<Room | null>(null), goal = useRef<CameraView | null>(null), applied = useRef<CameraView | null>(null), sent = useRef<Record<string, unknown>>({}), synced = useRef(false);
  const send = (m: Record<string, unknown>) => { if (ws.current?.readyState === 1) ws.current.send(JSON.stringify(m)); };
  const leading = on && !!me && leader === me;
  const nameOf = (uid: string | null) => people.find((p) => p.uid === uid)?.nome ?? "apresentador";

  // Connection of this session; a dropped network reconnects by itself and keeps the place in the room.
  useEffect(() => {
    if (!s) return;
    let stop = false, tries = 0, timer = 0;
    const reset = () => { setOn(false); setMe(""); setLeader(null); setPeople([]); setPaused(false); setAsk(null); setAsked(false); r.current.me = ""; r.current.leader = null; };
    const following = () => r.current.leader !== r.current.me && !r.current.paused;
    const look = (v: CameraView) => { const c = r.current.share.camera(); goal.current = fitAspect(v, c?.aspect ?? 1, c?.fov ?? 45); };
    const lead = (uid: string | null) => { r.current.leader = uid; setLeader(uid); setAsked(false); sent.current = {}; synced.current = false; goal.current = applied.current = null; if (uid === r.current.me) { setPaused(false); setAsk(null); } };
    const open = () => {
      const w = openRoom(); ws.current = w;
      w.onopen = () => w.send(JSON.stringify({ t: "entrar", id: s.id, chave: s.chave, sessao: s.sessao, dono: s.dono, nome: r.current.name.trim() || (s.dono ? "Apresentador" : "Convidado") }));
      w.onmessage = (e) => {
        const m = JSON.parse(e.data) as { t: string; uid: string; nome: string; condutor: string | null; partes: Parts; vista: CameraView | null; v: CameraView; s: Sel | null; selecao: Sel | null; lista: Person[]; motivo?: string; msg?: string };
        switch (m.t) {
          case "entrou": tries = 0; r.current.me = m.uid; setMe(m.uid); setOn(true); lead(m.condutor);
            if (m.condutor !== m.uid && !r.current.paused) { void r.current.share.applyLive(m.partes, s).then(() => r.current.applySel(m.selecao)); if (m.vista) look(m.vista); } break;
          case "pessoas": setPeople(m.lista); break;
          case "condutor": if (!r.current.me) break; lead(m.uid); r.current.say(m.uid === r.current.me ? "📡 Você está conduzindo a apresentação." : m.uid ? "📡 A condução mudou." : "📡 Ninguém está conduzindo agora. Use Conduzir para assumir."); break;
          case "estado": if (following()) void r.current.share.applyLive(m.partes, s); break;
          case "tour": if (r.current.leader !== r.current.me) r.current.tour.show((m as unknown as { id: string }).id, m.v); break;
          case "vista": if (following()) look(m.v); break;
          case "selecao": if (following()) void r.current.share.applyLive({}, s).then(() => r.current.applySel(m.s)); break;
          case "pedido": setAsk({ uid: m.uid, nome: m.nome, anfitriao: false }); break;
          case "recusado": setAsked(false); r.current.say(`🙅 ${m.motivo}`); break;
          case "erro": r.current.say(`⚠️ ${m.msg}`, "warn"); break;
          case "fim": stop = true; r.current.say(`📴 ${m.motivo ?? "A apresentação foi encerrada."}${s.dono ? " O link agora guarda o estado final (modelos, rascunhos e vista)." : ""}`); setDialog(null); r.current.share.endLive(); if (s.dono) r.current.onEnded(); break;
        }
      };
      w.onclose = (e) => {
        if (ws.current === w) ws.current = null;
        if (stop) return;
        setOn(false);
        if (e.code === 4003 || e.code === 4002) { stop = true; r.current.say(e.code === 4003 ? "📡 Esta apresentação foi aberta em outra janela." : "⚠️ A sala da apresentação está cheia.", "warn"); r.current.share.endLive(); return; }
        timer = window.setTimeout(open, Math.min(10_000, 800 * 2 ** tries++));
      };
    };
    const wake = () => { if (!stop && !ws.current && document.visibilityState === "visible") { clearTimeout(timer); tries = 0; open(); } };
    open(); document.addEventListener("visibilitychange", wake);
    return () => { stop = true; clearTimeout(timer); document.removeEventListener("visibilitychange", wake); ws.current?.close(); ws.current = null; reset(); };
  }, [s?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Conducting: camera about 10 times a second while it moves; scene changes about 4 times a second. Following: glide.
  useEffect(() => {
    if (!s) return;
    let waited = false, last: CameraView | null = null, lastTour: unknown = null, raf = 0, n = 0, seen: unknown[] = [], uploading = false; const warned = new Set<string>(), failed = new Set<string>();
    const scene = () => {
      const { share: sh } = r.current, wait = sh.pending().filter((m) => !failed.has(m.id));
      if (wait.length && !uploading) {
        uploading = true;
        void (async () => { for (const m of wait) try { await sh.sendModel(m, s); } catch (e) { failed.add(m.id); r.current.say(`⚠️ ${m.name} não foi enviado aos participantes: ${e instanceof Error ? e.message : e}`, "warn"); } uploading = false; seen = []; })();
      }
      // The first state goes out complete: a half-loaded list would remove models from the other screens.
      if (!synced.current) { if (wait.length || uploading || sh.loading()) return; seen = []; }
      const now = [...r.current.inputs, sh.rev];
      if (seen.length && now.every((v, i) => v === seen[i])) return;
      const p = sh.parts(); if (!p.modelos.length) return;
      seen = now; synced.current = true;
      const out: Record<string, unknown> = {}, ids = p.modelos.map((m) => m.sha).join();
      if ((p.tour?.id ?? null) !== sent.current.tour) { sent.current.tour = p.tour?.id ?? null; out.tour = p.tour; }
      for (const k of ["modelos", "corte", "geo", "pareceres", "tint", "nivel", "texturas", "chao"] as const) { const j = JSON.stringify(p[k]); if (j !== sent.current[k]) { sent.current[k] = j; out[k] = p[k]; } }
      const sk = r.current.inputs[2]; if (sk !== sent.current.sk || ids !== sent.current.ids) { sent.current.sk = sk; sent.current.ids = ids; out.rascunhos = p.rascunhos; }
      if (Object.keys(out).length) send({ t: "estado", partes: out });
    };
    const tick = window.setInterval(() => {
      const q = r.current, cam = q.share.camera(); if (!cam || !q.me || !ws.current) return;
      const T = q.tour.cur.current;
      if (T && q.leader === q.me && T.list && sent.current.tour === T.id && !q.tour.hold.current && q.tour.last.current && q.tour.last.current !== lastTour) { lastTour = q.tour.last.current; send({ t: "tour", id: T.id, v: lastTour }); }
      if (q.leader === q.me) { if (q.held.current) { waited = true; return; } if (waited) { waited = false; send({ t: "selecao", s: q.getSel() }); } if (!sent.current.cam || !last || far(cam, last, 0.001) || cam.aspect !== last.aspect) { last = cam; sent.current.cam = true; send({ t: "vista", v: cam }); } if (n++ % 3 === 0) scene(); return; }
      if (!T && !q.paused && applied.current && !goal.current && q.leader && far(cam, applied.current)) setPaused(true);
      for (const m of q.share.pending()) if (!warned.has(m.id)) { warned.add(m.id); q.say(`ℹ️ ${m.name} ficou só na sua tela: só quem está conduzindo envia modelos aos participantes.`); }
    }, 100);
    const glide = () => {
      raf = requestAnimationFrame(glide);
      const g = goal.current, q = r.current; if (!g || q.leader === q.me || q.paused || q.share.loading()) return;
      const cam = q.share.camera(); if (!cam) return;
      const next = far(cam, g, 0.002) ? lerp(cam, g, 0.35) : g;
      q.setCamera(next); applied.current = next; if (next === g) goal.current = null;
    };
    raf = requestAnimationFrame(glide);
    return () => { clearInterval(tick); cancelAnimationFrame(raf); };
  }, [s?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // In the tour: whoever conducts walks, the others see the same scene. Leaving it is the same as leaving the presenter's view.
  const watching = !!s && !leading && !!leader && !paused;
  useEffect(() => { tour.setFollowing(watching); }, [watching, tour.run?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  tour.onLeft.current = () => { if (r.current.s) setPaused(true); };
  useEffect(() => { if (leading && !r.current.held.current) send({ t: "selecao", s: r.current.getSel() }); }, [selKey, leading]);

  if (!code || !share.info || share.opening) return null;
  const run = async (f: () => Promise<unknown>) => { setBusy(true); setErr(""); try { localStorage.setItem(NAME, name.trim()); } catch { /* private mode */ } try { await f(); setPin(""); } catch (e) { setErr(e instanceof Error ? e.message : "Não foi possível entrar."); } setBusy(false); };
  const doJoin = () => { const p = pin.toUpperCase().replace(/\s+/g, ""); if (!/^[23456789A-HJ-NP-Z]{4}$/.test(p)) { setErr("O código tem 4 letras ou números (sem 0, O, 1 e I)."); return; } void run(async () => { await share.join(code, p); setDialog(null); say("📡 Você entrou na apresentação e está seguindo a vista do apresentador."); }); };
  const leave = () => { if (s?.dono) { if (!on) { say("⚠️ Sem conexão com o servidor: aguarde reconectar para encerrar a apresentação.", "warn"); return; } if (!window.confirm("Encerrar a apresentação para todos? O link passa a guardar o estado final.")) return; send({ t: "encerrar" }); } else { setDialog(null); share.stepOut(); } };
  const resume = () => { setPaused(false); applied.current = null; send({ t: "sincronizar" }); };
  /** In the tour, whoever follows cannot walk: this lets go of the presenter's view without closing the tour (to walk with the others of the link). */
  const free = () => { setPaused(true); setTimeout(() => document.querySelector<HTMLIFrameElement>(".tour-frame")?.focus(), 0); };
  const back = <>↩ Voltar à apresentação</>;
  const nameField = <label className="field small">Seu nome<input value={name} maxLength={40} placeholder="Como os outros vão ver você" onChange={(e) => setName(e.target.value)} /></label>;

  const url = linkUrl(code, share.info, !!tour.run), own = ownLinks().find((l) => l.code === code);
  /** The link of this page, whole, with what can be done with it: in the window of who is about to enter and of who is already in. */
  const theLink = <>
    <LiveUrl url={url} />
    <div className="row-btns"><CopyButton primary text={url} label="Copiar link" />{"share" in navigator && <button type="button" className="ghost-btn" onClick={() => void navigator.share({ url }).catch(() => undefined)}>Enviar link…</button>}<button type="button" className="ghost-btn" aria-expanded={qr} onClick={() => setQr((v) => !v)}>QR code</button></div>
    {qr && <QrBox url={url} title={own?.title ?? "Apresentação ao vivo"} until={own?.expires} />}
  </>;

  if (!s) return <>
    {share.left && !dialog && <div role="status" className="live-bar card"><span className="live-name">Você saiu da apresentação</span><button className="primary sm" onClick={share.rejoin}>{back}</button><button className="ghost-btn" aria-label="Dispensar" title="Não vou voltar" onClick={share.forget}>✕</button></div>}
    <button className="ghost-btn" aria-label="Apresentação ao vivo" onClick={() => { setErr(""); setDialog("join"); }}>📡<span className="lbl"> Ao vivo</span></button>
    {dialog === "join" && <Modal title="Apresentação ao vivo" onClose={() => setDialog(null)}>
      {theLink}
      {nameField}
      <form className="live-block" onSubmit={(e) => { e.preventDefault(); doJoin(); }}><b className="small">Entrar na apresentação</b>
        <label className="field small">Código de acesso<input className="pin-in" value={pin} maxLength={6} autoFocus autoComplete="off" placeholder="••••" onChange={(e) => setPin(e.target.value.toUpperCase())} /></label>
        <button className="primary sm wide" disabled={busy}>Entrar na apresentação</button></form>
      <div className="live-block"><b className="small">Conduzir</b><p className="muted small">Gera um código para quem você convidar. Quem tiver só o link não entra.</p>
        <button className="ghost-btn wide" disabled={busy} onClick={() => void run(async () => { await share.start(code); setDialog("room"); })}>Apresentar</button></div>
      {err && <p role="alert" className="err-text small">{err}</p>}
    </Modal>}
  </>;
  const others = people.filter((p) => p.uid !== me).length;
  return <>
    <button className="ghost-btn on" aria-label="Apresentação em andamento" onClick={() => setDialog("room")}>📡<span className="lbl"> {leading ? "Apresentando" : "Seguindo"}</span> {people.length || ""}</button>
    <div role="status" className="live-bar card">
      {!on ? <span>Conectando à apresentação…</span> : leading ? <span>📡 <span className="lbl">Você está </span>conduzindo · {others} seguindo</span>
        : !leader ? <><span>Ninguém está conduzindo</span><button className="primary sm" onClick={() => send({ t: "pedir" })}>Conduzir</button></>
        : paused ? <><span className="live-name">{tour.run ? "Você está andando livremente" : `Você saiu da vista de ${nameOf(leader)}`}</span><button className="primary sm" onClick={resume}>{back}</button></>
        : <><span className="live-name">Seguindo {nameOf(leader)}</span>{tour.run && <button className="ghost-btn" title="Andar por conta própria, sem sair da apresentação" onClick={free}>🚶 Andar<span className="lbl"> livremente</span></button>}<button className="ghost-btn" aria-label={s.dono ? undefined : "Pedir para conduzir"} disabled={asked && !s.dono} onClick={() => { if (s.dono) send({ t: "retomar" }); else { setAsked(true); send({ t: "pedir" }); } }}>{s.dono ? "Retomar condução" : asked ? "Pedido enviado…" : <>✋<span className="lbl"> Pedir para conduzir</span></>}</button></>}
      {s.dono && s.pin && <button className="live-pin" title="Código de apresentação: clique para copiar" aria-label={`Código de apresentação ${s.pin}, copiar`} onClick={() => void navigator.clipboard?.writeText(s.pin!).then(() => say("✓ Código de apresentação copiado."), () => undefined)}><small className="lbl">Código</small><b>{s.pin}</b></button>}
      <button className="ghost-btn" onClick={leave}>{s.dono ? "Encerrar" : "Sair"}</button>
    </div>
    {ask && leading && <div role="alertdialog" aria-label="Pedido para conduzir" className="live-ask card"><span><b>{ask.nome}</b> quer conduzir</span><button className="primary sm" onClick={() => { send({ t: "aceitar", uid: ask.uid }); setAsk(null); }}>Aceitar</button><button className="ghost-btn" onClick={() => { send({ t: "recusar", uid: ask.uid }); setAsk(null); }}>Recusar</button></div>}
    {dialog === "room" && <Modal title="Apresentação ao vivo" onClose={() => setDialog(null)}>
      {theLink}
      {s.pin && <div className="pin-box"><span className="muted small">Código de apresentação</span><b className="pin">{s.pin}</b><CopyButton text={s.pin} label="Copiar código" /><span className="muted small">Quem tiver o link e o código acompanha o que você mostra. Mande o código por outro meio, separado do link. Vale até {hour(s.expira)}.</span></div>}
      <div><b className="small">Participantes</b><ul className="live-people">{people.map((p) => <li key={p.uid}>{p.uid === leader ? "📡" : "👁"} {p.nome}{p.uid === me ? " (você)" : ""}{p.uid === leader ? <span className="muted small"> · conduzindo</span> : null}</li>)}</ul></div>
      <button className="ghost-btn danger wide" onClick={leave}>{s.dono ? "Encerrar apresentação" : "Sair da apresentação"}</button>
    </Modal>}
  </>;
}
function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return <div className="modal" onClick={onClose}><div className="card modal-box" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}><div className="line"><h3 className="push0">📡 {title}</h3><button className="icon sm push" aria-label="Fechar" onClick={onClose}>✕</button></div>{children}</div></div>;
}
