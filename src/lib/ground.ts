// Floor patterns and ground types of the viewer (translated from IFC Merger Online's IfcViewer).
import * as THREE from "three";
import { texCanvas, TEXTURES } from "./texture-lib";
/** Automatic ground level (project Z, m) and what set it. */
export interface GroundInfo { z: number; from: "arch" | "foundation" | "models" }
export type Floor = "plain" | "concrete" | "grass" | "checker" | "water" | "image" | "texture";
/** Realistic floor (lib/floor-tex): supplies the texture for the "texture" kind. */
let customFloor: (() => THREE.Texture) | null = null;
export const setCustomFloor = (f: () => THREE.Texture) => { customFloor = f; };
/** Picture laid on the floor: width in metres, rotation (deg CCW) and centre in project (IFC) metres. */
export interface FloorImage { data: string; aspect: number; width: number; rot: number; dx: number; dy: number }
export const FLOOR_TILE = 4; // metres covered by one floor texture tile
/** Floor pattern drawn in the browser (same as IFC Merger Online), tiled every FLOOR_TILE metres. */
export function floorTexture(kind: Floor): THREE.Texture {
  if (kind === "texture" && customFloor) return customFloor();
  if (kind === "water") { // 2 m ripples, drawn twice across the 4 m floor tile
    const w = TEXTURES.find((t) => t.key === "agua")!, src = texCanvas(w, 256), c2 = document.createElement("canvas"); c2.width = c2.height = 512;
    const g = c2.getContext("2d")!; for (const a of [0, 256]) for (const b of [0, 256]) g.drawImage(src, a, b);
    const t = new THREE.CanvasTexture(c2); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
  }
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const x = c.getContext("2d");
  if (x) {
    const speckle = (base: string, dots: string[], n: number) => {
      x.fillStyle = base; x.fillRect(0, 0, 128, 128);
      for (let i = 0; i < n; i++) { x.fillStyle = dots[i % dots.length] ?? base; x.fillRect(Math.random() * 128, Math.random() * 128, 1 + Math.random() * 2, 1 + Math.random() * 2); }
    };
    if (kind === "concrete") { speckle("#a7a39c", ["#8f8b84", "#bab6ae", "#9b978f"], 900); x.strokeStyle = "#8a867f"; x.lineWidth = 1; x.strokeRect(0.5, 0.5, 127, 127); }
    else if (kind === "grass") speckle("#5f8f3e", ["#4d7a31", "#72a64b", "#557f37"], 1400);
    else if (kind === "checker") { x.fillStyle = "#e6e8eb"; x.fillRect(0, 0, 128, 128); x.fillStyle = "#c9cdd2"; x.fillRect(0, 0, 64, 64); x.fillRect(64, 64, 64, 64); }
    else { x.fillStyle = "#9aa0a6"; x.fillRect(0, 0, 128, 128); }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
