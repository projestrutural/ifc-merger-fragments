// Icons of the view toolbar (study "Ícones do menu de ferramentas" in Subframe): one 1.75 px stroke on a 24 px grid,
// drawn in the button's text colour, so they follow the light and dark themes and the blue active button.
import type { ReactNode } from "react";
export type ToolIconName = "modelos" | "resultado" | "enquadrar" | "corte" | "mover" | "desenhar" | "medir" | "tour" | "texturas" | "interferencias" | "cor" | "ampliar" | "reduzir" | "imagens" | "mapa" | "terreno" | "compartilhar" | "olho" | "chao" | "grid" | "vistas";
const PATHS: Record<ToolIconName, ReactNode> = {
  modelos: <><path d="M12 3 3 7.5l9 4.5 9-4.5z" /><path d="m3 12 9 4.5 9-4.5" /><path d="m3 16.5 9 4.5 9-4.5" /></>,
  resultado: <><path d="M12 3 3 7.5l9 4.5 9-4.5z" /><path d="m3 12 9 4.5 3.5-1.75" /><path d="m3 16.5 9 4.5 1-.5" /><path d="m15.5 18 2.25 2.25L22 15.5" /></>,
  enquadrar: <><path d="M3 8V4.5A1.5 1.5 0 0 1 4.5 3H8" /><path d="M16 3h3.5A1.5 1.5 0 0 1 21 4.5V8" /><path d="M21 16v3.5a1.5 1.5 0 0 1-1.5 1.5H16" /><path d="M8 21H4.5A1.5 1.5 0 0 1 3 19.5V16" /><path d="M12 7.5 7.5 9.75v4.5L12 16.5l4.5-2.25v-4.5z" /><path d="M7.5 9.75 12 12l4.5-2.25" /><path d="M12 12v4.5" /></>,
  corte: <><path d="M12 3 4.5 6.75v8.5L12 19l7.5-3.75v-8.5z" /><path d="M4.5 6.75 12 10.5l7.5-3.75" /><path d="M12 10.5V19" /><path d="m2 13.5 10-5 10 5-10 5z" strokeWidth="1.5" /></>,
  mover: <><path d="M12 3v18" /><path d="M3 12h18" /><path d="m9 6 3-3 3 3" /><path d="m9 18 3 3 3-3" /><path d="m6 9-3 3 3 3" /><path d="m18 9 3 3-3 3" /></>,
  desenhar: <><path d="m16.5 3.5 4 4-11 11-5 1 1-5z" /><path d="m14 6 4 4" /><path d="M13 21c2-1.5 4-1.5 5.5 0s3 .5 3-1" /></>,
  medir: <><path d="M3 16 16 3l5 5L8 21z" /><path d="m7 12 2 2" /><path d="m10 9 1.5 1.5" /><path d="m13 6 2 2" /><path d="M4.5 14.5 6 16" /></>,
  tour: <><circle cx="13.5" cy="4.5" r="1.75" /><path d="m9 21 2.5-5.5" /><path d="m11.5 15.5 3 2.5v3" /><path d="m11.5 15.5-.75-5.25L14 9l2 3.5 3 1" /><path d="m10.75 10.25-3 1.75-1 3" /></>,
  texturas: <><rect x="3.5" y="4" width="17" height="16" rx="1.5" /><path d="M3.5 9.33h17" /><path d="M3.5 14.67h17" /><path d="M12 4v5.33" /><path d="M8 9.33v5.34" /><path d="M16 9.33v5.34" /><path d="M12 14.67V20" /></>,
  interferencias: <><rect x="3" y="3" width="11" height="11" rx="1.5" /><rect x="10" y="10" width="11" height="11" rx="1.5" /><rect x="10" y="10" width="4" height="4" fill="currentColor" stroke="none" /></>,
  cor: <><circle cx="8.5" cy="9" r="4.5" /><circle cx="15.5" cy="9" r="4.5" /><circle cx="12" cy="15" r="4.5" /></>,
  vistas: <><path d="M6.5 3.5h11v17L12 16l-5.5 4.5z" /><circle cx="12" cy="9" r="2.25" /></>,
  imagens: <><path d="M4 8h3.5L9 5.5h6L16.5 8H20v11H4z" /><circle cx="12" cy="13.25" r="3.25" /></>,
  mapa: <><path d="M12 21s6.5-5.8 6.5-11a6.5 6.5 0 0 0-13 0c0 5.2 6.5 11 6.5 11z" /><circle cx="12" cy="10" r="2.4" /></>,
  terreno: <><path d="M3 9.5c3-3 6-3 9 0s6 3 9 0" /><path d="M3 15c3-3 6-3 9 0s6 3 9 0" /><path d="M3 20.5h18" /></>,
  compartilhar: <><path d="M10 14a4 4 0 0 0 5.7 0l3.6-3.6a4 4 0 0 0-5.7-5.7L12 6.3" /><path d="M14 10a4 4 0 0 0-5.7 0l-3.6 3.6a4 4 0 0 0 5.7 5.7L12 17.7" /></>,
  olho: <><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="3" /></>,
  chao: <><path d="M12 9.5 21.5 14 12 18.5 2.5 14z" /><path d="M8 11.4V5h8v6.4" /></>,
  grid: <><path d="M4 4h16v16H4z" /><path d="M4 9.33h16M4 14.67h16M9.33 4v16M14.67 4v16" /></>,
  ampliar: <><path d="M14 3h7v7" /><path d="M10 21H3v-7" /><path d="m21 3-7 7" /><path d="m3 21 7-7" /></>,
  reduzir: <><path d="M4 14h6v6" /><path d="M20 10h-6V4" /><path d="m14 10 7-7" /><path d="m3 21 7-7" /></>,
};
export default function ToolIcon({ name }: { name: ToolIconName }) {
  return <svg className="ti" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden focusable="false">{PATHS[name]}</svg>;
}
