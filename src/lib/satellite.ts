// Satellite imagery and terrain height for the site floor. IFC Merger Online uses Google with a key tied to its own
// domain; here the default is Esri World Imagery (no key) and a Google Maps key pasted by the user switches to Google.
const GKEY = "ifm-google-key";
/** Changes whenever the imagery source, key or date changes, so the map reloads. */
let rev = 0; export const satRev = () => rev;
export const googleKey = () => { try { return localStorage.getItem(GKEY) ?? ""; } catch { return ""; } };
export const setGoogleKey = (k: string) => { try { if (k.trim()) localStorage.setItem(GKEY, k.trim()); else localStorage.removeItem(GKEY); } catch { /* private mode */ } session = null; rev++; };
export type Provider = "esri" | "google" | "bing";
/** Cesium ion token (Mapa › Chaves): Bing Maps Aerial comes through it. */
const cesiumToken = () => { try { return localStorage.getItem("ifm-cesium-token") ?? ""; } catch { return ""; } };
export const bumpSat = () => { rev++; bing = null; };
/** Open relief (Mapa › Relevo): the satellite floor follows the ground heights of AWS Terrain Tiles. */
let relief = false;
export const openRelief = () => relief;
export const setOpenRelief = (on: boolean) => { if (on !== relief) { relief = on; rev++; } };
/** The user's choice of imagery (Mapa › Chaves); Google also needs a key. */
const SKEY = "ifm-sat-src";
export const wantedSource = (): Provider => { try { const v = localStorage.getItem(SKEY); return v === "esri" || v === "bing" ? v : "google"; } catch { return "google"; } };
export const setWantedSource = (p: Provider) => { try { localStorage.setItem(SKEY, p); } catch { /* private mode */ } session = null; bing = null; rev++; };
export const provider = (): Provider => { const w = wantedSource(); return w === "google" && googleKey() ? "google" : w === "bing" && cesiumToken() ? "bing" : "esri"; };

/** Which imagery is really in use and why (shown in the Mapa menu and on the map windows). */
export interface SatStatus { using: Provider; why: string; error?: string }
let status: SatStatus = { using: "esri", why: "sem chave do Google" };
const subs = new Set<(s: SatStatus) => void>();
export const satStatus = () => status;
export const onSatStatus = (f: (s: SatStatus) => void) => { subs.add(f); return () => { subs.delete(f); }; };
const setStatus = (s: SatStatus) => { status = s; subs.forEach((f) => f(s)); };

let session: Promise<string> | null = null;
/** One Google Map Tiles session per page (valid ~2 weeks); tiles reuse it. */
function googleSession(): Promise<string> {
  const key = googleKey();
  if (session) return session;
  session = fetch(`https://tile.googleapis.com/v1/createSession?key=${encodeURIComponent(key)}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mapType: "satellite", language: "pt-BR", region: "BR" }),
  }).then(async (r) => {
    if (!r.ok) throw new Error(`Google recusou o satélite (${r.status}): ${(await r.text()).slice(0, 160)}. Confira se a chave tem a Map Tiles API e se aceita este site.`);
    const j = (await r.json()) as { session?: string };
    if (!j.session) throw new Error("Resposta sem sessão do Google.");
    return j.session;
  });
  session.catch(() => { session = null; });
  return session;
}

export interface TileSource { url: (z: number, x: number, y: number) => string; credit: (z: number, b: { north: number; south: number; east: number; west: number }) => Promise<string>; name: string; note?: string }
/** Where the tiles come from: Google with the user's key, otherwise Esri. A key Google refuses falls back to Esri. */
/** Bing Maps Aerial through Cesium ion: ion hands out a Bing key, Bing's metadata gives the tile address (quadkeys). */
let bing: Promise<{ url: string; subs: string[]; base: string; key: string }> | null = null;
function bingSession() {
  if (bing) return bing;
  bing = (async () => {
    const e = await fetch(`https://api.cesium.com/v1/assets/2/endpoint?access_token=${encodeURIComponent(cesiumToken())}`);
    if (!e.ok) throw new Error(`o Cesium ion recusou o token (${e.status})`);
    const j = (await e.json()) as { externalType?: string; options?: { url?: string; key?: string; mapStyle?: string } };
    if (j.externalType !== "BING" || !j.options?.key) throw new Error("a conta do Cesium ion não tem a imagem do Bing");
    const base = (j.options.url ?? "https://dev.virtualearth.net").replace(/\/$/, "");
    const m = await fetch(`${base}/REST/v1/Imagery/Metadata/${j.options.mapStyle ?? "Aerial"}?incl=ImageryProviders&uriScheme=https&key=${encodeURIComponent(j.options.key)}`);
    if (!m.ok) throw new Error(`o Bing respondeu ${m.status}`);
    const r = ((await m.json()) as { resourceSets?: { resources?: { imageUrl?: string; imageUrlSubdomains?: string[] }[] }[] }).resourceSets?.[0]?.resources?.[0];
    if (!r?.imageUrl) throw new Error("o Bing não mandou o endereço das imagens");
    return { url: r.imageUrl, subs: r.imageUrlSubdomains ?? ["t0"], base, key: j.options.key };
  })();
  bing.catch(() => { bing = null; });
  return bing;
}
const quadkey = (z: number, x: number, y: number) => { let q = ""; for (let i = z; i > 0; i--) { const m = 1 << (i - 1); q += String((x & m ? 1 : 0) + (y & m ? 2 : 0)); } return q; };
/** Dates of the Bing picture at a point (Bing tells the period the photos were taken). */
const vintages = new Map<string, Promise<string | null>>();
export const vintKey = (lat: number, lng: number) => `${lat.toFixed(4)},${lng.toFixed(4)}`;
export const bingVintage = (lat: number, lng: number): Promise<string | null> => {
  const k = vintKey(lat, lng); let p = vintages.get(k);
  if (!p) { p = bingVintage0(lat, lng); vintages.set(k, p); p.then((v) => { if (v === null) vintages.delete(k); }, () => vintages.delete(k)); }
  return p;
};
async function bingVintage0(lat: number, lng: number): Promise<string | null> {
  const b = await bingSession().catch(() => null); if (!b) return null;
  const r = await fetch(`${b.base}/REST/v1/Imagery/Metadata/Aerial/${lat},${lng}?zl=18&key=${encodeURIComponent(b.key)}`).catch(() => null);
  const res = r?.ok ? ((await r.json()) as { resourceSets?: { resources?: { vintageStart?: string; vintageEnd?: string }[] }[] }).resourceSets?.[0]?.resources?.[0] : undefined;
  if (!res?.vintageEnd && !res?.vintageStart) return null;
  const f = (d?: string) => (d ? new Date(d).toLocaleDateString("pt-BR", { month: "short", year: "numeric", timeZone: "UTC" }) : "");
  return res.vintageStart && res.vintageEnd && f(res.vintageStart) !== f(res.vintageEnd) ? `${f(res.vintageStart)} a ${f(res.vintageEnd)}` : f(res.vintageEnd ?? res.vintageStart);
}

export async function tileSource(): Promise<TileSource> {
  if (provider() === "bing") {
    try {
      const b = await bingSession();
      setStatus({ using: "bing", why: "via Cesium ion" });
      return { name: "Bing", url: (z, x, y) => b.url.replace("{subdomain}", b.subs[(x + y) % b.subs.length]!).replace("{quadkey}", quadkey(z, x, y)).replace("{culture}", "pt-BR"), credit: async () => "Imagens © Microsoft Bing" };
    } catch (e) {
      setStatus({ using: "esri", why: "o Bing não abriu", error: e instanceof Error ? e.message : String(e) });
      return { ...esri(), note: `⚠️ Não consegui a imagem do Bing (${e instanceof Error ? e.message : e}). Usei a Esri no lugar (veja Mapa › Chaves).` };
    }
  }
  if (provider() === "google") {
    let s: string;
    try { s = await googleSession(); }
    catch (e) { setStatus({ using: "esri", why: "o Google recusou a chave" + (satRelease() ? ` · imagem de ${brDate(satRelease()!.date)}` : ""), error: e instanceof Error ? e.message : String(e) }); return { ...esri(), note: `⚠️ ${e instanceof Error ? e.message : "Google recusou a chave."} Usei as imagens da Esri no lugar (veja Mapa › Chaves).` }; }
    const key = googleKey();
    setStatus({ using: "google", why: "chave do Google aceita" });
    return {
      name: "Google",
      url: (z, x, y) => `https://tile.googleapis.com/v1/2dtiles/${z}/${x}/${y}?session=${encodeURIComponent(s)}&key=${encodeURIComponent(key)}`,
      credit: async (z, b) => {
        const q = new URLSearchParams({ session: s, key, zoom: String(z), north: String(b.north), south: String(b.south), east: String(b.east), west: String(b.west) });
        const r = await fetch(`https://tile.googleapis.com/tile/v1/viewport?${q.toString()}`).catch(() => null);
        const j = r?.ok ? (await r.json()) as { copyright?: string } : {};
        return j.copyright ? `Imagens ${j.copyright}` : "Imagens ©Google";
      },
    };
  }
  const r = satRelease(), when = r ? ` · imagem de ${brDate(r.date)}` : "";
  const w = wantedSource();
  setStatus({ using: "esri", why: (w === "esri" ? "escolhida em Mapa › Chaves" : w === "bing" ? "sem token do Cesium ion para o Bing" : "sem chave do Google") + when });
  return esri();
}
/** Past Esri imagery (World Imagery Wayback): one entry per release, newest first. */
export interface Release { num: number; date: string; url: string }
let rel: Promise<Release[]> | null = null;
export function waybackReleases(): Promise<Release[]> {
  if (rel) return rel;
  rel = fetch("https://s3-us-west-2.amazonaws.com/config.maptiles.arcgis.com/waybackconfig.json").then(async (r) => {
    if (!r.ok) throw new Error(`Wayback respondeu ${r.status}`);
    const j = (await r.json()) as Record<string, { itemTitle?: string; itemURL?: string }>;
    return Object.entries(j).flatMap(([k, v]) => { const d = /(\d{4}-\d{2}-\d{2})/.exec(v.itemTitle ?? "")?.[1]; return d && v.itemURL ? [{ num: Number(k), date: d, url: v.itemURL }] : []; }).sort((a, b) => b.date.localeCompare(a.date));
  });
  rel.catch(() => { rel = null; });
  return rel;
}
const DKEY = "ifm-sat-date";
/** Chosen Esri release (Wayback), or null for the current imagery. */
export const satRelease = (): Release | null => { try { return JSON.parse(localStorage.getItem(DKEY) ?? "null") as Release | null; } catch { return null; } };
export const setSatRelease = (r: Release | null) => { try { if (r) localStorage.setItem(DKEY, JSON.stringify(r)); else localStorage.removeItem(DKEY); } catch { /* private mode */ } rev++; };
export const brDate = (d: string) => d.split("-").reverse().join("/");

function esri(): TileSource {
  const r = satRelease();
  if (r) return {
    name: "Esri",
    url: (z, x, y) => r.url.replace("{level}", String(z)).replace("{row}", String(y)).replace("{col}", String(x)),
    credit: async () => `Imagens © Esri World Imagery Wayback (${brDate(r.date)}), Maxar e colaboradores`,
  };
  return {
    name: "Esri",
    url: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`,
    credit: async () => "Imagens © Esri, Maxar, Earthstar Geographics e colaboradores",
  };
}

/** Terrain elevation (m above sea level). Google Elevation with the user's key, otherwise Open-Meteo (Copernicus DEM, no key). */
export async function terrainElevation(lat: number, lng: number): Promise<number> {
  if (provider() === "google") {
    // A key that Maps refuses may never answer: give it a few seconds, then use Open-Meteo.
    try { return await Promise.race([googleElevation(lat, lng), new Promise<number>((_, no) => setTimeout(() => no(new Error("tempo")), 6000))]); } catch { /* falls back below */ }
  }
  const r = await fetch(`https://api.open-meteo.com/v1/elevation?latitude=${lat.toFixed(6)}&longitude=${lng.toFixed(6)}`);
  if (!r.ok) throw new Error("Sem altitude para este ponto.");
  const e = ((await r.json()) as { elevation?: number[] }).elevation?.[0];
  if (typeof e !== "number" || !Number.isFinite(e)) throw new Error("Sem altitude para este ponto.");
  return e;
}

type ElevSvc = { getElevationForLocations: (r: { locations: { lat: number; lng: number }[] }) => Promise<{ results: { elevation: number }[] }> };
let mapsJs: Promise<ElevSvc> | null = null;
function googleElevation(lat: number, lng: number): Promise<number> {
  const key = googleKey();
  mapsJs ??= new Promise<ElevSvc>((ok, fail) => {
    const w = window as unknown as { google?: { maps?: { importLibrary?: (n: string) => Promise<{ ElevationService: new () => ElevSvc }> } }; __ifcMaps?: () => void };
    const done = () => { const imp = w.google?.maps?.importLibrary; if (!imp) { fail(new Error("Google Maps não carregou.")); return; } imp("elevation").then((l) => ok(new l.ElevationService()), fail); };
    if (w.google?.maps?.importLibrary) { done(); return; }
    w.__ifcMaps = done;
    const sc = document.createElement("script");
    sc.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&loading=async&callback=__ifcMaps&v=weekly`;
    sc.async = true; sc.onerror = () => fail(new Error("Google Maps não carregou."));
    document.head.appendChild(sc);
  });
  mapsJs.catch(() => { mapsJs = null; });
  return mapsJs.then((svc) => svc.getElevationForLocations({ locations: [{ lat, lng }] })).then((r) => {
    const e = r.results[0]?.elevation;
    if (typeof e !== "number" || !Number.isFinite(e)) throw new Error("Sem altitude para este ponto.");
    return e;
  });
}
