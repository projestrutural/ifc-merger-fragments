// Satellite floor: tiles around the site point, built once per location (port of IFC Merger Online's IfcViewer).
// Meshes are in scene IFC metres from the shared origin, three axes (x, 0, −y); the caller positions the group.
import * as THREE from "three";
import { halfSize, QUALITY_TILES, tilesFor, worldToLatLng, type Geo, type MapQuality } from "./geo";
import { worldToEN } from "./geo-fit";
import { openRelief, tileSource, type TileSource } from "./satellite";
import { heightSampler } from "./open-terrain";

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
    let failed = 0, coarser = 0;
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
      void tileImage(src, t.z, t.x, t.y).then(({ img, up }) => {
        if (h.dead()) return;
        const tx = new THREE.Texture(img); tx.needsUpdate = true;
        const en = t.full.map((p) => worldToEN(geo, p));
        (g.userData["tiles"] as SatTile[]).push({ en: { e0: Math.min(...en.map((p) => p.x)), e1: Math.max(...en.map((p) => p.x)), n0: Math.min(...en.map((p) => p.y)), n1: Math.max(...en.map((p) => p.y)) }, img });
        tx.colorSpace = THREE.SRGBColorSpace; tx.anisotropy = quality === "high" ? 4 : 1;
        mat.map = tx; mat.color.set(0xffffff); mat.needsUpdate = true;
        if (up && ++coarser === 1) h.onNote(`ℹ️ ${src.name} não tem imagem tão detalhada aqui; usei o nível de zoom anterior (a qualidade Média ou Leve evita isto).`);
        h.onLoad();
      }, () => { failed++; if (failed === tiles.length) h.onNote(`⚠️ ${src.name} não enviou as imagens de satélite para esta área (sem internet ou acesso bloqueado).`); });
    }
    h.onLoad();
    if (openRelief()) void drape(g, tiles, geo, h);
    const hs = halfSize(geo), a = worldToLatLng(geo, geo.x - hs.rx, geo.y - hs.ry), b = worldToLatLng(geo, geo.x + hs.rx, geo.y + hs.ry);
    void src.credit(tiles[0]?.z ?? 18, { north: Math.max(a.lat, b.lat), south: Math.min(a.lat, b.lat), east: Math.max(a.lng, b.lng), west: Math.min(a.lng, b.lng) })
      .then((c) => { if (!h.dead()) h.onCredit(c); }).catch(() => { if (!h.dead()) h.onCredit(src.name); });
  }).catch((e: unknown) => h.onNote(`⚠️ ${e instanceof Error ? e.message : "Satélite indisponível."}`));
  return g;
}

/** Open relief: each satellite tile becomes a 24×24 grid lifted to the ground height (0 at the site point, so the
 *  model keeps sitting on the map). */
async function drape(g: THREE.Group, tiles: ReturnType<typeof tilesFor>, geo: Geo, h: { onNote: (m: string) => void; onLoad: () => void; dead: () => boolean }) {
  const S = 24, pts: { lat: number; lng: number }[] = [];
  const lerp = (t: (typeof tiles)[number], u: number, v: number) => {
    const [nw, ne, se, sw] = t.corners as { x: number; y: number }[];
    const top = { x: nw!.x + (ne!.x - nw!.x) * u, y: nw!.y + (ne!.y - nw!.y) * u }, bot = { x: sw!.x + (se!.x - sw!.x) * u, y: sw!.y + (se!.y - sw!.y) * u };
    return { x: top.x + (bot.x - top.x) * v, y: top.y + (bot.y - top.y) * v };
  };
  for (const t of tiles) for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1], [0.5, 0.5]]) { const q = lerp(t, u!, v!); pts.push(worldToLatLng(geo, q.x, q.y)); }
  pts.push({ lat: geo.lat, lng: geo.lng });
  const hAt = await heightSampler(pts); if (h.dead()) return;
  const h0 = hAt?.(geo.lat, geo.lng);
  if (!hAt || h0 === null || h0 === undefined) { h.onNote("⚠️ O relevo aberto (AWS Terrain Tiles) não respondeu: o mapa ficou plano."); return; }
  g.children.forEach((m, i) => {
    const t = tiles[i]; if (!t || !(m instanceof THREE.Mesh)) return;
    const [u0, v0, u1, v1] = t.uv, pos: number[] = [], uv: number[] = [], idx: number[] = [];
    for (let j = 0; j <= S; j++) for (let k = 0; k <= S; k++) {
      const u = k / S, v = j / S, q = lerp(t, u, v), ll = worldToLatLng(geo, q.x, q.y), z = (hAt(ll.lat, ll.lng) ?? h0) - h0;
      pos.push(q.x, z, -q.y); uv.push(u0 + (u1 - u0) * u, v1 + (v0 - v1) * v);
    }
    for (let j = 0; j < S; j++) for (let k = 0; k < S; k++) { const a = j * (S + 1) + k, b = a + 1, c = a + S + 1, d = c + 1; idx.push(a, c, b, b, c, d); }
    const geom = new THREE.BufferGeometry(); geom.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); geom.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); geom.setIndex(idx);
    m.geometry.dispose(); m.geometry = geom;
  });
  g.userData["relief"] = true;
  h.onNote(`⛰️ Relevo aberto (AWS Terrain Tiles, ~30 m) aplicado ao mapa. Cota no ponto do mapa: ${h0.toFixed(1)} m.`);
  h.onLoad();
}

export function disposeGroup(g: THREE.Object3D) {
  g.traverse((o) => { if (o instanceof THREE.Mesh) { (o.material as THREE.MeshBasicMaterial).map?.dispose(); (o.material as THREE.Material).dispose(); o.geometry.dispose(); } });
  g.parent?.remove(g);
}
export function setGroupOpacity(g: THREE.Object3D, opacity: number) {
  g.traverse((o) => { if (o instanceof THREE.Mesh) { const m = o.material as THREE.MeshBasicMaterial; m.transparent = opacity < 1; m.opacity = opacity; m.depthWrite = opacity >= 1; m.needsUpdate = true; } });
}

const loadImg = (url: string) => new Promise<HTMLImageElement>((ok, no) => {
  const im = new Image(); im.crossOrigin = "anonymous"; im.onload = () => ok(im); im.onerror = () => no(new Error(url)); im.src = url;
});
/** Esri answers zooms it has no imagery for with a grey "Map data not yet available" tile: a near-uniform light grey. */
function isPlaceholder(im: HTMLImageElement): boolean {
  try {
    const c = document.createElement("canvas"); c.width = c.height = 32;
    const x = c.getContext("2d", { willReadFrequently: true }); if (!x) return false;
    x.drawImage(im, 0, 0, 32, 32);
    const d = x.getImageData(0, 0, 32, 32).data; let grey = 0;
    for (let i = 0; i < d.length; i += 4) { const r = d[i]!, gg = d[i + 1]!, b = d[i + 2]!; if (Math.abs(r - gg) < 8 && Math.abs(gg - b) < 8 && r > 175 && r < 240) grey++; }
    return grey / 1024 > 0.8;
  } catch { return false; }
}
/** The tile's image; where that zoom has none, the matching quarter of a coarser tile (up to 4 levels up). */
export async function tileImage(src: TileSource, z: number, x: number, y: number): Promise<{ img: HTMLImageElement | HTMLCanvasElement; up: boolean }> {
  for (let k = 0; k <= 4 && z - k >= 1; k++) {
    const zz = z - k, xx = x >> k, yy = y >> k, im = await loadImg(src.url(zz, xx, yy));
    if (src.name !== "Esri" || !isPlaceholder(im)) {
      if (k === 0) return { img: im, up: false };
      const n = 1 << k, w = im.naturalWidth / n, hh = im.naturalHeight / n;
      const c = document.createElement("canvas"); c.width = c.height = 256;
      c.getContext("2d")!.drawImage(im, (x - (xx << k)) * w, (y - (yy << k)) * hh, w, hh, 0, 0, 256, 256);
      return { img: c, up: true };
    }
  }
  throw new Error("sem imagem");
}
