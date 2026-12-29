// Measuring tool: distance between two points, distance between two planes (faces) and area/perimeter of a polygon
// picked on the models. Clicks measure (dragging still moves the view); results stay drawn while the tool is open.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import * as THREE from "three";
import type { Viewer } from "./viewer";
import { newSketchId, type P3, type Sketch } from "./lib/sketch";

type Mode = "dist" | "planes" | "area";
interface Hit { p: THREE.Vector3; n: THREE.Vector3 | null; model?: string }
interface Result { id: number; mode: Mode; pts: THREE.Vector3[]; /** Models the points lie on: the measure hides with them. */ models: string[]; text: string; detail: string; at: THREE.Vector3; /** Right triangle of a slanted distance: corner, and labels of its legs and angle. */ tri?: { corner: THREE.Vector3; tags: { at: THREE.Vector3; text: string; pos: "below" | "left" | "right" }[] } }
type Click = { clientX: number; clientY: number };

const OVERLAY = 1; // the viewer's layer drawn uncut and on top
const COLOR = { dist: "#f59e0b", planes: "#a855f7", area: "#10b981" } as const;
const TRI = "#ec4899"; // legs of the right triangle: stands out on the usual blues and greys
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

export default function MeasurePanel({ viewer, setPick, onClose, onSave, slot }: {
  /** Row of the tool bar: the kinds of measure go there while it is open. */ slot?: HTMLElement | null;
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
  const resRef = useRef<Result[]>([]); resRef.current = results;

  // Point (and face normal) under a click, on the visible models.
  const hitAt = async (e: Click): Promise<Hit | null> => {
    const v = viewer(); if (!v) return null;
    const mouse = new THREE.Vector2(e.clientX, e.clientY); let best: Hit | null = null, dist = Infinity;
    const vin = v as unknown as { inSection: (p: THREE.Vector3) => boolean };
    for (const [id, m] of v.fragments.models.list) {
      if (!m.object.visible) continue;
      // The nearest face inside the section box (a cut face is not a hit).
      const all = ((await m.raycastAll({ camera: v.camera, mouse, dom: v.renderer.domElement })) ?? []).filter((r) => vin.inSection(r.point)).sort((a, b) => a.distance - b.distance);
      const r = all[0];
      if (r && r.distance < dist) { dist = r.distance; best = { p: r.point.clone(), n: r.normal ? r.normal.clone().normalize() : null, model: id }; }
    }
    if (!best && modeRef.current !== "planes") { const q = await v.sketchPoint(e); if (q) { const o = v.geoTools.h.origin(); best = { p: new THREE.Vector3(q.p[0] + o.x, q.p[1] + o.y, q.p[2] + o.z), n: null }; } }
    return best;
  };

  const finish = (m: Mode, hs: Hit[]) => {
    const pts = hs.map((h) => h.p), id = ++seq.current, models = [...new Set(hs.flatMap((h) => (h.model ? [h.model] : [])))];
    if (m === "dist") {
      const [a, b] = pts as [THREE.Vector3, THREE.Vector3], d = b.clone().sub(a), L = d.length();
      // Right triangle when the line is not square to the first face: one leg along the face's normal (the true
      // orthogonal distance), the other along the face; without a face normal, horizontal and vertical legs.
      let n = hs[0]!.n?.clone() ?? new THREE.Vector3(0, 1, 0);
      if (n.dot(d) < 0) n.negate();
      const perp = d.dot(n), corner = a.clone().addScaledVector(n, perp), along = b.distanceTo(corner);
      const ang = THREE.MathUtils.radToDeg(Math.atan2(along, perp)), dz = d.y;
      const slanted = L > 0.005 && along > 0.01 && ang > 1;
      const leg = Math.abs(n.y) > 0.9 ? "vertical" : Math.abs(n.y) < 0.1 ? "horizontal" : "perpendicular";
      const mid = (p: THREE.Vector3, q: THREE.Vector3) => p.clone().add(q).multiplyScalar(0.5);
      const tri = slanted ? { corner, tags: [
        { at: mid(a, corner), text: `⊥ ${f2(perp)} m`, pos: "left" as const }, { at: mid(corner, b), text: `∥ ${f2(along)} m`, pos: "below" as const },
        { at: a.clone(), text: `∠ ${f2(ang, 1)}°`, pos: "right" as const },
        ...(leg !== "vertical" && Math.abs(dz) >= 0.005 ? [{ at: b.clone(), text: `ΔZ ${f2(dz)} m`, pos: "right" as const }] : []),
      ] } : undefined;
      setResults((r) => [...r, { id, mode: m, pts, models, at: mid(a, b), text: `${f2(L)} m`, ...(tri ? { tri } : {}),
        detail: `${slanted ? `Ortogonal à face (${leg}) ${f2(perp)} m · ao longo da face ${f2(along)} m · ângulo ${f2(ang, 1)}° · ` : ""}ΔZ ${f2(dz)} m · ΔX ${f2(d.x)} · ΔY ${f2(-d.z)} m` }]);
    } else if (m === "planes") {
      const [A, B] = hs as [Hit, Hit];
      const nA = A.n ?? new THREE.Vector3(0, 1, 0), nB = B.n ?? nA;
      const ang = THREE.MathUtils.radToDeg(Math.acos(Math.min(1, Math.abs(nA.dot(nB)))));
      const s = B.p.clone().sub(A.p).dot(nA), foot = B.p.clone().addScaledVector(nA, -s);
      const dir = Math.abs(nA.y) > 0.9 ? "vertical" : Math.abs(nA.y) < 0.1 ? "horizontal" : "inclinada";
      setResults((r) => [...r, { id, mode: m, models, pts: [foot, B.p.clone()], at: foot.clone().add(B.p).multiplyScalar(0.5), text: `${f2(Math.abs(s))} m`,
        detail: `Distância ${dir} entre os planos${ang > 1 ? ` · atenção: faces não paralelas (${f2(ang, 1)}°), medida do 2º ponto ao 1º plano` : ""}` }]);
    } else {
      const { area, per, normal } = areaPerimeter(pts);
      const c = pts.reduce((s, p) => s.add(p), new THREE.Vector3()).multiplyScalar(1 / pts.length);
      const flat = Math.abs(normal.y) > 0.98 ? "horizontal" : Math.abs(normal.y) < 0.05 ? "vertical" : `inclinada ${f2(THREE.MathUtils.radToDeg(Math.acos(Math.abs(normal.y))), 1)}°`;
      setResults((r) => [...r, { id, mode: m, pts, models, at: c, text: `${f2(area, 2)} m²`, detail: `Perímetro ${f2(per)} m · ${pts.length} vértices · plano ${flat}` }]);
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
      // A measure hides when one of its models is hidden or any of its points falls outside the section box.
      const vin = v as unknown as { inSection: (p: THREE.Vector3) => boolean }, shown = new Map<number, boolean>();
      for (const res of resRef.current) shown.set(res.id, res.models.every((id) => v.fragments.models.list.get(id)?.object.visible !== false) && res.pts.every((p) => vin.inSection(p)));
      for (const o of group.current.children) o.visible = shown.get(o.userData["rid"] as number) ?? true;
      for (const el of Array.from(div.children) as HTMLElement[]) {
        if (shown.get(Number(el.dataset["rid"])) === false) { el.style.display = "none"; continue; }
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
    let rid = 0; // result the next objects belong to (0 = pending points)
    const tag = (o: THREE.Object3D) => { o.userData["rid"] = rid; g.add(o); };
    const line = (pts: THREE.Vector3[], color: string, loop = false) => {
      const geo = new THREE.BufferGeometry().setFromPoints(loop ? [...pts, pts[0]!] : pts);
      const l = new THREE.Line(geo, new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true }));
      l.renderOrder = 20; l.layers.set(OVERLAY); tag(l);
    };
    const dot = (p: THREE.Vector3, color: string) => {
      const d = v.camera.position.distanceTo(p) * 0.006;
      const s = new THREE.Mesh(new THREE.SphereGeometry(Math.max(d, 0.03), 12, 8), new THREE.MeshBasicMaterial({ color, depthTest: false }));
      s.position.copy(p); s.renderOrder = 21; s.layers.set(OVERLAY); tag(s);
    };
    const fill = (pts: THREE.Vector3[], color: string) => {
      const { normal } = areaPerimeter(pts), q = new THREE.Quaternion().setFromUnitVectors(normal, new THREE.Vector3(0, 0, 1));
      const flat = pts.map((p) => p.clone().applyQuaternion(q)), tris = THREE.ShapeUtils.triangulateShape(flat.map((p) => new THREE.Vector2(p.x, p.y)), []);
      const geo = new THREE.BufferGeometry().setFromPoints(pts); geo.setIndex(tris.flat());
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.25, depthTest: false, side: THREE.DoubleSide }));
      m.renderOrder = 19; m.layers.set(OVERLAY); tag(m);
    };
    const label = (at: THREE.Vector3, text: string, color: string, pos?: string) => {
      const el = document.createElement("div"); el.className = `measure-label${pos ? ` ${pos}` : ""}`; el.style.borderColor = color; el.textContent = text;
      el.dataset["rid"] = String(rid); el.dataset["x"] = String(at.x); el.dataset["y"] = String(at.y); el.dataset["z"] = String(at.z); div.appendChild(el);
    };
    const dashed = (pts: THREE.Vector3[], color: string) => {
      const len = pts.reduce((t, p, i) => (i ? t + p.distanceTo(pts[i - 1]!) : 0), 0), ds = Math.max(len / 60, 0.03);
      const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineDashedMaterial({ color, dashSize: ds, gapSize: ds * 0.6, depthTest: false, transparent: true }));
      l.computeLineDistances(); l.renderOrder = 20; l.layers.set(OVERLAY); tag(l);
    };
    for (const r of results) {
      rid = r.id; const c = COLOR[r.mode];
      if (r.mode === "area") { fill(r.pts, c); line(r.pts, c, true); } else line(r.pts, c);
      r.pts.forEach((p) => dot(p, c)); label(r.at, r.text, c);
      if (r.tri) {
        const [a, b] = r.pts as [THREE.Vector3, THREE.Vector3], k = r.tri.corner;
        dashed([a, k, b], TRI);
        // Right-angle mark at the corner.
        const s = Math.min(a.distanceTo(k), b.distanceTo(k)) * 0.12, u = a.clone().sub(k).normalize().multiplyScalar(s), w = b.clone().sub(k).normalize().multiplyScalar(s);
        line([k.clone().add(u), k.clone().add(u).add(w), k.clone().add(w)], TRI);
        for (const t of r.tri.tags) label(t.at, t.text, TRI, t.pos);
      }
    }
    rid = 0; const c = COLOR[mode];
    if (pending.length) { pending.forEach((h) => dot(h.p, c)); if (pending.length > 1) line(pending.map((h) => h.p), c); }
    v.request();
  }, [results, pending, mode]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = (rs: Result[]) => {
    const v = viewer(); if (!v || !rs.length) return;
    const o = v.geoTools.h.origin();
    onSave(rs.map((r) => ({
      id: newSketchId(), kind: "measure", color: COLOR[r.mode], points: (r.tri ? [r.pts[0]!, r.pts[1]!, r.tri.corner] : r.pts).map((p) => [p.x - o.x, p.y - o.y, p.z - o.z] as P3),
      text: r.text, comment: `${MODES.find((m) => m.k === r.mode)!.label.replace(/^\S+\s/, "")}: ${r.text} — ${r.detail}`, created: new Date().toISOString(),
      ...(r.mode === "area" || r.tri ? { closed: true } : {}), ...(r.models.length === 1 ? { model: r.models[0] } : {}),
    })));
    const ids = new Set(rs.map((r) => r.id)); setResults((all) => all.filter((r) => !ids.has(r.id)));
  };
  const kinds = <div className="seg">{MODES.map((m) => <button key={m.k} className={mode === m.k ? "on" : ""} onClick={() => { setMode(m.k); setPending([]); }}>{m.label}</button>)}</div>;
  const hint = MODES.find((m) => m.k === mode)!.hint;
  return (
    <div className="card measure-panel" role="dialog" aria-label="Medir" onClick={(e) => e.stopPropagation()}>
      <div className="sel-head"><b>Medir</b><button className="icon sm" aria-label="Fechar medição" onClick={onClose}>✕</button></div>
      {slot ? createPortal(kinds, slot) : kinds}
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
