// Pictures by e-mail: the explanation and the sign that a view was kept. Same file in both apps (ifc-visita-3d: src/lib/visit/about-photos.tsx).
import { useState } from "react";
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
    <li>Enquanto você navega, o aplicativo guarda sozinho até <b>12 vistas</b>. Com a câmera no botão flutuante você tira mais <b>12 fotos</b>. Esse recurso só é ativado após fazer login no aplicativo.</li>
    <li>Aqui você confere todas, escolhe quais enviar e exclui as que não quer. <b>Nada sai deste aparelho antes de você clicar em Enviar pedido.</b></li>
    <li>Após sua aprovação, as imagens serão enviadas para o e-mail <b>imagens@projestrutural.com.br</b> na forma como foram capturadas, e você receberá um retorno por e-mail com as mesmas imagens renderizadas, para utilizar da forma que preferir. Dependendo da fila, isso leva de alguns minutos a algumas horas.</li>
  </ol>
  <p className="note"><b>As imagens não são privadas.</b> Elas e o modelo 3D visível vão para um servidor e são processados <b>sem criptografia</b>. Durante o processamento e a otimização, outras pessoas podem vê-las, e elas <b>podem ser usadas na divulgação do aplicativo</b>. Só envie se você concorda com isso e tem autorização para mostrar o projeto. O modelo é apagado do servidor no fim. Se o modelo estiver posicionado no mapa, os metadados do arquivo terão a latitude e a longitude de cada vista gravados; você pode desligar isso antes de enviar.</p>
  <p>Durante a fase de desenvolvimento do aplicativo, esse recurso estará <b>gratuito para até 24 imagens por envio</b>. Após o lançamento oficial do aplicativo, haverá uma modalidade de cobrança por quantidade de imagens e por resolução final do arquivo. O limite gratuito é de 12 imagens capturadas automaticamente + 12 imagens do usuário e até 10 lotes de envio a cada 30 dias, totalizando até 240 imagens geradas. <b>Esses limites podem ser alterados a qualquer momento sem aviso prévio.</b></p>
  <p>É preciso entrar com a sua conta.</p>
</>;
/** Without this box nobody sends anything; it starts empty at each request. */
export const Agree = ({ on, set }: { on: boolean; set: (on: boolean) => void }) => <label className="agree"><input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} /><span><b>Concordo:</b> as imagens não são privadas, podem ser vistas por outras pessoas durante o processamento e usadas na divulgação do aplicativo. Tenho autorização para mostrar este projeto.</span></label>;
type Extras = { nome: boolean; mapa: boolean; pavimento: boolean; local: boolean };
const KEEP = "ifm-imagens-legenda", ASKED: [keyof Extras, string][] = [["nome", "Nome do projeto"], ["mapa", "Minimapa com a posição da vista"], ["pavimento", "Nome do pavimento, nas vistas internas"], ["local", "Localização do projeto nos dados do arquivo, se ele estiver no mapa"]];
/** What goes with the pictures: at first nothing written on them, and the place in the file. The last answer comes already marked. */
export const extras = (): Extras => { try { const x = JSON.parse(localStorage.getItem(KEEP) ?? "{}") as Partial<Extras>; return { nome: !!x.nome, mapa: !!x.mapa, pavimento: !!x.pavimento, local: x.local !== false }; } catch { return { nome: false, mapa: false, pavimento: false, local: true }; } };
export function AskExtras() {
  const [x, setX] = useState(extras);
  return <fieldset className="extras"><legend>Incluir nas imagens?</legend>{ASKED.map(([k, t]) => <label key={k}><input type="checkbox" checked={x[k]} onChange={(e) => { const n = { ...x, [k]: e.target.checked }; setX(n); try { localStorage.setItem(KEEP, JSON.stringify(n)); } catch { /* private mode */ } }} />{t}</label>)}</fieldset>;
}
const READ = "ifm-imagens-lido";
export const wasRead = () => { try { return !!localStorage.getItem(READ); } catch { return false; } };
export const setRead = () => { try { localStorage.setItem(READ, "1"); } catch { /* private mode */ } };
/** A view was kept by itself: its picture drops into the button of the pictures. */
export function caught(button: HTMLElement | null | undefined, bar: HTMLElement | null | undefined, src: string) {
  if (!button || !bar || document.hidden) return; if (!button.offsetWidth) button = bar.querySelector<HTMLElement>(".dock-btn") ?? bar; /* folded menu of a phone */ const r = button.getBoundingClientRect(), d = bar.getBoundingClientRect(), calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const i = new Image(); i.src = src; i.alt = ""; i.className = "pic-caught"; i.style.left = `${Math.max(d.left + 45, Math.min(d.right - 110, r.left + r.width / 2))}px`; const up = d.top > 110; i.style.top = `${up ? d.top : d.bottom}px`; document.body.append(i);
  const at = (y: number, s: number) => `translate(-50%, ${(calm ? -70 : y) * (up ? 1 : -1) - (up ? 0 : 55 * s)}px) scale(${calm ? 1 : s})`;
  i.animate([{ opacity: 0, transform: at(-56, 0.9) }, { opacity: 1, transform: at(-70, 1), offset: 0.2 }, { opacity: 1, transform: at(-70, 1), offset: 0.6 }, { opacity: 0, transform: at(-8, 0.25) }], { duration: 1500, easing: "ease-in-out" }).onfinish = () => i.remove();
  button.animate([{ backgroundColor: "transparent" }, { backgroundColor: "rgba(90, 140, 255, .38)" }, { backgroundColor: "transparent" }], { duration: 700, delay: 1150 });
}
