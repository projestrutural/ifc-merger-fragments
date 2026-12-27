// What the tour asks about the small bus with the brand of who presents: the same answers inside IFC Merger and in the tour opened by itself (conta.tsx).
import type { FromVisit, ToVisit } from "../lib/tour-link";
import { brand } from "./api";

type Without<T> = T extends unknown ? Omit<T, "ifcTour"> : never;
type Ask = Without<Extract<FromVisit, { t: "onibus" }>>;
export type BusAnswer = Omit<Extract<ToVisit, { t: "onibus" }>, "ifcTour" | "t">;
/** `user`: e-mail of the account in use; `presents`: gives the presentation that is on; `enter`: asks for the account and tells whether there is one. */
export interface BusGate { user: () => string | null; presents: () => boolean; enter: () => Promise<boolean> }
export async function answerBus(g: BusGate, m: Ask, back: (x: BusAnswer) => void) {
  const all = async (): Promise<BusAnswer> => { const conta = g.user(), ia = brand.canDraw(), r = conta ? await brand.get() : null; return { conta, apresenta: g.presents(), ia: await ia, salvo: r?.salvo ?? null, restam: r?.restam ?? null }; };
  try {
    if (m.passo === "ver") { try { back(await all()); } catch { back({ conta: g.user(), apresenta: g.presents(), ia: false }); } } // the server does not have this yet, or did not answer: nothing is said to be saved or not
    else if (m.passo === "entrar") { if (await g.enter()) { if (g.user()) back(await all()); /* else the page answers by itself as soon as it knows who entered */ } else back({ erro: "", de: "entrar" }); }
    else if (m.passo === "gerar") { const desenho = await brand.draw(m.logo, m.cores, m.ideia); back({ desenho, restam: (await brand.get().catch(() => null))?.restam }); }
    else if (m.passo === "guardar") { const r = await brand.keep(m.logo, m.pintura, m.cores, m.ia); back({ salvo: r?.salvo ?? null, restam: r?.restam ?? null, de: "guardar" }); }
    else { await brand.drop(); back({ salvo: null }); }
  } catch (e) { back({ erro: e instanceof Error ? e.message : String(e), de: m.passo === "gerar" || m.passo === "guardar" || m.passo === "entrar" ? m.passo : undefined }); }
}
