// Copied from IFC Merger Online (src/lib/sketch.ts). Points are scene metres in three axes, from the shared origin.
import { inside as insideSection, type SectionBox } from "./section-geom";
import { placementOrigin, type Placement } from "./ifc-merge";

/** Screen sketches (markup) anchored to 3D scene points (three.js axes, metres). View-only: never merged. */
export type P3 = [number, number, number];
export type SketchKind = "line" | "arrow" | "rect" | "circle" | "text" | "cloud" | "image" | "measure" | "view";
/** Camera right/up at the moment of drawing: a cloud stands in that view plane. */
export interface Basis { right: P3; up: P3 }
export interface Sketch { id: string; kind: SketchKind; points: P3[]; color: string; text?: string; comment?: string; basis?: Basis; plane?: CirclePlane; /** Image sketch: data URL and width/height. */ image?: string; aspect?: number; /** Element outlined by "Nuvem neste elemento" (STEP id in the owner model). */ ref?: number; /** Owner model (item id or sha256); points/basis are then in that model's local frame. */ model?: string; /** Precomputed world path (view only, never stored). */ path?: P3[];
  /** Follow-up of the comment (exported to BCF): priority, due date (YYYY-MM-DD), when it was recorded (ISO), who answers for it. */
  priority?: Priority; due?: string; created?: string; owner?: string; ownerEmail?: string; /** Disciplines involved (the list below, or any other typed). */ disciplines?: string[]; /** Where the comment stands. */ status?: SketchStatus; /** Measure saved from the Medir tool: a closed outline (area) rather than a line. */ closed?: boolean; /** Saved view: nothing is drawn; `text` is its name. */ view?: SavedView }
/** How a model was in a saved view; `filters` = what was switched off (ElementFilters), `ghost` = see-through elements. */
export interface SavedModel { on: boolean; opacity: number; filters?: { types: string[]; storeys: string[]; families: string[]; ids?: number[]; storeyTypes?: string[] }; ghost?: number[] }
/** "Salvar vista": place and angle of the camera and what was in sight. `modelos` by owner key, as in Sketch.model; `corte` = section box of the merger; `tour` = VisitState, when saved in the Tour virtual (`solta`: not standing on a floor there). */
export interface SavedView { cam: CameraView; /** small picture, data URL */ mini?: string; modelos?: Record<string, SavedModel>; corte?: unknown; tour?: unknown; solta?: boolean }
export const isView = (s: Sketch): s is Sketch & { view: SavedView } => s.kind === "view" && !!s.view;
/** The models of a saved view get the names they have elsewhere (in a link, on another screen); those unknown there are left out. */
export function viewKeys<S extends Sketch>(s: S, name: (key: string) => string | undefined): S {
  if (!s.view?.modelos) return s;
  return { ...s, view: { ...s.view, modelos: Object.fromEntries(Object.entries(s.view.modelos).flatMap(([k, m]) => { const n = name(k); return n ? [[n, m]] : []; })) } };
}
export function viewSketch(view: SavedView, list: Sketch[]): Sketch {
  const used = new Set(list.filter(isView).map((s) => s.text)); let n = 1; while (used.has(`Vista ${n}`)) n++;
  return { id: newSketchId(), kind: "view", points: [view.cam.target], color: "#38bdf8", text: `Vista ${n}`, created: new Date().toISOString(), view };
}
export type Priority = "Aviso" | "Importante" | "Crítico";
export const PRIORITIES: Priority[] = ["Aviso", "Importante", "Crítico"];
export type SketchStatus = "Verificar" | "Em análise" | "Concluído";
export const STATUSES: SketchStatus[] = ["Verificar", "Em análise", "Concluído"];
export const STATUS_COLOR: Record<SketchStatus, string> = { Verificar: "#f97316", "Em análise": "#8b5cf6", "Concluído": "#16a34a" };
/** Comment filter: inside a group any value matches, across groups all must (empty group = no filter). */
export interface SketchFilter { status?: string[]; priority?: string[]; disciplines?: string[]; owner?: string[]; late?: boolean }
export const filterOn = (f: SketchFilter) => !!(f.status?.length || f.priority?.length || f.disciplines?.length || f.owner?.length || f.late);
export function matchFilter(s: Sketch, f: SketchFilter): boolean {
  const today = new Date().toISOString().slice(0, 10);
  return (!f.status?.length || f.status.includes(s.status ?? "—"))
    && (!f.priority?.length || f.priority.includes(s.priority ?? "—"))
    && (!f.disciplines?.length || (s.disciplines ?? []).some((d) => f.disciplines!.includes(d)))
    && (!f.owner?.length || f.owner.includes(s.owner?.trim() || s.ownerEmail || "—"))
    && (!f.late || (!!s.due && s.due < today && s.status !== "Concluído"));
}
export const DISCIPLINES = ["Arquitetura", "Estrutura", "Hidráulica", "Elétrica", "Luminotécnico", "Sistemas", "Topografia"];
export const PRIORITY_COLOR: Record<Priority, string> = { Aviso: "#0ea5e9", Importante: "#f59e0b", "Crítico": "#ef4444" };
/** dd/mm/aaaa from an ISO date or a YYYY-MM-DD day. */
export const brDate = (d: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d); return m ? `${m[3]}/${m[2]}/${m[1]}` : d; };
/** IFC principal plane of a circle (IFC XY = three plane normal to y). */
export type CirclePlane = "xy" | "xz" | "yz";
export interface CameraView { position: P3; target: P3; /** Viewport width/height and vertical fov (deg) of who sent it. */ aspect?: number; fov?: number }

/** Back the camera off along its view line so the sender's whole horizontal field fits a narrower screen. */
export function fitAspect(v: CameraView, aspect: number, fov: number): CameraView {
  const a = v.aspect, f = v.fov ?? fov;
  if (!a || aspect >= a) return { position: v.position, target: v.target };
  const half = (deg: number) => Math.tan((deg * Math.PI) / 360);
  const k = Math.max(1, (half(f) * a) / (half(fov) * aspect));
  const d = v.position.map((x, i) => x - v.target[i]!);
  return { position: v.target.map((t, i) => t + d[i]! * k) as P3, target: v.target };
}

export const KIND_LABEL: Record<SketchKind, string> = { line: "Linha", arrow: "Seta", rect: "Retângulo", circle: "Círculo", text: "Texto", cloud: "Nuvem", image: "Imagem", measure: "Medida", view: "Vista" };
export const clicksNeeded = (k: SketchKind) => (k === "text" ? 1 : 2);
export const newSketchId = () => Math.random().toString(36).slice(2, 10);
/** Old share links have sketches without id. */
export const withIds = (l: (Omit<Sketch, "id"> & { id?: string })[]): Sketch[] => l.map((s) => ({ ...s, id: s.id ?? newSketchId() }));

/** A finished sketch once enough clicks were collected; null while more are needed. */
export function sketchFrom(kind: SketchKind, points: P3[], color: string, text?: string, basis?: Basis, img?: { data: string; aspect: number }): Sketch | null {
  const s = sketchBase(kind, points, color, text, basis, img);
  return s && { ...s, created: new Date().toISOString(), status: "Verificar" };
}
function sketchBase(kind: SketchKind, points: P3[], color: string, text?: string, basis?: Basis, img?: { data: string; aspect: number }): Sketch | null {
  if (points.length < clicksNeeded(kind)) return null;
  const id = newSketchId();
  if (kind === "image") return basis && img ? { id, kind, points: [points[0]!, imageCorner(points[0]!, points[1]!, basis, img.aspect)], color, basis, image: img.data, aspect: img.aspect } : null;
  if (kind === "text") return text?.trim() ? { id, kind, points: [points[0]!], color, text: text.trim() } : null;
  if (kind === "cloud" || kind === "rect" || kind === "arrow") return basis ? { id, kind, points: points.slice(0, 2), color, basis } : null;
  if (kind === "circle" && basis) return { id, kind, points: points.slice(0, 2), color, plane: planeFromBasis(basis) };
  return { id, kind, points: points.slice(0, 2), color };
}

/** Principal plane facing a view direction (three axes): the axis with the largest component is the normal. */
export function planeFromView(dir: P3): CirclePlane {
  const a = dir.map(Math.abs);
  if (a[1]! >= a[0]! && a[1]! >= a[2]!) return "xy";
  return a[0]! >= a[2]! ? "yz" : "xz";
}
export const planeFromBasis = (b: Basis): CirclePlane => planeFromView([
  b.right[1] * b.up[2] - b.right[2] * b.up[1], b.right[2] * b.up[0] - b.right[0] * b.up[2], b.right[0] * b.up[1] - b.right[1] * b.up[0]]);
/** Three-axis indices spanning each plane. */
const PLANE_AXES: Record<CirclePlane, [number, number]> = { xy: [0, 2], yz: [1, 2], xz: [0, 1] };

/** Circle in a principal plane (default horizontal) around the first point; radius = edge distance within that plane. */
export function circlePoints(center: P3, edge: P3, n = 64, plane: CirclePlane = "xy"): P3[] {
  const [i, j] = PLANE_AXES[plane];
  const r = Math.hypot(edge[i]! - center[i]!, edge[j]! - center[j]!);
  return Array.from({ length: n + 1 }, (_, k) => {
    const a = (k / n) * Math.PI * 2, p = [...center] as P3;
    p[i] = p[i]! + r * Math.cos(a); p[j] = p[j]! + r * Math.sin(a);
    return p;
  });
}

const dot = (a: P3, b: P3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const at = (o: P3, b: Basis, u: number, v: number): P3 => [0, 1, 2].map((i) => o[i]! + b.right[i]! * u + b.up[i]! * v) as P3;

/** Revision cloud: rectangle (in the view plane through the first click) traced with outward arcs. */
export function cloudPoints(a: P3, c: P3, basis: Basis, seg = 10): P3[] {
  const d = sub(c, a);
  const w = dot(d, basis.right), h = dot(d, basis.up);
  const u0 = Math.min(0, w), u1 = Math.max(0, w), v0 = Math.min(0, h), v1 = Math.max(0, h);
  const short = Math.max(Math.min(u1 - u0, v1 - v0), 1e-6);
  const corners: [number, number][] = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
  const out: P3[] = [];
  for (let k = 0; k < 4; k++) {
    const [pu, pv] = corners[k]!, [qu, qv] = corners[(k + 1) % 4]!;
    const len = Math.hypot(qu - pu, qv - pv);
    const n = Math.max(1, Math.round(len / (short / 6)));
    // Outward normal of a counter-clockwise rectangle edge.
    const nu = (qv - pv) / len, nv = -(qu - pu) / len;
    for (let i = 0; i < n; i++) {
      for (let j = 0; j <= seg; j++) {
        if (j === 0 && (i > 0 || k > 0)) continue;
        const t = (i + j / seg) / n, bulge = Math.sin((j / seg) * Math.PI) * (len / n) * 0.5;
        out.push(at(a, basis, pu + (qu - pu) * t + nu * bulge, pv + (qv - pv) * t + nv * bulge));
      }
    }
  }
  return out;
}

/** Second corner moved so the rectangle from `a` keeps width/height = aspect and fits inside the clicked one. */
export function imageCorner(a: P3, c: P3, basis: Basis, aspect: number): P3 {
  const d = sub(c, a);
  let w = dot(d, basis.right), h = dot(d, basis.up);
  const sw = w < 0 ? -1 : 1, sh = h < 0 ? -1 : 1;
  let aw = Math.max(Math.abs(w), 1e-3), ah = Math.max(Math.abs(h), 1e-3);
  if (aw / ah > aspect) aw = ah * aspect; else ah = aw / aspect;
  w = sw * aw; h = sh * ah;
  return at(a, basis, w, h);
}
/** Image rectangle: bottom-left, bottom-right, top-right, top-left, bottom-left (in the view plane). */
export function rectPoints(a: P3, c: P3, basis: Basis): P3[] {
  const d = sub(c, a), w = dot(d, basis.right), h = dot(d, basis.up);
  const u0 = Math.min(0, w), u1 = Math.max(0, w), v0 = Math.min(0, h), v1 = Math.max(0, h);
  return [at(a, basis, u0, v0), at(a, basis, u1, v0), at(a, basis, u1, v1), at(a, basis, u0, v1), at(a, basis, u0, v0)];
}

/** Arrow from a to b with a head in the view plane: a, b, left barb, b, right barb. */
export function arrowPoints(a: P3, b: P3, basis: Basis): P3[] {
  const d = sub(b, a), len = Math.hypot(...d);
  if (len < 1e-9) return [a, b];
  const u = d.map((x) => x / len) as P3;
  const n: P3 = [basis.right[1] * basis.up[2] - basis.right[2] * basis.up[1], basis.right[2] * basis.up[0] - basis.right[0] * basis.up[2], basis.right[0] * basis.up[1] - basis.right[1] * basis.up[0]];
  const w: P3 = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
  const h = len * 0.2, k = h * 0.5;
  const barb = (sg: number) => [0, 1, 2].map((i) => b[i]! - u[i]! * h + w[i]! * k * sg) as P3;
  return [a, b, barb(1), b, barb(-1)];
}

/** Points to draw (and to pick) for a sketch. */
export function sketchPath(s: Sketch): P3[] {
  if (s.path) return s.path;
  if (s.kind === "circle") return circlePoints(s.points[0]!, s.points[1]!, 64, s.plane);
  if (s.kind === "arrow" && s.basis) return arrowPoints(s.points[0]!, s.points[1]!, s.basis);
  if ((s.kind === "image" || s.kind === "rect") && s.basis) return rectPoints(s.points[0]!, s.points[1]!, s.basis);
  if (s.kind === "cloud" && s.basis) return cloudPoints(s.points[0]!, s.points[1]!, s.basis);
  if (s.kind === "measure" && s.closed && s.points.length > 2) return [...s.points, s.points[0]!];
  return s.points;
}

/** Two opposite corners (in the view plane through the centre of `pts`) of a rectangle enclosing all points as seen along the view, with padding max(5%, 0.1 m). */
export function outlineCorners(pts: P3[], basis: Basis): [P3, P3] | null {
  if (!pts.length) return null;
  const c = [0, 1, 2].map((i) => pts.reduce((s, p) => s + p[i]!, 0) / pts.length) as P3;
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const p of pts) { const d = sub(p, c), u = dot(d, basis.right), v = dot(d, basis.up); u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
  const pad = Math.max(0.1, 0.05 * Math.max(u1 - u0, v1 - v0));
  return [at(c, basis, u0 - pad, v0 - pad), at(c, basis, u1 + pad, v1 + pad)];
}

/** Model pose (three axes): rotate about vertical by angle, then move to (o.x, o.z, -o.y), as the viewer group. */
function pose(pl: Placement) {
  const o = placementOrigin(pl), a = (pl.angle * Math.PI) / 180;
  return { o: [o.x, o.z, -o.y] as P3, c: Math.cos(a), s: Math.sin(a) };
}
const rot = (p: P3, c: number, s: number): P3 => [p[0] * c + p[2] * s, p[1], -p[0] * s + p[2] * c];
export function toWorld(p: P3, pl: Placement): P3 { const { o, c, s } = pose(pl), r = rot(p, c, s); return [r[0] + o[0], r[1] + o[1], r[2] + o[2]]; }
export function toLocal(p: P3, pl: Placement): P3 { const { o, c, s } = pose(pl); return rot(sub(p, o), c, -s); }
const mapBasis = (b: Basis | undefined, f: (d: P3) => P3): { basis?: Basis } => (b ? { basis: { right: f(b.right), up: f(b.up) } } : {});

/** Sketch drawn in world coordinates becomes owned by a model (stored in its local frame). */
export function attachSketch(sk: Sketch, model: string, pl: Placement): Sketch {
  const { c, s } = pose(pl);
  return { ...sk, model, points: sk.points.map((p) => toLocal(p, pl)), ...mapBasis(sk.basis, (d) => rot(d, c, -s)) };
}
/** World version of an owned sketch for drawing/picking; loose sketches pass through. */
export function sketchInWorld(sk: Sketch, pl: Placement | undefined): Sketch {
  if (!sk.model || !pl) return sk;
  const { c, s } = pose(pl);
  return { ...sk, points: sk.points.map((p) => toWorld(p, pl)), ...mapBasis(sk.basis, (d) => rot(d, c, s)), path: sketchPath(sk).map((p) => toWorld(p, pl)) };
}
/** Loose copy at the current world position (owner removed). */
export function detachSketch(sk: Sketch, pl: Placement | undefined): Sketch {
  const { model: _m, path: _p, ...w } = sketchInWorld(sk, pl);
  return w;
}

/** A saved measure shows only while all of it is inside the section box (box in IFC axes, scene metres from the origin). */
export function inSectionBox(s: Sketch, b?: SectionBox | null): boolean {
  if (!b || s.kind !== "measure") return true;
  return sketchPath(s).every((p) => insideSection(b, [p[0], -p[2], p[1]], 0.01));
}
