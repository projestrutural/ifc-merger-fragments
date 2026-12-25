// Talks to the local server (Raspberry Pi, folder servidor/), served from the same address as the app.
// On GitHub Pages the server is a Supabase project (cloud.ts), when public/nuvem.json has its address. Without either, the
// features that need a server stay out of the screen.
import type { Cloud } from "./cloud";
import type { Guest, GuestPose } from "../lib/tour-link";
let cloud: Cloud | null = null;
const BASE = () => new URL("api/", new URL(".", document.baseURI)).href;
/** Paid extras: the IFC inside a link; the tour drawn by Unreal Engine; realistic pictures of the tour by e-mail. */
import type { SameViews, ViewKey } from "../lib/tour-link";
export type Premium = "ifc" | "unreal" | "imagens";
export interface ServerInfo { servidor: string; versao: string; equipe: boolean; ia: boolean; /** the tour app is served too */ tour?: boolean; /** its address, when not ifc-visita-3d/ inside this one */ tourUrl?: string; /** Supabase instead of the local server */ nuvem?: boolean; /** account in use (Supabase); `limiteLinks` null = team, no limit */ email?: string | null; /** a computer is calculating pictures (public/nuvem.json); before that only the team sees the button */ imagens?: boolean; /** Premium, granted account by account (Supabase) */ recursos?: Record<Premium, boolean>; /** width of the pictures of this account, in pixels */ imagensLargura?: number; /** how many it received */ imagensProntas?: number; /** address the pictures come from, told by the computer that makes them */ imagensServico?: string | null; limiteLinks?: number | null; linksCriados?: number; diasLink: number; limiteArquivoMB: number; enderecoPublico: string | null; enderecosRede?: string[] }
export class ApiError extends Error { constructor(msg: string, readonly status: number, readonly needsPassword = false) { super(msg); } }

export async function api<T>(path: string, body?: unknown, method = body === undefined ? "GET" : "POST"): Promise<T> {
  if (cloud) return cloud.api<T>(path, body as Record<string, unknown>, method);
  let r: Response;
  try { r = await fetch(BASE() + path, { method, credentials: "same-origin", ...(body !== undefined ? { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } } : {}) }); }
  catch { throw new ApiError("Sem conexão com o servidor. Confira a rede e tente de novo.", 0); }
  const v = await r.json().catch(() => null) as (T & { erro?: string; senha?: boolean }) | null;
  if (!r.ok || !v) throw new ApiError(v?.erro ?? `O servidor respondeu ${r.status}.`, r.status, !!v?.senha);
  return v;
}
/** The server behind this page, or null (static site). */
export async function findServer(): Promise<ServerInfo | null> {
  if (location.hostname.endsWith(".github.io")) return findCloud();
  try {
    const r = await fetch(`${BASE()}estado`, { signal: AbortSignal.timeout(15_000) });
    if (!r.ok || !(r.headers.get("content-type") ?? "").includes("json")) return await findCloud();
    const v = await r.json() as ServerInfo; return v.servidor === "ifc-merger" ? v : null;
  } catch { return null; }
}
async function findCloud(): Promise<ServerInfo | null> {
  try {
    const c = await (await fetch(new URL("nuvem.json", new URL(".", document.baseURI)), { cache: "no-cache" })).json() as { url?: string; chave?: string; imagens?: boolean };
    if (!/^https?:\/\/[^/]+$/.test(c.url ?? "") || !c.chave) return null;
    if (/^sb_secret_/.test(c.chave)) { console.error("nuvem.json: use a chave publicável (sb_publishable_…), nunca a secreta."); return null; }
    const m = await import("./cloud"), k = new m.Cloud({ url: c.url!, chave: c.chave, imagens: c.imagens === true }), i = await k.info(); cloud = k; return i;
  } catch { return null; }
}
/** What LiveBar uses of a WebSocket. */
export interface Room { readyState: number; send(t: string): void; close(): void; onopen: (() => void) | null; onmessage: ((e: { data: string }) => void) | null; onclose: ((e: { code: number }) => void) | null }
export const openRoom = (): Room => (cloud ? cloud.room() : new WebSocket(liveUrl()) as unknown as Room);
/** The people of one share link, inside the Tour virtual. Only with Supabase. */
export interface Meet { /** name, or the person to appear as, changed */ be(nome: string, who: string): void; pose(p: GuestPose | null): void; say(texto: string): void; close(): void }
export interface MeetEvents { ligado(on: boolean): void; gente(l: Guest[]): void; pose(uid: string, p: GuestPose | null): void; fala(uid: string, nome: string, texto: string): void }
export const canMeet = () => !!cloud;
export const openMeet = (code: string, me: { nome: string; who: string }, on: MeetEvents): Meet | null => cloud?.meet(code, me, on) ?? null;
export const liveUrl = () => { const u = new URL("ao-vivo", BASE()); u.protocol = u.protocol === "https:" ? "wss:" : "ws:"; return u.href; };

export type FileKind = "ifc" | "frag" | "meta" | "zip";
export interface FileRef { sha: string; tipo: FileKind; tamanho: number }
export const gzip = (b: Blob) => (typeof CompressionStream === "function" ? new Response(b.stream().pipeThrough(new CompressionStream("gzip"))).blob() : null);

const PART = 32 * 1024 * 1024; // tunnels refuse requests above about 100 MB
function put(url: string, ticket: string, part: Blob, onSent: (n: number) => void): Promise<{ recebido: number; pronto: boolean }> {
  return new Promise((ok, no) => {
    const x = new XMLHttpRequest(); x.open("PUT", url); x.setRequestHeader("X-Envio", ticket); x.responseType = "json";
    x.upload.onprogress = (e) => onSent(e.loaded);
    x.onload = () => (x.status === 200 ? ok(x.response) : no(new ApiError(x.response?.erro ?? `O envio falhou (${x.status}).`, x.status)));
    x.onerror = () => no(new ApiError("A conexão caiu durante o envio.", 0));
    x.send(part);
  });
}
/** Sends one file in parts; a dropped connection goes on from what already arrived. */
export async function uploadFile(sha: string, file: Blob, compress: boolean, ticket: string, onPct: (pct: number) => void) {
  const gz = compress ? await gzip(file) : null, data = gz ?? file, total = data.size;
  if (cloud) return cloud.upload(sha, data, !!gz, ticket, onPct);
  let at = 0, fails = 0;
  for (;;) {
    try {
      const r = await put(`${BASE()}arquivos/${sha}?gz=${gz ? 1 : 0}&inicio=${at}&total=${total}`, ticket, data.slice(at, at + PART), (n) => onPct(Math.floor(((at + n) / total) * 100)));
      if (r.pronto) { onPct(100); return; }
      if (r.recebido > at) fails = 0; else if (++fails > 4) throw new ApiError("O envio não avançou.", 422);
      at = r.recebido;
    } catch (e) {
      if (!(e instanceof ApiError) || (e.status !== 0 && e.status !== 400 && e.status < 520) || ++fails > 4) throw e;
      await new Promise((ok) => setTimeout(ok, 1500 * fails));
    }
  }
}
export type Access = { code: string } | { room: string; key: string };
export async function downloadFile(sha: string, a: Access, onPct?: (pct: number) => void): Promise<Blob> {
  if (cloud) return cloud.download(sha, a, onPct);
  const r = await fetch(`${BASE()}arquivos/${sha}`, { headers: "code" in a ? { "X-Link": a.code } : { "X-Sala": `${a.room}:${a.key}` } }).catch(() => { throw new ApiError("Sem conexão com o servidor.", 0); });
  if (!r.ok || !r.body) { const v = await r.json().catch(() => null) as { erro?: string } | null; throw new ApiError(v?.erro ?? `O servidor respondeu ${r.status}.`, r.status); }
  const total = Number(r.headers.get("content-length")) || 0; let got = 0, last = -1;
  let s: ReadableStream<Uint8Array> = r.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({ transform(c, k) { got += c.length; const p = total ? Math.floor((got / total) * 100) : 0; if (p !== last) { last = p; onPct?.(p); } k.enqueue(c); } }));
  if (r.headers.get("x-gz") === "1") s = s.pipeThrough(new DecompressionStream("gzip") as unknown as TransformStream<Uint8Array, Uint8Array>);
  return new Response(s).blob();
}

/** Copies text; on plain http (the office network) browsers hide navigator.clipboard, so the old way is used. */
export async function copyText(t: string): Promise<boolean> {
  try { if (navigator.clipboard) { await navigator.clipboard.writeText(t); return true; } } catch { /* below */ }
  const a = document.createElement("textarea"); a.value = t; a.style.cssText = "position:fixed;opacity:0"; document.body.appendChild(a); a.select();
  try { return document.execCommand("copy"); } catch { return false; } finally { a.remove(); }
}
export const randomId = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
/** Realistic pictures of the tour, by e-mail (Supabase only). Returns the address that receives them. */
/** This account is in the presentation. Null: the server does not keep that. */
export const inAudience = (room: string, session: string): Promise<boolean | null> => cloud?.inAudience(room, session) ?? Promise.resolve(null);
/** How many people of this presentation also receive the pictures. */
export const audience = (room: string): Promise<number> => cloud?.audience(room) ?? Promise.resolve(0);
export const samePictures = (link: string, grupo: string, det: ViewKey[]): Promise<boolean[] | null> => cloud?.sameViews(link, grupo, det) ?? Promise.resolve(null);
export const sendPictures = (scene: Blob, title: string, views: number, link: string | null, onPct: (pct: number) => void, same?: SameViews, room?: string): Promise<string> => cloud?.pictures(scene, title, views, link, onPct, same, room) ?? Promise.reject(new ApiError("Este servidor não envia imagens.", 404));
