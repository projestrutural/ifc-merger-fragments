// Sending the files of a link, and the link of a tour opened by itself (conta.tsx), which has no project of the merger behind it.
import { EMPTY_FILTERS } from "../lib/ifc-categories";
import { leanOf } from "../lib/lean";
import { sha256Of } from "../lib/sha256";
import { viewKeys } from "../lib/sketch";
import type { SharePack, ShareRoom, Sharing } from "../lib/tour-link";
import { api, uploadFile, type FileRef, type ServerInfo } from "./api";
import { NO_LINKS, noLinksLeft } from "./context";
import { keepPin, linkUrl, ownLinks, saveOwnLinks, type OwnLink } from "./ShareDialog";
import { findLive, newSession, storeLive, type LiveSession, type Parts } from "./useShare";

export type Outgoing = FileRef & { blob: Blob; name: string };
export const refsOf = (l: FileRef[]) => l.map(({ sha, tipo, tamanho }) => ({ sha, tipo, tamanho }));
export async function sendFiles(files: Outgoing[], r: { envio: string; faltam: string[] }, step: (t: string) => void) {
  const todo = files.filter((f, i) => r.faltam.includes(f.sha) && files.findIndex((x) => x.sha === f.sha) === i);
  for (const [n, f] of todo.entries()) {
    const what = `Enviando ${f.name} (${n + 1}/${todo.length})`; step(`${what}…`);
    await uploadFile(f.sha, f.blob, f.tipo !== "frag", r.envio, (p) => step(`${what} ${p}%`));
  }
}
export const PALETTE = ["#38bdf8", "#f59e0b", "#e879f9", "#4ade80", "#a78bfa", "#fb7185"];
type Team = <T>(path: string, body?: unknown, method?: string) => Promise<T>;
/** Opens straight in the tour, where the visitor is; leaving it, the models are in IFC Merger as in any other link. */
export async function linkOfTour(team: Team, p: SharePack, step: (t: string) => void, withIfc: boolean): Promise<OwnLink> {
  if (!p.modelos.length) throw new Error("Não há modelos com 3D para compartilhar.");
  if (p.modelos.length > 20) throw new Error("O link aceita até 20 modelos. Tire alguns da visita e tente de novo.");
  step("Identificando arquivos…"); const files: Outgoing[] = [], shas: string[] = [], modelos: NonNullable<Parts["modelos"]> = [];
  for (const [i, m] of p.modelos.entries()) {
    const frag = await sha256Of(m.frag), info = m.ifc ? await leanOf({ ifc: m.ifc, hints: m.hints }) : { hints: m.hints, storeys: [], elev: null }, meta = new Blob([JSON.stringify({ v: 2, info })]), metaSha = await sha256Of(meta), sha = withIfc && m.ifc ? await sha256Of(m.ifc) : frag;
    if (sha !== frag) files.push({ sha, tipo: "ifc", tamanho: m.ifc!.size, blob: m.ifc!, name: m.name });
    files.push({ sha: frag, tipo: "frag", tamanho: m.frag.size, blob: m.frag, name: m.name }, { sha: metaSha, tipo: "meta", tamanho: meta.size, blob: meta, name: m.name });
    shas.push(sha); modelos.push({ nome: m.name, sha, frag, meta: metaSha, tamanho: m.size, cor: PALETTE[i % PALETTE.length]!, placement: m.placement, visible: true, opacity: 1, filters: m.filters ?? EMPTY_FILTERS, ghost: [] });
  }
  const owner = new Map(p.modelos.map((m, i) => [m.key, shas[i]!])), cena: Required<Parts> & { vista: null } = { modelos, corte: null, rascunhos: p.rascunhos.flatMap((s) => (!s.model ? [viewKeys(s, (k) => owner.get(k))] : owner.has(s.model) ? [{ ...s, model: owner.get(s.model)! }] : [])) as Required<Parts>["rascunhos"], geo: null, pareceres: [], tint: false, nivel: null, texturas: {}, chao: null, vista: null,
    tour: { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`, modelos: p.modelos.map((m, i) => ({ sha: shas[i]!, camada: m.layer ?? "arch", placement: m.placement, filters: m.filters, hints: m.hints })), ...(p.site ? { site: p.site } : {}), ...(p.estado ? { estado: p.estado } : {}) } };
  const r = await team<{ codigo: string; apagar: string; expira: string; envio: string; faltam: string[] }>("links", { titulo: p.titulo, arquivos: refsOf(files), cena });
  const link: OwnLink = { code: r.codigo, del: r.apagar, title: p.titulo, made: new Date().toISOString(), expires: r.expira, tour: true };
  try { await sendFiles(files, r, step); step("Finalizando…"); await api(`links/${link.code}/concluir`, { apagar: link.del }); }
  catch (e) { void api(`links/${link.code}/apagar`, { apagar: link.del }).catch(() => undefined); throw e; }
  saveOwnLinks([link, ...ownLinks()]); return link;
}
/** The tour asked for a link and shows how it goes in its own panel; only a missing account opens a window here. */
export async function answerShare(g: { info: () => ServerInfo | null; enter: () => Promise<boolean>; make: (step: (t: string) => void) => Promise<OwnLink> }, back: (x: Sharing) => void) {
  try {
    if (!g.info()?.email) { back({ entrar: true }); if (!await g.enter()) { back({ fim: true }); return; } }
    if (noLinksLeft(g.info())) { back({ erro: NO_LINKS }); return; }
    back({ etapa: "Preparando…" }); const l = await g.make((etapa) => back({ etapa })); back({ feito: { link: linkUrl(l.code, g.info()!, l.tour), vale: l.expires } });
  } catch (e) { back({ erro: e instanceof Error ? e.message : "Falha ao criar o link." }); }
}
/** The tour asked for the access code of a presentation of its link. */
export async function answerRoom(link: string, g: { info: () => ServerInfo | null; enter: () => Promise<boolean>; start: (code: string) => Promise<ShareRoom> }, back: (x: ShareRoom | null) => void) {
  try {
    const code = new URL(link).searchParams.get("v"); if (!code) throw new Error("Este link não tem apresentação.");
    if (!g.info()?.email) { back({ etapa: "Entre na sua conta…" }); if (!await g.enter()) { back(null); return; } }
    back({ etapa: "Gerando o código…" }); back(await g.start(code));
  } catch (e) { back({ erro: e instanceof Error ? e.message : "Não foi possível gerar o código." }); }
}
/** Of a link whose scene is not the one open here: the presentation is made, kept for this tab and goes on where the link opens. */
export async function startHere(team: Team, code: string): Promise<ShareRoom> {
  let s = findLive((x) => x.code === code && !!x.pin); if (!s) { s = { code, ...await team<Omit<LiveSession, "code" | "sessao">>(`links/${code}/apresentar`, {}), sessao: newSession() }; storeLive(s); keepPin(code, s.pin, s.expira); }
  const u = new URL(".", document.baseURI); u.searchParams.set("v", code); u.searchParams.set("tour", "1"); return { codigo: s.pin, vale: s.expira, ir: u.href };
}
export async function dropLink(l: OwnLink) {
  try { await api(`links/${l.code}/apagar`, { apagar: l.del }); } catch (e) { if ((e as { status?: number }).status !== 404) throw e; } // already gone
  saveOwnLinks(ownLinks().filter((o) => o.code !== l.code));
}
