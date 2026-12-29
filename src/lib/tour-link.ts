// The bridge between IFC Merger and the 3D visit ("Tour virtual"). The SAME file lives in both repositories; change both together.
// The two apps are served from the same address (projestrutural.github.io, or the company's own server), so they see the same browser storage:
// the merger leaves the converted models here and opens the visit with ?tour=<id>. Nothing goes through the internet.
// Neither needs the other: without a package the visit opens IFC files by itself, and the merger never reads anything from here.
import type { IfcHints } from "./door-hints";
import type { Sketch } from "./sketch-types";

// Inside the merger (`&dentro=1`, only with the company's server) the visit runs in a frame and the two pages talk with postMessage.
// The merger keeps the link and the live room; the visit only tells where the visitor is and shows where the presenter is.
/** `state` is the visit's VisitState, which the merger carries without looking inside. */
/** What a call used, measured in the browser of each one: seconds in all and by way (direct, by a computer of the office, by the server), bytes, other people at once, round trip in ms, lost packets in %. */
export interface Call { ini: number; s: number; up: number; down: number; direct: number; relay: number; server: number; people: number; rtt: number; loss: number; cam: boolean }
export type FromVisit = { ifcTour: 1 } & ({ t: "inicio"; modelos: { n: number; layer: string; placement: TourPlacement }[] } | { t: "estado"; s: unknown } | { t: "sair" }
  // Together: the people of the same share link see each other and talk. `oi` = the visit is listening.
  | { t: "oi" } | { t: "juntos"; nome: string; who: string } | { t: "pose"; p: GuestPose | null; /** cars this person was the last to drive */ c?: CarPose[] } | { t: "fala"; texto: string }
  // Voice (lib/visit/voice.ts): the microphone of this visitor (0 off, 1 near, 2 everybody), what two browsers say to call each other, and sound for those out of reach of a call.
  | { t: "voz"; mic: 0 | 1 | 2; /** camera */ cam?: 0 | 1; /** sharing the screen */ tela?: 0 | 1; /** watching it large */ ve?: 0 | 1 } | { t: "sinal"; para: string; d: string } | { t: "som"; para: string[]; b: Uint8Array }
  // No direct call: `ponte` asks an image center to pass the packets on; `furo` tells it the addresses of this side.
  | { t: "ponte"; com: string } | { t: "furo"; id: string; lado: "a" | "b"; e: string[] } | { t: "consumo"; c: Call }
  // Unreal Engine (Premium): `abrir` false = is it offered here?; true = the person wants it (the merger asks for the account and answers `pode`).
  | { t: "unreal"; abrir: boolean }
  // Pictures by e-mail (Premium). `ver`: is it offered?; `pedir`: account and permission; `enviar`: the scene with the chosen views.
  | { t: "imagens"; passo: "ver" | "pedir" } | { t: "imagens"; passo: "enviar"; cena: Blob; vistas: number; titulo: string; /** where the views are, and which came without the model because their picture exists */ iguais?: SameViews; /** resolution chosen for each picture (width of the 16:9 picture; 5120 = SUPERWIDE) */ larguras?: number[] }
  // A link to this tour. `ver`: can it be shared?; `criar`: makes it, with the tour still on the screen; `abrir`: opens the window of the merger, with the other options. The tour opened by itself sends what goes in the link.
  | { t: "compartilhar"; passo: "ver" | "abrir" | "criar"; pacote?: SharePack }
  // The access code of a live presentation of this link, conducted by whoever is here.
  | { t: "compartilhar"; passo: "apresentar"; link: string }
  // The small bus with the brand of who presents. `ver`: what this account keeps; `entrar`: signs in; `gerar`: a drawing by AI; `guardar`: keeps the logo and the whole image; `apagar`: forgets them.
  | { t: "onibus"; passo: "ver" | "entrar" | "apagar" } | { t: "onibus"; passo: "gerar"; /** data:image/… of the logo over a plain colour */ logo: string; cores: string[]; ideia?: string } | { t: "onibus"; passo: "guardar"; logo: Blob; pintura: Blob; cores: string[]; ia: boolean }
  // The account, for the tour opened by itself: there the merger is only a page with the account in it (conta.html).
  | { t: "conta"; passo: "entrar" | "sair" }
  // `casar`: which of these views does the server already have, asked for by somebody else of the same link?; `guardadas`: pictures not sent yet.
  | { t: "imagens"; passo: "casar"; grupo: string; det: ViewKey[]; larguras?: number[] } | { t: "imagens"; passo: "guardadas"; n: number } | { t: "imagens"; passo: "falhou"; erro: string } | { t: "imagens"; passo: "preparo"; /** of the scene, 0 to 100 */ pct: number });
export type ToVisit = { ifcTour: 1 } & ({ t: "conta"; /** signed in as */ email: string | null; /** the page has something to show: it goes over the tour */ aberta: boolean } | { t: "seguir"; on: boolean } | { t: "estado"; s: unknown }
  | { t: "juntos"; /** opened by a link, with a server that joins people */ pode: boolean; ligado: boolean; /** who this visitor is to the others */ eu?: string; /** the frame may capture the screen, and the others are told */ tela?: boolean } | { t: "gente"; lista: Guest[] } | { t: "pose"; uid: string; p: GuestPose | null; c?: CarPose[] } | { t: "fala"; uid: string; nome: string; texto: string } | { t: "sinal"; uid: string; d: string } | { t: "som"; uid: string; para: string[]; b: Uint8Array } | { t: "ponte"; uid: string; id: string; lado: "a" | "b"; e: string[] }
  | { t: "onibus"; /** signed in as; null = nobody */ conta?: string | null; /** whoever is here gives this presentation */ apresenta?: boolean; salvo?: Brand | null; /** the server has an AI that draws */ ia?: boolean; /** drawings by AI left in 30 days; null = no limit */ restam?: number | null; /** answer to `gerar` */ desenho?: string; /** what failed */ erro?: string; de?: "gerar" | "guardar" | "entrar" }
  | { t: "compartilhar"; mostra: boolean; /** this tour came by this link: it is the one to pass on */ link?: string; /** knows how to make one without a window */ cria?: boolean; /** days a link lasts */ dias?: number; /** whoever is here may present it (or one made now) */ apresenta?: boolean; /** already being presented */ sala?: ShareRoom } | { t: "compartilhar"; sala: ShareRoom | null } | ({ t: "compartilhar" } & Sharing)
  | { t: "unreal"; mostra: boolean; /** address of the engine, when it is installed */ motor: string | null; /** only in the answer to `abrir` */ pode?: boolean }
  | { t: "imagens"; /** offered here */ mostra?: boolean; /** with `mostra`: already signed in as */ conta?: string; /** answer to `pedir`, with where the pictures will go */ pode?: boolean; email?: string; /** width of the pictures of this account, in pixels */ largura?: number; /** address of the service that makes them */ servico?: string; /** answer to `casar`; null = no use here */ casadas?: boolean[] | null; /** somebody clicked on leaving, in the bar of the merger: the visit asks about the pictures not sent */ sair?: boolean; /** open the list of pictures */ abrir?: boolean; /** with `mostra`: watching a presentation. The pictures of who presents come too, and only photos taken by hand are kept here */ assistindo?: boolean; /** with `pode`: how many people of the presentation also receive them */ publico?: number; /** how many requests were made and how many are left; comes after `ver` and `pedir` */ envios?: Quota; /** sending: percentage; 101 = received */ envio?: number; erro?: string });
/** The code of a presentation: being made, failed, or ready until `vale`. */
export interface ShareRoom { etapa?: string; erro?: string; codigo?: string; vale?: string; /** the presentation goes on at this address; absent = it is already under way here */ ir?: string }
/** How the making of a link goes: `entrar` = the account is being asked for; `etapa` = what is being done; then the link and until when it lasts, what failed, or `fim` when the person gave up. */
export interface Sharing { entrar?: boolean; etapa?: string; feito?: { link: string; vale: string }; erro?: string; fim?: boolean }
/** What an account keeps for the small bus: addresses of the logo and of the image that covers it, which anybody who has them can open. */
export interface Brand { logo: string; pintura: string; cores: string[]; /** drawn by AI */ ia: boolean }
/** Requests of pictures in the 30 days now running, which start with the first one. `limite` null = no limit; `andamento`: how many are still on their way; `volta`: the moment the whole limit is given back (s since 1970); null before the first one. */
export interface Quota { usados: number; limite: number | null; andamento: number; volta?: number | null; /** length of the period (base_32) */ dias?: number; /** how many come back with each period, without the bought ones (base_34) */ incluidos?: number }
/** Where a view is, in metres from the shared origin: two people of the same link who keep the same view get the same picture. `mao`: framed by hand. */
export interface ViewKey { p: [number, number, number]; giro: number; olhar: number; campo: number; sol: [number, number, number]; corte: string; mao: boolean }
/** `grupo`: the finishes in use; `sem`: views sent without the model. */
export interface SameViews { grupo: string; det: ViewKey[]; sem: boolean[] }
/** Somebody else in the same visit; `who` = the person chosen to appear as. */
export interface Guest { uid: string; nome: string; who: string; /** microphone; absent = an older version, without voice */ voz?: 0 | 1 | 2; /** camera; absent = a version without it */ cam?: 0 | 1; /** sharing the screen; absent = a version without it */ tela?: 0 | 1; /** watching the shared screen large */ ve?: 0 | 1 }
/** Feet in metres in IFC axes, where the view points and, when seated, the height of the seat. */
export type GuestPose = [x: number, y: number, z: number, yaw: number, seat?: number];
/** A car, told apart by where the model has it (plan, metres in IFC axes): where it is now, where it points, and whether this person is at the wheel (1, or 1.5 while blowing the horn) or in it as a passenger (2 = beside the driver, 3 and on = behind). */
export type CarPose = [homeX: number, homeY: number, x: number, y: number, z: number, yaw: number, inside: number, /** address of the image that covers it */ arte?: string];

/** Raised when a package can no longer be read by an older visit. New optional fields do not raise it. */
export const TOUR_VERSION = 1;
export interface TourPlacement { dx: number; dy: number; dz?: number; angle: number; cx?: number; cy?: number }
export interface TourModel {
  name: string; size: number; /** converted by Fragments 3.6 */ frag: Blob; placement: TourPlacement;
  /** what the person switched off in the merger */ filters: { types: string[]; storeys: string[]; families: string[]; ids?: number[]; storeyTypes?: string[] };
  /** how the doors open and where the file says the building is, read from the IFC text */ hints: IfcHints; /** the merger's name for it: owner of its sketches */ key?: string;
  /** discipline chosen by whoever opened the tour first */ layer?: string;
}
/** A view of the merger: metres of the files in three's axes (x, z, −y); `campo` = vertical field in degrees; `corte` = section box in IFC axes. */
export interface PhotoView { p: [number, number, number]; alvo: [number, number, number]; campo: number; /** width / height of the screen, and its height in pixels */ quadro?: number; alto?: number; /** sketches and measures in sight */ notas?: Sketch[]; corte?: { min: [number, number, number]; max: [number, number, number]; /** turned faces, as planes: what stays is where n·p + d ≥ 0 */ faces?: [number, number, number, number][] }; /** the view as it was on the screen, to compare */ foto?: Blob; /** what was on the screen (models and elements): only equal ones share a scene */ vis?: string; /** the surroundings (map, 3D city) were on the screen */ entorno?: boolean }
/** What to write on the realistic pictures: name of the project, small plan with the place of the view, name of the floor. */
export interface Extras { nome: boolean; mapa: boolean; pavimento: boolean; /** sketches and measures in sight */ notas?: boolean; /** latitude and longitude inside the file, when the building is on the map */ local?: boolean }
/** What goes in a link made by the tour opened by itself. `estado` = where the visitor is; sketches with an owner carry its `key`. */
export interface SharePack { titulo: string; modelos: (TourModel & { /** opened from this file */ ifc?: Blob })[]; estado?: unknown; site?: Tour["site"]; rascunhos: Sketch[] }
export interface Tour {
  v: number; id: string; made: number; state: "preparing" | "ready" | "failed"; error?: string;
  /** not a visit: only packs the scene for pictures of these views, chosen in the merger */ photos?: PhotoView[]; /** written on those pictures */ legenda?: Extras; /** this scene is one of so many of the same request: each gets its share of the size */ partes?: number;
  /** came straight from a link: leaving the tour opens IFC Merger, which the person has not seen yet */ direct?: boolean;
  title: string; /** address that opens this project in the merger again */ back: string; theme: "light" | "dark"; models: TourModel[]; /** project in the merger, and its sketches and measures (points in the frame of their owner model) */ project?: string; sketches?: Sketch[];
  /** starts by itself: from a shared link (at `start`) or following the presenter */ auto?: { following: boolean; start?: unknown };
  /** place set in the merger; it wins over what the files say. `north` = degrees clockwise from the plan's Y axis */ site?: { lat: number; lon: number; north: number; /** point of the merger's plan (m) that sits on the coordinates */ x?: number; y?: number; /** the photorealistic city was fitted by hand in the merger: Z of the models (m) where its ellipsoid height is zero */ zero?: number };
}

function db(): Promise<IDBDatabase> {
  return new Promise((ok, fail) => { const r = indexedDB.open("ifc-tour", 1); r.onupgradeneeded = () => r.result.createObjectStore("tours", { keyPath: "id" }); r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); });
}
async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  return new Promise<T>((ok, fail) => {
    const t = d.transaction("tours", mode), r = fn(t.objectStore("tours")), bad = () => fail(t.error ?? r.error ?? new Error("gravação cancelada"));
    t.oncomplete = () => ok(r.result); t.onabort = bad; t.onerror = bad;
  }).finally(() => d.close());
}
export const putTour = (t: Tour) => tx("readwrite", (s) => s.put(t));
export const getTour = (id: string) => tx<Tour | undefined>("readonly", (s) => s.get(id));
/** Only the package in use is kept: each one holds whole models. Notes on their way to a project stay, and those of files opened without the merger. */
export async function dropOtherTours(id: string) { for (const k of await tx("readonly", (s) => s.getAllKeys())) if (k !== id && !/^(notes:|own:arq:|cena:)/.test(String(k)) && k !== `own:${id}`) await tx("readwrite", (s) => s.delete(k)); }

/** What Unreal Engine reads, in a tab of its own (it needs an isolated page, so it cannot run in a frame). Only the last one is kept. */
export interface SceneForUnreal { id: string; made: number; title: string; /** format of lib/visit/cena.ts */ bytes: Blob }
export async function putScene(s: SceneForUnreal) { for (const k of await tx("readonly", (o) => o.getAllKeys())) if (/^cena:/.test(String(k))) await tx("readwrite", (o) => o.delete(k)); await tx("readwrite", (o) => o.put(s)); }

// ---- where a tour was -----------------------------------------------------------------------------------------------
// The page can be loaded again by accident (pulling it down on a phone). The visit leaves here where it was and, when the same tour opens again, offers to go back there.
// While that question is open the merger does not take the visitor of who presents to the start: the others stay where they were.
const POINTS = "ifc-tour-ponto", POINT_LIFE = 12 * 3600e3;
/** `v` is the visit's SavedView. */
export interface LastPoint { v: unknown; t: number }
const points = (): Record<string, LastPoint> => { try { const p = JSON.parse(localStorage.getItem(POINTS) ?? "{}") as Record<string, LastPoint>; return Object.fromEntries(Object.entries(p).filter(([, x]) => Date.now() - x.t < POINT_LIFE)); } catch { return {}; } };
export const lastPoint = (key: string): LastPoint | undefined => points()[key];
/** null = left on purpose, nothing to go back to. */
export function keepPoint(key: string, v: unknown | null) {
  const p = points(); if (v) p[key] = { v, t: Date.now() }; else delete p[key];
  try { localStorage.setItem(POINTS, JSON.stringify(Object.fromEntries(Object.entries(p).sort((a, b) => b[1].t - a[1].t).slice(0, 6)))); } catch { /* private mode, or full */ }
}

// ---- sketches and measures made in the visit ---------------------------------------------------------------------
// Each change is left here for its project and announced. The merger takes it when that project is open, now or later.
export interface NotesBack { id: string; /** grows with each change */ rev: number; put: Record<string, Sketch>; del: string[] }
/** Said between the two apps: the visit has something for a project; the merger has it. */
export type NotesTalk = { notes: string } | { got: string; rev: number };
const box = (project: string) => `notes:${project}`;
export const talk = () => { try { return new BroadcastChannel("ifc-tour"); } catch { return null; } };
export async function leaveNotes(project: string, put: Sketch[], del: string[]): Promise<number> {
  const d = await db();
  return new Promise<number>((ok, fail) => {
    const t = d.transaction("tours", "readwrite"), s = t.objectStore("tours"), g = s.get(box(project)); let rev = 0;
    g.onsuccess = () => {
      const n = (g.result as NotesBack | undefined) ?? { id: box(project), rev: 0, put: {}, del: [] };
      for (const k of put) { n.put[k.id] = k; n.del = n.del.filter((x) => x !== k.id); }
      for (const k of del) { delete n.put[k]; if (!n.del.includes(k)) n.del.push(k); }
      rev = n.rev = Math.max(n.rev + 1, Date.now()); s.put(n);
    };
    t.oncomplete = () => ok(rev); t.onabort = t.onerror = () => fail(t.error ?? new Error("gravação cancelada"));
  }).finally(() => d.close());
}
export const readNotes = (project: string) => tx("readonly", (s) => s.get(box(project)) as IDBRequest<NotesBack | undefined>);
/** After the project was saved with them. Anything that came later stays: looking and deleting are one single step. */
export async function clearNotes(project: string, rev: number) {
  const d = await db();
  return new Promise<void>((ok, fail) => {
    const t = d.transaction("tours", "readwrite"), s = t.objectStore("tours"), g = s.get(box(project));
    g.onsuccess = () => { if ((g.result as NotesBack | undefined)?.rev === rev) s.delete(box(project)); };
    t.oncomplete = () => ok(); t.onabort = t.onerror = () => fail(t.error ?? new Error("gravação cancelada"));
  }).finally(() => d.close());
}
/** The whole list as the visit has it, so that reloading its page loses nothing. */
export const keepOwn = (key: string, list: Sketch[]) => tx("readwrite", (s) => s.put({ id: `own:${key}`, list }));
export const readOwn = async (key: string) => (await tx("readonly", (s) => s.get(`own:${key}`) as IDBRequest<{ list: Sketch[] } | undefined>))?.list;
