// 3D view on top of That Open Fragments: draws only when something changes, lowers resolution while orbiting,
// and keeps the IFC element ids (Fragments localId = IFC express id) for selection, filters and the merge.
import { groundZOf, type Geo, type MapQuality } from "./lib/geo";
import { GeoTools } from "./lib/geo-tools";
import { buildSatellite, disposeGroup, setGroupOpacity, type SatTile } from "./lib/sat-layer";
import { satRev } from "./lib/satellite";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { FragmentsModels, RenderedFaces, type FragmentsModel } from "@thatopen/fragments";
import type { Placement } from "./lib/ifc-merge";
import type { Footprint } from "./lib/alignment";
import type { PlanSeg } from "./lib/plan-match";
import { planDataOf } from "./lib/plan-data";
import { measureItems, type Measure } from "./lib/measure";
import { rotationAxis } from "./lib/axis";
import { elementMetaOf } from "./lib/element-meta";
import { buildViewCube } from "./viewcube";
import type { ElementMeta } from "./lib/ifc-categories";
import type { CapsReply } from "./workers/section-caps.worker";
import { Line2 } from "three/examples/jsm/lines/Line2.js";
import { LineGeometry } from "three/examples/jsm/lines/LineGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { outlineCorners, sketchPath, type Basis, type P3, type Sketch } from "./lib/sketch";
import { clickable, insidePoly, pickInside } from "./lib/sketch-pick";
import { buildSketchObjects } from "./lib/sketch-render";

/** Section box in scene metres, IFC axes (Z up), as in IFC Merger Online. View only. */
/** Section box in its own frame: min/max along the box axes, which are the scene axes turned by `rot` degrees about Z. */
export interface SectionBox { min: [number, number, number]; max: [number, number, number]; rot?: number }
/** Turns a scene point (IFC axes, metres) about the vertical axis by `deg` degrees. */
export function turnZ(p: readonly number[], deg = 0): [number, number, number] {
  if (!deg) return [p[0]!, p[1]!, p[2]!];
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return [p[0]! * c - p[1]! * s, p[0]! * s + p[1]! * c, p[2]!];
}
/** The same box turned to another angle about its own centre. */
export function turnBox(b: SectionBox, deg: number): SectionBox {
  const rot = ((Math.round(deg * 100) / 100) % 360 + 360) % 360;
  const half = [0, 1, 2].map((i) => (b.max[i]! - b.min[i]!) / 2), c = turnZ(turnZ([0, 1, 2].map((i) => (b.max[i]! + b.min[i]!) / 2), b.rot), -rot);
  return { min: [0, 1, 2].map((i) => c[i]! - half[i]!) as SectionBox["min"], max: [0, 1, 2].map((i) => c[i]! + half[i]!) as SectionBox["max"], rot };
}
export type Face = { axis: 0 | 1 | 2; side: "min" | "max" };
export const FACES: Face[] = [0, 1, 2].flatMap((axis) => (["min", "max"] as const).map((side) => ({ axis: axis as 0 | 1 | 2, side })));
const OVERLAY = 1; // camera layer drawn without the cut: grid, section box, caps
const GROUND = 2; // floor and floor picture: drawn first, uncut, so see-through models still show over them
import { floorTexture, FLOOR_TILE, type Floor, type FloorImage, type GroundInfo } from "./lib/ground";
export type { Floor, FloorImage, GroundInfo } from "./lib/ground";

export interface Picked { modelId: string; localId: number; point: THREE.Vector3; stacked?: number[] }
export type Background = "theme" | "sky" | "grey" | "white" | "black";

const BG: Record<Exclude<Background, "theme">, string> = { sky: "#cfe0f2", grey: "#8a919b", white: "#ffffff", black: "#000000" };

export class Viewer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  /** Per-frame work before drawing (3D terrain tiles); true asks for another frame. */
  readonly frameHooks: (() => boolean)[] = [];
  /** Model only: floor, satellite and 3D site hidden (the map has its own window while marking points). */
  noGround = false;
  minFar = 0;
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: OrbitControls;
  readonly fragments: FragmentsModels;
  private readonly base = new Map<string, THREE.Matrix4>();
  private grid: THREE.GridHelper;
  private readonly floor: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private readonly floorImg: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private floorKind: Floor = "plain";
  private floorShow = false;
  private floorPic: FloorImage | null = null;
  private groundArch = new Set<string>(); // architecture models: their lowest point is the ground
  private groundLevel: number | null = null; // manual ground level, project Z in metres
  private groundAuto: GroundInfo | null = null;
  // Satellite floor (port of IFC Merger Online's site location): tiles in the GROUND pass, at the map's Z or the ground.
  private sat: THREE.Group | null = null;
  private satKey = "";
  private satSeq = 0;
  private satZ: number | null = null;
  /** Height of the map plane, also while the satellite itself is off: the 3D neighbourhood must not jump with it. */
  private mapPlane: number | null = null;
  onSatCredit?: (c: string | null) => void;
  onSatNote?: (m: string) => void;
  private foundBox = new Map<string, { key: string; box: THREE.Box3 }>(); // foundations of each model, in .frag space
  onGround?: (info: GroundInfo | null) => void;
  /** Move mode: left-dragging anywhere in the 3D moves the model chosen in the list (Shift at the start: vertically); the delta is in IFC metres. */
  moveMode = false;
  moveTarget: string | null = null;
  onModelDrag?: (id: string, d: { dx: number; dy: number; dz: number }, phase: "start" | "move" | "end") => void;
  private grab: { id: string; plane: THREE.Plane; p0: THREE.Vector3; vertical: boolean } | null = null;
  private gridKey = "";
  private sceneRadius = 50;
  private dirty = true;
  private moving = false;
  private disposed = false;
  private readonly fullRatio = Math.min(window.devicePixelRatio || 1, 2);
  private fly: { t0: number; fromT: THREE.Vector3; toT: THREE.Vector3; fromC: THREE.Vector3; toC: THREE.Vector3 } | null = null;
  private downAt: { x: number; y: number } | null = null;
  private readonly fwd = new THREE.Vector3();
  private readonly offset = new Map<string, THREE.Vector3>();
  private origin: THREE.Vector3 | null = null;
  private readonly ghosts = new Map<string, number[]>();
  private readonly opacities = new Map<string, number>();
  private readonly hiddenIds = new Map<string, Set<number>>();
  // Section box state (port of IFC Merger Online's IfcViewer)
  private section: SectionBox | null = null;
  private sectionShow = true;
  private sectionFill = true;
  private sectionHatch = false;
  private readonly allPlanes = FACES.map(() => new THREE.Plane());
  private readonly activePlanes: THREE.Plane[] = [];
  private sbGroup!: THREE.Group;
  private sbEdges!: THREE.LineSegments;
  private handles: THREE.Mesh[] = [];
  private capsGroup!: THREE.Group;
  private capMats: THREE.MeshBasicMaterial[] = [];
  private capMeshes: THREE.Mesh[] = [];
  private hatchTex!: THREE.CanvasTexture;
  private capsWorker: Worker | null = null;
  private capsSeq = 0;
  private capsKey = "";
  private capsDue = 0;
  private dragFace: { face: Face; p0: THREE.Vector3; d: THREE.Vector3; start: number; t0: number } | null = null;
  private dragTurn: { box: SectionBox; c: THREE.Vector3; a0: number; plane: THREE.Plane } | null = null;
  private turnHandle!: THREE.Mesh;
  private turnStalk!: THREE.Line;
  private readonly boxCache = new Map<string, Map<number, THREE.Box3>>();
  onSectionChange?: (b: SectionBox) => void;
  // Sketches (port of IFC Merger Online): drawn on the overlay pass, uncut, in scene metres from the shared origin.
  private readonly sketchGroup = new THREE.Group();
  private readonly imageTex = new Map<string, THREE.Texture>();
  private sketchList: Sketch[] = [];
  onCapsBusy?: (busy: boolean) => void;
  private readonly cube: ReturnType<typeof buildViewCube>;
  private cubeKey = "";
  onRender?: () => void;

  constructor(private readonly host: HTMLElement, workerUrl: string) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(this.fullRatio);
    host.appendChild(this.renderer.domElement);
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.1, 5000);
    this.camera.position.set(40, 30, 40);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    // Same navigation as IFC Merger Online: left turns, wheel-button and right button pan, wheel zooms toward the cursor.
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.25;
    this.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN };
    this.controls.screenSpacePanning = true;
    this.controls.zoomToCursor = true;
    this.bindPointer();
    this.cube = buildViewCube((dir) => {
      const t = this.controls.target.clone(), d = this.camera.position.distanceTo(t);
      const v = new THREE.Vector3(...dir);
      if (Math.abs(v.y) > 0.99) v.z += 0.001; // keep OrbitControls away from the pole
      this.fly = { t0: performance.now(), fromT: t.clone(), toT: t.clone(), fromC: this.camera.position.clone(), toC: t.clone().add(v.normalize().multiplyScalar(d)) };
      this.request();
    }, (rad, animate) => {
      const t = this.controls.target.clone();
      const off = this.camera.position.clone().sub(t).applyAxisAngle(new THREE.Vector3(0, 1, 0), rad);
      if (animate) this.fly = { t0: performance.now(), fromT: t.clone(), toT: t.clone(), fromC: this.camera.position.clone(), toC: t.clone().add(off) };
      else { this.camera.position.copy(t).add(off); this.controls.update(); this.fragments.update(); }
      this.request();
    }, (dAz, dPolar) => {
      this.fly = null;
      const t = this.controls.target, off = this.camera.position.clone().sub(t);
      const sph = new THREE.Spherical().setFromVector3(off);
      sph.theta += dAz; sph.phi = Math.min(Math.PI - 0.01, Math.max(0.01, sph.phi + dPolar));
      this.camera.position.copy(t).add(new THREE.Vector3().setFromSpherical(sph)); this.controls.update();
      this.fragments.update(); this.request();
    }, (dx, dy) => {
      // Screen-space pan by a fraction of the visible height at the orbit centre.
      this.fly = null;
      const d = this.camera.position.distanceTo(this.controls.target);
      const hgt = 2 * d * Math.tan((this.camera.fov * Math.PI) / 360);
      const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
      const up = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1);
      const move = right.multiplyScalar(dx * hgt).add(up.multiplyScalar(dy * hgt));
      this.camera.position.add(move); this.controls.target.add(move); this.controls.update();
      this.fragments.update(); this.request();
    }, (f) => {
      // Forward/back along the view, like the wheel: approach the orbit centre, and once close keep
      // walking forward with it, so one can go through the model.
      this.fly = null;
      const d = this.camera.position.distanceTo(this.controls.target);
      const walk = Math.max(1, this.sceneRadius * 0.05);
      const dist = f * Math.max(d, walk);
      const v = this.camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(dist);
      this.camera.position.add(v);
      if (f > 0 && d - dist < walk * 0.5) this.controls.target.add(v);
      this.controls.update(); this.fragments.update(); this.request();
    });
    host.parentElement!.appendChild(this.cube.root);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8890a0, 2.2));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(50, 80, 30);
    this.scene.add(sun);
    this.grid = Viewer.makeGrid(40, 1);
    this.scene.add(this.grid);
    const groundMat = () => new THREE.MeshBasicMaterial({ polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 2 });
    this.floor = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), groundMat());
    this.floor.material.map = floorTexture("plain");
    this.floorImg = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), groundMat());
    for (const m of [this.floor, this.floorImg]) { m.rotation.x = -Math.PI / 2; m.visible = false; m.layers.set(GROUND); m.renderOrder = -1; this.scene.add(m); }
    this.camera.layers.enable(GROUND);
    this.camera.layers.enable(OVERLAY);
    this.buildSection();
    this.sketchGroup.layers.set(OVERLAY);
    this.scene.add(this.sketchGroup);

    this.fragments = new FragmentsModels(workerUrl);
    this.fragments.models.list.onItemSet.add(({ value: model }) => {
      model.useCamera(this.camera);
      model.useClippingPlanes(this.activePlanes);
      this.scene.add(model.object);
      model.onViewUpdated.add(() => this.request());
    });

    // Resolution drops during a gesture and comes back when it ends (item 8); the scene is redrawn only on demand (item 4).
    this.controls.addEventListener("start", () => { this.moving = true; this.renderer.setPixelRatio(Math.min(1, this.fullRatio)); });
    this.controls.addEventListener("end", () => { this.moving = false; this.renderer.setPixelRatio(this.fullRatio); this.fragments.update(true); this.request(); });
    this.controls.addEventListener("change", () => { this.fragments.update(); this.request(); });
    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
    const loop = () => {
      if (this.disposed) return;
      requestAnimationFrame(loop);
      if (this.fly) {
        const k = Math.min((performance.now() - this.fly.t0) / 450, 1), ease = 1 - (1 - k) ** 3;
        this.controls.target.lerpVectors(this.fly.fromT, this.fly.toT, ease);
        this.camera.position.lerpVectors(this.fly.fromC, this.fly.toC, ease);
        if (k >= 1) { this.fly = null; this.fragments.update(true); }
        else this.fragments.update();
        this.dirty = true;
      }
      const damping = this.controls.update();
      // Near plane follows the distance to the orbit centre, so walking close does not slice the model.
      const dist = this.camera.position.distanceTo(this.controls.target);
      const near = Math.min(Math.max(dist * 0.002, 0.01), 1), far = Math.max(this.sceneRadius * 40, dist * 4, this.minFar);
      if (Math.abs(near - this.camera.near) > this.camera.near * 0.05 || Math.abs(far - this.camera.far) > this.camera.far * 0.05) { this.camera.near = near; this.camera.far = far; this.camera.updateProjectionMatrix(); this.dirty = true; }
      this.camera.updateMatrixWorld();
      const e = this.camera.matrixWorldInverse.elements, k = e.slice(0, 11).map((x) => x.toFixed(3)).join();
      if (k !== this.cubeKey) { this.cubeKey = k; this.cube.turn(e); }
      if (!this.dirty && !damping && !this.moving) return;
      this.dirty = false;
      for (const f of this.frameHooks) if (f()) this.dirty = true;
      this.draw();
      this.onRender?.();
    };
    loop();
  }

  request() { this.dirty = true; }

  /** IFC scene point (Z up, from the shared origin) ↔ three world. */
  private toWorld(p: readonly number[]) { const o = this.origin ?? new THREE.Vector3(); return new THREE.Vector3(p[0]! + o.x, p[2]! + o.y, -p[1]! + o.z); }
  private toScene(v: THREE.Vector3): [number, number, number] { const o = this.origin ?? new THREE.Vector3(); return [v.x - o.x, -(v.z - o.z), v.y - o.y]; }
  private inSection(v: THREE.Vector3) {
    const b = this.section;
    if (!b) return true;
    const p = turnZ(this.toScene(v), -(b.rot ?? 0));
    return p.every((c, i) => c >= b.min[i]! - 1e-6 && c <= b.max[i]! + 1e-6);
  }

  private buildSection() {
    this.sbGroup = new THREE.Group();
    this.sbEdges = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)), new THREE.LineBasicMaterial({ color: 0xf59e0b, depthTest: false, transparent: true }));
    this.sbEdges.renderOrder = 998;
    this.sbGroup.add(this.sbEdges);
    const hMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b, depthTest: false, transparent: true, opacity: 0.9 });
    this.handles = FACES.map((f) => { const h = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), hMat); h.userData["face"] = f; h.renderOrder = 999; this.sbGroup.add(h); return h; });
    // Turning handle: a blue ring on a stalk off the top of the box; dragging it turns the box about the vertical axis.
    this.turnHandle = new THREE.Mesh(new THREE.TorusGeometry(1, 0.32, 10, 24), new THREE.MeshBasicMaterial({ color: 0x2f6bff, depthTest: false, transparent: true, opacity: 0.95 }));
    this.turnHandle.rotation.x = Math.PI / 2; this.turnHandle.renderOrder = 999; this.sbGroup.add(this.turnHandle);
    this.turnStalk = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(1, 0, 0)]), new THREE.LineBasicMaterial({ color: 0x2f6bff, depthTest: false, transparent: true }));
    this.turnStalk.renderOrder = 998; this.sbGroup.add(this.turnStalk);
    this.sbGroup.visible = false;
    this.sbGroup.traverse((o) => o.layers.set(OVERLAY));
    this.scene.add(this.sbGroup);
    const c = document.createElement("canvas");
    c.width = c.height = 32;
    const g = c.getContext("2d");
    if (g) { g.fillStyle = "#7d858f"; g.fillRect(0, 0, 32, 32); g.strokeStyle = "#3b4149"; g.lineWidth = 3; g.beginPath(); for (const o of [-32, 0, 32]) { g.moveTo(o, 32); g.lineTo(o + 32, 0); } g.stroke(); }
    this.hatchTex = new THREE.CanvasTexture(c);
    this.hatchTex.wrapS = this.hatchTex.wrapT = THREE.RepeatWrapping;
    // Caps: real flat meshes computed in a worker, each clipped by the other five planes.
    this.renderer.localClippingEnabled = true;
    this.capsGroup = new THREE.Group();
    this.capMats = FACES.map((_, i) => new THREE.MeshBasicMaterial({ color: 0x7d858f, side: THREE.DoubleSide, clippingPlanes: this.allPlanes.filter((__, k) => k !== i), polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
    this.capMeshes = this.capMats.map((m) => { const me = new THREE.Mesh(new THREE.BufferGeometry(), m); me.frustumCulled = false; me.layers.set(OVERLAY); this.capsGroup.add(me); return me; });
    this.capsGroup.visible = false;
    this.scene.add(this.capsGroup);

    // Dragging a handle moves that face along its axis; the camera stays still.
    const el = this.renderer.domElement, ray = new THREE.Raycaster();
    ray.layers.set(OVERLAY);
    const ndc = (e: PointerEvent) => { const r = el.getBoundingClientRect(); return new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); };
    // Box axes in three (IFC X → three X, IFC Y → three −Z, IFC Z → three Y), turned with the box.
    const AX = (rot = 0) => { const a = (rot * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a); return [new THREE.Vector3(c, 0, -s), new THREE.Vector3(-s, 0, -c), new THREE.Vector3(0, 1, 0)]; };
    const closest = (p0: THREE.Vector3, d: THREE.Vector3) => {
      const o = ray.ray.origin, u = ray.ray.direction, w = o.clone().sub(p0), b = d.dot(u), den = 1 - b * b;
      return den < 1e-9 ? null : (d.dot(w) - b * u.dot(w)) / den;
    };
    el.addEventListener("pointerdown", (e) => {
      const b = this.section;
      if (e.button !== 0 || !b || !this.sbGroup.visible) return;
      ray.setFromCamera(ndc(e), this.camera);
      const hit = ray.intersectObjects([...this.handles, this.turnHandle], false)[0];
      if (!hit) return;
      e.stopImmediatePropagation(); e.preventDefault();
      if (hit.object === this.turnHandle) {
        const c = this.toWorld(turnZ([0, 1, 2].map((i) => (b.max[i]! + b.min[i]!) / 2), b.rot));
        const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -hit.object.position.y), q = ray.ray.intersectPlane(plane, new THREE.Vector3());
        if (!q) return;
        this.dragTurn = { box: b, c, a0: Math.atan2(-(q.z - c.z), q.x - c.x), plane };
        this.downAt = null; el.setPointerCapture(e.pointerId);
        return;
      }
      const face = hit.object.userData["face"] as Face, p0 = hit.object.position.clone(), d = AX(b.rot)[face.axis]!.clone();
      this.dragFace = { face, p0, d, start: b[face.side][face.axis], t0: closest(p0, d) ?? 0 };
      this.downAt = null;
      el.setPointerCapture(e.pointerId);
    }, { capture: true });
    el.addEventListener("pointermove", (e) => {
      const b = this.section;
      if (this.dragTurn && b) {
        ray.setFromCamera(ndc(e), this.camera);
        const t = this.dragTurn, q = ray.ray.intersectPlane(t.plane, new THREE.Vector3());
        if (!q) return;
        let deg = (t.box.rot ?? 0) + ((Math.atan2(-(q.z - t.c.z), q.x - t.c.x) - t.a0) * 180) / Math.PI;
        if (!e.shiftKey) deg = Math.round(deg); else deg = Math.round(deg / 15) * 15; // Shift: steps of 15°
        this.onSectionChange?.(turnBox(t.box, deg));
        return;
      }
      if (!this.dragFace || !b) {
        if (this.sbGroup.visible && e.buttons === 0) { ray.setFromCamera(ndc(e), this.camera); el.style.cursor = ray.intersectObjects([...this.handles, this.turnHandle], false).length ? "grab" : ""; }
        return;
      }
      ray.setFromCamera(ndc(e), this.camera);
      const t = closest(this.dragFace.p0, this.dragFace.d);
      if (t === null) return;
      this.onSectionChange?.(moveFace(b, this.dragFace.face, this.dragFace.start + (t - this.dragFace.t0)));
    });
    el.addEventListener("pointerup", (e) => { if (this.dragTurn) { this.dragTurn = null; el.releasePointerCapture(e.pointerId); this.capsKey = ""; this.request(); } if (this.dragFace) { this.dragFace = null; el.releasePointerCapture(e.pointerId); this.capsKey = ""; this.request(); } });

    // Move mode: the model chosen in the list follows the drag on a horizontal plane through its centre
    // (Shift at the start: on a vertical plane facing the camera, to change its height). The 3D is not picked.
    const hitOn = (plane: THREE.Plane, e: PointerEvent) => { ray.setFromCamera(ndc(e), this.camera); return ray.ray.intersectPlane(plane, new THREE.Vector3()); };
    el.addEventListener("pointerdown", (e) => {
      if (!this.moveMode || e.button !== 0 || this.dragFace) return;
      e.stopImmediatePropagation(); e.preventDefault(); // no orbit while moving models
      this.downAt = null;
      const m = this.moveTarget ? this.model(this.moveTarget) : undefined;
      if (!m) return;
      m.object.updateMatrixWorld(true);
      const c = m.box.clone().getCenter(new THREE.Vector3());
      const vertical = e.shiftKey;
      const n = vertical ? this.camera.getWorldDirection(new THREE.Vector3()).setY(0).normalize() : new THREE.Vector3(0, 1, 0);
      if (n.lengthSq() < 1e-6) n.set(0, 0, 1);
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n, c), p0 = hitOn(plane, e);
      if (!p0) return;
      el.setPointerCapture(e.pointerId);
      this.grab = { id: this.moveTarget!, plane, p0, vertical };
      this.onModelDrag?.(this.moveTarget!, { dx: 0, dy: 0, dz: 0 }, "start");
    }, { capture: true });
    const delta = (e: PointerEvent) => {
      const mv = this.grab!, p = hitOn(mv.plane, e);
      if (!p) return null;
      const w = p.sub(mv.p0), r = (v: number) => Math.round(v * 100) / 100;
      return mv.vertical ? { dx: 0, dy: 0, dz: r(w.y) } : { dx: r(w.x), dy: r(-w.z), dz: 0 };
    };
    el.addEventListener("pointermove", (e) => {
      if (this.moveMode && e.buttons === 0) el.style.cursor = this.moveTarget ? "move" : "not-allowed";
      if (!this.grab) return;
      const d = delta(e); if (d) this.onModelDrag?.(this.grab.id, d, "move");
    });
    el.addEventListener("pointerup", (e) => {
      if (el.hasPointerCapture(e.pointerId) && this.moveMode) el.releasePointerCapture(e.pointerId);
      if (!this.grab) return;
      const d = delta(e) ?? { dx: 0, dy: 0, dz: 0 }, id = this.grab.id;
      this.grab = null;
      this.onModelDrag?.(id, d, "end");
    });
  }

  /** Scene point (three axes, from the shared origin) of a click, the camera's right/up, and the model hit. */
  async sketchPoint(ev: { clientX: number; clientY: number }): Promise<{ p: P3; basis: Basis; modelId: string | null } | null> {
    const hit = await this.pick(ev);
    const o = this.origin ?? new THREE.Vector3();
    let pt = hit?.point.clone() ?? null;
    if (!pt) { // nothing under the cursor: the ground plane through the origin
      const r = this.renderer.domElement.getBoundingClientRect(), ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1), this.camera);
      pt = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -o.y), new THREE.Vector3());
    }
    if (!pt) return null;
    const m = this.camera.matrixWorld.elements;
    return { p: pt.sub(o).toArray() as P3, basis: { right: [m[0]!, m[1]!, m[2]!], up: [m[4]!, m[5]!, m[6]!] }, modelId: hit?.modelId ?? null };
  }

  /** The sketch whose drawn path passes within 12 px of the click (closed shapes: anywhere inside). */
  pickSketch(ev: { clientX: number; clientY: number }, editing: boolean): string | null {
    const r = this.renderer.domElement.getBoundingClientRect(), o = this.origin ?? new THREE.Vector3();
    const scr = (p: P3) => { const v = new THREE.Vector3(p[0] + o.x, p[1] + o.y, p[2] + o.z).project(this.camera); return v.z > 1 ? null : [(v.x + 1) / 2 * r.width + r.left, (1 - v.y) / 2 * r.height + r.top] as const; };
    let best: { id: string; d: number } | null = null;
    for (const sk of this.sketchList) {
      if (!clickable(sk, editing)) continue;
      const pts = sketchPath(sk).map(scr);
      if (pickInside(sk) && pts.every(Boolean) && insidePoly(pts as (readonly [number, number])[], ev.clientX, ev.clientY) && (!best || best.d > 0)) best = { id: sk.id, d: 0 };
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], b = pts[i + 1] ?? a;
        if (!a || !b) continue;
        const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy;
        const t = L ? Math.max(0, Math.min(1, ((ev.clientX - a[0]) * dx + (ev.clientY - a[1]) * dy) / L)) : 0;
        let d = Math.hypot(ev.clientX - (a[0] + t * dx), ev.clientY - (a[1] + t * dy));
        if (sk.kind === "text" && ev.clientX >= a[0] && ev.clientX <= a[0] + 160 && ev.clientY <= a[1] && ev.clientY >= a[1] - 40) d = 0;
        if (d < 12 && (!best || d < best.d)) best = { id: sk.id, d };
      }
    }
    return best?.id ?? null;
  }

  /** Rectangle around an element as seen from here, for "Nuvem neste elemento". */
  async outline(modelId: string, localId: number): Promise<{ a: P3; b: P3; basis: Basis } | null> {
    const m = this.model(modelId);
    if (!m) return null;
    const b = await m.getMergedBox([localId]);
    if (b.isEmpty()) return null;
    m.object.updateMatrixWorld(true);
    const o = this.origin ?? new THREE.Vector3();
    const pts = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => new THREE.Vector3(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).applyMatrix4(m.object.matrixWorld).sub(o).toArray() as P3);
    const e = this.camera.matrixWorld.elements, basis: Basis = { right: [e[0]!, e[1]!, e[2]!], up: [e[4]!, e[5]!, e[6]!] };
    const c = outlineCorners(pts, basis);
    return c ? { a: c[0], b: c[1], basis } : null;
  }

  /** Short flight to look at a scene point from the current direction, at a distance. */
  lookAt(c: P3, size: number) {
    const o = this.origin ?? new THREE.Vector3(), t = new THREE.Vector3(c[0] + o.x, c[1] + o.y, c[2] + o.z);
    const d = this.camera.position.clone().sub(this.controls.target).normalize().multiplyScalar(size);
    this.fly = { t0: performance.now(), fromT: this.controls.target.clone(), toT: t, fromC: this.camera.position.clone(), toC: t.clone().add(d) };
    this.request();
  }

  /** A pick for an element by id (its box centre as the clicked point). */
  async pickById(modelId: string, localId: number): Promise<Picked | null> {
    const m = this.model(modelId);
    if (!m) return null;
    m.object.updateMatrixWorld(true);
    const b = await m.getMergedBox([localId]);
    if (b.isEmpty()) return null;
    return { modelId, localId, point: b.getCenter(new THREE.Vector3()).applyMatrix4(m.object.matrixWorld) };
  }

  /** Current camera in scene metres relative to the origin (three axes), saved with the project. */
  camView(): { position: P3; target: P3 } { const o = this.origin ?? new THREE.Vector3(), c = this.camera.position.clone().sub(o), t = this.controls.target.clone().sub(o); return { position: [c.x, c.y, c.z], target: [t.x, t.y, t.z] }; }
  /** Puts the camera at once (following a live presentation), same axes as camView. */
  setView(pos: readonly number[], target: readonly number[]) {
    const o = this.origin ?? new THREE.Vector3();
    this.fly = null;
    this.camera.position.set(pos[0]! + o.x, pos[1]! + o.y, pos[2]! + o.z); this.controls.target.set(target[0]! + o.x, target[1]! + o.y, target[2]! + o.z);
    this.controls.update(); this.fragments.update(); this.request();
  }
  /** Flies to a camera given in scene metres relative to the origin (BCF and review views). */
  lookFrom(pos: P3, target: P3) {
    const o = this.origin ?? new THREE.Vector3();
    this.fly = { t0: performance.now(), fromT: this.controls.target.clone(), toT: new THREE.Vector3(target[0] + o.x, target[1] + o.y, target[2] + o.z), fromC: this.camera.position.clone(), toC: new THREE.Vector3(pos[0] + o.x, pos[1] + o.y, pos[2] + o.z) };
    this.request();
  }

  /** Lines and circles as overlay lines, texts as fixed-size labels, images as pictures; rebuilt on every change. */
  setSketches(list: Sketch[], selected: string | null) {
    this.sketchList = list;
    const g = this.sketchGroup;
    g.position.copy(this.origin ?? new THREE.Vector3());
    for (const o of [...g.children]) {
      g.remove(o);
      o.traverse((x) => { const mm = x as THREE.Mesh; mm.geometry?.dispose(); const mat = mm.material as THREE.Material & { map?: THREE.Texture | null }; if (!x.userData["keepMap"]) mat?.map?.dispose(); mat?.dispose?.(); });
    }
    const used = buildSketchObjects(g, list, selected, this.imageTex, this.renderer.domElement.clientWidth, this.renderer.domElement.clientHeight, () => this.request());
    for (const [k, t] of this.imageTex) if (!used.has(k)) { t.dispose(); this.imageTex.delete(k); }
    g.traverse((x) => x.layers.set(OVERLAY));
    this.request();
  }

  /** Section box: null removes the cut. */
  setSection(b: SectionBox | null, show = this.sectionShow, fill = this.sectionFill, hatch = this.sectionHatch) {
    this.section = b; this.sectionShow = show; this.sectionFill = fill; this.sectionHatch = hatch;
    this.activePlanes.length = 0;
    if (b) {
      const o = this.origin ?? new THREE.Vector3(), pl = this.allPlanes;
      // n·p + c ≥ 0 is kept, with n along each box axis (the scene axes turned by `rot` about the vertical).
      const a = ((b.rot ?? 0) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
      const ax = [new THREE.Vector3(c, 0, -s), new THREE.Vector3(-s, 0, -c), new THREE.Vector3(0, 1, 0)];
      ax.forEach((u, i) => { const uo = u.dot(o); pl[2 * i]!.set(u, -uo - b.min[i]!); pl[2 * i + 1]!.set(u.clone().negate(), uo + b.max[i]!); });
      this.activePlanes.push(...pl);
      const sz = [0, 1, 2].map((i) => b.max[i]! - b.min[i]!);
      this.sbEdges.position.copy(this.toWorld(turnZ([0, 1, 2].map((i) => (b.max[i]! + b.min[i]!) / 2), b.rot)));
      this.sbEdges.scale.set(sz[0]!, sz[2]!, sz[1]!);
      this.sbEdges.rotation.set(0, a, 0);
    }
    for (const [, m] of this.fragments.models.list) m.useClippingPlanes(this.activePlanes);
    this.fragments.update(true);
    this.request();
  }

  /** Box around what is visible, 2% clearance (at least 5 cm), scene metres. */
  sectionFit(rot = 0): SectionBox | null {
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (const [, m] of this.fragments.models.list) {
      if (!m.object.visible) continue;
      m.object.updateMatrixWorld(true);
      const bx = m.box.clone();
      if (bx.isEmpty()) continue;
      for (let i = 0; i < 8; i++) {
        const p = turnZ(this.toScene(new THREE.Vector3(i & 1 ? bx.max.x : bx.min.x, i & 2 ? bx.max.y : bx.min.y, i & 4 ? bx.max.z : bx.min.z)), -rot);
        for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k]!, p[k]!); max[k] = Math.max(max[k]!, p[k]!); }
      }
    }
    if (!Number.isFinite(min[0]!)) return null;
    const pad = (i: number) => Math.max((max[i]! - min[i]!) * 0.02, 0.05);
    return { min: [0, 1, 2].map((i) => min[i]! - pad(i)) as SectionBox["min"], max: [0, 1, 2].map((i) => max[i]! + pad(i)) as SectionBox["max"], ...(rot ? { rot } : {}) };
  }

  /** Height (scene Z) of some elements, for "cut at the selected storey". */
  async zRange(id: string, ids: number[]): Promise<[number, number] | null> {
    const m = this.model(id);
    if (!m || !ids.length) return null;
    const b = await m.getMergedBox(ids);
    m.object.updateMatrixWorld(true);
    b.applyMatrix4(m.object.matrixWorld);
    return [b.min.y - (this.origin?.y ?? 0), b.max.y - (this.origin?.y ?? 0)];
  }

  private draw() {
    const b = this.section;
    if (b) {
      // Same size on screen wherever the camera is: radius grows with each handle's own distance (about 9 px).
      const k = (2 * Math.tan((this.camera.fov * Math.PI) / 360) * 9) / Math.max(this.renderer.domElement.clientHeight, 1);
      this.handles.forEach((h) => {
        const f = h.userData["face"] as Face, p = [0, 1, 2].map((i) => (b.max[i]! + b.min[i]!) / 2);
        p[f.axis] = b[f.side][f.axis];
        h.position.copy(this.toWorld(turnZ(p, b.rot))); h.scale.setScalar(Math.max(this.camera.position.distanceTo(h.position) * k, 0.005));
      });
      // Turning ring: past the corner (max X, max Y) on the top face, on a stalk from that corner.
      const corner = this.toWorld(turnZ([b.max[0], b.max[1], b.max[2]], b.rot));
      const out = this.toWorld(turnZ([b.max[0], b.max[1], b.max[2]], b.rot)).sub(this.toWorld(turnZ([0, 1, 2].map((i) => (b.max[i]! + b.min[i]!) / 2).map((v, i) => (i === 2 ? b.max[2] : v)), b.rot))).setY(0);
      const ring = corner.clone().add(out.normalize().multiplyScalar(this.camera.position.distanceTo(corner) * k * 5));
      this.turnHandle.position.copy(ring); this.turnHandle.scale.setScalar(Math.max(this.camera.position.distanceTo(ring) * k * 1.1, 0.005));
      (this.turnStalk.geometry as THREE.BufferGeometry).setFromPoints([corner, ring]);
    }
    this.sbGroup.visible = !!b && this.sectionShow;
    // Pass 0: background and floor, uncut. Pass 1: models, cut by the box. Pass 2: grid, box and caps, uncut, sharing depth.
    // The background is drawn once, in pass 0: a gradient background would otherwise cover the earlier passes.
    // A see-through floor is drawn after the models instead, so what is buried shows dimmed under it.
    const bg = this.scene.background, late = this.floor.material.transparent;
    const fv = this.floor.visible, iv = this.floorImg.visible;
    if (late) this.floor.visible = this.floorImg.visible = false;
    this.renderer.autoClear = true;
    this.renderer.clippingPlanes = [];
    this.camera.layers.set(this.noGround ? 31 : GROUND);
    this.renderer.render(this.scene, this.camera);
    this.renderer.autoClear = false;
    this.scene.background = null;
    this.renderer.clippingPlanes = this.activePlanes;
    this.camera.layers.set(0);
    this.renderer.render(this.scene, this.camera);
    this.renderer.clippingPlanes = [];
    if (late) {
      this.floor.visible = fv; this.floorImg.visible = iv;
      if ((fv || iv) && !this.noGround) { this.camera.layers.set(GROUND); this.renderer.render(this.scene, this.camera); }
    }
    if (b && this.sectionFill) {
      for (const m of this.capMats) if ((m.map !== null) !== this.sectionHatch) { m.map = this.sectionHatch ? this.hatchTex : null; m.color.set(this.sectionHatch ? 0xffffff : 0x7d858f); m.needsUpdate = true; }
      const key = JSON.stringify(b);
      if (this.dragFace) { this.capsGroup.visible = false; this.capsKey = ""; this.capsDue = 0; }
      else if (key !== this.capsKey) { this.capsKey = key; this.capsDue = performance.now() + 150; }
      if (this.capsDue && performance.now() >= this.capsDue) { this.capsDue = 0; void this.runCaps(); }
      if (this.capsDue) this.dirty = true;
    } else if (this.capsGroup.visible || this.capsKey) { this.capsGroup.visible = false; this.capsKey = ""; this.capsDue = 0; this.capsSeq++; this.onCapsBusy?.(false); }
    this.camera.layers.set(OVERLAY);
    this.renderer.render(this.scene, this.camera);
    this.scene.background = bg;
    this.camera.layers.enable(0); this.camera.layers.enable(GROUND);
  }

  /** Flat caps where the box cuts solids: triangles of the items that cross each plane, sliced in a worker. */
  private async runCaps() {
    const b = this.section;
    if (!b) return;
    const id = ++this.capsSeq;
    this.onCapsBusy?.(true);
    const region = new THREE.Box3().setFromPoints([0, 1, 2, 3, 4, 5, 6, 7].map((i) => this.toWorld(turnZ([i & 1 ? b.max[0] : b.min[0], i & 2 ? b.max[1] : b.min[1], i & 4 ? b.max[2] : b.min[2]], b.rot)))).expandByScalar(1e-3);
    const shells: Float32Array[] = [];
    const perPlane: number[][] = this.allPlanes.map(() => []);
    for (const [mid, m] of this.fragments.models.list) {
      if (!m.object.visible || (this.opacities.get(mid) ?? 1) < 0.99) continue;
      let boxes = this.boxCache.get(mid);
      if (!boxes) {
        const ids = await m.getItemsIdsWithGeometry(), bx = await m.getBoxes(ids);
        boxes = new Map(ids.map((x, i) => [x, bx[i]!]));
        this.boxCache.set(mid, boxes);
      }
      m.object.updateMatrixWorld(true);
      const mw = m.object.matrixWorld, hidden = this.hiddenIds.get(mid), ghost = new Set(this.ghosts.get(mid) ?? []);
      const want = new Map<number, number[]>(); // item → planes it crosses
      const wb = new THREE.Box3();
      for (const [lid, fb] of boxes) {
        if (hidden?.has(lid) || ghost.has(lid)) continue;
        wb.copy(fb).applyMatrix4(mw);
        if (!wb.intersectsBox(region)) continue;
        const pls = this.allPlanes.map((pl, i) => (pl.intersectsBox(wb) ? i : -1)).filter((i) => i >= 0);
        if (pls.length) want.set(lid, pls);
      }
      if (!want.size) continue;
      const geos = await m.getItemsGeometry([...want.keys()]);
      if (id !== this.capsSeq) return;
      const v = new THREE.Vector3(), t = new THREE.Matrix4();
      for (const meshes of geos) {
        const lid = meshes[0]?.localId;
        if (lid === undefined) continue;
        const tris: number[] = [];
        for (const md of meshes) {
          if (!md.positions || !md.indices) continue;
          t.copy(mw).multiply(md.transform);
          for (let k = 0; k < md.indices.length; k++) { const i = md.indices[k]! * 3; v.set(md.positions[i]!, md.positions[i + 1]!, md.positions[i + 2]!).applyMatrix4(t); tris.push(v.x, v.y, v.z); }
        }
        if (!tris.length) continue;
        const k = shells.push(new Float32Array(tris)) - 1;
        for (const pi of want.get(lid) ?? []) perPlane[pi]!.push(k);
      }
    }
    if (id !== this.capsSeq) return;
    if (!this.capsWorker) {
      this.capsWorker = new Worker(new URL("./workers/section-caps.worker.ts", import.meta.url), { type: "module" });
      this.capsWorker.onmessage = (e: MessageEvent<CapsReply>) => {
        if (e.data.id !== this.capsSeq) return;
        this.onCapsBusy?.(false);
        e.data.caps.forEach((c, i) => {
          const g = new THREE.BufferGeometry();
          g.setAttribute("position", new THREE.BufferAttribute(c.positions, 3));
          g.setAttribute("uv", new THREE.BufferAttribute(c.uvs, 2));
          this.capMeshes[i]!.geometry.dispose(); this.capMeshes[i]!.geometry = g;
        });
        this.capsGroup.visible = true;
        this.request();
      };
    }
    const planes = this.allPlanes.map((pl, i) => ({ plane: { n: [pl.normal.x, pl.normal.y, pl.normal.z] as [number, number, number], c: pl.constant }, shells: perPlane[i]! }));
    this.capsWorker.postMessage({ id, planes, shells }, shells.map((x) => x.buffer));
  }

  /** True when the pointer went up close to where it went down: a click, not the end of an orbit or pan. */
  isClick(ev: { clientX: number; clientY: number }) {
    const d = this.downAt;
    return !d || Math.hypot(ev.clientX - d.x, ev.clientY - d.y) < 5;
  }

  private bindPointer() {
    const el = this.renderer.domElement;
    el.addEventListener("contextmenu", (e) => e.preventDefault());
    el.addEventListener("mousedown", (e) => { if (e.button === 1) e.preventDefault(); });
    el.addEventListener("pointerdown", (e) => { this.downAt = { x: e.clientX, y: e.clientY }; });
    // Near the orbit centre the wheel keeps going forward, moving the centre along, so you can walk into rooms.
    // Orbit and zoom pivot at the depth of what is under the cursor (inside the section box), kept on the view axis
    // so the picture does not jump: turning and zooming then follow the part of the model being looked at.
    let lastPivot = 0;
    const pivot = async (e: { clientX: number; clientY: number }) => {
      const now = performance.now();
      if (now - lastPivot < 250 || this.fly) return;
      lastPivot = now;
      const hit = await this.pick(e);
      if (!hit) return;
      const dir = this.camera.getWorldDirection(new THREE.Vector3());
      const depth = hit.point.clone().sub(this.camera.position).dot(dir);
      if (depth <= 0.05) return;
      this.controls.target.copy(this.camera.position).addScaledVector(dir, depth);
      this.request();
    };
    el.addEventListener("pointerdown", (e) => { if (e.button === 0 && e.pointerType !== "touch" && !this.dragFace) void pivot(e); });
    el.addEventListener("wheel", (e) => { void pivot(e); }, { passive: true });
    el.addEventListener("wheel", (e) => {
      if (e.deltaY >= 0) return;
      this.fly = null;
      const limit = Math.max(1, this.camera.far / 10000);
      if (this.camera.position.distanceTo(this.controls.target) > limit) return;
      this.camera.getWorldDirection(this.fwd);
      const step = this.fwd.clone().multiplyScalar(limit * 0.6);
      this.camera.position.add(step); this.controls.target.add(step);
      this.fragments.update(); this.request();
    }, { passive: true });
    // Double click: the point clicked becomes the orbit centre and the camera flies toward it.
    el.addEventListener("dblclick", (e) => { void this.flyTo(e.clientX, e.clientY); });

    // Touch: gentler speeds than a mouse, a quick double tap flies like a double click,
    // a pinch zooms at the depth of what is between the fingers and keeps advancing when the normal zoom stalls.
    const touches = new Map<number, { x: number; y: number }>();
    let pinchD = 0, lastTap = { t: 0, x: 0, y: 0 };
    const spread = () => { const [a, b] = [...touches.values()]; return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0; };
    el.addEventListener("pointerdown", (e) => {
      const touch = e.pointerType === "touch";
      this.controls.rotateSpeed = touch ? 0.25 : 1;
      this.controls.panSpeed = touch ? 0.4 : 1;
      this.controls.zoomSpeed = touch ? 0.6 : 1;
      if (!touch) return;
      if (e.isPrimary) { touches.clear(); this.fly = null; }
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.size === 2) {
        pinchD = spread();
        const [a, b] = [...touches.values()];
        void pivot({ clientX: (a!.x + b!.x) / 2, clientY: (a!.y + b!.y) / 2 }); // depth only, on the view axis: moving the centre sideways swung the view
      } else if (touches.size === 1) {
        const now = performance.now();
        if (now - lastTap.t < 300 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 25) { void this.flyTo(e.clientX, e.clientY); lastTap.t = 0; }
        else lastTap = { t: now, x: e.clientX, y: e.clientY };
      }
    }, { capture: true });
    el.addEventListener("pointermove", (e) => {
      if (e.pointerType !== "touch" || !touches.has(e.pointerId)) return;
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.size !== 2) return;
      const d = spread(), grow = d - pinchD;
      pinchD = d;
      if (grow <= 0) return;
      const limit = Math.max(1, this.camera.far / 10000);
      if (this.camera.position.distanceTo(this.controls.target) > limit) return;
      this.camera.getWorldDirection(this.fwd);
      const step = this.fwd.clone().multiplyScalar((limit * grow) / 40);
      this.camera.position.add(step); this.controls.target.add(step);
      this.request();
    });
    const up = (e: PointerEvent) => { touches.delete(e.pointerId); if (touches.size === 2) pinchD = spread(); };
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  }

  /** Flies the camera so the model point under (x, y) becomes the orbit centre. */
  async flyTo(x: number, y: number) {
    const hit = await this.pick({ clientX: x, clientY: y });
    if (!hit) return;
    const off = this.camera.position.clone().sub(this.controls.target);
    const d = Math.max(this.camera.position.distanceTo(hit.point) * 0.25, 2);
    this.fly = { t0: performance.now(), fromT: this.controls.target.clone(), toT: hit.point.clone(), fromC: this.camera.position.clone(), toC: hit.point.clone().add(off.setLength(d)) };
    this.request();
  }

  private resize() {
    const w = this.host.clientWidth || 1, h = this.host.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = "100%";
    this.renderer.domElement.style.height = "100%";
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.sketchGroup.children.forEach((o) => { const mt = (o as Line2).material; if (mt instanceof LineMaterial) mt.resolution.set(w, h); });
    this.request();
  }

  setLook(bg: Background, dark: boolean, showGrid: boolean) {
    this.scene.background = new THREE.Color(bg === "theme" ? (dark ? "#0e131a" : "#eef1f4") : BG[bg]);
    this.grid.visible = showGrid;
    this.request();
  }

  /**
   * Plan data for the placement estimates, in metres of the model's own file (IFC axes), as IFC Merger Online:
   * column footprints (box centre and size) and beam/wall axes by 2D PCA of their vertices.
   */
  async planData(id: string, colIds: number[], segIds: { id: number; kind: "beam" | "wall" }[]): Promise<{ cols: Footprint[]; segs: PlanSeg[] }> {
    const m = this.model(id), off = this.offset.get(id);
    return m && off ? planDataOf(m, off, colIds, segIds) : { cols: [], segs: [] };
  }

  /** Dashed vertical line at a model's rotation centre (shown while it has a centre or an angle), as in IFC Merger Online. */
  private axes = new Map<string, THREE.Group>();
  setRotationAxis(id: string, show: boolean, color: string) {
    const m = this.model(id), off = this.offset.get(id);
    let g = this.axes.get(id);
    if (!show || !m || !off) { if (g) g.visible = false; this.request(); return; }
    const pl = this.placements.get(id);
    if (!pl) return;
    m.object.updateMatrixWorld(true);
    const b = m.box.clone();
    if (g) { this.scene.remove(g); g.traverse((o) => { const x = o as THREE.Mesh; x.geometry?.dispose(); (x.material as THREE.Material | undefined)?.dispose?.(); }); }
    g = rotationAxis(b.min.y, b.max.y, color, this.renderer.domElement.clientWidth, this.renderer.domElement.clientHeight);
    const o = this.origin ?? new THREE.Vector3();
    g.position.set(o.x + (pl.cx ?? 0) + pl.dx, 0, o.z - ((pl.cy ?? 0) + pl.dy));
    g.traverse((x) => x.layers.set(OVERLAY));
    this.scene.add(g); this.axes.set(id, g);
    this.request();
  }

  /** Volume, side/bottom areas and box size of elements (bill of materials). */
  async measure(id: string, ids: number[], onProgress?: (done: number) => void): Promise<Map<number, Measure>> {
    const m = this.model(id);
    return m ? measureItems(m, ids, onProgress, this.offset.get(id)) : new Map();
  }

  /** Element colours of the revision comparison (none = the model's own colours). */
  async setColors(id: string, colors: Map<number, string> | null) {
    const m = this.model(id);
    if (!m) return;
    await m.resetColor(undefined);
    if (colors) {
      const by = new Map<string, number[]>();
      for (const [e, c] of colors) { const l = by.get(c); if (l) l.push(e); else by.set(c, [e]); }
      for (const [c, ids] of by) await m.setColor(ids, new THREE.Color(c) as never);
    }
    await this.fragments.update(true);
    this.request();
  }

  /** PNG of the scene seen from a camera (scene metres relative to the origin, three axes); the view is restored. */
  async snapshot(cam: { position: P3; target: P3 }): Promise<string> {
    const o = this.origin ?? new THREE.Vector3();
    const keepP = this.camera.position.clone(), keepT = this.controls.target.clone();
    this.camera.position.set(cam.position[0] + o.x, cam.position[1] + o.y, cam.position[2] + o.z);
    this.controls.target.set(cam.target[0] + o.x, cam.target[1] + o.y, cam.target[2] + o.z);
    this.camera.lookAt(this.controls.target); this.camera.updateMatrixWorld();
    await this.fragments.update(true);
    this.draw();
    const url = this.renderer.domElement.toDataURL("image/png");
    this.camera.position.copy(keepP); this.controls.target.copy(keepT); this.controls.update();
    this.request();
    return url;
  }

  /** Small picture of what is on the screen now. */
  thumb(w = 200): string {
    this.draw(); const s = this.renderer.domElement, c = document.createElement("canvas"); c.width = w; c.height = Math.round(w * 0.625); const h = Math.min(s.height, s.width * 0.625), g = c.getContext("2d")!;
    g.drawImage(s, (s.width - h / 0.625) / 2, (s.height - h) / 2, h / 0.625, h, 0, 0, c.width, c.height); return c.toDataURL("image/jpeg", 0.75);
  }
  /** The view of now, cut to 16 : 9, to put beside the realistic picture of it. */
  wide(): Promise<Blob | null> {
    // Google's city may be shown but not stored: the picture is drawn without it, and the screen put back.
    const city = this.scene.children.filter((x) => x.userData["photoCity"] && x.visible); for (const x of city) x.visible = false; this.draw(); for (const x of city) x.visible = true; if (city.length) this.request(); const s = this.renderer.domElement, W = Math.min(s.width, (s.height * 16) / 9), H = (W * 9) / 16, c = document.createElement("canvas"); c.width = Math.round(Math.min(1600, W)); c.height = Math.round((c.width * 9) / 16);
    c.getContext("2d")!.drawImage(s, (s.width - W) / 2, (s.height - H) / 2, W, H, 0, 0, c.width, c.height); return new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.85));
  }
  /** Metres covered by one screen pixel at the orbit centre (snap distances that feel the same at any zoom). */
  metresPerPixel() {
    const d = this.camera.position.distanceTo(this.controls.target);
    return (2 * d * Math.tan((this.camera.fov * Math.PI) / 360)) / Math.max(this.renderer.domElement.clientHeight, 1);
  }

  /** Centre of the visible models in project (IFC) X, Y metres, rounded to 0.5 m. */
  modelsCenter(): [number, number] {
    const box = new THREE.Box3();
    for (const [, m] of this.fragments.models.list) if (m.object.visible) { m.object.updateMatrixWorld(true); box.union(m.box.clone()); }
    if (box.isEmpty()) return [0, 0];
    const c = box.getCenter(new THREE.Vector3()).sub(this.origin ?? new THREE.Vector3());
    return [Math.round(c.x * 2) / 2, Math.round(-c.z * 2) / 2];
  }

  /** Ground (floor and grid) level: the lowest point of the visible architecture models, or a level the user typed. */
  setGround(archIds: string[], level: number | null, foundations: Record<string, number[]> = {}) {
    this.groundArch = new Set(archIds); this.groundLevel = level;
    for (const id of [...this.foundBox.keys()]) if (!foundations[id]?.length) this.foundBox.delete(id);
    this.placeGrid();
    // Top of the foundations (footings, pile caps, piles), read once per model and kept in .frag space.
    void (async () => {
      let changed = false;
      for (const [id, ids] of Object.entries(foundations)) {
        const m = this.model(id), key = `${ids.length}:${ids[0]}:${ids[ids.length - 1]}`;
        if (!m || !ids.length || this.foundBox.get(id)?.key === key) continue;
        const box = await m.getMergedBox(ids).catch(() => null);
        if (box && !box.isEmpty()) { this.foundBox.set(id, { key, box }); changed = true; }
      }
      if (changed) this.placeGrid();
    })();
  }
  /** Automatic ground level in project Z metres, and whether it came from architecture models. */
  groundInfo() { return this.groundAuto; }

  /** Floor under the models (view only): pattern or a picture placed in project coordinates. */
  setFloor(kind: Floor, show: boolean, pic: FloorImage | null, opacity = 1) {
    for (const mt of [this.floor.material, this.floorImg.material]) {
      const see = opacity < 0.999;
      if (mt.transparent !== see) mt.needsUpdate = true;
      mt.transparent = see; mt.opacity = opacity; mt.depthWrite = !see;
    }
    if (kind !== this.floorKind) {
      const old = this.floor.material.map;
      const map = floorTexture(kind === "image" ? "plain" : kind);
      if (old) map.repeat.copy(old.repeat);
      this.floor.material.map = map; this.floor.material.needsUpdate = true; old?.dispose();
    }
    this.floorKind = kind; this.floorShow = show;
    const mat = this.floorImg.material;
    if (pic && mat.userData["src"] !== pic.data) {
      mat.map?.dispose();
      const t = new THREE.TextureLoader().load(pic.data, () => this.request());
      t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
      mat.map = t; mat.userData["src"] = pic.data; mat.needsUpdate = true;
    }
    this.floorPic = pic;
    this.placeGrid();
    this.request();
  }

  /** Satellite tiles around the site (view only); null removes them. */
  setSatellite(geo: Geo | null, quality: MapQuality, opacity: number) {
    const key = geo?.show ? `${geo.lat},${geo.lng},${geo.x},${geo.y},${geo.north},${geo.radius},${geo.rx},${geo.ry},${quality},${satRev()}` : "";
    this.satZ = geo ? groundZOf(geo) : null;
    if (key !== this.satKey) {
      this.satKey = key;
      const seq = ++this.satSeq;
      // The old map stays until the new one has a tile, so the ground never goes blank while it reloads.
      const old = this.sat; this.sat = null;
      const drop = () => { if (old && old.parent) { disposeGroup(old); this.scene.remove(old); } };
      if (!geo?.show) drop();
      this.onSatCredit?.(null);
      if (geo?.show) {
        setTimeout(drop, 8000);
        this.sat = buildSatellite(geo, quality, opacity, GROUND, { onLoad: () => { drop(); this.request(); }, onNote: (m) => this.onSatNote?.(m), onCredit: (c) => this.onSatCredit?.(c), dead: () => seq !== this.satSeq });
        this.scene.add(this.sat);
      }
    } else if (this.sat) setGroupOpacity(this.sat, opacity);
    // As in IFC Merger Online: on touch screens the camera stops at once (no inertia) while the map is on.
    this.controls.enableDamping = !(this.sat && matchMedia("(pointer: coarse)").matches);
    this.placeGrid();
  }
  /** Site-location helpers (map picking, marks, plan box, element points); see lib/geo-tools. */
  get geoTools(): GeoTools { return (this.geoT ??= new GeoTools({ scene: this.scene, camera: this.camera, dom: this.renderer.domElement, models: () => this.fragments.models.list, origin: () => this.origin ?? new THREE.Vector3(), satY: () => this.sat?.position.y ?? null, planeY: () => this.mapPlane, sat: () => this.sat, request: () => this.request(), layer: OVERLAY })); }
  private geoT: GeoTools | null = null;
  /** Loaded satellite images with their east/north extents (for the automatic fit). */
  satTiles(): SatTile[] { return (this.sat?.userData["tiles"] as SatTile[] | undefined) ?? []; }

  model(id: string): FragmentsModel | undefined { return this.fragments.models.list.get(id); }

  async load(id: string, frag: Uint8Array, placement: Placement): Promise<FragmentsModel> {
    const model = await this.fragments.load(frag, { modelId: id, camera: this.camera });
    model.object.updateMatrix();
    this.base.set(id, model.object.matrix.clone());
    // The .frag stores its geometry shifted by its own offset; the first model's offset becomes the scene origin.
    const c = (await model.getCoordinates()).slice(0, 3);
    this.offset.set(id, new THREE.Vector3(c[0] ?? 0, c[1] ?? 0, c[2] ?? 0));
    if (!this.origin) this.origin = this.offset.get(id)!.clone();
    this.place(id, placement);
    this.placeGrid();
    await this.fragments.update(true);
    this.request();
    return model;
  }

  async remove(id: string) {
    const m = this.model(id);
    if (m) this.scene.remove(m.object);
    const ax = this.axes.get(id); if (ax) { this.scene.remove(ax); this.axes.delete(id); }
    this.placements.delete(id);
    this.base.delete(id);
    this.offset.delete(id);
    this.boxCache.delete(id);
    this.hiddenIds.delete(id);
    await this.fragments.disposeModel(id);
    this.placeGrid();
    this.request();
  }

  /** IFC placement (metres, Z up, angle CCW around Z about cx, cy) applied on top of the model's own coordination. */
  private placements = new Map<string, Placement>();
  /** live: while dragging, skip the grid/floor refit and the full LOD refresh (done once at the end). */
  place(id: string, p: Placement, live = false) {
    const m = this.model(id), off = this.offset.get(id);
    if (!m || !off || !this.origin) return;
    this.placements.set(id, { ...p, cx: p.cx ?? 0, cy: p.cy ?? 0, dz: p.dz ?? 0 });
    // IFC (x, y, z) is three (x, z, -y): a CCW turn around IFC Z is a positive turn around three Y.
    const cx = p.cx ?? 0, cy = p.cy ?? 0;
    const mat = new THREE.Matrix4().makeTranslation(p.dx + cx, p.dz ?? 0, -(p.dy + cy))
      .multiply(new THREE.Matrix4().makeRotationY((p.angle * Math.PI) / 180))
      .multiply(new THREE.Matrix4().makeTranslation(-cx, 0, cy));
    // Placement acts on the file's own coordinates (as in the merge), then the shared origin keeps numbers small.
    mat.premultiply(new THREE.Matrix4().makeTranslation(this.origin.x, this.origin.y, this.origin.z))
      .multiply(new THREE.Matrix4().makeTranslation(-off.x, -off.y, -off.z));
    m.object.matrixAutoUpdate = false;
    m.object.matrix.copy(mat);
    m.object.matrixWorldNeedsUpdate = true;
    if (!live) this.placeGrid();
    void this.fragments.update(!live);
    this.request();
  }

  setVisible(id: string, v: boolean) { const m = this.model(id); if (m) { m.object.visible = v; this.placeGrid(); this.request(); } }

  async tint(id: string, color: string | null) {
    const m = this.model(id);
    if (!m) return;
    // Colour by model goes on the materials, so transparency and the selection highlight combine with it.
    if (color) await m.setColor(undefined, new THREE.Color(color) as never);
    else await m.resetColor(undefined);
    await this.fragments.update(true);
    this.request();
  }

  /** Model transparency, view only: 1 = opaque. */
  async setOpacity(id: string, opacity: number) {
    const m = this.model(id);
    if (!m) return;
    this.opacities.set(id, opacity);
    if (opacity >= 1) await m.resetOpacity(undefined);
    else await m.setOpacity(undefined, opacity);
    const g = this.ghosts.get(id);
    if (g?.length) await m.setOpacity(g, Math.min(opacity, 0.15));
    await this.fragments.update(true);
    this.request();
  }

  /** Category, storey (parts inherit their whole's) and family (ObjectType, else type name) of every drawn element. */
  async elementMeta(id: string): Promise<ElementMeta[]> {
    const m = this.model(id);
    return m ? elementMetaOf(m) : [];
  }

  /** Shows the whole model except these items. */
  async setHidden(id: string, hidden: number[]) {
    const m = this.model(id);
    if (!m) return;
    this.hiddenIds.set(id, new Set(hidden));
    this.capsKey = "";
    await m.setVisible(undefined, true);
    if (hidden.length) await m.setVisible(hidden, false);
    await this.fragments.update(true);
    this.request();
  }

  /** Elements made see-through one by one (0.15, as in IFC Merger Online), on top of the model transparency. */
  async setGhost(id: string, ids: number[]) {
    this.ghosts.set(id, ids);
    this.capsKey = "";
    await this.setOpacity(id, this.opacities.get(id) ?? 1);
  }

  /** Three (Y up) point → IFC axes (Z up). */
  private static ifc(v: THREE.Vector3): [number, number, number] { return [v.x, -v.z, v.y]; }

  /** Coordinates of a picked element: in the file's own axes and in the scene (after the model's placement). */
  async coordinates(p: Picked) {
    const m = this.model(p.modelId), off = this.offset.get(p.modelId);
    if (!m || !off || !this.origin) return null;
    m.object.updateMatrixWorld(true);
    const toFrag = m.object.matrixWorld.clone().invert();
    const local = (frag: THREE.Vector3) => Viewer.ifc(frag.clone().sub(off));
    const scene = (frag: THREE.Vector3) => Viewer.ifc(frag.clone().applyMatrix4(m.object.matrixWorld).sub(this.origin!));
    const pf = p.point.clone().applyMatrix4(toFrag);
    const b = await m.getMergedBox([p.localId]);
    const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => new THREE.Vector3(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z));
    const box = (f: (v: THREE.Vector3) => [number, number, number]) => {
      const pts = corners.map(f), min = [0, 1, 2].map((k) => Math.min(...pts.map((q) => q[k]!))), max = [0, 1, 2].map((k) => Math.max(...pts.map((q) => q[k]!)));
      return { min, max, center: min.map((v, k) => (v + max[k]!) / 2) };
    };
    return { pointLocal: local(pf), pointScene: scene(pf), boxLocal: box(local), boxScene: box(scene) };
  }

  /** Item ids of the given IFC categories, without touching visibility. */
  async categoryIds(id: string, cats: string[]): Promise<number[]> {
    const m = this.model(id);
    if (!m || !cats.length) return [];
    const by = await m.getItemsOfCategories(cats.map((c) => new RegExp(`^${c}$`)));
    return Object.values(by).flat();
  }
  async hideCategories(id: string, hidden: string[]): Promise<number[]> {
    const m = this.model(id);
    if (!m) return [];
    await m.setVisible(undefined, true);
    let ids: number[] = [];
    if (hidden.length) {
      const by = await m.getItemsOfCategories(hidden.map((c) => new RegExp(`^${c}$`)));
      ids = Object.values(by).flat();
      if (ids.length) await m.setVisible(ids, false);
    }
    await this.fragments.update(true);
    this.request();
    return ids;
  }

  async pick(ev: { clientX: number; clientY: number }): Promise<Picked | null> {
    const mouse = new THREE.Vector2(ev.clientX, ev.clientY);
    let best: Picked | null = null, dist = Infinity;
    let stacked: number[] = [];
    for (const [id, m] of this.fragments.models.list) {
      if (!m.object.visible) continue;
      // All hits along the ray: the first one inside the section box is picked; the rest are "behind this point".
      const all = ((await m.raycastAll({ camera: this.camera, mouse, dom: this.renderer.domElement })) ?? []).filter((r) => this.inSection(r.point));
      const r = all.sort((a, b) => a.distance - b.distance)[0];
      if (r && r.distance < dist) { dist = r.distance; best = { modelId: id, localId: r.localId, point: r.point }; stacked = [...new Set(all.slice(1).map((x) => x.localId))].filter((x) => x !== r.localId); }
    }
    if (best) best.stacked = stacked;
    return best;
  }

  async select(p: Picked | null, prev: Picked | null, tints: Map<string, string | null>) {
    if (prev) {
      const m = this.model(prev.modelId);
      if (m) {
        await m.resetHighlight([prev.localId]);
        const c = tints.get(prev.modelId); // the highlight reset also drops the model colour of that element
        if (c) await m.setColor([prev.localId], new THREE.Color(c) as never);
      }
    }
    if (p) {
      const m = this.model(p.modelId);
      if (tints.get(p.modelId)) await m?.resetColor([p.localId]); // a material colour would hide the highlight
      await m?.highlight([p.localId], { color: new THREE.Color("#22d3ee"), renderedFaces: RenderedFaces.TWO, opacity: 1, transparent: false } as never);
    }
    await this.fragments.update(true);
    this.request();
  }

  fit() {
    this.fly = null;
    const box = new THREE.Box3();
    // model.box is in the .frag's own space: the model's matrix takes it to the scene.
    for (const [, m] of this.fragments.models.list) if (m.object.visible) { m.object.updateMatrixWorld(true); box.union(m.box.clone()); }
    if (box.isEmpty()) { this.floor.visible = this.floorImg.visible = false; this.request(); return; }
    const c = box.getCenter(new THREE.Vector3()), r = box.getSize(new THREE.Vector3()).length() / 2;
    const v = (this.camera.fov * Math.PI) / 360, d = r / Math.sin(Math.min(v, Math.atan(Math.tan(v) * this.camera.aspect))); // the narrower side of the screen rules
    this.camera.position.copy(c).add(new THREE.Vector3(0.7, 0.55, 0.7).normalize().multiplyScalar(d));
    this.camera.updateProjectionMatrix();
    this.controls.target.copy(c);
    this.controls.update();
    this.placeGrid();
    this.fragments.update(true);
    this.request();
  }

  /** Standard views turn around the current orbit centre with the same short flight as a double click. */
  view(dir: "top" | "front" | "right" | "iso") {
    const t = this.controls.target.clone(), d = this.camera.position.distanceTo(t);
    const v = { top: new THREE.Vector3(0, 1, 0.001), front: new THREE.Vector3(0, 0, 1), right: new THREE.Vector3(1, 0, 0), iso: new THREE.Vector3(0.7, 0.55, 0.7).normalize() }[dir];
    this.fly = { t0: performance.now(), fromT: t.clone(), toT: t.clone(), fromC: this.camera.position.clone(), toC: t.clone().add(v.normalize().multiplyScalar(d)) };
    this.request();
  }

  /** How many draw calls the last frame took (for the status line). */
  get drawCalls() { return this.renderer.info.render.calls; }

  private static makeGrid(size: number, cell: number) {
    const g = new THREE.GridHelper(size, Math.round(size / cell), 0x8a94a3, 0xc9ced8);
    (g.material as THREE.Material).transparent = true;
    (g.material as THREE.Material).opacity = 0.45;
    g.layers.set(OVERLAY);
    return g;
  }

  /** Grid under the visible models: their footprint plus a margin, lines on whole metres of the project coordinates. */
  placeGrid() {
    const box = new THREE.Box3();
    for (const [, m] of this.fragments.models.list) if (m.object.visible) { m.object.updateMatrixWorld(true); box.union(m.box.clone()); }
    if (box.isEmpty()) { this.floor.visible = this.floorImg.visible = false; if (this.groundAuto) { this.groundAuto = null; this.onGround?.(null); } this.request(); return; }
    const o = this.origin ?? new THREE.Vector3(), sz = box.getSize(new THREE.Vector3());
    // Ground: buried structure and foundations go below it, so the architecture's lowest point sets it.
    // Note: a Fragments model's box is already in world coordinates (its placement included).
    const arch = new THREE.Box3();
    for (const [id, m] of this.fragments.models.list) if (m.object.visible && this.groundArch.has(id)) arch.union(m.box.clone());
    // Without architecture, the top of the foundations of the visible models.
    let foundTop = -Infinity;
    if (arch.isEmpty()) for (const [id, f] of this.foundBox) { const m = this.model(id); if (m?.object.visible) foundTop = Math.max(foundTop, f.box.clone().applyMatrix4(m.object.matrixWorld).max.y); }
    const from: GroundInfo["from"] = !arch.isEmpty() ? "arch" : foundTop > -Infinity ? "foundation" : "models";
    const autoY = from === "arch" ? arch.min.y : from === "foundation" ? foundTop : box.min.y;
    const ga: GroundInfo = { z: Math.round((autoY - o.y) * 1000) / 1000, from };
    if (ga.z !== this.groundAuto?.z || ga.from !== this.groundAuto?.from) { this.groundAuto = ga; this.onGround?.(ga); }
    const gy = this.groundLevel !== null ? o.y + this.groundLevel : autoY;
    const span = Math.max(sz.x, sz.z), cell = span <= 150 ? 1 : span <= 400 ? 2 : span <= 1000 ? 5 : 10;
    const size = Math.ceil((span * 1.2 + 10) / (cell * 10)) * cell * 10; // 10% margin each side, at least 5 m
    const c = box.getCenter(new THREE.Vector3());
    // Snap the centre so the lines fall on whole cells of the project coordinates (scene 0 = file origin).
    const snap = (v: number, off: number) => Math.round((v - off) / cell) * cell + off;
    const key = `${size}|${cell}`;
    if (key !== this.gridKey) {
      const vis = this.grid.visible;
      this.scene.remove(this.grid); this.grid.geometry.dispose(); (this.grid.material as THREE.Material).dispose();
      this.grid = Viewer.makeGrid(size, cell); this.grid.visible = vis; this.scene.add(this.grid);
      this.gridKey = key;
    }
    const half = (size / cell) % 2 ? cell / 2 : 0; // odd number of cells: lines sit half a cell from the centre
    this.grid.position.set(snap(c.x, o.x) + half, gy, snap(c.z, o.z) + half);
    // Floor: twice the grid (at least 200 m) under it; the picture sits in project coordinates.
    const fs = Math.max(size * 2, 200);
    this.floor.position.set(this.grid.position.x, gy - 0.005, this.grid.position.z);
    this.floor.scale.set(fs, fs, 1);
    this.floor.material.map?.repeat.set(fs / FLOOR_TILE, fs / FLOOR_TILE);
    this.mapPlane = (this.satZ !== null ? o.y + this.satZ : gy) - 0.008;
    if (this.sat) this.sat.position.set(o.x, this.mapPlane, o.z);
    this.floor.visible = this.floorShow && this.floorKind !== "image" && !this.sat;
    const pic = this.floorPic;
    this.floorImg.visible = this.floorShow && this.floorKind === "image" && !!pic && !this.sat;
    if (pic) {
      this.floorImg.rotation.set(-Math.PI / 2, 0, (pic.rot * Math.PI) / 180);
      this.floorImg.scale.set(pic.width, pic.width / pic.aspect, 1);
      this.floorImg.position.set(o.x + pic.dx, gy - 0.004, o.z - pic.dy);
    }
    this.sceneRadius = Math.max(sz.length() / 2, 5);
    this.request();
  }

  /** Home view of the ViewCube: isometric around the current orbit centre. */
  home() { this.view("iso"); }

  dispose() { this.cube.root.remove(); this.disposed = true; this.controls.dispose(); this.renderer.dispose(); this.fragments.dispose(); }
}

/** Moves one face; it never crosses the opposite face (keeps 5 cm). */
export function moveFace(b: SectionBox, f: Face, value: number): SectionBox {
  if (!Number.isFinite(value)) return b;
  const min = [...b.min] as SectionBox["min"], max = [...b.max] as SectionBox["max"];
  if (f.side === "min") min[f.axis] = Math.min(value, max[f.axis] - 0.05);
  else max[f.axis] = Math.max(value, min[f.axis] + 0.05);
  return { min, max, ...(b.rot ? { rot: b.rot } : {}) };
}
