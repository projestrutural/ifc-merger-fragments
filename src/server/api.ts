// The server of the app is a Supabase project (cloud.ts), at the address in public/nuvem.json: the one of supabase.com, or a self-hosted one.
// Without an address, the features that need a server stay out of the screen.
import type { Cloud } from "./cloud";
import type { Guest, CarPose, GuestPose } from "../lib/tour-link";
let cloud: Cloud | null = null;
/** Paid extras: the IFC inside a link; the tour drawn by Unreal Engine; realistic pictures of the tour by e-mail. */
import type { Quota, SameViews, ViewKey } from "../lib/tour-link";
export type Premium = "ifc" | "unreal" | "imagens";
export interface ServerInfo { servidor: string; versao: string; equipe: boolean; ia: boolean; /** the tour app is served too */ tour?: boolean; /** its address, when not ifc-visita-3d/ inside this one */ tourUrl?: string; /** account in use (Supabase); `limiteLinks` null = team, no limit */ email?: string | null; /** a computer is calculating pictures (public/nuvem.json); before that only the team sees the button */ imagens?: boolean; /** Premium, granted account by account (Supabase) */ recursos?: Record<Premium, boolean>; /** width of the pictures of this account, in pixels */ imagensLargura?: number; /** how many it received */ imagensProntas?: number; /** requests of the last 30 days and the limit (base_13) */ imagensEnvios?: Quota; /** address the pictures come from, told by the computer that makes them */ imagensServico?: string | null; limiteLinks?: number | null; linksCriados?: number; /** base_32: links that still open; space in use and its limit (null = none), in MB; pictures without the watermark */ linksAtivos?: number; espacoMB?: number; cotaMB?: number | null; semMarca?: boolean; /** base_34: this account sees the shop */ loja?: boolean; diasLink: number; limiteArquivoMB: number; enderecoPublico: string | null; enderecosRede?: string[] }
/** Who answers about accounts, limits and privacy: the address shown in the texts of the app. */
export const CONTACT = "bim@projestrutural.com.br";
export class ApiError extends Error { constructor(msg: string, readonly status: number, /** an account has to be signed in */ readonly needsAccount = false) { super(msg); } }

export async function api<T>(path: string, body?: unknown, method = body === undefined ? "GET" : "POST"): Promise<T> {
  if (!cloud) throw new ApiError("Sem servidor.", 0);
  return cloud.api<T>(path, body as Record<string, unknown>, method);
}
/** The server of this app, or null when there is none or it does not answer. */
export async function findServer(): Promise<ServerInfo | null> {
  try {
    const c = await (await fetch(new URL("nuvem.json", new URL(".", document.baseURI)), { cache: "no-cache" })).json() as { url?: string; chave?: string; imagens?: boolean };
    if (!/^https?:\/\/[^/]+$/.test(c.url ?? "") || !c.chave) return null;
    if (/^sb_secret_/.test(c.chave)) { console.error("nuvem.json: use a chave publicável (sb_publishable_…), nunca a secreta."); return null; }
    const m = await import("./cloud"), k = new m.Cloud({ url: c.url!, chave: c.chave, imagens: c.imagens === true }), i = await k.info(); cloud = k; return i;
  } catch { return null; }
}
/** The room of a presentation, with the shape of a WebSocket. */
export interface Room { readyState: number; send(t: string): void; close(): void; onopen: (() => void) | null; onmessage: ((e: { data: string }) => void) | null; onclose: ((e: { code: number }) => void) | null }
export const openRoom = (): Room => cloud!.room();
/** The people of one share link, inside the Tour virtual. */
export interface Meet { /** name, or the person to appear as, changed */ be(nome: string, who: string): void; pose(p: GuestPose | null, c?: CarPose[]): void; say(texto: string): void; close(): void; /** who this visitor is to the others */ readonly uid: string; voice(mic: 0 | 1 | 2, cam: 0 | 1, tela: 0 | 1, ve: 0 | 1): void; signal(to: string, d: string): void; sound(to: string[], b: Uint8Array): void; bridge(uid: string): void; punch(id: string, side: "a" | "b", at: string[]): void }
export interface MeetEvents { ligado(on: boolean): void; gente(l: Guest[]): void; pose(uid: string, p: GuestPose | null, c?: CarPose[]): void; fala(uid: string, nome: string, texto: string): void; sinal(uid: string, d: string): void; som(uid: string, para: string[], b: Uint8Array): void; ponte(uid: string, id: string, lado: "a" | "b", e: string[]): void }
export const canMeet = () => !!cloud;
/** The statistics of the link that is open. */
export const usage = () => cloud?.usage;
export const openMeet = (code: string, me: { nome: string; who: string }, on: MeetEvents): Meet | null => cloud?.meet(code, me, on) ?? null;

export type FileKind = "ifc" | "frag" | "meta" | "zip";
export interface FileRef { sha: string; tipo: FileKind; tamanho: number }
export const gzip = (b: Blob) => (typeof CompressionStream === "function" ? new Response(b.stream().pipeThrough(new CompressionStream("gzip"))).blob() : null);

/** Sends one file, in parts. */
export async function uploadFile(sha: string, file: Blob, compress: boolean, ticket: string, onPct: (pct: number) => void) {
  const gz = compress ? await gzip(file) : null, data = gz ?? file;
  if (!cloud) throw new ApiError("Sem servidor.", 0);
  return cloud.upload(sha, data, !!gz, ticket, onPct);
}
export type Access = { code: string } | { room: string; key: string };
export async function downloadFile(sha: string, a: Access, onPct?: (pct: number) => void): Promise<Blob> {
  if (!cloud) throw new ApiError("Sem servidor.", 0);
  return cloud.download(sha, a, onPct);
}

/** Copies text; on plain http browsers hide navigator.clipboard, so the old way is used. */
export async function copyText(t: string): Promise<boolean> {
  try { if (navigator.clipboard) { await navigator.clipboard.writeText(t); return true; } } catch { /* below */ }
  const a = document.createElement("textarea"); a.value = t; a.style.cssText = "position:fixed;opacity:0"; document.body.appendChild(a); a.select();
  try { return document.execCommand("copy"); } catch { return false; } finally { a.remove(); }
}
export const randomId = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
/** Realistic pictures of the tour, by e-mail. Returns the address that receives them. */
/** This account is in the presentation. Null: the server does not keep that. */
export const inAudience = (room: string, session: string): Promise<boolean | null> => cloud?.inAudience(room, session) ?? Promise.resolve(null);
/** How many people of this presentation also receive the pictures. */
export const audience = (room: string): Promise<number> => cloud?.audience(room) ?? Promise.resolve(0);
export const samePictures = (link: string, grupo: string, det: ViewKey[], larguras?: number[]): Promise<boolean[] | null> => cloud?.sameViews(link, grupo, det, larguras) ?? Promise.resolve(null);
export const sendPictures = (scene: Blob, title: string, views: number, link: string | null, onPct: (pct: number) => void, same?: SameViews, room?: string, larguras?: number[]): Promise<string> => cloud?.pictures(scene, title, views, link, onPct, same, room, larguras) ?? Promise.reject(new ApiError("Este servidor não envia imagens.", 404));
/** The brand of who presents, on the small bus of the tour. */
export const brand = { canDraw: () => cloud?.canDraw() ?? Promise.resolve(false), get: () => cloud?.brand() ?? Promise.resolve(null), draw: (logo: string, cores: string[], ideia?: string) => cloud?.drawBrand(logo, cores, ideia) ?? Promise.reject(new ApiError("Sem servidor.", 0)), keep: (logo: Blob, pintura: Blob, cores: string[], ia: boolean) => cloud?.keepBrand(logo, pintura, cores, ia) ?? Promise.reject(new ApiError("Sem servidor.", 0)), drop: () => cloud?.dropBrand() ?? Promise.resolve() };
