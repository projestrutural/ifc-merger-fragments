// Satellite floor: tiles around the site point, built once per location (port of IFC Merger Online's IfcViewer).
// Meshes are in scene IFC metres from the shared origin, three axes (x, 0, −y); the caller positions the group.
import * as THREE from "three";
import { halfSize, QUALITY_TILES, tilesFor, worldToLatLng, type Geo, type MapQuality } from "./geo";
import { worldToEN } from "./geo-fit";
import { tileSource } from "./satellite";

export interface SatTile { en: { e0: number; e1: number; n0: number; n1: number }; img: CanvasImageSource }

export function buildSatellite(geo: Geo, quality: MapQuality, opacity: number, layer: number, h: {
  onLoad: () => void; onNote: (m: string) => void; onCredit: (c: string | null) => void; dead: () => boolean;
}): THREE.Group {
  const g = new THREE.Group();
  g.userData["tiles"] = [] as SatTile[];
  const tiles = tilesFor(geo, QUALITY_TILES[quality]);
  void tileSource().then((src) => {
    if (h.dead()) return;
    if (src.note) h.onNote(src.note);
    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin("anonymous");
    let failed = 0;
    for (const t of tiles) {
      const geom = new THREE.BufferGeometry();
      const [nw, ne, se, sw] = t.corners as [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }, { x: number; y: number }];
      geom.setAttribute("position", new THREE.Float32BufferAttribute([nw.x, 0, -nw.y, ne.x, 0, -ne.y, se.x, 0, -se.y, sw.x, 0, -sw.y], 3));
      const [u0, v0, u1, v1] = t.uv;
      geom.setAttribute("uv", new THREE.Float32BufferAttribute([u0, v1, u1, v1, u1, v0, u0, v0], 2));
      geom.setIndex([0, 3, 1, 1, 3, 2]);
      const see = opacity < 1;
      const mat = new THREE.MeshBasicMaterial({ color: 0x777777, transparent: see, opacity, depthWrite: !see, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 3, polygonOffsetUnits: 3 });
      const mesh = new THREE.Mesh(geom, mat);
      mesh.renderOrder = -2; mesh.layers.set(layer);
      g.add(mesh);
      loader.load(src.url(t.z, t.x, t.y), (tx) => {
        if (h.dead()) { tx.dispose(); return; }
        const en = t.full.map((p) => worldToEN(geo, p));
        (g.userData["tiles"] as SatTile[]).push({ en: { e0: Math.min(...en.map((p) => p.x)), e1: Math.max(...en.map((p) => p.x)), n0: Math.min(...en.map((p) => p.y)), n1: Math.max(...en.map((p) => p.y)) }, img: tx.image as CanvasImageSource });
        tx.colorSpace = THREE.SRGBColorSpace; tx.anisotropy = quality === "high" ? 4 : 1;
        mat.map = tx; mat.color.set(0xffffff); mat.needsUpdate = true;
        h.onLoad();
      }, undefined, () => { failed++; if (failed === tiles.length) h.onNote(`⚠️ ${src.name} não enviou as imagens de satélite para esta área (sem internet ou acesso bloqueado).`); });
    }
    h.onLoad();
    const hs = halfSize(geo), a = worldToLatLng(geo, geo.x - hs.rx, geo.y - hs.ry), b = worldToLatLng(geo, geo.x + hs.rx, geo.y + hs.ry);
    void src.credit(tiles[0]?.z ?? 18, { north: Math.max(a.lat, b.lat), south: Math.min(a.lat, b.lat), east: Math.max(a.lng, b.lng), west: Math.min(a.lng, b.lng) })
      .then((c) => { if (!h.dead()) h.onCredit(c); }).catch(() => { if (!h.dead()) h.onCredit(src.name); });
  }).catch((e: unknown) => h.onNote(`⚠️ ${e instanceof Error ? e.message : "Satélite indisponível."}`));
  return g;
}

export function disposeGroup(g: THREE.Object3D) {
  g.traverse((o) => { if (o instanceof THREE.Mesh) { (o.material as THREE.MeshBasicMaterial).map?.dispose(); (o.material as THREE.Material).dispose(); o.geometry.dispose(); } });
  g.parent?.remove(g);
}
export function setGroupOpacity(g: THREE.Object3D, opacity: number) {
  g.traverse((o) => { if (o instanceof THREE.Mesh) { const m = o.material as THREE.MeshBasicMaterial; m.transparent = opacity < 1; m.opacity = opacity; m.depthWrite = opacity >= 1; m.needsUpdate = true; } });
}
