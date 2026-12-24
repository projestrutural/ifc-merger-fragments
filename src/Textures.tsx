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
import { materialNames, setViewerGetter } from "./lib/app-bus";
import type { TexIfc } from "./lib/texture-ifc";
import { loadTex, projectKey, saveTex } from "./lib/texture-store";
import TextureGallery from "./TextureGallery";
import { isOnline, texColor } from "./lib/tex-sources";
import { pictureOf, recipe, type TexShare } from "./server/texture-share";
import { suggest, texBlob, texCanvas, TEXTURES, type LibTex } from "./lib/texture-lib";

/** size: metres of one repeat of the image; scale: extra factor on it; rot: degrees. */
export interface TexRule { id: string; file: string; ids: number[]; label: string; size: number; scale?: number; rot?: number; lib?: string; image: Blob }
const keyOf = (m: { name: string; size: number }) => `${m.name}|${m.size}`;
/** Textures belong to the open project (lib/texture-store); set by the manager. */
let proj = "";
const save = (file: string, rules: TexRule[]) => saveTex(projectKey(proj, file), rules);
/** This project's textures for a file; an older entry kept by file alone is taken over once. */
async function load(file: string): Promise<TexRule[]> {
  const mine = await loadTex<TexRule>(projectKey(proj, file)); if (mine) return mine;
  const old = await loadTex<TexRule>(file); if (old?.length) { void save(file, old); return old; }
  return [];
}

/** Textures kept in an IFC (written by this app): brought back when the file has none saved in this browser. */
async function fromIfc(file: string, ifc: Blob): Promise<TexRule[]> {
  const list = await new Promise<TexIfc[]>((ok) => {
    const w = new Worker(new URL("./workers/texture-read.worker.ts", import.meta.url), { type: "module" });
    w.onmessage = (e) => { w.terminate(); ok(e.data as TexIfc[]); }; w.onerror = () => { w.terminate(); ok([]); };
    w.postMessage(ifc);
  });
  const out: TexRule[] = [];
  for (const t of list) {
    const lib = t.lib ? TEXTURES.find((x) => x.key === t.lib) : undefined;
    const image = t.image ? await (await fetch(t.image)).blob() : lib ? await texBlob(lib) : isOnline(t.lib) ? await texColor(t.lib!).catch(() => null) : null;
    if (image) out.push({ id: t.code.replace(/^JBD-TX-/, ""), file, ids: t.ids, label: t.name, size: t.size, scale: t.scale, rot: t.rot, ...(t.lib ? { lib: t.lib } : {}), image });
  }
  return out;
}
/** The image of a texture as a small data URL (≤ 512 px) to go inside the IFC. */
async function smallDataUrl(b: Blob): Promise<string> {
  const bmp = await createImageBitmap(b), k = Math.min(1, 512 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
  c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.82);
}
/** Textures of a model for the merged IFC (built-in ones by key, the user's images inside the file). */
export async function texturesForIfc(m: { name: string; size: number }): Promise<{ textures?: TexIfc[] }> {
  const rules = bus?.rules.get(keyOf(m)) ?? []; if (!rules.length) return {};
  const textures: TexIfc[] = [];
  for (const r of rules) textures.push({ code: `JBD-TX-${r.id}`, name: r.label, ids: r.ids, size: r.size, scale: r.scale ?? 1, rot: r.rot ?? 0, ...(r.lib ? { lib: r.lib } : {}), ...(r.lib && !isOnline(r.lib) ? {} : { image: await smallDataUrl(r.image) }) });
  return { textures };
}

// Shared state between the manager (mounted once) and the row in the selection card.
type Bus = { viewer: () => Viewer | null; models: Model[]; rules: Map<string, TexRule[]>; set: (file: string, r: TexRule[], keep?: boolean) => void };
/** Files whose textures came from a link or a presenter: shown, but not kept in this browser unless a copy is saved. */
const received = new Map<string, string>();
/** Textures by file (name|size) as they travel in a link. */
export type TexParts = Record<string, TexShare[]>;
export async function showTextures(parts: TexParts, say: (t: string, k?: "ok" | "warn" | "err") => void) {
  const plain: string[] = [];
  await Promise.all(Object.entries(parts).map(async ([file, list]) => {
    const sig = JSON.stringify(list); if (received.get(file) === sig) return; received.set(file, sig);
    const out = await Promise.all(list.map(async (t): Promise<TexRule | null> => {
      try { const p = await pictureOf(t); if (p.plain) plain.push(t.nome.split(" → ")[0]!); return { id: t.id, file, ids: t.ids, label: t.nome, size: t.m, scale: t.escala, rot: t.giro, ...(t.lib ? { lib: t.lib } : {}), image: p.image }; } catch { return null; }
    }));
    if (received.get(file) === sig) bus?.set(file, out.filter((x): x is TexRule => !!x), false); // a newer list may have come meanwhile
  }));
  if (plain.length) say(`🧱 O site das texturas não respondeu; usando a versão simplificada de: ${[...new Set(plain)].join(", ")}.`, "warn");
}
/** With "Salvar cópia", the received textures stay in this browser too. */
export async function keepTextures(models: { name: string; size: number }[], project: string) { for (const m of models) { const f = keyOf(m), r = bus?.rules.get(f); if (r) await saveTex(projectKey(project, f), r); } }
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

/** Scale and rotation of the image (no rebuild needed). */
function look(g: THREE.Group, r: TexRule) {
  const mesh = g.children[0] as THREE.Mesh | undefined, t = (mesh?.material as THREE.MeshStandardMaterial | undefined)?.map; if (!t) return;
  const k = 1 / Math.max(0.01, r.scale ?? 1); t.repeat.set(k, k); t.rotation = ((r.rot ?? 0) * Math.PI) / 180; t.needsUpdate = true;
}

/** Mounted once in the app: keeps the texture meshes in step with the models. */
export default function Textures({ viewer, models, project, onShare }: { viewer: () => Viewer | null; models: Model[]; project: string; /** recipes of the open models, for links and presentations */ onShare?: (t: TexParts) => void }) {
  const [rules, setRules] = useState<Map<string, TexRule[]>>(new Map()), [shown, setShown] = useState(project);
  // Another project: its own textures (the meshes of the previous one go away with the empty map).
  if (shown !== project) { setShown(project); setRules(new Map()); received.clear(); }
  proj = project;
  const groups = useRef(new Map<string, THREE.Group>()), sig = useRef(new Map<string, string>());
  setViewerGetter(viewer);
  bus = { viewer, models, rules, set: (file, r, keep = true) => { setRules((x) => new Map(x).set(file, r)); if (keep) void save(file, r); } };
  useEffect(() => { ping(); });

  // Rules of newly opened files.
  useEffect(() => {
    for (const m of models) {
      const f = keyOf(m); if (rules.has(f)) continue;
      setRules((x) => (x.has(f) ? x : new Map(x).set(f, []))); // once per file
      void load(f).then(async (r) => {
        const got = r.length ? r : await fromIfc(f, m.ifc);
        if (got.length && !received.has(f)) { setRules((x) => new Map(x).set(f, got)); if (!r.length) void save(f, got); }
      });
    }
  }, [models, project]); // eslint-disable-line react-hooks/exhaustive-deps

  // The recipes travel with the link; computed only when the textures change.
  useEffect(() => {
    if (!onShare) return; let alive = true;
    void (async () => {
      const out: TexParts = {};
      for (const m of models) { const f = keyOf(m), l = rules.get(f); if (l) out[f] = await Promise.all(l.map(async (r) => ({ id: r.id, ids: r.ids, nome: r.label, m: r.size, escala: r.scale ?? 1, giro: r.rot ?? 0, ...(await recipe(r)) }))); }
      if (alive) onShare(out);
    })().catch(() => undefined);
    return () => { alive = false; };
  }, [rules, models.map(keyOf).join()]); // eslint-disable-line react-hooks/exhaustive-deps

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
          if (g && sig.current.get(gk) === s) { g.visible = mod.visible; look(g, r); continue; }
          if (g) { v.scene.remove(g); g.traverse((o) => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.MeshStandardMaterial).map?.dispose(); (o.material as THREE.Material).dispose(); } }); }
          const geo = await build(v, mod, r.ids.filter((i) => !out.has(i)), r.size); if (!alive) return;
          g = new THREE.Group(); g.matrixAutoUpdate = false; g.visible = mod.visible;
          if (geo) {
            const bmp = await createImageBitmap(r.image, { imageOrientation: "flipY" }); if (!alive) { geo.dispose(); return; }
            const tex = new THREE.Texture(bmp); tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4; tex.needsUpdate = true;
            const mat = new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.85, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
            mat.clippingPlanes = (v as unknown as { activePlanes: THREE.Plane[] }).activePlanes;
            g.add(new THREE.Mesh(geo, mat));
          }
          look(g, r); g.userData.model = mod.id; v.scene.add(g); groups.current.set(gk, g); sig.current.set(gk, s);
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

const GROUP_OF: Record<string, string> = { concreto: "Concreto", "concreto-aparente": "Concreto", bloco: "Concreto", tijolo: "Tijolo", reboco: "Reboco e pintura", porcelanato: "Piso e cerâmica", madeira: "Madeira", aco: "Metal", corten: "Metal", granito: "Pedra", asfalto: "Asfalto", grama: "Grama", terra: "Terra", agua: "Água", "agua-azulejo": "Água" };
const num = (s: string, d: number) => { const v = Number(s.replace(",", ".")); return Number.isFinite(v) ? v : d; };
const fmtN = (v: number) => String(Math.round(v * 1000) / 1000).replace(".", ",");
function Thumb({ t }: { t: LibTex }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => { const c = ref.current?.getContext("2d"); if (c) c.drawImage(texCanvas(t), 0, 0, 40, 40); }, [t]);
  return <canvas ref={ref} width={40} height={40} className="tex-thumb" aria-hidden />;
}

/** "Textura" row of the selection card: suggestions for the element's class and material, or a file of the user's. */
export function TextureRow({ model, id, props = [] }: { model: string; id: number; props?: [string, string][] }) {
  const [, tick] = useState(0);
  const [all, setAll] = useState<0 | 1 | 2>(0), [more, setMore] = useState(false), [mat, setMat] = useState<string[]>([]);
  const [real, setReal] = useState(false), [dl, setDl] = useState<string | null>(null);
  const [size, setSize] = useState(""), [scale, setScale] = useState("1"), [rot, setRot] = useState("0");
  const inp = useRef<HTMLInputElement>(null);
  useEffect(() => { const f = () => tick((n) => n + 1); subs.add(f); return () => { subs.delete(f); }; }, []);
  const mod = bus?.models.find((m) => m.name === model);
  useEffect(() => { setMat([]); if (mod) void materialNames(mod.id, id).then(setMat); }, [mod?.id, id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setSize(""); setScale("1"); setRot("0"); }, [id]);
  if (!bus || !mod) return null;
  const file = keyOf(mod), rules = bus.rules.get(file) ?? [], mine = rules.filter((r) => r.ids.includes(id));
  const e = mod.meta?.find((x) => x.id === id);
  // Material: IFC material association, then any property whose name speaks of material, then the steel profile material.
  const propMat = props.filter(([k]) => /materia|material|concreto|fck|classe/i.test(k)).map(([k, v]) => `${k} ${v}`);
  const material = [...mat, ...propMat, e?.material ?? ""].filter(Boolean).join(" · ");
  const sug = suggest(e?.type ?? "", `${material} ${e?.family ?? ""} ${e?.name ?? ""}`), list = more ? TEXTURES : sug.slice(0, 4);
  const cur = mine[mine.length - 1];
  const apply = (image: Blob, label: string, defSize: number, lib?: string) => {
    if (!bus) return;
    const ids = all && e && mod.meta ? mod.meta.filter((x) => familyKey(x) === familyKey(e) && (all !== 2 || x.storey === e.storey)).map((x) => x.id) : [id], set = new Set(ids);
    const where = all && e ? `${typeLabel(e.type)} · ${e.family || "mesmo tipo"}${all === 2 ? ` · ${e.storey || "sem pavimento"}` : ""} (${ids.length})` : `${e?.name || `#${id}`}`;
    const rest = rules.map((r) => ({ ...r, ids: r.ids.filter((x) => !set.has(x)) })).filter((r) => r.ids.length); // the newest wins on the same elements
    bus.set(file, [...rest, { id: Math.random().toString(36).slice(2, 9), file, ids, label: `${label} → ${where}`, size: Math.max(0.01, num(size, defSize) || defSize), scale: Math.max(0.01, num(scale, 1) || 1), rot: num(rot, 0), lib, image }]);
  };
  // With a texture on this element, the fields edit it live.
  const edit = (patch: Partial<TexRule>) => { if (cur && bus) bus.set(file, rules.map((r) => (r.id === cur.id ? { ...r, ...patch } : r))); };
  const field = (label: string, title: string, v: string, set: (s: string) => void, onLive: (n: number) => void, unit: string) => (
    <label className="small muted tex-f" title={title}>{label}<input inputMode="decimal" value={v} onChange={(ev) => { set(ev.target.value); const n = num(ev.target.value, NaN); if (Number.isFinite(n)) onLive(n); }} />{unit}</label>
  );
  return (
    <div className="tex-row">
      <div className="tex-head"><span className="muted">Textura</span>
        </div>
      <div className="seg tex-scope"><button className={all === 0 ? "on" : ""} onClick={() => setAll(0)}>Só este elemento</button><button className={all === 1 ? "on" : ""} onClick={() => setAll(1)}>Todos do mesmo tipo</button><button className={all === 2 ? "on" : ""} onClick={() => setAll(2)}>Todos do mesmo tipo no mesmo pavimento</button></div>
      <p className="small muted tex-why">{sug.length ? "Sugeridas" : "Texturas"} para {e ? typeLabel(e.type) : "o elemento"}{material ? ` · material: ${material.slice(0, 80)}` : " (sem material nas propriedades)"}</p>
      <div className="tex-sug">
        {list.map((t) => <button key={t.key} className="tex-chip" title={`${t.label} · repete a cada ${fmtN(t.size)} m`} onClick={() => void texBlob(t).then((b) => apply(b, t.label, t.size, t.key))}><Thumb t={t} /><span>{t.label}</span></button>)}
        <button className="tex-chip more" onClick={() => setMore((x) => !x)}>{more ? "Menos" : `Todas (${TEXTURES.length})`}</button>
        <button className={`tex-chip more${real ? " on" : ""}`} onClick={() => setReal((x) => !x)} title="Fotos reais de materiais (Poly Haven e AmbientCG, CC0)">🌐 Realistas</button>
        <button className="tex-chip more" onClick={() => inp.current?.click()} title="Uma imagem sua (JPG, PNG, WebP)">📁 Arquivo…</button>
      </div>
      {real && <TextureGallery group={GROUP_OF[sug[0]?.key ?? ""] ?? "Concreto"} busy={dl} selected={isOnline(cur?.lib) ? cur!.lib! : null}
        onPick={(t, src) => { setDl(t.slug); void texColor(`${src}:${t.slug}`).then((b) => apply(b, t.name, t.size, `${src}:${t.slug}`), () => undefined).finally(() => setDl(null)); }} />}
      <div className="tex-fields">
        {field("Repetir a cada", "Medida real de uma repetição da imagem, em metros (vazio: a da textura escolhida; arquivo: 1 m)", cur && !size ? fmtN(cur.size) : size, setSize, (n) => n > 0 && edit({ size: n }), "m")}
        {field("Escala", "Multiplica o tamanho da imagem: 2 = o dobro, 0,5 = metade", cur && scale === "1" ? fmtN(cur.scale ?? 1) : scale, setScale, (n) => n > 0 && edit({ scale: n }), "×")}
        {field("Rotação", "Gira a imagem sobre as faces, em graus", cur && rot === "0" ? fmtN(cur.rot ?? 0) : rot, setRot, (n) => edit({ rot: n }), "°")}
      </div>
      {mine.map((r) => (
        <span key={r.id} className="tex-on small">🖼️ {r.label} · {fmtN(r.size)} m × {fmtN(r.scale ?? 1)}{r.rot ? ` · ${fmtN(r.rot)}°` : ""}
          <button className="link inline" onClick={() => bus?.set(file, rules.map((x) => (x.id === r.id ? { ...x, ids: x.ids.filter((i) => i !== id) } : x)).filter((x) => x.ids.length))}>Remover deste</button>
          {r.ids.length > 1 && <button className="link inline" onClick={() => bus?.set(file, rules.filter((x) => x.id !== r.id))}>Remover de todos ({r.ids.length})</button>}
        </span>
      ))}
      <p className="small muted tex-why">Fica salva neste navegador e volta sempre que este arquivo IFC for aberto. No IFC gerado vai como propriedade JBD_Textura (código, nome, medidas e a imagem), e outro computador abre igual.</p>
      <input ref={inp} type="file" accept="image/*" hidden onChange={(ev) => { const f = ev.target.files?.[0]; if (f) apply(f, f.name.replace(/\.[^.]+$/, ""), 1); ev.target.value = ""; }} />
    </div>
  );
}
