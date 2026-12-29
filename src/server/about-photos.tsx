// Pictures by e-mail: the explanation and the sign that a view was kept. Same file in both apps (ifc-visita-3d: src/lib/visit/about-photos.tsx).
import { useEffect, useRef, useState } from "react";
import type { Quota } from "../lib/tour-link";
const SAMPLES = [["refeitorio", "Refeitório"], ["escritorio", "Escritório"], ["vao-interno", "Vão central, por dentro"], ["vao-externo", "Vão central, por fora"]] as const;
/** Pictures already made this way, from an IFC model (public/exemplos). */
function Samples() {
  const [n, setN] = useState(0), [f, name] = SAMPLES[n]!, src = (x: string) => `exemplos/${x}.jpg`;
  return <figure className="samples"><img src={src(f)} alt={`Exemplo: ${name}`} /><figcaption>{name}. Exemplo renderizado no Blender a partir de um modelo IFC.</figcaption>
    <div role="group" aria-label="Exemplos">{SAMPLES.map(([x, t], i) => <button key={x} type="button" aria-label={t} aria-pressed={i === n} className={i === n ? "on" : ""} onClick={() => setN(i)}><img src={src(x)} alt="" /></button>)}</div></figure>;
}
/** What the pictures are, where they go and what they cost, before the first one (the same text in both apps). */
export const About = () => <>
  <p>Receba no seu e-mail <b>imagens renderizadas de forma profissional no software Blender</b>, a partir das vistas do seu modelo, com luz, sombras e materiais fotorrealistas.</p>
  <Samples />
  <ol>
    <li>Enquanto você navega, o aplicativo guarda vistas sozinho, como você as vê na tela, e você escolhe <b>até 12</b> para enviar. Com a câmera no botão flutuante você tira mais <b>12 fotos</b>. Esse recurso só é ativado após fazer login no aplicativo.</li>
    <li>Aqui você confere todas, escolhe quais enviar e exclui as que não quer. <b>Nada sai deste aparelho antes de você clicar em Enviar pedido.</b></li>
    <li>Após sua aprovação, as imagens serão enviadas para o e-mail <b>imagens@projestrutural.com.br</b> na forma como foram capturadas, e você receberá um retorno por e-mail com as mesmas imagens renderizadas, para utilizar da forma que preferir. Dependendo da fila, isso leva de alguns minutos a algumas horas.</li>
  </ol>
  <p className="note"><b>As imagens não são privadas.</b> Elas e o modelo 3D visível vão para um servidor e são processados <b>sem criptografia</b>. Durante o processamento e a otimização, outras pessoas podem vê-las, e elas <b>podem ser usadas na divulgação do aplicativo</b>. Só envie se você concorda com isso e tem autorização para mostrar o projeto. O modelo é apagado do servidor no fim. Se o modelo estiver posicionado no mapa, os metadados do arquivo terão a latitude e a longitude de cada vista gravados; você pode desligar isso antes de enviar.</p>
  <p>Durante a fase de desenvolvimento do aplicativo, esse recurso estará <b>gratuito para até 24 imagens por envio</b>. Após o lançamento oficial do aplicativo, haverá uma modalidade de cobrança por quantidade de imagens e por resolução final do arquivo. O limite gratuito é de 12 imagens capturadas automaticamente + 12 imagens do usuário e até 10 lotes de envio a cada 30 dias, totalizando até 240 imagens geradas. <b>Esses limites podem ser alterados a qualquer momento sem aviso prévio.</b></p>
  <p>É preciso possuir uma conta cadastrada no aplicativo e estar logado para ativar este recurso. Para uso anônimo do aplicativo (sem logar), nenhuma captura é realizada.</p>
</>;
/** Where the pictures go, before the last click. */
export const Where = ({ n, to, email, width, others = 0 }: { n: number; to?: string; email?: string; width?: number; /** of the presentation, who receive them too */ others?: number }) => <>{n === 1 ? "A imagem vai" : `As ${n} imagens vão`} para <b>{to || "imagens@projestrutural.com.br"}</b> e {n === 1 ? "irá" : "irão"} retornar para o seu e-mail de cadastro{email ? <> (<b>{email}</b>)</> : ""} com renderização fotorrealista{width ? <> na resolução de <b>{width} × {Math.round((width * 9) / 16)} pixels</b>, ou equivalente no formato da sua tela</> : ""}, com os modelos visíveis e os acabamentos do Tour virtual. {others > 0 && <><b>{others === 1 ? "Também vão para 1 participante" : `Também vão para ${others} participantes`}</b> da apresentação que {others === 1 ? "entrou" : "entraram"} com a conta, sem descontar da cota {others === 1 ? "dele" : "deles"}. </>}O modelo visível vai junto, sem criptografia, e é apagado do servidor no fim.</>;
/** Without this box nobody sends anything; it starts empty at each request. */
export const Agree = ({ on, set }: { on: boolean; set: (on: boolean) => void }) => <label className="agree"><input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} /><span><b>Concordo:</b> as imagens não são privadas, podem ser vistas por outras pessoas durante o processamento e usadas na divulgação do aplicativo. Tenho autorização para mostrar este projeto.</span></label>;
type Extras = { nome: boolean; mapa: boolean; pavimento: boolean; notas: boolean; local: boolean };
const KEEP = "ifm-imagens-legenda", ASKED: [keyof Extras, string][] = [["nome", "Nome do projeto"], ["mapa", "Minimapa com a posição da vista"], ["pavimento", "Nome do pavimento, nas vistas internas"], ["notas", "Medidas e rascunhos que estavam à vista"], ["local", "Localização do projeto nos dados do arquivo, se ele estiver no mapa"]];
/** What goes with the pictures: at first nothing written on them, and the place in the file. The last answer comes already marked. */
export const extras = (): Extras => { try { const x = JSON.parse(localStorage.getItem(KEEP) ?? "{}") as Partial<Extras>; return { nome: !!x.nome, mapa: !!x.mapa, pavimento: !!x.pavimento, notas: !!x.notas, local: x.local !== false }; } catch { return { nome: false, mapa: false, pavimento: false, notas: false, local: true }; } };
export function AskExtras({ map }: { /** the small plan belongs to the Tour virtual, which has one */ map: boolean }) {
  const [x, setX] = useState(extras);
  return <fieldset className="extras"><legend>Incluir nas imagens?</legend>{ASKED.filter(([k]) => map || k !== "mapa").map(([k, t]) => <label key={k}><input type="checkbox" checked={x[k]} onChange={(e) => { const n = { ...x, [k]: e.target.checked }; setX(n); try { localStorage.setItem(KEEP, JSON.stringify(n)); } catch { /* private mode */ } }} />{t}</label>)}</fieldset>;
}
const POLICY = "ifm-imagens-politica", accounts = (): string[] => { try { const x: unknown = JSON.parse(localStorage.getItem(POLICY) ?? "[]"); return Array.isArray(x) ? x.map(String) : []; } catch { return []; } };
/** This account agreed, on this device, with how the pictures are kept, sent and used. Nothing is captured before that. */
export const agreed = (user?: string | null) => !!user && accounts().includes(user);
export const setAgreed = (user: string, on: boolean) => { const l = accounts().filter((x) => x !== user); try { localStorage.setItem(POLICY, JSON.stringify(on ? [...l, user] : l)); } catch { /* private mode */ } };
const HAND = "ifm-imagens-manual", off = (): string[] => { try { const x: unknown = JSON.parse(localStorage.getItem(HAND) ?? "[]"); return Array.isArray(x) ? x.map(String) : []; } catch { return []; } };
/** Views kept by themselves: on until this account switches it off, and it stays as it was left. The camera works either way. */
export const auto = (user?: string | null) => !user || !off().includes(user);
export const setAuto = (user: string, on: boolean) => { const l = off().filter((x) => x !== user); try { localStorage.setItem(HAND, JSON.stringify(on ? l : [...l, user])); } catch { /* private mode */ } };
export const AutoKey = ({ on, set }: { on: boolean; set: (on: boolean) => void }) => <label className="auto-key"><input type="checkbox" role="switch" checked={on} onChange={(e) => set(e.target.checked)} /><i aria-hidden="true" /><span><b>Capturas automáticas</b><small>{on ? "Ligadas: guardam vistas enquanto você navega." : "Desligadas: só entram as fotos que você tirar com a câmera."}</small></span></label>;
/** Watching a presentation: whose pictures go where. */
export const Watching = ({ email }: { email?: string }) => <p className="watching">Você está assistindo a uma apresentação. As imagens que o apresentador enviar chegam também em <b>{email || "seu e-mail"}</b>, sem usar a sua cota. Aqui entram só as fotos que você tirar com a câmera, e elas vão apenas para você.</p>;
/** No request fits now. */
export const spent = (q?: Quota) => !!q && q.limite !== null && q.usados >= q.limite;
/** What the account may send, always in sight in the panel. */
export function Limits({ q }: { q?: Quota }) {
  const days = q?.dias ?? 30, left = q && q.limite !== null ? Math.max(0, q.limite - q.usados) : null, full = spent(q), back = q?.volta ? new Date(q.volta * 1000).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).replace(",", " às") : "";
  return <div className="pic-limits" role="status"><b>Limite de envios</b><span className={full ? "max" : ""}>{!q ? "10 a cada 30 dias" : q.limite === null ? "sem limite" : full ? "atingido" : left === 1 ? "resta 1" : `restam ${left}`}</span>
    {q && q.limite !== null && <i aria-hidden="true"><i style={{ width: `${Math.min(100, (q.usados / q.limite) * 100)}%` }} /></i>}
    <small>{q && (q.limite === null ? `Conta da equipe: ${q.usados} ${q.usados === 1 ? "envio" : "envios"} nos últimos ${days} dias. ` : `${q.usados} de ${q.limite} ${q.limite === 1 ? "envio usado" : "envios usados"} neste período de ${days} dias. `)}Cada envio leva até {SEND.auto + SEND.mine} imagens: {SEND.auto} automáticas e {SEND.mine} fotos suas.</small>
    {q && q.limite !== null && <small className={full ? "max" : ""}>{back ? <>O limite será restaurado em <b>{back}</b>, com {q.incluidos ?? q.limite} novos envios.</> : `Os ${days} dias começam a contar no primeiro envio.`}</small>}
    {q?.andamento ? <small>{q.andamento === 1 ? "1 pedido está" : `${q.andamento} pedidos estão`} em andamento.{full ? "" : " Você pode enviar outro sem esperar."}</small> : null}</div>;
}
/** How far the sending is: first the scene is put together here, then it goes to the server. Without `pct`, only that it goes on. */
export function Progress({ step, pct, text }: { step: "scene" | "sending"; pct?: number; text?: string }) {
  const n = pct === undefined ? undefined : Math.max(0, Math.min(100, Math.round(pct))), last = step === "sending" && (n ?? 0) >= 99;
  return <div className="pic-progress"><div><span role="status">{text ?? (step === "scene" ? "Etapa 1 de 2: preparando a cena" : last ? "Etapa 2 de 2: confirmando o pedido" : "Etapa 2 de 2: enviando")}</span>{n !== undefined && <b>{n}%</b>}</div>
    <i role="progressbar" aria-label="Envio das imagens" aria-valuemin={0} aria-valuemax={100} {...(n === undefined ? {} : { "aria-valuenow": n })} className={n === undefined || last ? "wait" : ""}><i style={{ width: `${n ?? 0}%` }} /></i>
    <small>{step === "scene" ? "Em modelos grandes, pode levar um minuto. Deixe esta página aberta." : "Deixe esta página aberta até terminar."}</small></div>;
}
/** Beside the button that starts the captures. */
export const Policy = ({ on, set }: { on: boolean; set: (on: boolean) => void }) => <label className="agree policy"><input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} /><span>Concordo com a política do aplicativo sobre as capturas, envio e uso das imagens.</span></label>;
/** How many go in one request: kept by themselves, and taken by hand. */
export const SEND = { auto: 12, mine: 12 };
export interface Kept { id: number; mine: boolean; /** goes in the request */ chosen: boolean; thumb: string; /** the view at full size */ big?: Promise<Blob | null> | Blob | null }
/** A new one goes along while there is room. */
export const room = (l: readonly Kept[], mine: boolean) => l.filter((x) => x.chosen && x.mine === mine).length < (mine ? SEND.mine : SEND.auto);
function Full({ x }: { x: Kept }) {
  const [src, setSrc] = useState(x.thumb);
  useEffect(() => { let u = "", off = false; setSrc(x.thumb); void Promise.resolve(x.big).then((b) => { if (b && !off) setSrc(u = URL.createObjectURL(b)); }).catch(() => undefined); return () => { off = true; if (u) URL.revokeObjectURL(u); }; }, [x.id]); // eslint-disable-line react-hooks/exhaustive-deps
  return <img src={src} alt="" />;
}
/** Title of each group of the panel, with how much of the limit is in use. */
export function Count({ list, mine }: { list: readonly Kept[]; mine: boolean }) {
  const l = list.filter((x) => x.mine === mine), n = l.filter((x) => x.chosen).length, most = mine ? SEND.mine : SEND.auto;
  return <div className="pic-count"><b>{mine ? "Suas fotos" : "Automáticas"}</b><span className={n >= most ? "max" : ""}>{n} de {most} no envio</span><i aria-hidden="true"><i style={{ width: `${(n / most) * 100}%` }} /></i>{l.length > n && <small>{l.length} capturadas, {l.length - n} fora do envio</small>}</div>;
}
/** The whole screen to compare the views and choose the ones to send. */
export function Chooser({ list, choose, drop, close }: { list: readonly Kept[]; choose: (id: number, on: boolean) => void; drop: (id: number) => void; close: () => void }) {
  const box = useRef<HTMLDialogElement>(null), [at, setAt] = useState<number | null>(null), one = list.find((x) => x.id === at), all = [...list.filter((x) => !x.mine), ...list.filter((x) => x.mine)], i = one ? all.indexOf(one) : -1, n = list.filter((x) => x.chosen).length;
  useEffect(() => { const d = box.current!; if (!d.open) d.showModal(); return () => d.close(); }, []);
  const go = (k: number) => { if (i >= 0 && all.length) setAt(all[(i + k + all.length) % all.length]!.id); }, full = (x: Kept) => !x.chosen && !room(list, x.mine), limit = (x: Kept) => `Já há ${x.mine ? SEND.mine : SEND.auto} escolhidas. Desmarque uma para escolher esta.`;
  const tick = (x: Kept) => <label className="pick-on" title={full(x) ? limit(x) : undefined}><input type="checkbox" checked={x.chosen} disabled={full(x)} onChange={(e) => choose(x.id, e.target.checked)} /><span>{x.chosen ? "Vai no envio" : "Escolher"}</span></label>;
  const group = (mine: boolean, title: string, most: number) => { const l = list.filter((x) => x.mine === mine), c = l.filter((x) => x.chosen).length; return l.length > 0 && <section><h3>{title} <span className={c >= most && l.length > most ? "max" : ""}>{c} de {most} escolhidas{l.length > c ? `, ${l.length} capturadas` : ""}</span></h3>
    <ul>{l.map((x, k) => <li key={x.id} className={x.chosen ? "on" : ""}><button type="button" aria-label={`Ampliar ${mine ? "foto" : "captura"} ${k + 1}`} onClick={() => setAt(x.id)}><img src={x.thumb} alt={`${mine ? "Foto" : "Captura"} ${k + 1}`} loading="lazy" /></button><div>{tick(x)}<button type="button" className="bin" aria-label={`Excluir ${mine ? "foto" : "captura"} ${k + 1}`} onClick={() => drop(x.id)}>Excluir</button></div></li>)}</ul></section>; };
  return <dialog ref={box} className="pick" aria-label="Escolher imagens" onClose={close} onCancel={(e) => { if (one) { e.preventDefault(); setAt(null); } }} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => { e.nativeEvent.stopImmediatePropagation(); if (e.key === "ArrowRight") go(1); if (e.key === "ArrowLeft") go(-1); }}>
    <header><div><b>{one ? `${one.mine ? "Foto" : "Captura"} ${all.filter((x) => x.mine === one.mine).indexOf(one) + 1}` : "Escolha as imagens para enviar"}</b>{!one && <small>Até {SEND.auto} automáticas e {SEND.mine} fotos suas por envio. Clique em uma imagem para ampliar.</small>}</div>
      {one ? <><button type="button" onClick={() => setAt(null)}>Ver todas</button></> : <button type="button" disabled={!n} onClick={() => { for (const x of list) if (x.chosen) choose(x.id, false); }}>Desmarcar todas</button>}<button type="button" className="go" onClick={close}>{n ? `Usar ${n === 1 ? "esta imagem" : `estas ${n} imagens`}` : "Fechar"}</button></header>
    {one ? <div className="pick-big"><button type="button" aria-label="Anterior" onClick={() => go(-1)}>‹</button><Full x={one} /><button type="button" aria-label="Próxima" onClick={() => go(1)}>›</button><footer>{tick(one)}{full(one) && <span>{limit(one)}</span>}<button type="button" className="bin" onClick={() => { const next = all[i + 1] ?? all[i - 1]; drop(one.id); setAt(next?.id ?? null); }}>Excluir</button></footer></div>
      : <div className="pick-all">{group(false, "Automáticas", SEND.auto)}{group(true, "Suas fotos", SEND.mine)}{!list.length && <p>Ainda não há imagens. Navegue pelo modelo e volte aqui.</p>}</div>}
  </dialog>;
}
/** A view was kept by itself: its picture drops into the button of the pictures. */
export function caught(button: HTMLElement | null | undefined, bar: HTMLElement | null | undefined, src: string) {
  if (!button || !bar || document.hidden) return; if (!button.offsetWidth) button = bar.querySelector<HTMLElement>(".dock-btn") ?? bar; /* folded menu of a phone */ const r = button.getBoundingClientRect(), d = bar.getBoundingClientRect(), calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const i = new Image(); i.src = src; i.alt = ""; i.className = "pic-caught"; i.style.left = `${Math.max(d.left + 45, Math.min(d.right - 110, r.left + r.width / 2))}px`; const up = d.top > 110; i.style.top = `${up ? d.top : d.bottom}px`; document.body.append(i);
  const at = (y: number, s: number) => `translate(-50%, ${(calm ? -70 : y) * (up ? 1 : -1) - (up ? 0 : 55 * s)}px) scale(${calm ? 1 : s})`;
  i.animate([{ opacity: 0, transform: at(-56, 0.9) }, { opacity: 1, transform: at(-70, 1), offset: 0.2 }, { opacity: 1, transform: at(-70, 1), offset: 0.6 }, { opacity: 0, transform: at(-8, 0.25) }], { duration: 1500, easing: "ease-in-out" }).onfinish = () => i.remove();
  button.animate([{ backgroundColor: "transparent" }, { backgroundColor: "rgba(90, 140, 255, .38)" }, { backgroundColor: "transparent" }], { duration: 700, delay: 1150 });
}
