// "Vista da rua": the model seen from a Google Street View panorama. The camera goes to the panorama's position (eye
// height above the map), the 360° photo is drawn around it, and the model is drawn inside, with its transparency.
// Look around by dragging; arrows move to the next panorama; small fields correct the position, height and turn,
// because the panorama's GPS is often a few metres off. Leaving puts the camera, map and grid back as they were.
import { useEffect, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import * as THREE from "three";
import { appViewer } from "./lib/app-bus";
import { enToWorld, parseLatLngText, toLocalEN, worldToLatLng, type Geo } from "./lib/geo";
import { findPano, panoImage, panoMeta, type Pano } from "./lib/streetview";
import { heightSampler } from "./lib/open-terrain";
import { openRelief } from "./lib/satellite";

type Opts = { geo: Geo; transp: number; onTransp: (v: number) => void; onLog: (m: string) => void; start?: { lat: number; lng: number } };
let root: Root | null = null, host: HTMLDivElement | null = null;
/** Opens the street view panel (one at a time). */
export function openStreetView(o: Opts) {
  const stage = document.querySelector(".stage"); if (!stage) return;
  if (!host) { host = document.createElement("div"); stage.appendChild(host); root = createRoot(host); }
  root!.render(<StreetView key={Date.now()} {...o} onClose={() => { root?.unmount(); host?.remove(); root = null; host = null; }} />);
}

type V = { camera: THREE.PerspectiveCamera; controls: { target: THREE.Vector3; enablePan: boolean; enableZoom: boolean; rotateSpeed: number; update: () => void };
  scene: THREE.Scene; frameHooks: (() => boolean | void)[]; request: () => void; sketchPoint: (e: { clientX: number; clientY: number }) => Promise<{ p: [number, number, number] } | null>;
  geoTools: { h: { origin: () => THREE.Vector3; satY: () => number | null } }; renderer: THREE.WebGLRenderer; sat?: THREE.Object3D | null; grid?: THREE.Object3D; floor?: THREE.Object3D };
const fmt = (v: number, d = 1) => v.toLocaleString("pt-BR", { maximumFractionDigits: d });
const DIRS = ["N", "NE", "L", "SE", "S", "SO", "O", "NO"];
const dirName = (h: number) => DIRS[Math.round((((h % 360) + 360) % 360) / 45) % 8];

function StreetView({ geo, transp: t0, onTransp, onLog, start, onClose }: Opts & { onClose: () => void }) {
  const [pano, setPano] = useState<Pano | null>(null), [busy, setBusy] = useState<string | null>(null), [err, setErr] = useState<string | null>(null);
  const [eye, setEye] = useState(2.5), [turn, setTurn] = useState(0), [de, setDe] = useState(0), [dn, setDn] = useState(0), [transp, setTransp] = useState(Math.max(t0, 30));
  const [picking, setPicking] = useState(!start), [coord, setCoord] = useState(""), [opac, setOpac] = useState(100);
  const saved = useRef<{ pos: THREE.Vector3; target: THREE.Vector3; fov: number; pan: boolean; zoom: boolean; speed: number; vis: [THREE.Object3D, boolean][] } | null>(null);
  const sphere = useRef<THREE.Mesh | null>(null), dz = useRef(0);
  const v = () => appViewer() as unknown as V | null;

  // Map/scene helpers: IFC x,y of a lat/lng; world position of a panorama.
  const ifcOf = (lat: number, lng: number) => { const q = toLocalEN(geo, lat, lng); return enToWorld(geo, q.e, q.n); };
  const axes = () => { const a = enToWorld(geo, 0, 0), n = enToWorld(geo, 0, 1), e = enToWorld(geo, 1, 0); return { north: new THREE.Vector3(n.x - a.x, 0, -(n.y - a.y)).normalize(), east: new THREE.Vector3(e.x - a.x, 0, -(e.y - a.y)).normalize() }; };

  const load = async (id: string) => {
    setErr(null); setBusy("Lendo o panorama…");
    try {
      const p = await panoMeta(id);
      const img = await panoImage(p, 3, (f) => setBusy(`Baixando a foto 360°… ${Math.round(f * 100)}%`));
      dz.current = 0;
      if (openRelief()) { const hs = await heightSampler([{ lat: p.lat, lng: p.lng }, { lat: geo.lat, lng: geo.lng }]); const a = hs?.(p.lat, p.lng), b = hs?.(geo.lat, geo.lng); if (a != null && b != null) dz.current = a - b; }
      build(p, img); setPano(p);
      const d = Math.hypot(...Object.values(toLocalEN(geo, p.lat, p.lng)) as [number, number]);
      onLog(`🚶 Vista da rua: panorama de ${p.date ?? "data não informada"} a ${fmt(d, 0)} m do ponto do mapa.`);
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(null); }
  };
  const go = async (lat: number, lng: number) => {
    setErr(null); setBusy("Procurando o panorama mais próximo…");
    try { const id = await findPano(lat, lng, 60); if (!id) { setErr("Não há panorama do Street View a até 60 m desse ponto. Escolha um ponto numa rua."); setBusy(null); return; } await load(id); }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)); setBusy(null); }
  };

  // The photo sphere: vertices placed by compass direction, so the panorama's own heading lines up with the map's north.
  const build = (p: Pano, img: HTMLCanvasElement) => {
    const vw = v(); if (!vw) return;
    if (sphere.current) { vw.scene.remove(sphere.current); sphere.current.geometry.dispose(); const m = sphere.current.material as THREE.MeshBasicMaterial; m.map?.dispose(); m.dispose(); }
    const { north, east } = axes(), up = new THREE.Vector3(0, 1, 0), U = 96, W = 48, pos: number[] = [], uv: number[] = [], idx: number[] = [];
    for (let j = 0; j <= W; j++) for (let i = 0; i <= U; i++) {
      const u = i / U, vv = j / W, yaw = ((p.heading - 180 + u * 360) * Math.PI) / 180, pitch = ((90 - vv * 180) * Math.PI) / 180;
      const d = north.clone().multiplyScalar(Math.cos(yaw) * Math.cos(pitch)).add(east.clone().multiplyScalar(Math.sin(yaw) * Math.cos(pitch))).add(up.clone().multiplyScalar(Math.sin(pitch)));
      pos.push(d.x, d.y, d.z); uv.push(u, 1 - vv);
    }
    for (let j = 0; j < W; j++) for (let i = 0; i < U; i++) { const a = j * (U + 1) + i, b = a + 1, c = a + U + 1, d = c + 1; idx.push(a, b, c, b, d, c); }
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
    const tex = new THREE.CanvasTexture(img); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, depthWrite: false, depthTest: false, transparent: true, opacity: opac / 100 }));
    m.renderOrder = -1000; m.frustumCulled = false; m.userData.pano = p;
    vw.scene.add(m); sphere.current = m;
  };

  // Enter: keep the camera, hide map and grid; leave: restore.
  useEffect(() => {
    const vw = v(); if (!vw) return;
    const vis: [THREE.Object3D, boolean][] = [vw.sat, vw.grid, vw.floor].filter((o): o is THREE.Object3D => !!o).map((o) => [o, o.visible]);
    saved.current = { pos: vw.camera.position.clone(), target: vw.controls.target.clone(), fov: vw.camera.fov, pan: vw.controls.enablePan, zoom: vw.controls.enableZoom, speed: vw.controls.rotateSpeed, vis };
    onTransp(transp);
    if (start) void go(start.lat, start.lng);
    return () => {
      const s = saved.current, w = v(); if (!s || !w) return;
      if (sphere.current) { w.scene.remove(sphere.current); sphere.current.geometry.dispose(); (sphere.current.material as THREE.Material).dispose(); sphere.current = null; }
      s.vis.forEach(([o, b]) => { o.visible = b; });
      w.camera.fov = s.fov; w.camera.updateProjectionMatrix(); w.camera.position.copy(s.pos); w.controls.target.copy(s.target);
      w.controls.enablePan = s.pan; w.controls.enableZoom = s.zoom; w.controls.rotateSpeed = s.speed; w.controls.update(); w.request();
      onTransp(t0);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Place the camera whenever the panorama or a correction changes; keep the sphere around the camera every frame.
  useEffect(() => {
    const vw = v(); if (!vw || !pano || !sphere.current) return;
    for (const [o] of saved.current?.vis ?? []) o.visible = false;
    const o = vw.geoTools.h.origin(), y0 = vw.geoTools.h.satY() ?? o.y, xy = ifcOf(pano.lat, pano.lng), { north, east } = axes();
    const p = new THREE.Vector3(o.x + xy.x, y0 + dz.current + eye, o.z - xy.y).add(east.clone().multiplyScalar(de)).add(north.clone().multiplyScalar(dn));
    sphere.current.rotation.set(0, (-turn * Math.PI) / 180, 0);
    const look = vw.camera.position.clone().sub(vw.controls.target); const keepDir = pano && vw.camera.position.distanceTo(p) < 50 && look.length() < 1;
    const dir = keepDir ? look.clone().negate().normalize() : north.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), (-pano.heading * Math.PI) / 180);
    vw.camera.position.copy(p); vw.controls.target.copy(p.clone().add(dir.multiplyScalar(0.05)));
    vw.camera.fov = 75; vw.camera.updateProjectionMatrix();
    vw.controls.enablePan = false; vw.controls.enableZoom = false; vw.controls.rotateSpeed = -0.35; vw.controls.update(); vw.request();
  }, [pano, eye, turn, de, dn]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const vw = v(); if (!vw) return;
    const hook = () => { const s = sphere.current; if (!s) return false; const r = Math.max(5, vw.camera.far * 0.45); s.position.copy(vw.camera.position); s.scale.setScalar(r); return false; };
    vw.frameHooks.push(hook);
    return () => { const i = vw.frameHooks.indexOf(hook); if (i >= 0) vw.frameHooks.splice(i, 1); };
  }, []);
  useEffect(() => { const m = sphere.current?.material as THREE.MeshBasicMaterial | undefined; if (m) { m.opacity = opac / 100; v()?.request(); } }, [opac, pano]);

  // "Escolher na vista": the next click on the 3D picks the ground point.
  useEffect(() => {
    if (!picking) return;
    const vw = v(); if (!vw) return;
    const el = vw.renderer.domElement; let down: { x: number; y: number } | null = null;
    const pd = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY }; };
    const pu = async (e: PointerEvent) => {
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) return;
      const hit = await vw.sketchPoint(e); if (!hit) return;
      setPicking(false); const ll = worldToLatLng(geo, hit.p[0], -hit.p[2]); void go(ll.lat, ll.lng);
    };
    el.addEventListener("pointerdown", pd); el.addEventListener("pointerup", pu);
    return () => { el.removeEventListener("pointerdown", pd); el.removeEventListener("pointerup", pu); };
  }, [picking]); // eslint-disable-line react-hooks/exhaustive-deps

  const num = (label: string, val: number, set: (n: number) => void, step: number, unit: string, title: string) => (
    <label className="sv-f" title={title}><span>{label}</span>
      <button className="ghost-btn" onClick={() => set(+(val - step).toFixed(2))}>−</button>
      <input inputMode="decimal" value={String(val).replace(".", ",")} onChange={(e) => { const n = Number(e.target.value.replace(",", ".")); if (Number.isFinite(n)) set(n); }} />
      <button className="ghost-btn" onClick={() => set(+(val + step).toFixed(2))}>+</button><small>{unit}</small>
    </label>
  );
  return (
    <div className="card street-panel" role="dialog" aria-label="Vista da rua" onClick={(e) => e.stopPropagation()}>
      <div className="sel-head"><b>🚶 Vista da rua</b><button className="icon sm" aria-label="Sair da vista da rua" title="Sair (a câmera volta para onde estava)" onClick={onClose}>✕</button></div>
      {picking ? <p className="small"><b>Clique no 3D</b> num ponto da rua (no mapa) de onde quer olhar o modelo.</p>
        : <button className="ghost-btn" onClick={() => setPicking(true)}>📍 Escolher outro ponto na vista</button>}
      <form className="gf-coord" onSubmit={(e) => { e.preventDefault(); const ll = parseLatLngText(coord); if (ll) { setPicking(false); void go(ll.lat, ll.lng); setCoord(""); } }}>
        <input placeholder="Ou cole: latitude, longitude" value={coord} onChange={(e) => setCoord(e.target.value)} aria-label="Coordenada do ponto" />
        <button className="ghost-btn" type="submit" disabled={!parseLatLngText(coord)}>Ir</button>
      </form>
      {busy && <p className="small muted" role="status">{busy}</p>}
      {err && <p className="small warn">{err}{/403|chave|key/i.test(err) ? " Confira a chave do Google em Mapa › Chaves (precisa da Map Tiles API ativa)." : ""}</p>}
      {pano && <>
        <p className="small"><b>Panorama de {pano.date ?? "data não informada"}</b>{pano.copyright ? <span className="muted"> · {pano.copyright}</span> : null}</p>
        {pano.links.length > 0 && <div className="sv-links">{pano.links.map((l) => <button key={l.id} className="ghost-btn" disabled={!!busy} title={l.text ?? ""} onClick={() => void load(l.id)}>➜ {dirName(l.heading)}</button>)}</div>}
        <p className="small muted">Arraste para olhar em volta. Se o modelo não casar com a foto, corrija abaixo (o GPS do panorama costuma errar alguns metros).</p>
        <div className="sv-grid">
          {num("Altura do olho", eye, setEye, 0.25, "m", "Altura da câmera sobre o mapa")}
          {num("Girar a foto", turn, setTurn, 1, "°", "Gira a foto 360° em torno da câmera")}
          {num("Mover ao leste", de, setDe, 0.5, "m", "Desloca a câmera para leste (negativo: oeste)")}
          {num("Mover ao norte", dn, setDn, 0.5, "m", "Desloca a câmera para norte (negativo: sul)")}
        </div>
        <label className="sv-r"><span className="small">Transparência do modelo</span><input type="range" min={0} max={90} value={transp} onChange={(e) => { const n = Number(e.target.value); setTransp(n); onTransp(n); }} /><span className="small">{transp}%</span></label>
        <label className="sv-r"><span className="small">Foto</span><input type="range" min={0} max={100} value={opac} onChange={(e) => setOpac(Number(e.target.value))} /><span className="small">{opac}%</span></label>
      </>}
      <p className="small muted">Imagens do Google Street View. O mapa e o grid ficam ocultos enquanto esta janela estiver aberta.</p>
    </div>
  );
}
