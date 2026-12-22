// Measuring tool: distance between two points, distance between two planes (faces) and area/perimeter of a polygon
// picked on the models. Clicks measure (dragging still moves the view); results stay drawn while the tool is open.
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import type { Viewer } from "./viewer";
import { newSketchId, type P3, type Sketch } from "./lib/sketch";

type Mode = "dist" | "planes" | "area";
interface Hit { p: THREE.Vector3; n: THREE.Vector3 | null }
interface Result { id: number; mode: Mode; pts: THREE.Vector3[]; text: string; detail: string; at: THREE.Vector3 }
type Click = { clientX: number; clientY: number };

const OVERLAY = 1; // the viewer's layer drawn uncut and on top
const COLOR = { dist: "#f59e0b", planes: "#a855f7", area: "#10b981" } as const;
const f2 = (v: number, d = 3) => v.toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d });
const MODES: { k: Mode; label: string; hint: string }[] = [
  { k: "dist", label: "📏 Distância", hint: "Clique em dois pontos." },
  { k: "planes", label: "▭↔▭ Entre planos", hint: "Clique numa face e depois numa face paralela: a distância é medida na perpendicular." },
  { k: "area", label: "⬠ Área e perímetro", hint: "Clique nos cantos do contorno; clique no 1º ponto ou em Concluir para fechar." },
];

/** Polygon area (any plane, Newell's method) and perimeter, closed. */
function areaPerimeter(pts: THREE.Vector3[]) {
  const n = new THREE.Vector3(); let per = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!, b = pts[(i + 1) % pts.length]!;
    n.x += (a.y - b.y) * (a.z + b.z); n.y += (a.z - b.z) * (a.x + b.x); n.z += (a.x - b.x) * (a.y + b.y);
    per += a.distanceTo(b);
  }
  return { area: n.length() / 2, per, normal: n.normalize() };
}

export default function MeasurePanel({ viewer, setPick, onClose, onSave }: {
  viewer: () => Viewer | null; setPick: (f: ((e: Click) => Promise<boolean>) | null) => void; onClose: () => void;
  /** Keeps a measure as a comment (sketch): saved with the project and exported with the comments (BCF, IFC). */ onSave: (sk: Sketch[]) => void;
}) {
  const [mode, setMode] = useState<Mode>("dist");
  const [results, setResults] = useState<Result[]>([]);
  const [pending, setPending] = useState<Hit[]>([]);
  const [miss, setMiss] = useState(false);
  const group = useRef(new THREE.Group()), labels = useRef<HTMLDivElement | null>(null), seq = useRef(0);
  const modeRef = useRef(mode); modeRef.current = mode;
  const pendRef = useRef(pending); pendRef.current = pending;

  // Point (and face normal) under a click, on the visible models.
  const hitAt = async (e: Click): Promise<Hit | null> => {
    const v = viewer(); if (!v) return null;
    const mouse = new THREE.Vector2(e.clientX, e.clientY); let best: Hit | null = null, dist = Infinity;
    for (const [, m] of v.fragments.models.list) {
      if (!m.object.visible) continue;
      const r = await m.raycast({ camera: v.camera, mouse, dom: v.renderer.domElement });
      if (r && r.distance < dist) { dist = r.distance; best = { p: r.point.clone(), n: r.normal ? r.normal.clone().normalize() : null }; }
    }
    if (!best && modeRef.current !== "planes") { const q = await v.sketchPoint(e); if (q) { const o = v.geoTools.h.origin(); best = { p: new THREE.Vector3(q.p[0] + o.x, q.p[1] + o.y, q.p[2] + o.z), n: null }; } }
    return best;
  };

  const finish = (m: Mode, hs: Hit[]) => {
    const pts = hs.map((h) => h.p), id = ++seq.current;
    if (m === "dist") {
      const [a, b] = pts as [THREE.Vector3, THREE.Vector3], d = b.clone().sub(a);
      setResults((r) => [...r, { id, mode: m, pts, at: a.clone().add(b).multiplyScalar(0.5), text: `${f2(d.length())} m`, detail: `ΔX ${f2(d.x)} · ΔY ${f2(-d.z)} · ΔZ ${f2(d.y)} m` }]);
    } else if (m === "planes") {
      const [A, B] = hs as [Hit, Hit];
      const nA = A.n ?? new THREE.Vector3(0, 1, 0), nB = B.n ?? nA;
      const ang = THREE.MathUtils.radToDeg(Math.acos(Math.min(1, Math.abs(nA.dot(nB)))));
      const s = B.p.clone().sub(A.p).dot(nA), foot = B.p.clone().addScaledVector(nA, -s);
      const dir = Math.abs(nA.y) > 0.9 ? "vertical" : Math.abs(nA.y) < 0.1 ? "horizontal" : "inclinada";
      setResults((r) => [...r, { id, mode: m, pts: [foot, B.p.clone()], at: foot.clone().add(B.p).multiplyScalar(0.5), text: `${f2(Math.abs(s))} m`,
        detail: `Distância ${dir} entre os planos${ang > 1 ? ` · atenção: faces não paralelas (${f2(ang, 1)}°), medida do 2º ponto ao 1º plano` : ""}` }]);
    } else {
      const { area, per, normal } = areaPerimeter(pts);
      const c = pts.reduce((s, p) => s.add(p), new THREE.Vector3()).multiplyScalar(1 / pts.length);
      const flat = Math.abs(normal.y) > 0.98 ? "horizontal" : Math.abs(normal.y) < 0.05 ? "vertical" : `inclinada ${f2(THREE.MathUtils.radToDeg(Math.acos(Math.abs(normal.y))), 1)}°`;
      setResults((r) => [...r, { id, mode: m, pts, at: c, text: `${f2(area, 2)} m²`, detail: `Perímetro ${f2(per)} m · ${pts.length} vértices · plano ${flat}` }]);
    }
    setPending([]);
  };

  // Clicks go to the tool while it is open (drags still orbit/pan the view).
  useEffect(() => {
    setPick(async (e) => {
      const h = await hitAt(e); if (!h) { setMiss(true); return true; } setMiss(false);
      const m = modeRef.current, hs = [...pendRef.current];
      if (m === "area" && hs.length >= 3) {
        // Closing on the first point (within 12 px on screen) ends the polygon.
        const v = viewer()!, r = v.renderer.domElement.getBoundingClientRect(), s = hs[0]!.p.clone().project(v.camera);
        if (Math.hypot((s.x + 1) / 2 * r.width + r.left - e.clientX, (1 - s.y) / 2 * r.height + r.top - e.clientY) < 12) { finish(m, hs); return true; }
      }
      hs.push(h);
      if ((m === "dist" || m === "planes") && hs.length === 2) finish(m, hs); else setPending(hs);
      return true;
    });
    return () => setPick(null);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Drawing: lines and dots on the overlay layer, labels as HTML following the camera.
  useEffect(() => {
    const v = viewer(); if (!v) return;
    const g = group.current; g.layers.set(OVERLAY); v.scene.add(g);
    const div = document.createElement("div"); div.className = "measure-labels"; v.renderer.domElement.parentElement?.appendChild(div); labels.current = div;
    let alive = true;
    const place = () => {
      if (!alive) return false;
      const r = v.renderer.domElement, w = r.clientWidth, h = r.clientHeight;
      for (const el of Array.from(div.children) as HTMLElement[]) {
        const p = new THREE.Vector3(Number(el.dataset["x"]), Number(el.dataset["y"]), Number(el.dataset["z"])).project(v.camera);
        el.style.display = p.z > 1 ? "none" : "block";
        el.style.left = `${(p.x + 1) / 2 * w + r.offsetLeft}px`; el.style.top = `${(1 - p.y) / 2 * h + r.offsetTop}px`;
      }
      return false;
    };
    v.frameHooks.push(place);
    return () => { alive = false; const i = v.frameHooks.indexOf(place); if (i >= 0) v.frameHooks.splice(i, 1); v.scene.remove(g); clear(g); div.remove(); v.request(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const v = viewer(), g = group.current, div = labels.current; if (!v || !div) return;
    clear(g); div.innerHTML = "";
    const line = (pts: THREE.Vector3[], color: string, loop = false) => {
      const geo = new THREE.BufferGeometry().setFromPoints(loop ? [...pts, pts[0]!] : pts);
      const l = new THREE.Line(geo, new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true }));
      l.renderOrder = 20; l.layers.set(OVERLAY); g.add(l);
    };
    const dot = (p: THREE.Vector3, color: string) => {
      const d = v.camera.position.distanceTo(p) * 0.006;
      const s = new THREE.Mesh(new THREE.SphereGeometry(Math.max(d, 0.03), 12, 8), new THREE.MeshBasicMaterial({ color, depthTest: false }));
      s.position.copy(p); s.renderOrder = 21; s.layers.set(OVERLAY); g.add(s);
    };
    const fill = (pts: THREE.Vector3[], color: string) => {
      const { normal } = areaPerimeter(pts), q = new THREE.Quaternion().setFromUnitVectors(normal, new THREE.Vector3(0, 0, 1));
      const flat = pts.map((p) => p.clone().applyQuaternion(q)), tris = THREE.ShapeUtils.triangulateShape(flat.map((p) => new THREE.Vector2(p.x, p.y)), []);
      const geo = new THREE.BufferGeometry().setFromPoints(pts); geo.setIndex(tris.flat());
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.25, depthTest: false, side: THREE.DoubleSide }));
      m.renderOrder = 19; m.layers.set(OVERLAY); g.add(m);
    };
    const label = (at: THREE.Vector3, text: string, color: string) => {
      const el = document.createElement("div"); el.className = "measure-label"; el.style.borderColor = color; el.textContent = text;
      el.dataset["x"] = String(at.x); el.dataset["y"] = String(at.y); el.dataset["z"] = String(at.z); div.appendChild(el);
    };
    for (const r of results) {
      const c = COLOR[r.mode];
      if (r.mode === "area") { fill(r.pts, c); line(r.pts, c, true); } else line(r.pts, c);
      r.pts.forEach((p) => dot(p, c)); label(r.at, r.text, c);
    }
    const c = COLOR[mode];
    if (pending.length) { pending.forEach((h) => dot(h.p, c)); if (pending.length > 1) line(pending.map((h) => h.p), c); }
    v.request();
  }, [results, pending, mode]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = (rs: Result[]) => {
    const v = viewer(); if (!v || !rs.length) return;
    const o = v.geoTools.h.origin();
    onSave(rs.map((r) => ({
      id: newSketchId(), kind: "measure", color: COLOR[r.mode], points: r.pts.map((p) => [p.x - o.x, p.y - o.y, p.z - o.z] as P3),
      text: r.text, comment: `${MODES.find((m) => m.k === r.mode)!.label.replace(/^\S+\s/, "")}: ${r.text} — ${r.detail}`, created: new Date().toISOString(),
      ...(r.mode === "area" ? { closed: true } : {}),
    })));
    const ids = new Set(rs.map((r) => r.id)); setResults((all) => all.filter((r) => !ids.has(r.id)));
  };
  const hint = MODES.find((m) => m.k === mode)!.hint;
  return (
    <div className="card measure-panel" role="dialog" aria-label="Medir" onClick={(e) => e.stopPropagation()}>
      <div className="sel-head"><b>Medir</b><button className="icon sm" aria-label="Fechar medição" onClick={onClose}>✕</button></div>
      <div className="seg">{MODES.map((m) => <button key={m.k} className={mode === m.k ? "on" : ""} onClick={() => { setMode(m.k); setPending([]); }}>{m.label}</button>)}</div>
      <p className="muted small">{hint} Arrastar continua movendo a vista.</p>
      {miss && <p className="err-text small">Nenhuma face do modelo nesse ponto: clique sobre o modelo.</p>}
      {mode === "area" && pending.length > 0 && (
        <div className="line"><span className="small">{pending.length} ponto(s){pending.length >= 3 ? ` · ${f2(areaPerimeter(pending.map((h) => h.p)).area, 2)} m² até aqui` : ""}</span>
          <button className="primary sm push" disabled={pending.length < 3} onClick={() => finish("area", pending)}>Concluir</button>
          <button className="ghost" onClick={() => setPending((p) => p.slice(0, -1))}>Desfazer ponto</button></div>
      )}
      {results.length > 0 && (
        <ul className="measure-list">
          {results.map((r, i) => (
            <li key={r.id}><span className="dot" style={{ background: COLOR[r.mode] }} />
              <span className="txt1"><b>{i + 1}. {r.text}</b> <span className="muted small">{r.detail}</span></span>
              <button className="icon sm" title="Salvar como comentário (fica no projeto e vai no BCF)" aria-label={`Salvar medida ${i + 1} como comentário`} onClick={() => save([r])}>💾</button>
              <button className="icon sm" aria-label={`Apagar medida ${i + 1}`} onClick={() => setResults((rs) => rs.filter((x) => x.id !== r.id))}>✕</button></li>
          ))}
        </ul>
      )}
      {results.length > 0 && <div className="line"><button className="ghost" onClick={() => { const t = results.map((r, i) => `${i + 1}. ${r.text} — ${r.detail}`).join("\n"); void navigator.clipboard?.writeText(t); }}>Copiar medidas</button><button className="ghost" onClick={() => save(results)}>💾 Salvar todas como comentários</button><button className="ghost danger push" onClick={() => { setResults([]); setPending([]); }}>Limpar</button></div>}
      <p className="muted small">Medidas salvas viram comentários: ficam no projeto, aparecem na lista de rascunhos (Desenhar) e vão no BCF e no IFC de anotações.</p>
    </div>
  );
}

function clear(g: THREE.Group) {
  for (const c of [...g.children]) { g.remove(c); const m = c as THREE.Mesh; m.geometry?.dispose(); (m.material as THREE.Material | undefined)?.dispose(); }
}
