import * as THREE from "three";
// "Encaixar no mapa", translated from IFC Merger Online's GeoFitPanel: point pairs (exact) or automatic scan of the
// satellite edges against chosen site elements; the first map point also sets the Z of the map.
import { useEffect, useMemo, useRef, useState } from "react";
import type { Viewer } from "./viewer";
import type { Model } from "./model";
import { enToWorld, groundZOf, parseLatLngText, toLocalEN, worldToLatLng, type Geo } from "./lib/geo";
import MapPickWindow from "./MapPickWindow";
import SectionView from "./SectionView";
import { parseStoreys } from "./lib/z-match";
import type { SectionBox } from "./viewer";
import { terrainElevation } from "./lib/satellite";
import { fitRigid, geoFromRigid, isSiteRef, worldToEN, type ScanHit, type XY } from "./lib/geo-fit";
import type { SatTile } from "./lib/sat-layer";
import { Transp } from "./GeoMenu";
import { attachPointPicker } from "./lib/loupe";
import { useDraggable } from "./lib/drag";
import PhoneFit, { snapCanvas, usePhone, type PhoneView } from "./PhoneFit";

interface Pair { model?: XY; map?: XY; /** Phone thumbnails of each side's point. */ tm?: string; tp?: string }
type Click = { clientX: number; clientY: number };
const fmt = (v: number, d = 2) => v.toLocaleString("pt-BR", { maximumFractionDigits: d, minimumFractionDigits: d });
const labelOf = (m: { family?: string; name?: string; type: string }) => (m.family || m.name || "").split(":")[0]!.trim() || m.type;

/** Satellite tiles → one grey image on an east/north grid (as the original's scanInput). */
function satGray(tiles: SatTile[]) {
  const e0 = Math.min(...tiles.map((t) => t.en.e0)), e1 = Math.max(...tiles.map((t) => t.en.e1));
  const n0 = Math.min(...tiles.map((t) => t.en.n0)), n1 = Math.max(...tiles.map((t) => t.en.n1));
  const res = Math.max(0.5, Math.max(e1 - e0, n1 - n0) / 1024);
  const w = Math.ceil((e1 - e0) / res), h = Math.ceil((n1 - n0) / res);
  const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
  const c2 = cv.getContext("2d", { willReadFrequently: true }); if (!c2) return { error: "Navegador sem suporte a canvas." };
  for (const t of tiles) c2.drawImage(t.img, (t.en.e0 - e0) / res, (n1 - t.en.n1) / res, (t.en.e1 - t.en.e0) / res, (t.en.n1 - t.en.n0) / res);
  let px: Uint8ClampedArray;
  try { px = c2.getImageData(0, 0, w, h).data; } catch { return { error: "O navegador não permitiu ler a imagem de satélite. Use o encaixe por pontos." }; }
  const gray = new Float32Array(w * h);
  for (let i = 0; i < gray.length; i++) gray[i] = 0.299 * px[i * 4]! + 0.587 * px[i * 4 + 1]! + 0.114 * px[i * 4 + 2]!;
  return { gray, grid: { w, h, res, e0: e0 + res / 2, n0: n1 - res / 2 } };
}

export default function GeoFitPanel({ run, geo, onChange, onUndo, onLog, onClose, transp, onTransp, mapTransp, onMapTransp, siteElev, viewer, models, setPick }: {
  run: number; geo: Geo; onChange: (g: Geo) => void; onUndo: () => void; onLog: (m: string) => void; onClose: () => void;
  transp: number; onTransp: (v: number) => void; mapTransp: number; onMapTransp: (v: number) => void; siteElev: number | null;
  viewer: () => Viewer | null; models: Model[]; setPick: (f: ((e: Click) => Promise<boolean>) | null) => void;
}) {
  const [tab, setTab] = useState<"pts" | "auto">("pts");
  const [pairs, setPairs] = useState<Pair[]>([]);
  const [picking, setPicking] = useState<"model" | "map" | null>("model"); // starts ready to mark, as asked
  useEffect(() => { setTab("pts"); setMin(false); setPicking((p) => p ?? "model"); }, [run]);
  const [groups, setGroups] = useState<{ key: string; type: string; label: string; count: number; on: boolean }[]>([]);
  const [busy, setBusy] = useState(false);
  const [hits, setHits] = useState<ScanHit[] | null>(null);
  const [used, setUsed] = useState<Geo | null>(null);
  const [zState, setZState] = useState<{ busy: boolean; terrain?: number; input: string; applied?: number; hidden?: boolean } | null>(null);
  const [min, setMin] = useState(false);
  const [help, setHelp] = useState(false);
  const [transpOpen, setTranspOpen] = useState(false);
  const geoRef = useRef(geo); geoRef.current = geo;
  const tools = () => viewer()?.geoTools ?? null;

  const applyZero = (zeroAt: number, terrain = zState?.terrain) => {
    const { mapZ: _manual, ...g } = geoRef.current;
    const t = terrain ?? zeroAt;
    onChange({ ...g, zeroAt, terrain: t });
    onLog(`🌎 Cota Z: Z = 0 do modelo na cota ${fmt(zeroAt)} m; terreno no 1º ponto ${fmt(t)} m → satélite em Z = ${fmt(t - zeroAt)} m. O modelo não mudou de altura.`);
    setZState((z) => ({ busy: false, ...z, terrain: t, input: String(zeroAt), applied: zeroAt }));
  };
  const askZ = (p: XY) => {
    setZState({ busy: true, input: "" });
    const ll = worldToLatLng(geoRef.current, p.x, p.y);
    terrainElevation(ll.lat, ll.lng).then((t) => {
      if (siteElev !== null) { setZState({ busy: false, terrain: t, input: String(siteElev) }); applyZero(siteElev, t); return; }
      setZState({ busy: false, terrain: t, input: fmt(t).replace(",", ".") });
    }, () => setZState({ busy: false, input: "" }));
  };
  const pairsRef = useRef(pairs); pairsRef.current = pairs;
  const askZRef = useRef(askZ); askZRef.current = askZ;
  const fit = useMemo(() => {
    const full = pairs.filter((p): p is Required<Pair> => !!p.model && !!p.map);
    return full.length >= 2 ? fitRigid(full.map((p) => p.model), full.map((p) => worldToEN(geo, p.map))) : null;
  }, [pairs, geo]);

  // Marking by points uses two windows: the 3D shows only the model (left, or top on a phone) and the satellite
  // gets a north-up map window of its own (right, or bottom), so each point is seen clearly.
  const split = tab === "pts" && picking !== null;
  useEffect(() => {
    tools()?.setMarks(pairs.flatMap((p) => [...(p.model ? [{ ...p.model, color: "#f97316" }] : []), ...(p.map && !split ? [{ ...p.map, color: "#22d3ee" }] : [])]));
  }, [pairs, split]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const v = viewer(); if (!split || !v) return;
    const stage = v.renderer.domElement.closest(".stage");
    stage?.classList.add("split"); v.noGround = true; v.request();
    // The model window shows the models from above (plan) or in 3D; the camera comes back afterwards.
    const saved = v.camView();
    return () => { stage?.classList.remove("split", "want-model", "view3d"); v.noGround = false; flatLens(v, false); v.lookFrom(saved.position, saved.target); v.request(); };
  }, [split]); // eslint-disable-line react-hooks/exhaustive-deps
  // Marking starts in a flat plan (as asked); 3D stays one click away.
  const [view3d, setView3d] = useState(false);
  const fov0 = useRef<number | null>(null);
  // Flat plan: a very narrow lens from far above, so the plan has no perspective, and no orbiting while marking.
  const flatLens = (v: Viewer, on: boolean) => {
    if (on) { if (fov0.current === null) fov0.current = v.camera.fov; v.camera.fov = 3; v.controls.enableRotate = false; v.controls.touches.ONE = THREE.TOUCH.PAN; } // one finger drags the plan
    else { if (fov0.current !== null) v.camera.fov = fov0.current; fov0.current = null; v.controls.enableRotate = true; v.controls.touches.ONE = THREE.TOUCH.ROTATE; }
    v.camera.updateProjectionMatrix(); v.request();
  };
  useEffect(() => {
    const v = viewer(); if (!split || !v) return;
    flatLens(v, !view3d);
    const t = setTimeout(() => {
      const b = v.geoTools.planBox(); if (!b) return;
      const cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2, el = v.renderer.domElement, ty = Number(v.camView().target[1]);
      const asp = Math.max(el.clientWidth, 1) / Math.max(el.clientHeight, 1), tan = Math.tan((v.camera.fov * Math.PI) / 360);
      const half = Math.max((b.maxY - b.minY) / 2, (b.maxX - b.minX) / 2 / asp);
      if (!view3d) { const d = (half / tan) * 1.2 + 5; v.lookFrom([cx, ty + d, -cy + 0.001], [cx, ty, -cy]); return; }
      // 3D: from the south-east, 35° above the horizon, like the isometric views of the view cube.
      const d = (Math.hypot(b.maxX - b.minX, b.maxY - b.minY) / 2 / tan) * 1.15 + 5, h = d * Math.sin((35 * Math.PI) / 180), r = d * Math.cos((35 * Math.PI) / 180);
      v.lookFrom([cx + r * 0.7071, ty + h, -cy + r * 0.7071], [cx, ty, -cy]);
    }, 80);
    return () => clearTimeout(t);
  }, [split, view3d]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const stage = viewer()?.renderer.domElement.closest(".stage");
    stage?.classList.toggle("want-model", split && picking === "model");
    stage?.classList.toggle("view3d", split && view3d);
  }, [split, picking, view3d]); // eslint-disable-line react-hooks/exhaustive-deps
  // Storey shown in the plan: a cut from that storey's level to the next one (the user's own cut comes back after).
  const [storeys, setStoreys] = useState<{ name: string; z: number }[]>([]);
  const [floor, setFloor] = useState(-1);
  const prevCut = useRef<{ box: SectionBox | null; show: boolean; fill: boolean; hatch: boolean } | null>(null);
  useEffect(() => {
    if (!split) return;
    let dead = false;
    void (async () => {
      const all: { name: string; z: number }[] = [];
      for (const m of models) if (m.visible) for (const st of parseStoreys(new Uint8Array(await m.ifc.arrayBuffer()))) all.push({ name: st.name, z: st.elev + (m.placement.dz ?? 0) });
      all.sort((a, b) => a.z - b.z);
      const out: { name: string; z: number }[] = [];
      for (const st of all) { const last = out[out.length - 1]; if (last && Math.abs(last.z - st.z) < 0.3) { if (!last.name.split(" / ").includes(st.name)) last.name += ` / ${st.name}`; } else out.push({ ...st }); }
      if (!dead) setStoreys(out);
    })();
    return () => { dead = true; };
  }, [split]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const v = viewer(); if (!v) return;
    const vv = v as unknown as { section: SectionBox | null; sectionShow: boolean; sectionFill: boolean; sectionHatch: boolean };
    if (split && floor >= 0 && storeys[floor]) {
      if (!prevCut.current) prevCut.current = { box: vv.section, show: vv.sectionShow, fill: vv.sectionFill, hatch: vv.sectionHatch };
      const b = v.geoTools.planBox(), z0 = storeys[floor]!.z - 0.1, z1 = (storeys[floor + 1]?.z ?? z0 + 60) - 0.1;
      if (b) v.setSection({ min: [b.minX - 5, b.minY - 5, z0], max: [b.maxX + 5, b.maxY + 5, z1] }, false, true, false);
    } else if (prevCut.current) {
      const p = prevCut.current; prevCut.current = null; v.setSection(p.box, p.show, p.fill, p.hatch);
    }
    v.request();
  }, [split, floor, storeys]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!split) setFloor(-1); }, [split]);
  const addPoint = (kind: "model" | "map", pt: XY, thumb?: string | null) => {
    if (kind === "map" && !pairsRef.current.some((q) => q.map)) askZRef.current(pt);
    const extra = thumb ? { [kind === "model" ? "tm" : "tp"]: thumb } : {};
    setPairs((ps) => {
      const i = ps.findIndex((q) => !q[kind]);
      return i >= 0 ? ps.map((q, j) => (j === i ? { ...q, [kind]: pt, ...extra } : q)) : [...ps, { [kind]: pt, ...extra }];
    });
    setPicking(kind === "model" ? "map" : "model");
    setPv(kind === "model" ? "map" : "plan"); // phone: the other view comes up for the same point
  };
  // Phone (proposal A): one view at a time with a fixed crosshair; see PhoneFit.
  const phone = usePhone(); const phoneRef = useRef(phone); phoneRef.current = phone;
  // A map point can also be given as "lat, lng" (copied from Google Maps): typed, pasted in the box or Ctrl+V while marking the map.
  const [coordTxt, setCoordTxt] = useState("");
  const markLatLng = (t: string): boolean => {
    const ll = parseLatLngText(t), g = geoRef.current; if (!ll || !g) return false;
    const q = toLocalEN(g, ll.lat, ll.lng), en = { x: q.e, y: q.n }, w = enToWorld(g, en.x, en.y);
    addPoint("map", { x: w.x, y: w.y }, phoneRef.current ? snapRef.current?.(en) : null);
    onLog(`📍 Ponto no mapa pela coordenada ${ll.lat.toFixed(7)}, ${ll.lng.toFixed(7)}.`);
    setCoordTxt(""); return true;
  };
  useEffect(() => {
    if (picking !== "map") return;
    const onPaste = (e: ClipboardEvent) => { const t = e.target as HTMLElement | null; if (t?.closest("input, textarea")) return; if (markLatLng(e.clipboardData?.getData("text") ?? "")) e.preventDefault(); };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [picking]); // eslint-disable-line react-hooks/exhaustive-deps
  const coordBox = (
    <form className="gf-coord" onSubmit={(e) => { e.preventDefault(); if (!markLatLng(coordTxt)) onLog("⚠️ Não reconheci a coordenada: use \"latitude, longitude\", por exemplo -22.4795571, -48.5233459."); }}>
      <input type="text" inputMode="decimal" placeholder="Ou cole a coordenada: -22.4795571, -48.5233459" aria-label="Coordenada do ponto no mapa (latitude, longitude)" value={coordTxt}
        onChange={(e) => setCoordTxt(e.target.value)} onPaste={(e) => { const t = e.clipboardData.getData("text"); if (markLatLng(t)) e.preventDefault(); }} />
      <button className="ghost-btn" type="submit" disabled={!parseLatLngText(coordTxt)}>Marcar</button>
    </form>
  );
  const dg = useDraggable("geo-fit", !phone);
  const [pv, setPv] = useState<PhoneView>("plan");
  const centerRef = useRef<(() => XY | null) | null>(null), snapRef = useRef<((en: XY) => string | null) | null>(null);
  useEffect(() => { if (split) setPv(picking === "map" ? "map" : "plan"); }, [split]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const stage = viewer()?.renderer.domElement.closest(".stage"); if (!stage) return;
    const on = split && phone;
    stage.classList.toggle("phone-fit", on);
    for (const k of ["plan", "map", "cut"]) stage.classList.toggle(`pv-${k}`, on && pv === k);
    return () => { stage.classList.remove("phone-fit", "pv-plan", "pv-map", "pv-cut"); };
  }, [split, phone, pv]); // eslint-disable-line react-hooks/exhaustive-deps
  const markHere = async () => {
    const v = viewer(); if (!v) return;
    if (pv === "map") {
      const en = centerRef.current?.(); if (!en) return;
      const w = enToWorld(geoRef.current, en.x, en.y); addPoint("map", { x: w.x, y: w.y }, snapRef.current?.(en));
      return;
    }
    const el = v.renderer.domElement, r = el.getBoundingClientRect();
    const q = await v.sketchPoint({ clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 });
    if (q?.modelId) addPoint("model", { x: q.p[0], y: -q.p[2] }, snapCanvas(v, r.width / 2, r.height / 2));
    else onLog("📍 A mira não está sobre o modelo: arraste a planta até ela ficar sobre o ponto.");
  };
  const undoPoint = () => setPairs((ps) => {
    const last = ps[ps.length - 1]; if (!last) return ps;
    if (last.model && last.map) { const { map: _m, tp: _t, ...rest } = last; setPv("map"); setPicking("map"); return [...ps.slice(0, -1), rest]; }
    setPv("plan"); setPicking("model"); return ps.slice(0, -1);
  });
  const mapStart = useMemo(() => {
    const b = tools()?.planBox();
    if (!b) return { cx: 0, cy: 0, half: Math.min(geo.radius, 150) };
    const c = worldToEN(geo, { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 });
    return { cx: c.x, cy: c.y, half: Math.max(b.maxX - b.minX, b.maxY - b.minY) * 0.75 + 10 };
  }, [split]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { setPick(null); tools()?.setMarks([]); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // While marking, a press on the 3D aims with a magnifier and the release marks: orange on the model, cyan on the
  // satellite. App's own clicks are swallowed meanwhile.
  useEffect(() => {
    if (!picking) { setPick(null); return; }
    setPick(async () => true);
    const v0 = viewer(); if (!v0 || phone) return; // phone: only the fixed crosshair + "Marcar aqui" (no tap or loupe)
    // The 3D window only marks the model; the satellite is marked in the map window.
    return attachPointPicker(v0, async (e) => {
      const v = viewer(); if (!v) return;
      const q = await v.sketchPoint(e);
      const r = v.renderer.domElement.getBoundingClientRect();
      if (q?.modelId) addPoint("model", { x: q.p[0], y: -q.p[2] }, phoneRef.current ? snapCanvas(v, e.clientX - r.left, e.clientY - r.top) : null);
    }, "#f97316");
  }, [picking !== null, phone]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (tab !== "auto" || groups.length) return;
    const map = new Map<string, { key: string; type: string; label: string; count: number; on: boolean }>();
    for (const m of models) {
      if (!m.visible || !m.meta) continue;
      const off = new Set(m.excluded);
      for (const e of m.meta) {
        if (off.has(e.id) || e.geom === false) continue;
        const label = labelOf(e), key = `${e.type}|${label}`;
        const o = map.get(key) ?? { key, type: e.type, label, count: 0, on: isSiteRef(e.type, label) };
        o.count++; map.set(key, o);
      }
    }
    setGroups([...map.values()].sort((a, b) => b.count - a.count));
  }, [tab, groups.length, models]);

  const apply = () => {
    if (!fit) return;
    onChange(geoFromRigid(geo, fit.phi, fit.tx, fit.ty));
    onLog(`🌎 Encaixe por ${pairs.length} pontos aplicado (erro médio ${fmt(fit.rms)} m).${Math.abs(fit.scale - 1) > 0.03 ? ` Atenção: os pontos indicam escala ${fmt(fit.scale, 3)}; confira as unidades do modelo ou os pontos.` : ""}`);
    setPairs([]); setPicking(null);
  };

  const scan = async () => {
    const t = tools(), v = viewer(); if (!t || !v) return;
    const tiles = v.satTiles();
    if (!tiles.length) { onLog("⚠️ As imagens de satélite ainda não carregaram."); return; }
    setBusy(true); setHits(null); setUsed(null);
    const want = new Set(groups.filter((g) => g.on).map((g) => g.key)), sel: Record<string, number[]> = {};
    for (const m of models) if (m.visible && m.meta) { const off = new Set(m.excluded); sel[m.id] = m.meta.filter((e) => !off.has(e.id) && want.has(`${e.type}|${labelOf(e)}`)).map((e) => e.id); }
    const raw = await t.itemPoints(sel);
    if (raw.length < 3) { setBusy(false); onLog("⚠️ Os elementos escolhidos não têm geometria visível."); return; }
    const model = raw.filter((_, i) => i % Math.max(1, Math.ceil(raw.length / 6000)) === 0);
    const img = satGray(tiles);
    if ("error" in img) { setBusy(false); onLog(`⚠️ ${img.error}`); return; }
    const c = model.reduce((s, p) => ({ x: s.x + p.x / model.length, y: s.y + p.y / model.length }), { x: 0, y: 0 });
    const w = new Worker(new URL("./workers/geo-scan.worker.ts", import.meta.url), { type: "module" });
    w.onmessage = (e: MessageEvent<{ ok: boolean; hits?: ScanHit[]; error?: string }>) => {
      w.terminate(); setBusy(false);
      if (!e.data.ok || !e.data.hits) { onLog(`⚠️ Não foi possível estimar: ${e.data.error ?? "erro"}`); return; }
      setHits(e.data.hits);
      if (!e.data.hits.length) onLog("⚠️ Nenhuma posição encontrada. Tente escolher outros elementos de referência ou use o encaixe por pontos.");
    };
    w.onerror = () => { w.terminate(); setBusy(false); onLog("⚠️ A estimativa falhou."); };
    w.postMessage({ gray: img.gray, grid: img.grid, model, centre: worldToEN(geo, c), half: Math.min(geo.radius * 0.6, 200) }, [img.gray.buffer]);
  };

  const zNum = Number(zState?.input.replace(",", ".") ?? "");
  const zOk = !!zState?.input.trim() && Number.isFinite(zNum);
  const status = picking === "model" ? "Marque no modelo…" : picking === "map" ? "Marque no mapa…" : fit ? `erro ${fmt(fit.rms)} m` : "";

  const org = viewer()?.geoTools.h.origin(), gz = groundZOf(geo);
  // The map plane Z as set (the satellite itself sits a hair lower so it never flickers with the floor).
  const lv = !split ? null : gz !== null && org ? org.y + gz : viewer()?.geoTools.h.satY() ?? null;
  const lvLabel = lv !== null && org ? `Terreno locado em Z = ${fmt(lv - org.y)} m${geo.terrain !== undefined ? ` (cota ${fmt(geo.terrain)} m)` : ""}` : "";
  const floorSel = split && (
    <div className="plan-storey" onClick={(e) => e.stopPropagation()}>
      <div className="seg sm" role="radiogroup" aria-label="Vista do modelo">
        <button type="button" role="radio" aria-checked={view3d} className={view3d ? "on" : ""} onClick={() => setView3d(true)}>3D</button>
        <button type="button" role="radio" aria-checked={!view3d} className={!view3d ? "on" : ""} onClick={() => setView3d(false)}>Planta</button>
      </div>
      {storeys.length > 0 && <label>Pavimento
        <select value={floor} onChange={(e) => setFloor(Number(e.target.value))} aria-label="Pavimento exibido">
          <option value={-1}>Todos</option>
          {storeys.map((st, i) => <option key={i} value={i}>{st.name} ({fmt(st.z)} m)</option>)}
        </select>
      </label>}
    </div>
  );
  const secWin = split && <SectionView liftCut={floor >= 0} viewer={viewer} levelY={lv} label={lvLabel} redraw={geo} terrain={geo.terrain ?? null} onPair={(z, cota) => {
    const g = geoRef.current, { mapZ: _m, ...rest } = g;
    onChange({ ...rest, zeroAt: cota - z, terrain: g.terrain ?? cota });
    setZState((zs) => ({ ...(zs ?? { input: "" }), busy: false, terrain: g.terrain ?? cota, input: String(cota - z), applied: cota - z }));
    onLog(`🌎 Encaixe vertical: Z = ${fmt(z)} m do modelo na cota ${fmt(cota)} m do mapa (Z = 0 do modelo na cota ${fmt(cota - z)} m). O modelo não mudou de altura.`);
  }} onLevel={(y) => {
    const o = viewer()?.geoTools.h.origin(); if (!o) return;
    const z = Math.round((y - o.y) * 100) / 100, g = geoRef.current;
    if (g.terrain !== undefined) { const { mapZ: _m, ...rest } = g; onChange({ ...rest, zeroAt: g.terrain - z }); setZState((zs) => (zs ? { ...zs, input: String(g.terrain! - z), applied: g.terrain! - z } : zs)); }
    else onChange({ ...g, mapZ: z });
    onLog(`🌎 Nível do terreno ajustado no corte: Z = ${fmt(z)} m${g.terrain !== undefined ? ` (Z = 0 do modelo na cota ${fmt(g.terrain - z)} m)` : ""}. O modelo não mudou de altura.`);
  }} />;
  const mapWin = split && <MapPickWindow aimOnly={phone} tiles={() => viewer()?.satTiles() ?? []} site={{ lat: geo.lat, lng: geo.lng }} start={mapStart} expect={picking === "map"}
        marks={pairs.flatMap((p, i) => (p.map ? [{ ...worldToEN(geo, p.map), n: i + 1, color: "#22d3ee" }] : []))}
        centerRef={centerRef} snapRef={snapRef}
        onPick={(en) => { const w = enToWorld(geoRef.current, en.x, en.y); addPoint("map", { x: w.x, y: w.y }, phone ? snapRef.current?.(en) : null); }} />;
  if (phone && split) {
    const cur = pairs.findIndex((q) => !q.model || !q.map), current = cur < 0 ? pairs.length : cur, p = pairs[current];
    return (<>
      {mapWin}{secWin}{pv === "plan" && floorSel}
      <PhoneFit view={pv} setView={(k) => { setPv(k); if (k !== "cut") setPicking(k === "map" ? "map" : "model"); }} pairs={pairs} current={current}
        thumb={pv === "map" ? p?.tm ?? null : pv === "plan" ? p?.tp ?? null : null} canApply={!!fit} rms={fit ? fmt(fit.rms) : null}
        onMark={() => void markHere()} onUndoPoint={undoPoint} onApply={apply} onStop={() => setPicking(null)} onClose={onClose} coord={pv === "map" ? coordBox : null} />
    </>);
  }
  if (min) return (<>
    {mapWin}{secWin}{floorSel}
    <button ref={dg.ref} style={dg.style} className="card geo-fit-min" onClick={() => setMin(false)} aria-label="Abrir encaixe no mapa">
      📍 <b>Encaixar no mapa</b>{pairs.length > 0 && <span className="muted"> · {pairs.length} {pairs.length === 1 ? "par" : "pares"}</span>}{status && <span className="muted"> · {status}</span>} ▾
    </button>
  </>);
  return (<>
    {mapWin}{secWin}{floorSel}
    <div ref={dg.ref} style={dg.style} className="card geo-fit" role="dialog" aria-label="Encaixar no mapa" onClick={(e) => e.stopPropagation()}>
      <div className="gf-head" {...dg.handle}>
        <b>Encaixar no mapa</b>
        <button className="icon sm" aria-label="Ajuda" aria-pressed={help} onClick={() => setHelp((h) => !h)}>?</button>
        <button className="icon sm" aria-label="Minimizar" onClick={() => setMin(true)}>–</button>
        <button className="icon sm" aria-label="Fechar" onClick={onClose}>✕</button>
      </div>
      <div className="seg">
        <button className={tab === "pts" ? "on" : ""} onClick={() => setTab("pts")}>⌖ Por pontos</button>
        <button className={tab === "auto" ? "on" : ""} onClick={() => { setTab("auto"); setPicking(null); }}>🪄 Automático</button>
      </div>
      <button className="link small" onClick={() => setTranspOpen((o) => !o)} aria-expanded={transpOpen}>Transparência · modelo {transp}% · satélite {mapTransp}% {transpOpen ? "▴" : "▾"}</button>
      {transpOpen && <><Transp label="Modelo" value={transp} onChange={onTransp} /><Transp label="Satélite" value={mapTransp} onChange={onMapTransp} /></>}
      {tab === "pts" ? (
        <>
          {picking && <p className="gf-hint small">{picking === "model" ? <>① Marque o ponto na <b style={{ color: "#f97316" }}>planta</b> do modelo</> : <>② Marque o mesmo ponto na janela do <b style={{ color: "#0891b2" }}>mapa</b></>}. Segure e arraste para ver a lupa; solte para marcar. No mapa, arraste para mover e use a roda ou dois dedos para aproximar.</p>}
          {picking === "map" && coordBox}
          {help && <p className="muted small">Clique um ponto no modelo (laranja) e depois o mesmo ponto no satélite (azul). Use 2 ou mais pares, bem afastados, em coisas que já existem no local. O 1º ponto no satélite também define a cota Z.</p>}
          {pairs.length > 0 && (
            <ul className="gf-pairs">
              {pairs.map((p, i) => {
                const k = pairs.slice(0, i + 1).filter((q) => q.model && q.map).length - 1;
                const r = p.model && p.map && fit ? fit.residuals[k] : undefined;
                return (
                  <li key={i}><b>{i + 1}</b> <span style={{ color: "#f97316" }}>{p.model ? "✓" : "—"}</span><span style={{ color: "#22d3ee" }}>{p.map ? "✓" : "—"}</span>
                    {r !== undefined && <span className={r > 2 * (fit?.rms ?? 0) && pairs.length > 2 ? "err-text" : ""}> {fmt(r)} m</span>}
                    <button className="icon sm" aria-label={`Apagar par ${i + 1}`} onClick={() => setPairs((ps) => ps.filter((_, j) => j !== i))}>✕</button></li>
                );
              })}
            </ul>
          )}
          {pairs.length > 0 && (
            <details className="gf-coords" open>
              <summary className="small">Coordenadas dos pontos</summary>
              <table className="small">
                <thead><tr><th>#</th><th>Modelo (m)</th><th>Mapa lat / long</th></tr></thead>
                <tbody>{pairs.map((p, i) => { const ll = p.map ? worldToLatLng(geo, p.map.x, p.map.y) : null; return (
                  <tr key={i}><td>{i + 1}</td>
                    <td style={{ color: "#f97316" }}>{p.model ? <>X {fmt(p.model.x, 3)}<br />Y {fmt(p.model.y, 3)}</> : "—"}</td>
                    <td style={{ color: "#0891b2" }}>{ll ? <>{ll.lat.toFixed(7)}<br />{ll.lng.toFixed(7)}</> : "—"}</td></tr>
                ); })}</tbody>
              </table>
            </details>
          )}
          {zState && !zState.hidden && (
            <div className="gf-z">
              <p className="muted small">{zState.busy ? "Consultando altitude…" : <>{zState.terrain !== undefined ? `Terreno: ${fmt(zState.terrain, 1)} m` : "Altitude indisponível"}{siteElev !== null ? ` · IFC Z=0 em ${fmt(siteElev)} m` : ""}{zState.applied !== undefined ? ` · usando ${fmt(zState.applied)} m` : ""}</>}</p>
              {!zState.busy && (
                <div className="row-btns">
                  <label className="small" title="O Z = 0 do modelo corresponde a qual cota do terreno? (m)">Z=0 na cota (m)</label>
                  <input inputMode="decimal" aria-label="Z=0 na cota (m)" value={zState.input} onChange={(e) => setZState({ ...zState, input: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter" && zOk) applyZero(zNum); }} />
                  <button className="primary sm" disabled={!zOk} onClick={() => applyZero(zNum)}>Usar</button>
                  <button className="ghost-btn" aria-label="Não alinhar Z" onClick={() => setZState({ ...zState, hidden: true })}>Pular</button>
                </div>
              )}
            </div>
          )}
          {zState?.hidden && <button className="link small" onClick={() => setZState({ ...zState, hidden: false })}>Ajustar cota Z</button>}
          {fit && <p className="muted small">Erro médio {fmt(fit.rms)} m · norte {fmt(geoFromRigid(geo, fit.phi, fit.tx, fit.ty).north, 1)}°{Math.abs(fit.scale - 1) > 0.03 ? ` · escala indicada ${fmt(fit.scale, 3)}` : ""}</p>}
          <div className="row-btns">
            <button className={picking ? "primary sm" : "ghost-btn"} onClick={() => setPicking(picking ? null : pairs[pairs.length - 1] && !pairs[pairs.length - 1]!.map ? "map" : "model")}>📍 {picking ? "Parar de marcar" : "Marcar"}</button>
            <button className="primary sm" disabled={!fit} onClick={apply}>✓ Aplicar</button>
            <button className="ghost-btn" onClick={() => { onUndo(); setPairs([]); setPicking(null); }}>Desfazer</button>
          </div>
        </>
      ) : (
        <>
          {help && <p className="muted small">A obra ainda não aparece no satélite. Escolha o que já existe no local (ruas, calçadas, meio-fios, terreno, edificações existentes) para comparar com as bordas da imagem.</p>}
          <div className="gf-groups">
            {groups.length === 0 && <p className="muted small">Nenhum elemento visível.</p>}
            {groups.map((g) => (
              <label key={g.key} className="check small"><input type="checkbox" checked={g.on} onChange={(e) => setGroups((gs) => gs.map((x) => (x.key === g.key ? { ...x, on: e.target.checked } : x)))} />
                <span className="gl" title={`${g.type} · ${g.label}`}>{g.label}</span><span className="muted">{g.count}</span></label>
            ))}
          </div>
          <button className="primary sm full" disabled={busy || !groups.some((g) => g.on)} onClick={() => void scan()}>{busy ? "Procurando…" : "🪄 Estimar posição"}</button>
          {hits?.map((h, i) => {
            const g = geoFromRigid(geo, h.phi, h.tx, h.ty);
            return (
              <div key={i} className="row-btns gf-hit">
                <span>Opção {i + 1}: norte {fmt(g.north, 1)}° · {Math.round(h.confidence * 100)}% confiança</span>
                <button className="ghost-btn" onClick={() => { if (used) onChange({ ...used, north: -used.north }); onChange(g); setUsed(g); onLog(`🌎 Posição estimada aplicada (opção ${i + 1}, ${Math.round(h.confidence * 100)}% de confiança). Refine com o encaixe por pontos se precisar.`); }}>Usar</button>
              </div>
            );
          })}
          {hits && hits.length > 0 && <button className="ghost-btn full" onClick={onUndo}>Voltar à posição inicial</button>}
          <p className="muted small">Aproximado: a imagem pode ser antiga. Depois refine por pontos.</p>
        </>
      )}
    </div>
  </>);
}
