// Three.js objects of the sketches (lines, arrows, clouds, texts, images and comment labels), as in IFC Merger Online.
import * as THREE from "three";
import { Line2 } from "three/examples/jsm/lines/Line2.js";
import { LineGeometry } from "three/examples/jsm/lines/LineGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { sketchPath, type Sketch } from "./sketch";

/** Fills group g; returns the image texture keys still in use (the others can be disposed). */
export function buildSketchObjects(g: THREE.Group, list: Sketch[], selected: string | null, imageTex: Map<string, THREE.Texture>, rw: number, rh: number, request: () => void): Set<string> {
    const used = new Set<string>();
    for (const sk of list) {
      if (sk.kind === "view") continue;
      if (sk.kind === "image" && sk.image) {
        const key = sk.id + ":" + sk.image.length;
        used.add(key);
        let t = imageTex.get(key);
        if (!t) { t = new THREE.TextureLoader().load(sk.image, request); t.colorSpace = THREE.SRGBColorSpace; imageTex.set(key, t); }
        const q = sketchPath(sk), geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.Float32BufferAttribute([...q[0]!, ...q[1]!, ...q[2]!, ...q[3]!], 3));
        geo.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
        geo.setIndex([0, 1, 2, 0, 2, 3]);
        const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: t, side: THREE.DoubleSide, transparent: true, depthTest: false }));
        mesh.userData["keepMap"] = true; mesh.renderOrder = 9;
        g.add(mesh);
      }
      if (sk.kind === "text") {
        const c = document.createElement("canvas"), k = c.getContext("2d")!;
        k.font = "bold 40px sans-serif";
        const w = Math.ceil(k.measureText(sk.text ?? "").width) + 24;
        c.width = w; c.height = 60;
        k.font = "bold 40px sans-serif"; k.fillStyle = sk.id === selected ? "rgba(255,255,255,0.25)" : "rgba(15,23,42,0.85)"; k.fillRect(0, 0, w, 60);
        k.fillStyle = sk.color; k.textBaseline = "middle"; k.fillText(sk.text ?? "", 12, 31);
        const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false, sizeAttenuation: false }));
        sp.center.set(0, 0); sp.scale.set(0.05 * (w / 60), 0.05, 1); sp.renderOrder = 10;
        sp.position.fromArray(sk.points[0]!);
        g.add(sp);
      } else {
        const pts = sketchPath(sk), sel = sk.id === selected;
        const line = new Line2(new LineGeometry().setPositions(pts.flat()), new LineMaterial({ color: sel ? "#ffffff" : sk.color, linewidth: (sk.kind === "cloud" ? 3.5 : sk.kind === "rect" || sk.kind === "arrow" ? 2.5 : 2) + (sel ? 2.5 : 0), depthTest: false, transparent: true }));
        if (sk.kind === "image") (line.material as LineMaterial).linewidth = sel ? 4 : 1;
        (line.material as LineMaterial).resolution.set(rw, rh);
        line.computeLineDistances(); line.renderOrder = 10;
        g.add(line);
        const tag = sk.kind === "measure" ? sk.text : sk.kind === "cloud" || sk.kind === "rect" ? sk.comment : undefined;
        if (tag?.trim()) {
          const ctr = new THREE.Vector3(); for (const p of pts) ctr.add(new THREE.Vector3(...p)); ctr.divideScalar(pts.length || 1);
          let rr = 0; for (const p of pts) rr += ctr.distanceTo(new THREE.Vector3(...p)); rr /= pts.length || 1;
          const c = document.createElement("canvas"), k = c.getContext("2d")!, W = 512, F = 44;
          k.font = `bold ${F}px sans-serif`;
          const words = tag.trim().split(/\s+/), lines: string[] = [];
          for (const w of words) { const l = lines.length ? lines[lines.length - 1] + " " + w : w; if (lines.length && k.measureText(l).width <= W - 24) lines[lines.length - 1] = l; else lines.push(w); }
          if (lines.length > 3) { lines.length = 3; lines[2] += "…"; }
          c.width = W; c.height = lines.length * (F + 8) + 16;
          k.font = `bold ${F}px sans-serif`; k.fillStyle = "rgba(15,23,42,0.7)"; k.fillRect(0, 0, W, c.height);
          k.fillStyle = sk.color; k.textAlign = "center"; k.textBaseline = "middle";
          lines.forEach((l, i) => k.fillText(l, W / 2, 8 + (F + 8) * (i + 0.5), W - 24));
          const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false }));
          const w = sk.kind === "measure" ? Math.max(rr * 0.9, 1.5) : Math.max(rr * 1.1, 0.05); sp.scale.set(w, (w * c.height) / W, 1); sp.renderOrder = 11; sp.position.copy(ctr);
          g.add(sp);
        }
      }
    }
    return used;
}
