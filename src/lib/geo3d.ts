// Relief and neighbouring buildings in 3D from Cesium ion (new feature, not in IFC Merger Online), drawn in the
// viewer's ground pass with 3d-tiles-renderer: Cesium World Terrain draped with aerial imagery, Cesium OSM
// Buildings, or Google Photorealistic 3D Tiles. The tiles sit in an east-north-up frame at the site point, turned
// into the scene axes (x east, y up, −z north) and lowered so the terrain at the site meets the map plane.
import * as THREE from "three";
import { TilesRenderer } from "3d-tiles-renderer";
import { CesiumIonAuthPlugin, CesiumIonOverlay, ImageOverlayPlugin, XYZTilesOverlay } from "3d-tiles-renderer/plugins";
// Aerial image on the relief: Esri World Imagery up to zoom 18, which it has nearly everywhere. Cesium's own imagery
// answered missing zooms with a "no image" tile, so patches of the ground went blank as the view zoomed.
/** Roofs (faces turned up) keep the draped aerial image; walls go back to a light grey. */
function roofShader(sh: { vertexShader: string; fragmentShader: string }) {
  sh.vertexShader = "varying vec3 vRoofN;\n" + sh.vertexShader.replace("#include <beginnormal_vertex>", "#include <beginnormal_vertex>\n  vRoofN = normalize(mat3(modelMatrix) * objectNormal);");
  sh.fragmentShader = "varying vec3 vRoofN;\n" + sh.fragmentShader.replace("#include <roughnessmap_fragment>", `
  { float up = smoothstep(0.55, 0.8, abs(normalize(vRoofN).y)); diffuseColor.rgb = mix(vec3(0.84, 0.83, 0.80), diffuseColor.rgb, up); }
#include <roughnessmap_fragment>`);
}
const ESRI_XYZ = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
import type { Viewer } from "../viewer";

export interface Geo3DOpts { token: string; lat: number; lng: number; x: number; y: number; terrain: boolean; buildings: boolean; photo: boolean; opacity: number; dz: number; /** Satellite transparency, applied to the relief and the photorealistic city too. */ groundOpacity?: number; /** Level typed for the map plane, if any. */ plane?: number | null; /** Elevation (m) of model Z = 0, when known: the hover label then gives elevations in it. */ cotaZ0?: number; /** Picture on the relief: Esri, or Bing Maps Aerial through Cesium ion (needs the token). */ imagery?: "esri" | "bing" }
export const ION = { terrain: 1, imagery: 2, buildings: 96188, photo: 2275207 } as const;
const GROUND = 2, D = Math.PI / 180;
/** Phones have little video memory: coarser tiles and a small cache there (big models + 3D tiles lost the WebGL context). */
const PHONE = typeof matchMedia === "function" && matchMedia("(max-width: 767px), (pointer: coarse)").matches;
const MB = 1024 * 1024;
// (east, north, up) → three (x, y, z) = (east, up, −north)
const ENU_TO_THREE = new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1);

/** Height found for a source at a place. Kept while the person switches views and between visits: measured again, the ray
 *  could meet a roof, a tree or a coarser tile, and a fit made by hand came back at another height. */
interface Fit { lat: number; lng: number; dz: number; err: number }
type Source = "photo" | "terrain";
const FITS = "ifm-3d-fit", NEAR = 500;
const apart = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => Math.hypot((a.lat - b.lat) * 111000, (a.lng - b.lng) * 111000 * Math.cos(a.lat * D));
interface Layer { kind: "terrain" | "buildings" | "photo"; tiles: TilesRenderer }

export class Geo3D {
  private layers: Layer[] = [];
  private key = "";
  private o: Geo3DOpts | null = null;
  private frame = new THREE.Matrix4();
  /** Height correction (m) found by casting down on the terrain at the site; null until found. */
  private autoDz: number | null = null;
  private tick = 0;
  private fits: Partial<Record<Source, Fit>> = (() => { try { return (JSON.parse(localStorage.getItem(FITS) ?? "{}") ?? {}) as Partial<Record<Source, Fit>>; } catch { return {}; } })();
  /** The height no longer changes by itself. */
  private held = false;
  private foundAt = 0;
  /** Where the ground is measured: the first map point. The map re-centres as models move, the measuring point does not. */
  private probe = { lat: 0, lng: 0 };
  private get source(): Source { return this.o?.photo ? "photo" : "terrain"; }
  private keep() { if (this.autoDz === null || !Number.isFinite(this.fitErr)) return; this.fits[this.source] = { ...this.probe, dz: this.autoDz, err: this.fitErr }; try { localStorage.setItem(FITS, JSON.stringify(this.fits)); } catch { /* private mode */ } }
  /** Height fit of the photorealistic city at a place, if one was made: metres from the map plane down to the ellipsoid. */
  photoFit(at: { lat: number; lng: number }): number | null { const f = this.fits.photo; return f && apart(f, at) < NEAR ? f.dz : null; }
  /** Forgets the height of the source in view and measures it again. */
  refit() { const o = this.o; if (!o) return; delete this.fits[this.source]; try { localStorage.setItem(FITS, JSON.stringify(this.fits)); } catch { /* private mode */ } this.dispose(); this.build(o); this.v.minFar = 30000; this.v.request(); }
  private warned = false;
  onNote?: (m: string) => void;
  onCredit?: (c: string | null) => void;
  onHeight?: (z: number | null) => void;

  /** Lights for the ground pass: the models' lights are on layer 0, which that pass does not render, so the
   *  buildings came out black. */
  private lights: THREE.Light[] = [];
  /** The viewer's grid drawn on the relief (same cells and extent), instead of flat, once the relief is in place. */
  private gridU = { uGridOn: { value: 0 }, uGridO: { value: new THREE.Vector2() }, uGridCell: { value: 1 }, uGridHalf: { value: 20 }, uGridC: { value: new THREE.Vector2() } };
  private gridShader(sh: { uniforms: Record<string, unknown>; vertexShader: string; fragmentShader: string }) {
    Object.assign(sh.uniforms, this.gridU);
    sh.vertexShader = "varying vec3 vGridW;\n" + sh.vertexShader.replace("#include <project_vertex>", "#include <project_vertex>\n  vGridW = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    sh.fragmentShader = "varying vec3 vGridW;\nuniform float uGridOn, uGridCell, uGridHalf;\nuniform vec2 uGridO, uGridC;\n" + sh.fragmentShader.replace("#include <opaque_fragment>", `
  if (uGridOn > 0.5) {
    vec2 q = vGridW.xz;
    if (max(abs(q.x - uGridC.x), abs(q.y - uGridC.y)) <= uGridHalf + 0.01) {
      vec2 g = (q - uGridO) / uGridCell, w = max(fwidth(g), vec2(1e-4));
      vec2 l = abs(fract(g - 0.5) - 0.5) / w;
      float line = 1.0 - min(min(l.x, l.y), 1.0);
      outgoingLight = mix(outgoingLight, vec3(1.0), line * 0.55);
    }
  }
#include <opaque_fragment>`);
  }
  /** Each frame: follow the viewer's grid; while it is drawn on the relief the flat one is set aside. */
  private syncGrid(onRelief: boolean) {
    const vv = this.v as unknown as { grid?: THREE.GridHelper; gridKey?: string }, g = vv.grid; if (!g) return;
    const cell = Number((vv.gridKey ?? "").split("|")[1]) || 1, size = Number((vv.gridKey ?? "").split("|")[0]) || 40;
    const on = onRelief && g.visible;
    this.gridU.uGridOn.value = on ? 1 : 0;
    this.gridU.uGridCell.value = cell; this.gridU.uGridHalf.value = size / 2;
    this.gridU.uGridC.value.set(g.position.x, g.position.z);
    this.gridU.uGridO.value.set(g.position.x - size / 2, g.position.z - size / 2);
    g.layers.set(on ? 30 : 1); // 1 = the viewer's OVERLAY layer; 30 is drawn by no pass
  }
  /** Geometric error (m) of the terrain tile the height fit came from: finer tiles may correct it. */
  private fitErr = Infinity;
  constructor(private v: Viewer) {
    // A failure inside the Cesium tiles must not take the whole app down: drop the 3D and say so.
    v.frameHooks.push(() => {
      try { return this.update(); }
      catch (e) {
        console.error(e); this.dispose(); // key kept: the same options do not rebuild until they change
        this.onNote?.(`⚠️ O relevo/prédios 3D do Cesium falharam (${String((e as Error)?.message ?? e).slice(0, 120)}) e foram desligados. Os modelos e o satélite continuam.`);
        return false;
      }
    });
    this.hover();
  }

  /** With the relief on, a label beside the mouse gives the ground elevation under the pointer. */
  private hover() {
    const el = this.v.renderer.domElement, tip = document.createElement("div");
    tip.className = "elev-tip"; tip.style.display = "none";
    let raf = 0, last: PointerEvent | null = null;
    const hide = () => { tip.style.display = "none"; };
    const run = () => {
      raf = 0; const e = last, o = this.o;
      const terrain = this.layers.find((l) => l.kind === "terrain");
      if (!e || !o || !o.terrain || !terrain || this.autoDz === null || e.buttons) { hide(); return; }
      if (!tip.parentElement) el.parentElement?.appendChild(tip);
      const r = el.getBoundingClientRect(), rc = new THREE.Raycaster();
      rc.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.v.camera);
      rc.layers.enableAll(); (rc as unknown as { firstHitOnly: boolean }).firstHitOnly = true;
      const hit = rc.intersectObject(terrain.tiles.group, true)[0]; if (!hit) { hide(); return; }
      const h = this.v.geoTools.h, org = h.origin(), z = hit.point.y - org.y;
      const y = h.planeY() ?? org.y, ell = hit.point.y - (y + this.autoDz + o.dz); // height above the ellipsoid (Cesium)
      const f = (v: number) => v.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
      tip.innerHTML = o.cotaZ0 !== undefined ? `Cota <b>${f(o.cotaZ0 + z)} m</b><br><span>Z do modelo ${f(z)} m</span>` : `Altitude <b>${f(ell)} m</b> (elipsoide)<br><span>Z do modelo ${f(z)} m</span>`;
      tip.style.display = "block";
      tip.style.left = `${e.clientX - r.left + el.offsetLeft + 14}px`; tip.style.top = `${e.clientY - r.top + el.offsetTop + 14}px`;
    };
    el.addEventListener("pointermove", (e) => { if (e.pointerType !== "mouse") return; last = e; if (!raf) raf = requestAnimationFrame(run); });
    el.addEventListener("pointerleave", () => { last = null; hide(); });
  }

  get active() { return this.layers.length > 0; }

  set(o: Geo3DOpts | null) {
    const on = !!o && !!o.token && (o.terrain || o.buildings || o.photo);
    // The map re-centring on the models moves its reference point a little: that only re-places the tiles
    // (a new east/north frame); reloading them all (and hiding them while the ground is searched) is for a new place.
    const key = on ? [o!.token, o!.terrain || o!.buildings, o!.buildings, o!.photo, o!.imagery === "bing" && o!.token ? "bing" : "esri"].join("|") : "";
    const prev = this.o;
    this.o = on ? o : null;
    const far = !!prev && !!o && Math.hypot((o.lat - prev.lat) * 111000, (o.lng - prev.lng) * 111000 * Math.cos(o.lat * D)) > 3000;
    if (key !== this.key || far) {
      this.key = key;
      this.dispose();
      if (on) this.build(o!);
    } else if (on && prev && (prev.lat !== o!.lat || prev.lng !== o!.lng)) {
      new TilesRenderer().ellipsoid.getEastNorthUpFrame(o!.lat * D, o!.lng * D, 0, this.frame); this.frame.invert();
    }
    // From the first adjustment by hand on, finer tiles no longer move the fit.
    if (prev && this.o && this.autoDz !== null && prev.photo === this.o.photo && (prev.dz !== this.o.dz || (prev.plane ?? null) !== (this.o.plane ?? null))) this.held = true;
    this.v.minFar = on ? 30000 : 0;
    for (const l of this.layers) this.style(l);
    this.v.request();
  }

  private build(o: Geo3DOpts) {
    this.warned = false; this.tick = 0;
    const f = this.fits[o.photo ? "photo" : "terrain"], known = f && apart(f, o) < NEAR ? f : null;
    this.probe = known ? { lat: known.lat, lng: known.lng } : { lat: o.lat, lng: o.lng };
    this.autoDz = known ? known.dz : null; this.fitErr = known ? known.err : Infinity; this.held = !!known && (known.err <= 10 || o.dz !== 0); this.onHeight?.(known ? -known.dz : null);
    if (!this.lights.length) {
      const hemi = new THREE.HemisphereLight(0xffffff, 0x8a8f99, 2.2), sun = new THREE.DirectionalLight(0xffffff, 1.8);
      sun.position.set(0.5, 1, 0.35);
      for (const l of [hemi, sun]) { l.layers.set(GROUND); this.v.scene.add(l); this.lights.push(l); }
    }
    new TilesRenderer().ellipsoid.getEastNorthUpFrame(o.lat * D, o.lng * D, 0, this.frame);
    this.frame.invert();
    const bing = o.imagery === "bing" && !!o.token;
    const overlay = () => (bing ? new CesiumIonOverlay({ apiToken: o.token, assetId: ION.imagery, autoRefreshToken: true }) : new XYZTilesOverlay({ url: ESRI_XYZ, levels: 19 }));
    const add = (kind: Layer["kind"], assetId: number, drape: boolean) => {
      const tiles = new TilesRenderer();
      tiles.registerPlugin(new CesiumIonAuthPlugin({ apiToken: o.token, assetId: String(assetId), autoRefreshToken: true }));
      // Terrain drawn unlit with its aerial image, as Cesium does by default (lit terrain came out black).
      if (drape) tiles.registerPlugin({
        name: "IFM_UNLIT_TERRAIN",
        priority: -20, // before ImageOverlayPlugin (-15) wraps the material for the aerial image
        processTileModel: (scene: THREE.Object3D) => {
          scene.traverse((c) => {
            const mesh = c as THREE.Mesh, m = mesh.material as THREE.MeshStandardMaterial | undefined;
            if (!m || !(m as THREE.Material & { isMeshStandardMaterial?: boolean }).isMeshStandardMaterial) return;
            const basic = new THREE.MeshBasicMaterial({ color: 0xffffff, map: m.map ?? null, side: m.side });
            // If the overlay got there first, carry its shader hooks over so its updates find them.
            if (m.defines) basic.defines = { ...m.defines };
            const prev = m.onBeforeCompile ? m.onBeforeCompile.bind(m) : null;
            basic.onBeforeCompile = (sh, r) => { prev?.(sh, r); this.gridShader(sh); };
            for (const k of Object.getOwnPropertySymbols(m)) (basic as unknown as Record<symbol, unknown>)[k] = (m as unknown as Record<symbol, unknown>)[k];
            mesh.material = basic;
            m.dispose();
          });
        },
      } as unknown as Parameters<TilesRenderer["registerPlugin"]>[0]);
      // OpenStreetMap buildings are shapes only (no photos of their faces): the roofs get the aerial image of the
      // same spot, the walls stay a plain light grey, shaded by the light.
      if (kind === "buildings") tiles.registerPlugin({
        name: "IFM_ROOF_IMAGE", priority: -20,
        processTileModel: (scene: THREE.Object3D) => {
          scene.traverse((c) => {
            const m = (c as THREE.Mesh).material as THREE.Material | undefined; if (!m || m.userData["ifmRoof"]) return;
            m.userData["ifmRoof"] = true;
            const prev = m.onBeforeCompile ? m.onBeforeCompile.bind(m) : null;
            m.onBeforeCompile = (sh, r) => { prev?.(sh, r); roofShader(sh); };
          });
        },
      } as unknown as Parameters<TilesRenderer["registerPlugin"]>[0]);
      if (drape || kind === "buildings") tiles.registerPlugin(new ImageOverlayPlugin({ renderer: this.v.renderer, resolution: PHONE ? 128 : 256, overlays: [overlay()] }));
      tiles.errorTarget = PHONE ? (kind === "photo" ? 20 : 28) : kind === "photo" ? 8 : 12;
      tiles.lruCache.minSize = PHONE ? 300 : 900; tiles.lruCache.maxSize = PHONE ? 450 : 1400;
      tiles.lruCache.minBytesSize = (PHONE ? 60 : 250) * MB; tiles.lruCache.maxBytesSize = (PHONE ? 90 : 350) * MB;
      tiles.setCamera(this.v.camera);
      tiles.group.matrixAutoUpdate = false;
      const l: Layer = { kind, tiles };
      const req = () => this.v.request();
      tiles.addEventListener("needs-render", req);
      tiles.addEventListener("needs-update", req);
      tiles.addEventListener("tiles-load-end", () => { req(); this.credits(); });
      tiles.addEventListener("load-model", (e) => { (e as unknown as { scene: THREE.Object3D }).scene.traverse((x) => x.layers.set(GROUND)); this.style(l); req(); });
      tiles.addEventListener("load-error", (e) => {
        if (this.warned) return; this.warned = true;
        const err = (e as unknown as { error?: Error }).error;
        this.onNote?.(`⚠️ O Cesium não enviou o 3D (${err?.message?.slice(0, 120) ?? "erro"}). Confira o token do Cesium ion${bing ? " e se a sua conta tem a imagem do Bing" : ""} e a internet.`);
      });
      tiles.group.userData["photoCity"] = kind === "photo"; this.v.scene.add(tiles.group);
      this.layers.push(l);
    };
    if (o.photo) add("photo", ION.photo, false);
    else {
      add("terrain", ION.terrain, true); // also loaded for buildings alone: it gives the ground height
      if (o.buildings) add("buildings", ION.buildings, false);
    }
  }

  private style(l: Layer) {
    const o = this.o; if (!o) return;
    const show = l.kind !== "terrain" || o.terrain, a = l.kind === "buildings" ? o.opacity : o.opacity * (o.groundOpacity ?? 1);
    l.tiles.group.visible = show;
    l.tiles.group.traverse((x) => {
      const m = (x as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (!m) return;
      for (const mm of Array.isArray(m) ? m : [m]) { if (mm.opacity !== a || mm.transparent !== a < 1) { mm.transparent = a < 1; mm.opacity = a; mm.depthWrite = a >= 1; mm.needsUpdate = true; } }
    });
  }

  private credits() {
    const list: { type: string; value: unknown }[] = [];
    for (const l of this.layers) l.tiles.getAttributions(list);
    const txt = [...new Set(list.filter((x) => x.type === "string").map((x) => String(x.value)))].join(" · ");
    const html = list.filter((x) => x.type === "html").map((x) => String(x.value).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()).filter(Boolean);
    const o = this.o, ground = this.layers.some((l) => l.kind === "terrain");
    const img = ground ? [o?.imagery === "bing" && o.token ? "Imagens © Microsoft Bing" : "Imagens © Esri, Maxar, Earthstar Geographics"] : [];
    this.onCredit?.(["Cesium ion", txt, ...new Set(html), ...img].filter(Boolean).join(" · ").slice(0, 300));
  }

  /** Per frame: place the tiles at the site, find the ground height once, and let the tiles load for this view. */
  private update(): boolean {
    const o = this.o; if (!o || !this.layers.length) return false;
    const h = this.v.geoTools.h, sat = h.sat();
    if (sat) sat.visible = !(o.terrain || o.photo) || this.autoDz === null;
    this.syncGrid(!!o.terrain && !o.photo && this.autoDz !== null);
    const org = h.origin(), y = h.planeY() ?? org.y;
    const anchor = new THREE.Vector3(org.x + o.x, y + (this.autoDz ?? 0) + o.dz, org.z - o.y);
    const m = new THREE.Matrix4().makeTranslation(anchor.x, anchor.y, anchor.z).multiply(ENU_TO_THREE).multiply(this.frame);
    for (const l of this.layers) {
      l.tiles.group.matrix.copy(m); l.tiles.group.matrixWorldNeedsUpdate = true; l.tiles.group.updateMatrixWorld(true);
      l.tiles.setResolutionFromRenderer(this.v.camera, this.v.renderer);
      l.tiles.update();
    }
    // Until the ground is found the tiles are hidden (they would show hundreds of metres away) and frames keep coming.
    if (this.autoDz === null) {
      for (const l of this.layers) l.tiles.group.visible = false;
      if (++this.tick % 10 === 0) this.findGround(this.spot(m), y + o.dz);
      if (this.tick === 600 && !this.warned) { this.warned = true; this.onNote?.("⚠️ Não encontrei a altura do terreno do Cesium no ponto da obra. Use o ajuste de altura do 3D."); this.autoDz = 0; this.onHeight?.(null); }
      return this.autoDz === null;
    }
    // Finer terrain tiles keep arriving for a while: re-measure now and then so the fit gets exact.
    // Then it is held: zooming in later must not move a fit already made on the model.
    if (!this.held && performance.now() - this.foundAt > 20000) this.held = true;
    if (!this.held && ++this.tick % 30 === 0) this.findGround(this.spot(m), y + o.dz);
    return false;
  }

  /** The measuring point in the scene. */
  private spot(m: THREE.Matrix4) { return new TilesRenderer().ellipsoid.getCartographicToPosition(this.probe.lat * D, this.probe.lng * D, 0, new THREE.Vector3()).applyMatrix4(m); }

  /** Casts down at the site on the terrain (or photo tiles) and lowers the tiles so that surface meets the map plane. */
  private findGround(anchor: THREE.Vector3, planeY: number) {
    const l = this.layers.find((x) => x.kind !== "buildings"); if (!l) return;
    const ray = new THREE.Raycaster(new THREE.Vector3(anchor.x, anchor.y + 20000, anchor.z), new THREE.Vector3(0, -1, 0), 0, 40000);
    ray.layers.enableAll();
    (ray as unknown as { firstHitOnly: boolean }).firstHitOnly = true;
    l.tiles.group.visible = true; l.tiles.group.updateMatrixWorld(true);
    const hit = ray.intersectObject(l.tiles.group, true)[0];
    this.style(l); // back to its own visibility (update() hides everything again while the ground is unknown)
    if (!hit) return;
    // Measured against the map plane, not the anchor: the anchor already carries autoDz, and measuring from it
    // added the full terrain height again on every re-measure, so the relief drifted away.
    const d = hit.point.y - planeY;
    // The first tiles are the whole globe in a few coarse pieces whose surface passes kilometres under the real
    // ground (a fit of -14 km came from one). Wait for a detailed tile; a finer tile may then move the fit any
    // amount, while a jump from a tile no finer than the last one is a bad hit.
    const err = (hit.object.userData as { tile?: { geometricError?: number } }).tile?.geometricError ?? Infinity;
    if (this.autoDz === null && err > 40 && this.tick < 450) return;
    if (this.autoDz !== null && Math.abs(d) < 0.01) return;
    if (this.autoDz !== null && err >= this.fitErr && Math.abs(d) > 80) return;
    this.fitErr = Math.min(this.fitErr, err);
    const first = this.autoDz === null; if (first) this.foundAt = performance.now();
    this.autoDz = (this.autoDz ?? 0) - d;
    if (first) this.onNote?.(`⛰️ Relevo 3D encaixado no plano do mapa (terreno do Cesium a ${(-this.autoDz).toFixed(1).replace(".", ",")} m no ponto da obra, peça com precisão de ${isFinite(err) ? Math.round(err) + " m" : "?"} · versão ${__BUILD__}).`);
    this.keep();
    this.onHeight?.(-this.autoDz);
    for (const x of this.layers) this.style(x);
    this.v.request();
  }

  dispose() {
    for (const l of this.layers) { this.v.scene.remove(l.tiles.group); l.tiles.dispose(); }
    this.layers = [];
    const sat = this.v.geoTools.h.sat(); if (sat) sat.visible = true;
    this.syncGrid(false);
    for (const l of this.lights) this.v.scene.remove(l);
    this.lights = [];
    this.onCredit?.(null);
    this.v.minFar = 0;
  }
}
