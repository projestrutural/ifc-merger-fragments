// 3D view on top of That Open Fragments: draws only when something changes, lowers resolution while orbiting,
// and keeps the IFC element ids (Fragments localId = IFC express id) for selection, filters and the merge.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { FragmentsModels, RenderedFaces, type FragmentsModel } from "@thatopen/fragments";
import type { Placement } from "./lib/ifc-merge";
import { buildViewCube } from "./viewcube";
import type { ElementMeta } from "./lib/ifc-categories";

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
  private fly: { t0: number; fromT: THREE.Vector3; toT: THREE.Vector3; fromC: THREE.Vector3; toC: THREE.Vector3 } | null = null;
  private downAt: { x: number; y: number } | null = null;
  private readonly fwd = new THREE.Vector3();
  private readonly offset = new Map<string, THREE.Vector3>();
  private origin: THREE.Vector3 | null = null;
  private readonly ghosts = new Map<string, number[]>();
  private readonly opacities = new Map<string, number>();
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
    });
    host.parentElement!.appendChild(this.cube.root);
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
      if (this.fly) {
        const k = Math.min((performance.now() - this.fly.t0) / 450, 1), ease = 1 - (1 - k) ** 3;
        this.controls.target.lerpVectors(this.fly.fromT, this.fly.toT, ease);
        this.camera.position.lerpVectors(this.fly.fromC, this.fly.toC, ease);
        if (k >= 1) { this.fly = null; this.fragments.update(true); }
        else this.fragments.update();
        this.dirty = true;
      }
      const damping = this.controls.update();
      this.camera.updateMatrixWorld();
      const e = this.camera.matrixWorldInverse.elements, k = e.slice(0, 11).map((x) => x.toFixed(3)).join();
      if (k !== this.cubeKey) { this.cubeKey = k; this.cube.turn(e); }
      if (!this.dirty && !damping && !this.moving) return;
      this.dirty = false;
      this.renderer.render(this.scene, this.camera);
      this.onRender?.();
    };
    loop();
  }

  request() { this.dirty = true; }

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
    // a pinch re-centres on what is between the fingers and keeps advancing when the normal zoom stalls.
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
        void this.pick({ clientX: (a!.x + b!.x) / 2, clientY: (a!.y + b!.y) / 2 }).then((hit) => { if (hit) { this.controls.target.copy(hit.point); this.request(); } });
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
    // The .frag stores its geometry shifted by its own offset; the first model's offset becomes the scene origin.
    const c = (await model.getCoordinates()).slice(0, 3);
    this.offset.set(id, new THREE.Vector3(c[0] ?? 0, c[1] ?? 0, c[2] ?? 0));
    if (!this.origin) this.origin = this.offset.get(id)!.clone();
    this.place(id, placement);
    await this.fragments.update(true);
    this.request();
    return model;
  }

  async remove(id: string) {
    const m = this.model(id);
    if (m) this.scene.remove(m.object);
    this.base.delete(id);
    this.offset.delete(id);
    await this.fragments.disposeModel(id);
    this.request();
  }

  /** IFC placement (metres, Z up, angle CCW around Z about cx, cy) applied on top of the model's own coordination. */
  place(id: string, p: Placement) {
    const m = this.model(id), off = this.offset.get(id);
    if (!m || !off || !this.origin) return;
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
    this.fragments.update(true);
    this.request();
  }

  setVisible(id: string, v: boolean) { const m = this.model(id); if (m) { m.object.visible = v; this.request(); } }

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
    if (!m) return [];
    type Row = Record<string, unknown>;
    const val = (r: Row | undefined, k: string) => ((r?.[k] as { value?: unknown } | undefined)?.value as string | number | undefined);
    const ids = await m.getItemsIdsWithGeometry();
    const rel = { attributes: true, relations: false };
    const rows = (await m.getItemsData(ids, { attributesDefault: false, attributes: ["Name", "ObjectType"], relations: { IsTypedBy: rel, ContainedInStructure: rel, Decomposes: rel } } as never)) as Row[];
    const storeyOf = new Map<number, string>(), parentOf = new Map<number, number>();
    for (const r of rows) {
      const lid = val(r, "_localId") as number;
      const c = (r.ContainedInStructure as Row[] | undefined)?.[0];
      if (c) storeyOf.set(lid, String(val(c, "Name") ?? "Sem pavimento"));
      const d = (r.Decomposes as Row[] | undefined)?.[0];
      if (d) parentOf.set(lid, val(d, "_localId") as number);
    }
    // Parts (curtain-wall members, stair flights…) take the storey of their whole, up to three levels.
    for (let level = 0; level < 3; level++) {
      const need = [...new Set([...parentOf].filter(([c, p]) => !storeyOf.has(c) && !storeyOf.has(p)).map(([, p]) => p))];
      if (!need.length) break;
      const ps = (await m.getItemsData(need, { attributesDefault: false, attributes: ["Name"], relations: { ContainedInStructure: rel, Decomposes: rel } } as never)) as Row[];
      for (const r of ps) {
        const lid = val(r, "_localId") as number;
        const c = (r.ContainedInStructure as Row[] | undefined)?.[0];
        if (c) storeyOf.set(lid, String(val(c, "Name") ?? "Sem pavimento"));
        const d = (r.Decomposes as Row[] | undefined)?.[0];
        if (d) parentOf.set(lid, val(d, "_localId") as number);
      }
    }
    const storey = (lid: number): string | undefined => { for (let i = 0, x: number | undefined = lid; i < 5 && x != null; i++, x = parentOf.get(x)) { const s = storeyOf.get(x); if (s) return s; } return undefined; };
    return rows.map((r) => {
      const lid = val(r, "_localId") as number;
      const t = (r.IsTypedBy as Row[] | undefined)?.[0];
      return {
        id: lid, type: String(val(r, "_category") ?? "").toUpperCase(), storey: storey(lid) || "Sem pavimento",
        family: String(val(r, "ObjectType") ?? val(t, "Name") ?? "") || "(sem família)", name: String(val(r, "Name") ?? ""),
      };
    });
  }

  /** Shows the whole model except these items. */
  async setHidden(id: string, hidden: number[]) {
    const m = this.model(id);
    if (!m) return;
    await m.setVisible(undefined, true);
    if (hidden.length) await m.setVisible(hidden, false);
    await this.fragments.update(true);
    this.request();
  }

  /** Elements made see-through one by one (0.15, as in IFC Merger Online), on top of the model transparency. */
  async setGhost(id: string, ids: number[]) {
    this.ghosts.set(id, ids);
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
    for (const [, m] of this.fragments.models.list) if (m.object.visible) { m.object.updateMatrixWorld(true); box.union(m.box.clone().applyMatrix4(m.object.matrixWorld)); }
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

  /** Standard views turn around the current orbit centre with the same short flight as a double click. */
  view(dir: "top" | "front" | "right" | "iso") {
    const t = this.controls.target.clone(), d = this.camera.position.distanceTo(t);
    const v = { top: new THREE.Vector3(0, 1, 0.001), front: new THREE.Vector3(0, 0, 1), right: new THREE.Vector3(1, 0, 0), iso: new THREE.Vector3(0.7, 0.55, 0.7).normalize() }[dir];
    this.fly = { t0: performance.now(), fromT: t.clone(), toT: t.clone(), fromC: this.camera.position.clone(), toC: t.clone().add(v.normalize().multiplyScalar(d)) };
    this.request();
  }

  /** How many draw calls the last frame took (for the status line). */
  get drawCalls() { return this.renderer.info.render.calls; }

  /** Home view of the ViewCube: isometric around the current orbit centre. */
  home() { this.view("iso"); }

  dispose() { this.cube.root.remove(); this.disposed = true; this.controls.dispose(); this.renderer.dispose(); this.fragments.dispose(); }
}
