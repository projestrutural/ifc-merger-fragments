// Dashed vertical line with end rings at a model's rotation centre (as IFC Merger Online's createRotationAxis).
import * as THREE from "three";
import { Line2 } from "three/examples/jsm/lines/Line2.js";
import { LineGeometry } from "three/examples/jsm/lines/LineGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";

/** Axis from just below y0 to just above y1 (5% clearance), at x = z = 0. */
export function rotationAxis(y0: number, y1: number, color: string, w: number, hgt: number): THREE.Group {
  const h = Math.max(y1 - y0, 0.01), cl = h * 0.05, bottom = y0 - cl, top = y1 + cl, r = h * 0.012;
  const g = new THREE.Group();
  const line = new Line2(new LineGeometry().setPositions([0, bottom, 0, 0, top, 0]), new LineMaterial({ color: new THREE.Color(color).getHex(), linewidth: 3, dashed: true, dashSize: h / 35, gapSize: h / 70, depthTest: false, depthWrite: false }));
  (line.material as LineMaterial).resolution.set(w, hgt);
  line.computeLineDistances(); line.renderOrder = 10; g.add(line);
  const ring = new THREE.LineBasicMaterial({ color, depthTest: false, depthWrite: false });
  for (const y of [bottom, top]) g.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(Array.from({ length: 48 }, (_, i) => { const a = (i / 48) * Math.PI * 2; return new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r); })), ring));
  return g;
}
