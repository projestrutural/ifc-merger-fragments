// 3D view on top of That Open Fragments: draws only when something changes, lowers resolution while orbiting,
// and keeps the IFC element ids (Fragments localId = IFC express id) for selection, filters and the merge.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { FragmentsModels, RenderedFaces, type FragmentsModel } from "@thatopen/fragments";
import type { Placement } from "./lib/ifc-merge";

export interface Picked { modelId: string; localId: number; point: THREE.Vector3 }
export type Background = "theme" | "sky" | "grey" | "white" | "black";

const BG: Record<Exclude<Background, "theme">, string> = { sky: "#cfe0f2", grey: "#8a919b", white: "#ffffff", black: "#000000" };

export class Viewer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: OrbitControls;
  readonly fragments: FragmentsModels;
  private readonly base = new Map<string, THREE.Matrix4>();
  private readonly grid: THREE.GridHelper;
  private dirty = true;
  private moving = false;
  private disposed = false;
  private readonly fullRatio = Math.min(window.devicePixelRatio || 1, 2);
  onRender?: () => void;

  constructor(private readonly host: HTMLElement, workerUrl: string) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(this.fullRatio);
    host.appendChild(this.renderer.domElement);
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.1, 5000);
    this.camera.position.set(40, 30, 40);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.screenSpacePanning = true;
    this.controls.zoomToCursor = true;
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8890a0, 2.2));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(50, 80, 30);
    this.scene.add(sun);
    this.grid = new THREE.GridHelper(400, 80, 0x8a94a3, 0xc9ced8);
    (this.grid.material as THREE.Material).transparent = true;
    (this.grid.material as THREE.Material).opacity = 0.45;
    this.scene.add(this.grid);

    this.fragments = new FragmentsModels(workerUrl);
    this.fragments.models.list.onItemSet.add(({ value: model }) => {
      model.useCamera(this.camera);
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
      const damping = this.controls.update();
      if (!this.dirty && !damping && !this.moving) return;
      this.dirty = false;
      this.renderer.render(this.scene, this.camera);
      this.onRender?.();
    };
    loop();
  }

  request() { this.dirty = true; }

  private resize() {
    const w = this.host.clientWidth || 1, h = this.host.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = "100%";
    this.renderer.domElement.style.height = "100%";
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.request();
  }

  setLook(bg: Background, dark: boolean, showGrid: boolean) {
    this.scene.background = new THREE.Color(bg === "theme" ? (dark ? "#0e131a" : "#eef1f4") : BG[bg]);
    this.grid.visible = showGrid;
    this.request();
  }

  model(id: string): FragmentsModel | undefined { return this.fragments.models.list.get(id); }

  async load(id: string, frag: Uint8Array, placement: Placement): Promise<FragmentsModel> {
    const model = await this.fragments.load(frag, { modelId: id, camera: this.camera });
    model.object.updateMatrix();
    this.base.set(id, model.object.matrix.clone());
    this.place(id, placement);
    await this.fragments.update(true);
    this.request();
    return model;
  }

  async remove(id: string) {
    const m = this.model(id);
    if (m) this.scene.remove(m.object);
    this.base.delete(id);
    await this.fragments.disposeModel(id);
    this.request();
  }

  /** IFC placement (metres, Z up, angle CCW around Z about cx, cy) applied on top of the model's own coordination. */
  place(id: string, p: Placement) {
    const m = this.model(id), base = this.base.get(id);
    if (!m || !base) return;
    // IFC (x, y, z) is three (x, z, -y): a CCW turn around IFC Z is a positive turn around three Y.
    const cx = p.cx ?? 0, cy = p.cy ?? 0;
    const mat = new THREE.Matrix4().makeTranslation(p.dx + cx, p.dz ?? 0, -(p.dy + cy))
      .multiply(new THREE.Matrix4().makeRotationY((p.angle * Math.PI) / 180))
      .multiply(new THREE.Matrix4().makeTranslation(-cx, 0, cy))
      .multiply(base);
    m.object.matrixAutoUpdate = false;
    m.object.matrix.copy(mat);
    m.object.matrixWorldNeedsUpdate = true;
    this.fragments.update(true);
    this.request();
  }

  setVisible(id: string, v: boolean) { const m = this.model(id); if (m) { m.object.visible = v; this.request(); } }

  async tint(id: string, color: string | null) {
    const m = this.model(id);
    if (!m) return;
    if (color) await m.highlight(undefined, { color: new THREE.Color(color), renderedFaces: RenderedFaces.TWO, opacity: 1, transparent: false, preserveOriginalMaterial: false } as never);
    else await m.resetHighlight();
    await this.fragments.update(true);
    this.request();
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
    for (const [id, m] of this.fragments.models.list) {
      if (!m.object.visible) continue;
      const r = await m.raycast({ camera: this.camera, mouse, dom: this.renderer.domElement });
      if (r && r.distance < dist) { dist = r.distance; best = { modelId: id, localId: r.localId, point: r.point }; }
    }
    return best;
  }

  async select(p: Picked | null, prev: Picked | null, tints: Map<string, string | null>) {
    if (prev) {
      const m = this.model(prev.modelId);
      if (m) {
        await m.resetHighlight([prev.localId]);
        const c = tints.get(prev.modelId);
        if (c) await m.highlight([prev.localId], { color: new THREE.Color(c), renderedFaces: RenderedFaces.TWO, opacity: 1, transparent: false } as never);
      }
    }
    if (p) await this.model(p.modelId)?.highlight([p.localId], { color: new THREE.Color("#ff7a1a"), renderedFaces: RenderedFaces.TWO, opacity: 1, transparent: false } as never);
    await this.fragments.update(true);
    this.request();
  }

  fit() {
    const box = new THREE.Box3();
    for (const [, m] of this.fragments.models.list) if (m.object.visible) { m.object.updateMatrixWorld(true); const base = this.base.get(m.modelId); const rel = base ? m.object.matrixWorld.clone().multiply(base.clone().invert()) : new THREE.Matrix4(); box.union(m.box.clone().applyMatrix4(rel)); }
    if (box.isEmpty()) return;
    const c = box.getCenter(new THREE.Vector3()), r = box.getSize(new THREE.Vector3()).length() / 2;
    const d = r / Math.sin((this.camera.fov * Math.PI) / 360);
    this.camera.position.copy(c).add(new THREE.Vector3(0.7, 0.55, 0.7).normalize().multiplyScalar(d));
    this.camera.near = Math.max(0.05, d / 2000);
    this.camera.far = d * 20;
    this.camera.updateProjectionMatrix();
    this.controls.target.copy(c);
    this.controls.update();
    this.grid.position.set(c.x, box.min.y, c.z);
    this.fragments.update(true);
    this.request();
  }

  view(dir: "top" | "front" | "right" | "iso") {
    const t = this.controls.target, d = this.camera.position.distanceTo(t);
    const v = { top: new THREE.Vector3(0, 1, 0.0001), front: new THREE.Vector3(0, 0, 1), right: new THREE.Vector3(1, 0, 0), iso: new THREE.Vector3(0.7, 0.55, 0.7).normalize() }[dir];
    this.camera.position.copy(t).add(v.multiplyScalar(d));
    this.controls.update();
    this.fragments.update(true);
    this.request();
  }

  /** How many draw calls the last frame took (for the status line). */
  get drawCalls() { return this.renderer.info.render.calls; }

  dispose() { this.disposed = true; this.controls.dispose(); this.renderer.dispose(); this.fragments.dispose(); }
}
