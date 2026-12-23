// Site location state, translated from IFC Merger Online's MergerApp: the satellite stays north-up, a north angle
// becomes a rotation of every model about the site point, and the map follows the models as they move.
import { bumpSat, setOpenRelief } from "./lib/satellite";
import { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import type { Viewer } from "./viewer";
import type { Model } from "./model";
import type { Placement, GeoRef } from "./lib/ifc-merge";
import { groundZOf, readSiteElevation, recenterGeo, worldToLatLng, type Geo, type MapQuality } from "./lib/geo";
import { rotatePlacement } from "./lib/geo-bake";
import { Geo3D } from "./lib/geo3d";

/** open: relief from open data (no token); imagery: picture on the relief. */
export interface View3D { terrain: boolean; buildings: boolean; photo: boolean; transp: number; /** height adjustment of the view that is on */ dz: number; /** and of the other one (relief, or the photorealistic city) */ dzOther?: number; open?: boolean; imagery?: "esri" | "bing" }
const V3D: View3D = { terrain: false, buildings: false, photo: false, transp: 0, dz: 0 };

const ls = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const save = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };
const clamp = (v: number) => Math.min(90, Math.max(0, v));

export function useGeo(a: { viewer: MutableRefObject<Viewer | null>; models: Model[]; modelsRef: MutableRefObject<Model[]>; setPlacement: (m: Model, p: Placement) => void; say: (t: string, k?: "ok" | "warn" | "err") => void }) {
  const { viewer, models, say } = a;
  const [geo, setGeo] = useState<Geo | null>(null);
  const [menu, setMenu] = useState(false);
  const [fit, setFit] = useState(false);
  const [writeProps, setWriteProps] = useState(true);
  const [credit, setCredit] = useState<string | null>(null);
  const [keyRev, setKeyRev] = useState(0);
  const [transp, setTranspS] = useState(() => { const v = ls("ifm-geo-opacity"); return v !== null && Number.isFinite(+v) ? clamp(+v) : 60; });
  const [mapTransp, setMapTranspS] = useState(() => { const v = Number(ls("ifm-map-transp")); return Number.isFinite(v) ? clamp(v) : 0; });
  const [quality, setQualityS] = useState<MapQuality>(() => { const v = ls("ifm-map-quality"); return v === "low" || v === "high" ? v : "medium"; });
  const [margin, setMarginS] = useState(() => { const v = Number(ls("ifm-map-margin")); return [10, 30, 80, 200].includes(v) ? v : 30; });
  const setTransp = (v: number) => { setTranspS(v); save("ifm-geo-opacity", String(v)); };
  const setMapTransp = (v: number) => { setMapTranspS(v); save("ifm-map-transp", String(v)); };
  const setQuality = (v: MapQuality) => { setQualityS(v); save("ifm-map-quality", v); };
  const setMargin = (v: number) => { setMarginS(v); save("ifm-map-margin", String(v)); };
  // Relief and neighbouring buildings in 3D (Cesium ion); the token stays in this browser only.
  const [token, setTokenS] = useState(() => ls("ifm-cesium-token") ?? "");
  const setToken = (t: string) => { bumpSat(); setKeyRev((k) => k + 1); setTokenS(t.trim()); if (t.trim()) save("ifm-cesium-token", t.trim()); else try { localStorage.removeItem("ifm-cesium-token"); } catch { /* private mode */ } };
  const [v3d, setV3dS] = useState<View3D>(() => { try { return { ...V3D, ...(JSON.parse(ls("ifm-3d") ?? "{}") as Partial<View3D>) }; } catch { return V3D; } });
  const setV3d = (p: Partial<View3D>) => setV3dS((c) => { const n = { ...c, ...p }; if (n.photo !== c.photo) { n.dz = c.dzOther ?? c.dz; n.dzOther = c.dz; } save("ifm-3d", JSON.stringify(n)); return n; });
  const [credit3d, setCredit3d] = useState<string | null>(null);
  const [height3d, setHeight3d] = useState<number | null>(null);
  const g3 = useRef<Geo3D | null>(null);
  // Elevation of model Z = 0: given by the user (zeroAt), or the terrain elevation of the first map point less the map's Z.
  const cotaOf = (g: Geo) => { const gz = groundZOf(g); return g.zeroAt !== undefined ? { cotaZ0: g.zeroAt } : g.terrain !== undefined && gz !== null ? { cotaZ0: g.terrain - gz } : {}; };
  useEffect(() => {
    const v = viewer.current; if (!v) return;
    if (!g3.current) { g3.current = new Geo3D(v); g3.current.onCredit = setCredit3d; g3.current.onNote = say; g3.current.onHeight = setHeight3d; }
    g3.current.set(geo && token && !v3d.open ? { token, lat: geo.lat, lng: geo.lng, x: geo.x, y: geo.y, terrain: v3d.terrain, buildings: false, photo: v3d.photo, imagery: v3d.imagery ?? "esri", opacity: 1 - v3d.transp / 100, groundOpacity: 1 - mapTransp / 100, dz: v3d.dz, plane: groundZOf(geo), ...cotaOf(geo) } : null);
  }, [geo, token, v3d, mapTransp]); // eslint-disable-line react-hooks/exhaustive-deps
  // Height check: when the map (satellite and 3D terrain) has its own Z, the models' ground may not sit on it.
  // The user is told and chooses whether the models move (DZ of every model), as asked.
  const [ground, setGround] = useState<number | null>(null);
  useEffect(() => {
    const t = window.setInterval(() => { const z = viewer.current?.groundInfo()?.z ?? null; setGround((g) => (g === z ? g : z)); }, 1000);
    return () => window.clearInterval(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [hDismissed, setHDismissed] = useState("");
  const [hMoved, setHMoved] = useState<{ dz: number; before: Record<string, Placement> } | null>(null);
  const mapZ = geo ? groundZOf(geo) : null;
  const on3d = !!v3d.open || (!!token && (v3d.terrain || v3d.photo));
  const delta = geo && (geo.show || on3d) && mapZ !== null && ground !== null ? Math.round((mapZ - ground) * 100) / 100 : null;
  const height = delta !== null && Math.abs(delta) >= 0.15 && hDismissed !== delta.toFixed(2) ? delta : null;
  const moveToTerrain = () => {
    if (height === null) return;
    const before = Object.fromEntries(a.modelsRef.current.map((m) => [m.id, m.placement]));
    for (const m of a.modelsRef.current) a.setPlacement(m, { ...m.placement, dz: Math.round(((m.placement.dz ?? 0) + height) * 1000) / 1000 });
    setHMoved({ dz: height, before });
    say(`⛰️ Modelos ${height > 0 ? "erguidos" : "baixados"} ${Math.abs(height).toLocaleString("pt-BR")} m (DZ de todos os modelos) para o chão assentar no terreno do mapa. Isso vale também para o IFC gerado; desfaça no aviso ou corrija o DZ em Ajustes do modelo.`);
  };
  const undoMove = () => { const u = hMoved; if (!u) return; for (const m of a.modelsRef.current) { const p = u.before[m.id]; if (p) a.setPlacement(m, p); } setHMoved(null); say("⛰️ Altura dos modelos desfeita."); };
  // Out of video memory (phones with big models and 3D tiles): the canvas goes blank. Say so, and switch the 3D off
  // so a reload does not run into the same wall.
  const lostOn = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const el = viewer.current?.renderer.domElement; if (!el || lostOn.current === el) return;
    lostOn.current = el;
    const lost = (e: Event) => {
      e.preventDefault();
      setV3d({ terrain: false, buildings: false, photo: false });
      say("⚠️ O aparelho ficou sem memória de vídeo e o 3D parou de ser desenhado. Desliguei o relevo e os prédios do Cesium; recarregue a página. Em celulares, use o 3D da vizinhança com modelos menores ou em carregamento leve.", "err");
    };
    el.addEventListener("webglcontextlost", lost);
  }, [geo, models.length]); // the viewer exists once models or a map are there
  const undo = useRef<{ geo: Geo | null; pl: Record<string, Placement> } | null>(null);

  /** The map stays north-up: a north angle turns every model about the site point instead. */
  const setGeoTurn = (g: Geo | null) => {
    if (g && Math.abs(g.north) > 1e-9) {
      const d = -g.north, G = { x: g.x, y: g.y };
      for (const m of a.modelsRef.current) a.setPlacement(m, rotatePlacement(m.placement, d, G));
      setGeo({ ...g, north: 0 });
      return;
    }
    setGeo(g);
  };
  const marginRef = useRef(margin); marginRef.current = margin;
  /** Re-anchors the satellite on the visible models (nothing moves). */
  const recenter = (quiet = false) => {
    window.setTimeout(() => {
      const box = viewer.current?.geoTools.planBox();
      setGeo((cur) => {
        if (!cur || !box) return cur;
        const r = recenterGeo(cur, box, marginRef.current);
        if (!quiet) say(`🗺️ Mapa centralizado no modelo · área ${Math.round(2 * (r.geo.rx ?? r.geo.radius))} × ${Math.round(2 * (r.geo.ry ?? r.geo.radius))} m${r.clipped ? " (limite de 2 km: parte do modelo fica fora)" : ""}.`);
        return r.geo;
      });
    }, 300);
  };
  // Keep the satellite centred on the models whenever they load, move, show/hide or the map is switched on.
  const mapKey = geo?.show ? models.filter((m) => m.visible && m.frag).map((m) => [m.id, m.placement.dx, m.placement.dy, m.placement.dz, m.placement.angle, m.placement.cx, m.placement.cy].join(":")).join("|") + `|${margin}` : "";
  useEffect(() => {
    if (!mapKey) return;
    const t = window.setTimeout(() => recenter(true), 600);
    return () => window.clearTimeout(t);
  }, [mapKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // Satellite in the view.
  useEffect(() => {
    const v = viewer.current; if (!v) return;
    v.onSatCredit = setCredit;
    v.onSatNote = say;
    setOpenRelief(!!v3d.open);
    v.setSatellite(geo, quality, 1 - mapTransp / 100);
  }, [geo, quality, mapTransp, keyRev, v3d.open]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Models dim while the map menu or the fit panel is open, so the satellite shows through. */
  const dim = !!geo?.show && (menu || fit) ? 1 - transp / 100 : 1;

  const ids = models.map((m) => m.id).join(",");
  const [siteElev, setSiteElev] = useState<number | null>(null);
  useEffect(() => {
    let dead = false;
    void (async () => { for (const m of a.modelsRef.current) { const e = readSiteElevation(new Uint8Array(await m.ifc.arrayBuffer())); if (e !== null) { if (!dead) setSiteElev(e); return; } } if (!dead) setSiteElev(null); })();
    return () => { dead = true; };
  }, [ids]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Georeference and per-element lat/long for the merge, as in the original. */
  /** Place for the Tour virtual: the point on the map and, when the photorealistic city was fitted here, the very same height. */
  const tourSite = () => {
    if (!geo) return undefined;
    const v = viewer.current, f = g3.current?.photoFit(geo) ?? null, y = v?.geoTools.h.planeY() ?? null, z = y !== null ? y - v!.geoTools.h.origin().y : null, own = v3d.photo ? v3d.dz : v3d.dzOther ?? v3d.dz;
    // The merger keeps north counter-clockwise from +Y; the visit wants it clockwise.
    return { lat: geo.lat, lon: geo.lng, north: -geo.north, x: geo.x, y: geo.y, ...(f !== null && z !== null ? { zero: Math.round((z + f + own) * 1000) / 1000 } : {}) };
  };
  const mergeGeo = async (modelIds: string[]): Promise<{ geo?: GeoRef; pts: Record<string, [number, number, number, number][]> }> => {
    if (!geo) return { pts: {} };
    const ref = worldToLatLng(geo, geo.x, geo.y), pts: Record<string, [number, number, number, number][]> = {};
    if (writeProps) for (const id of modelIds) pts[id] = (await viewer.current?.geoTools.elementPoints(id) ?? []).map(([e, x, y, z]) => { const l = worldToLatLng(geo, x, y); return [e, l.lat, l.lng, z]; });
    return { geo: { lat: ref.lat, lng: ref.lng, x: geo.x, y: geo.y, ...(geo.zeroAt !== undefined ? { zeroAt: geo.zeroAt } : {}) }, pts };
  };
  // Each start (even with the panel already open) goes straight to marking points.
  const [fitRun, setFitRun] = useState(0);
  const startFit = () => { undo.current = { geo, pl: Object.fromEntries(a.modelsRef.current.map((m) => [m.id, m.placement])) }; setFit(true); setFitRun((n) => n + 1); };
  const undoFit = () => {
    const u = undo.current; if (!u) return;
    for (const m of a.modelsRef.current) { const p = u.pl[m.id]; if (p) a.setPlacement(m, p); }
    setGeo(u.geo);
  };
  const latLng = useMemo(() => (geo ? (x: number, y: number) => worldToLatLng(geo, x, y) : null), [geo]);
  return { geo, setGeo, setGeoTurn, menu, setMenu, fit, setFit, startFit, fitRun, undoFit, writeProps, setWriteProps, transp, setTransp, mapTransp, setMapTransp, quality, setQuality, margin, setMargin, recenter, height, keepHeight: () => { if (height !== null) { setHDismissed(height.toFixed(2)); say(`⛰️ Altura mantida: o terreno do mapa fica ${Math.abs(height).toLocaleString("pt-BR")} m ${height > 0 ? "acima" : "abaixo"} do chão do modelo.`); } }, moveToTerrain, hMoved, undoMove, closeMoved: () => setHMoved(null),
    credit: [credit3d, geo?.show ? credit : null].filter(Boolean).join(" · ") || null, dim, token, setToken, v3d, setV3d, refit3d: () => { setV3d({ dz: 0 }); g3.current?.refit(); }, tourSite, height3d, siteElev, mergeGeo, latLng, keyChanged: () => setKeyRev((k) => k + 1) };
}
