// Custom textures on elements: an image file put on one element, or on every element of the same type (family).
// The texture is a mesh drawn over the element (box-projected: each face takes the image along its main plane, one
// tile = "tamanho" metres), following the model's placement, the section box and what is hidden. Kept in this browser
// (IndexedDB) per IFC file (name + size), so it comes back when the same file is opened again. View only: the merged
// IFC is not changed.
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import type { Viewer } from "./viewer";
import type { Model } from "./model";
import { excludedIds, familyKey, typeLabel } from "./lib/ifc-categories";

export interface TexRule { id: string; file: string; ids: number[]; label: string; size: number; image: Blob }
const DB = "ifm-textures", ST = "rules";
const keyOf = (m: { name: string; size: number }) => `${m.name}|${m.size}`;
function db(): Promise<IDBDatabase> {
  return new Promise((ok, no) => { const r = indexedDB.open(DB, 1); r.onupgradeneeded = () => r.result.createObjectStore(ST); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
}
async function load(file: string): Promise<TexRule[]> {
  try { const d = await db(); return await new Promise((ok) => { const q = d.transaction(ST).objectStore(ST).get(file); q.onsuccess = () => ok((q.result as TexRule[]) ?? []); q.onerror = () => ok([]); }); } catch { return []; }
}
async function save(file: string, rules: TexRule[]) {
  try { const d = await db(); await new Promise<void>((ok) => { const t = d.transaction(ST, "readwrite"); t.objectStore(ST).put(rules, file); t.oncomplete = () => ok(); t.onerror = () => ok(); }); } catch { /* private mode */ }
}

// Shared state between the manager (mounted once) and the row in the selection card.
type Bus = { viewer: () => Viewer | null; models: Model[]; rules: Map<string, TexRule[]>; set: (file: string, r: TexRule[]) => void };
let bus: Bus | null = null; const subs = new Set<() => void>();
const ping = () => subs.forEach((f) => f());

/** Element triangles in model-local metres with box-projected UVs. */
async function build(v: Viewer, mod: Model, ids: number[], size: number): Promise<THREE.BufferGeometry | null> {
  const m = v.model(mod.id); if (!m || !ids.length) return null;
  const pos: number[] = [], uv: number[] = [], p = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
  for (let k = 0; k < ids.length; k += 150) {
    const geos = await m.getItemsGeometry(ids.slice(k, k + 150));
    for (const meshes of geos) for (const md of meshes) {
      if (!md.positions || !md.indices) continue;
      const T = md.transform as unknown as THREE.Matrix4, at = (i: number, out: THREE.Vector3) => out.set(md.positions![i * 3]!, md.positions![i * 3 + 1]!, md.positions![i * 3 + 2]!).applyMatrix4(T);
      for (let q = 0; q + 2 < md.indices.length; q += 3) {
        at(md.indices[q]!, a); at(md.indices[q + 1]!, b); at(md.indices[q + 2]!, c);
        n.subVectors(b, a).cross(p.subVectors(c, a)); const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
        for (const w of [a, b, c]) {
          pos.push(w.x, w.y, w.z);
          if (ay >= ax && ay >= az) uv.push(w.x / size, w.z / size); else if (ax >= az) uv.push(w.z / size, w.y / size); else uv.push(w.x / size, w.y / size);
        }
      }
    }
  }
  if (!pos.length) return null;
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); g.computeVertexNormals();
  return g;
}

/** Mounted once in the app: keeps the texture meshes in step with the models. */
export default function Textures({ viewer, models }: { viewer: () => Viewer | null; models: Model[] }) {
  const [rules, setRules] = useState<Map<string, TexRule[]>>(new Map());
  const groups = useRef(new Map<string, THREE.Group>()), sig = useRef(new Map<string, string>());
  bus = { viewer, models, rules, set: (file, r) => { setRules((x) => new Map(x).set(file, r)); void save(file, r); } };
  useEffect(() => { ping(); });

  // Rules of newly opened files.
  useEffect(() => {
    for (const m of models) { const f = keyOf(m); if (!rules.has(f)) void load(f).then((r) => setRules((x) => (x.has(f) ? x : new Map(x).set(f, r)))); }
  }, [models]); // eslint-disable-line react-hooks/exhaustive-deps

  // (Re)build the meshes when rules, loading or what is hidden change.
  useEffect(() => {
    const v = viewer(); if (!v) return;
    let alive = true;
    void (async () => {
      const keep = new Set<string>();
      for (const mod of models) {
        const rs = rules.get(keyOf(mod)) ?? [];
        if (!mod.frag || !v.model(mod.id)) continue;
        const out = mod.meta ? excludedIds(mod.meta, mod.filters ?? { types: [], storeys: [], families: [] }) : new Set<number>();
        for (const r of rs) {
          const gk = `${mod.id}:${r.id}`, s = `${r.size}|${[...r.ids].filter((i) => !out.has(i)).join(",")}`; keep.add(gk);
          let g = groups.current.get(gk);
          if (g && sig.current.get(gk) === s) { g.visible = mod.visible; continue; }
          if (g) { v.scene.remove(g); g.traverse((o) => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.MeshStandardMaterial).map?.dispose(); (o.material as THREE.Material).dispose(); } }); }
          const geo = await build(v, mod, r.ids.filter((i) => !out.has(i)), r.size); if (!alive) return;
          g = new THREE.Group(); g.matrixAutoUpdate = false; g.visible = mod.visible;
          if (geo) {
            const tex = new THREE.Texture(await createImageBitmap(r.image, { imageOrientation: "flipY" })); tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4; tex.needsUpdate = true;
            const mat = new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.85, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
            mat.clippingPlanes = (v as unknown as { activePlanes: THREE.Plane[] }).activePlanes;
            g.add(new THREE.Mesh(geo, mat));
          }
          g.userData.model = mod.id; v.scene.add(g); groups.current.set(gk, g); sig.current.set(gk, s);
        }
      }
      for (const [k, g] of groups.current) if (!keep.has(k)) { v.scene.remove(g); groups.current.delete(k); sig.current.delete(k); }
      v.request();
    })();
    return () => { alive = false; };
  }, [models, rules, viewer]);

  // Follow the model placement every frame.
  useEffect(() => {
    const v = viewer(); if (!v) return;
    const hook = () => {
      let moved = false;
      for (const g of groups.current.values()) { const m = v.model(g.userData.model as string); if (!m) continue; m.object.updateMatrixWorld(); if (!g.matrix.equals(m.object.matrixWorld)) { g.matrix.copy(m.object.matrixWorld); g.matrixWorldNeedsUpdate = true; moved = true; } }
      return moved;
    };
    v.frameHooks.push(hook);
    return () => { const i = v.frameHooks.indexOf(hook); if (i >= 0) v.frameHooks.splice(i, 1); };
  }, [viewer]);
  return null;
}

/** "Textura" row of the selection card. */
export function TextureRow({ model, id }: { model: string; id: number }) {
  const [, tick] = useState(0); const [size, setSize] = useState("1");
  const inp = useRef<HTMLInputElement>(null), all = useRef(false);
  useEffect(() => { const f = () => tick((n) => n + 1); subs.add(f); return () => { subs.delete(f); }; }, []);
  const mod = bus?.models.find((m) => m.name === model);
  if (!bus || !mod) return null;
  const file = keyOf(mod), rules = bus.rules.get(file) ?? [], mine = rules.filter((r) => r.ids.includes(id));
  const e = mod.meta?.find((x) => x.id === id);
  const pick = (both: boolean) => { all.current = both; inp.current?.click(); };
  const onFile = (f: File | undefined) => {
    if (!f || !bus) return;
    const ids = all.current && e && mod.meta ? mod.meta.filter((x) => familyKey(x) === familyKey(e)).map((x) => x.id) : [id];
    const label = all.current && e ? `${typeLabel(e.type)} · ${e.family || "mesmo tipo"} (${ids.length})` : `${e?.name || `#${id}`}`;
    const s = Math.max(0.01, Number(size.replace(",", ".")) || 1), set = new Set(ids);
    // A newer texture replaces older ones on the same elements.
    const rest = rules.map((r) => ({ ...r, ids: r.ids.filter((x) => !set.has(x)) })).filter((r) => r.ids.length);
    bus.set(file, [...rest, { id: Math.random().toString(36).slice(2, 9), file, ids, label, size: s, image: f }]);
  };
  return (
    <div className="tex-row">
      <span className="muted">Textura</span>
      <button className="ghost" onClick={() => pick(false)} title="Escolher uma imagem (JPG, PNG, WebP) para este elemento">Só este elemento</button>
      <button className="ghost" onClick={() => pick(true)} title="A mesma imagem em todos os elementos deste tipo (família)">Todos do mesmo tipo</button>
      <label className="small muted tex-size" title="Tamanho de uma repetição da imagem, em metros">Repetir a cada<input inputMode="decimal" value={size} onChange={(ev) => setSize(ev.target.value)} /> m</label>
      {mine.map((r) => (
        <span key={r.id} className="tex-on small">🖼️ {r.label} · {String(r.size).replace(".", ",")} m
          <button className="link inline" onClick={() => bus?.set(file, rules.map((x) => (x.id === r.id ? { ...x, ids: x.ids.filter((i) => i !== id) } : x)).filter((x) => x.ids.length))}>Remover deste</button>
          {r.ids.length > 1 && <button className="link inline" onClick={() => bus?.set(file, rules.filter((x) => x.id !== r.id))}>Remover de todos ({r.ids.length})</button>}
        </span>
      ))}
      <input ref={inp} type="file" accept="image/*" hidden onChange={(ev) => { onFile(ev.target.files?.[0]); ev.target.value = ""; }} />
    </div>
  );
}
