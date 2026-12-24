// Realistic floor: a Poly Haven or AmbientCG texture repeated at its real size (the floor shows one texture tile per FLOOR_TILE m,
// so the picture is drawn n×n times in it). The choice stays in this browser.
import * as THREE from "three";
import { FLOOR_TILE, setCustomFloor } from "./ground";
import { appViewer } from "./app-bus";
import { texColor } from "./tex-sources";

/** lib: "ph:slug" or "acg:id" (older choices kept only slug = Poly Haven). */
export interface FloorTex { slug: string; name: string; size: number; lib?: string }
const KEY = "ifm-floor-tex";
let cur: THREE.Texture | null = null, loading = "", shown: FloorTex | null = null;
/** The realistic floor on the screen now. */
export const floorTexShown = () => shown ?? floorTexInfo();
export const floorTexInfo = (): FloorTex | null => { try { return JSON.parse(localStorage.getItem(KEY) ?? "null") as FloorTex | null; } catch { return null; } };

async function build(t: FloorTex, image?: Blob): Promise<THREE.Texture> {
  const bmp = await createImageBitmap(image ?? await texColor(t.lib ?? `ph:${t.slug}`));
  const n = Math.max(1, Math.min(16, Math.round(FLOOR_TILE / Math.max(0.1, t.size)))), cell = Math.max(64, Math.floor(Math.min(bmp.width, 2048 / n)));
  const c = document.createElement("canvas"); c.width = c.height = cell * n;
  const x = c.getContext("2d")!; for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) x.drawImage(bmp, i * cell, j * cell, cell, cell);
  const tex = new THREE.CanvasTexture(c); tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  return tex;
}
function swap(t: THREE.Texture) {
  const v = appViewer() as unknown as { floor?: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>; floorKind?: string; request: () => void } | null;
  const mat = v?.floor?.material; if (!v || !mat || v.floorKind !== "texture") return;
  const old = mat.map; if (old) t.repeat.copy(old.repeat);
  mat.map = t; mat.needsUpdate = true; v.request();
}
/** What the viewer draws for the "texture" floor: the chosen picture, or plain grey while it downloads. */
setCustomFloor(() => {
  if (cur) return cur;
  const info = floorTexInfo();
  if (info && loading !== info.slug) { loading = info.slug; void build(info).then((t) => { cur = t; swap(t); }, () => { loading = ""; }); }
  const c = document.createElement("canvas"); c.width = c.height = 4; const x = c.getContext("2d")!; x.fillStyle = "#9aa0a6"; x.fillRect(0, 0, 4, 4);
  const p = new THREE.CanvasTexture(c); p.wrapS = p.wrapT = THREE.RepeatWrapping; return p;
});
/** Chooses (or re-sizes) the realistic floor; resolves once the picture is on. */
/** `keep` false: shown for a link or presentation, without changing this person's own floor. */
export async function chooseFloorTex(t: FloorTex, keep = true, image?: Blob) {
  const tex = await build(t, image); shown = t;
  if (keep) try { localStorage.setItem(KEY, JSON.stringify(t)); } catch { /* private mode */ }
  cur = tex; loading = t.slug; swap(tex);
}
