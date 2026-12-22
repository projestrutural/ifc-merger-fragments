// Copied from IFC Merger Online (src/lib/sketch-pick.ts).
import type { Sketch } from "./sketch";

/** Outside draw mode only images and sketches with a comment answer a click in 3D. */
export function clickable(sk: Sketch, editing: boolean): boolean {
  return editing || sk.kind === "image" || !!sk.comment?.trim();
}

/** Closed shapes that can be picked anywhere inside, not only on their line. */
export function pickInside(sk: Sketch): boolean {
  return sk.kind === "image" || sk.kind === "cloud" || sk.kind === "rect" || (sk.kind === "measure" && !!sk.closed);
}

/** Even-odd test of a screen point against a screen polygon. */
export function insidePoly(pts: readonly (readonly [number, number])[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i]!, b = pts[j]!;
    if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}
