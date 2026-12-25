// "Localização da obra", translated from IFC Merger Online's GeoMenu: satellite on the floor around a model point.
// Differences: imagery is Esri by default (Google with a key the user pastes, since the original key is tied to its domain).
import { useEffect, useState } from "react";
import { groundZOf, mapsLink, parseLatLngText, readSiteLatLng, validLatLng, type Geo, type MapQuality } from "./lib/geo";
import { googleKey, setGoogleKey } from "./lib/satellite";
import type { View3D } from "./useGeo";
import AddressSearch from "./AddressSearch";
import { openStreetView } from "./StreetView";
import SatSource, { SatBadge } from "./SatSource";

export const MAP_MARGINS = [[10, "Justa"], [30, "Pequena"], [80, "Média"], [200, "Ampla"]] as const;
export interface GeoModel { id: string; name: string; bytes: () => Promise<Uint8Array>; origin: { x: number; y: number } }

const Num = ({ label, value, onChange, step = 1 }: { label: string; value: number; onChange: (v: number) => void; step?: number }) => (
  <label className="f">{label}<input type="number" step={step} value={Number.isFinite(value) ? value : 0} onChange={(e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v)) onChange(v); }} /></label>
);
export const Transp = ({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) => (
  <div className="opacity" title="Duplo clique volta para 0%" onDoubleClick={() => onChange(0)}>
    <span className="muted small">{label}</span>
    <input type="range" min={0} max={90} step={1} aria-label={label} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    <span className="pct">{value}%</span>
  </div>
);

export interface GeoMenuProps {
  value: Geo | null; onChange: (g: Geo | null) => void; models: GeoModel[]; selPoint: { x: number; y: number } | null; onLog: (m: string) => void;
  mapTransp: number; onMapTransp: (v: number) => void; margin: number; onMargin: (m: number) => void; quality: MapQuality; onQuality: (q: MapQuality) => void;
  transp: number; onTransp: (v: number) => void; onRecenter: () => void; onFit: () => void; writeProps: boolean; onWriteProps: (v: boolean) => void;
  onClose: () => void; onKey: () => void;
  cesium: { token: string; setToken: (t: string) => void; v3d: View3D; setV3d: (p: Partial<View3D>) => void; height3d: number | null; refit: () => void };
}

export default function GeoMenu(p: GeoMenuProps) {
  const { value, onChange, onLog } = p;
  const [draft, setDraft] = useState<Geo>(value ?? { lat: 0, lng: 0, x: 0, y: 0, north: 0, radius: 300, show: true });
  const [text, setText] = useState("");
  const [turn, setTurn] = useState("");
  const [key, setKey] = useState(googleKey());
  const c3 = p.cesium, v3 = c3.v3d;
  const [tok, setTok] = useState(c3.token);
  const currentZ = value ? groundZOf(value) : null;
  // The extruded neighbour blocks (OpenStreetMap) are no longer offered: switch them off if an older setting has them.
  useEffect(() => { if (v3.buildings) c3.setV3d({ buildings: false }); }, [v3.buildings]); // eslint-disable-line react-hooks/exhaustive-deps
  const [mapZText, setMapZText] = useState(String(currentZ ?? 0));
  useEffect(() => { setMapZText(String(currentZ ?? 0)); }, [currentZ]);
  useEffect(() => { if (value) setDraft(value); }, [value]);
  const applyMapZ = () => {
    const z = Number(mapZText.replace(",", "."));
    if (value && mapZText.trim() && Number.isFinite(z)) onChange({ ...value, mapZ: z });
    else setMapZText(String(currentZ ?? 0));
  };
  /** Rotates the models CCW by d degrees about the site point; the map never turns. */
  const rotate = (d: number) => { if (value && d) onChange({ ...value, north: -d }); };
  const set = (q: Partial<Geo>) => { const g = { ...draft, ...q }; setDraft(g); if (value && validLatLng(g.lat, g.lng)) onChange(g); };
  const ok = validLatLng(draft.lat, draft.lng) && !(draft.lat === 0 && draft.lng === 0);
  const fromIfc = async () => {
    for (const m of p.models) {
      const r = readSiteLatLng(await m.bytes());
      if (r) { const g = { ...draft, ...r, x: m.origin.x, y: m.origin.y }; setDraft(g); if (value) onChange(g); onLog(`🌎 Localização lida do terreno de ${m.name}: ${r.lat.toFixed(6)}, ${r.lng.toFixed(6)}. O norte não vem no terreno; confira o ângulo.`); return; }
    }
    onLog("⚠️ Nenhum modelo traz latitude e longitude no terreno (IfcSite). Cole um link do Google Maps ou digite as coordenadas.");
  };
  const fromText = (t: string) => { setText(t); const r = parseLatLngText(t); if (r) set(r); };
  type Tab = "local" | "fit" | "view" | "3d" | "street" | "opt";
  const [tab, setTab0] = useState<Tab>(() => (localStorage.getItem("ifm-geo-tab") as Tab | null) ?? "local");
  const setTab = (t: Tab) => { setTab0(t); try { localStorage.setItem("ifm-geo-tab", t); } catch { /* private */ } };
  const cur: Tab = value ? tab : tab === "opt" ? "opt" : "local";
  const TABS: [Tab, string, boolean][] = [["local", "📍 Local", true], ["fit", "🧭 Encaixe", !!value], ["view", "👁 Exibição", !!value], ["3d", "⛰️ Relevo", !!value], ["street", "🚶 Rua", !!value], ["opt", "⚙️ Chaves", true]];
  return (
    <div className="card pop geo-menu" role="dialog" aria-label="Mapa e localização da obra">
      <div className="pm-head"><b>Mapa</b>
        {value ? <label className="gm-switch"><input type="checkbox" checked={value.show} onChange={(e) => onChange({ ...value, show: e.target.checked })} /> Satélite {value.show ? "ligado" : "desligado"}</label>
          : <span className="muted small">sem localização</span>}
        <button className="icon sm" aria-label="Fechar" onClick={p.onClose}>✕</button>
      </div>
      <div className="seg pm-tabs gm-tabs" role="tablist">
        {TABS.map(([k, l, on]) => <button key={k} role="tab" aria-selected={cur === k} className={cur === k ? "on" : ""} disabled={!on} title={on ? undefined : "Defina a localização primeiro"} onClick={() => setTab(k)}>{l}</button>)}
      </div>

      {cur === "local" && <>
        <section className="pm-sec">
          <h4>1 · Onde fica a obra</h4>
          <AddressSearch near={ok ? { lat: draft.lat, lng: draft.lng } : undefined} onPick={(r) => { set({ lat: +r.lat.toFixed(7), lng: +r.lng.toFixed(7) }); setText(""); onLog(`🌎 Endereço: ${r.address} → ${r.lat.toFixed(6)}, ${r.lng.toFixed(6)}.`); }} />
          <label className="f">Ou cole um link do Google Maps ou "lat, lng"
            <input type="text" placeholder="https://www.google.com/maps/@-23.55,-46.63,17z" value={text} onChange={(e) => fromText(e.target.value)} />
          </label>
          {text && !parseLatLngText(text) && <p className="err-text small">Não encontrei coordenadas nesse texto. Abra o local no Google Maps e copie o endereço da barra do navegador.</p>}
          <div className="grid2" onPaste={(e) => { const ll = parseLatLngText(e.clipboardData.getData("text")); if (ll) { e.preventDefault(); set({ lat: ll.lat, lng: ll.lng }); } }} title="Pode colar aqui &quot;latitude, longitude&quot;">
            <Num label="Latitude (°)" value={draft.lat} onChange={(lat) => set({ lat })} step={0.0001} />
            <Num label="Longitude (°)" value={draft.lng} onChange={(lng) => set({ lng })} step={0.0001} />
          </div>
          <button className="ghost-btn full" disabled={!p.models.length} onClick={() => void fromIfc()}>📄 Ler do IFC (terreno)</button>
          <label className="check"><input type="checkbox" checked={p.writeProps} onChange={(e) => p.onWriteProps(e.target.checked)} /> Gravar latitude e longitude no IFC gerado</label>
        </section>
        <section className="pm-sec">
          <h4>2 · Ponto do modelo nessa coordenada (m)</h4>
          <div className="grid2">
            <Num label="X" value={draft.x} onChange={(x) => set({ x })} step={0.5} />
            <Num label="Y" value={draft.y} onChange={(y) => set({ y })} step={0.5} />
          </div>
          <button className="ghost-btn full" disabled={!p.selPoint} onClick={() => p.selPoint && set({ x: +p.selPoint.x.toFixed(3), y: +p.selPoint.y.toFixed(3) })}>⌖ Usar o elemento selecionado</button>
        </section>
        {value ? (
          <div className="row-btns gm-foot">
            <a className="ghost-btn" href={mapsLink(value.lat, value.lng)} target="_blank" rel="noreferrer">↗ Google Maps</a>
            <button className="ghost-btn" onClick={() => { onChange(null); onLog("🌎 Localização da obra removida."); }}>🗑 Remover localização</button>
          </div>
        ) : (
          <button className="primary full" disabled={!ok} onClick={() => { onChange({ ...draft, show: true }); setTab("fit"); onLog(`🌎 Satélite ligado em ${draft.lat.toFixed(6)}, ${draft.lng.toFixed(6)}.`); }}>🛰️ Mostrar satélite</button>
        )}
        {value && <SatBadge onGo={() => setTab("3d")} />}
        <p className="muted small">Vai junto no projeto salvo. As imagens de satélite podem ter alguns anos.</p>
      </>}

      {cur === "fit" && value && <>
        <section className="pm-sec">
          <h4>Encaixar o modelo no mapa</h4>
          <button className="primary full" disabled={!value.show} onClick={() => { p.onClose(); p.onFit(); }}>🪄 Encaixar no mapa (pontos ou automático)</button>
          <button className="ghost-btn full" disabled={!value.show} onClick={p.onRecenter}>⌖ Centralizar o mapa no modelo</button>
        </section>
        <section className="pm-sec">
          <h4>Altura do mapa</h4>
          <label className="f">Cota Z do mapa (m), em relação ao Z do modelo
            <span className="row-btns">
              <input type="number" step={0.1} aria-label="Cota Z do mapa (m)" value={mapZText} onChange={(e) => setMapZText(e.target.value)} onBlur={applyMapZ} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
              <button className="ghost-btn" onClick={() => { const { mapZ: _m, ...g } = value; onChange(g); setMapZText(String(groundZOf(g) ?? 0)); }}>Automático</button>
            </span>
          </label>
          <p className="muted small">Negativo = abaixo. Move só o mapa.</p>
        </section>
        <section className="pm-sec">
          <h4>Girar o modelo</h4>
          <p className="muted small" title="O mapa fica fixo, com o norte para cima, e o giro vai para o IFC.">Graus anti-horários, em torno do ponto do modelo (aba Local).</p>
          <div className="grid6">{[-5, -1, -0.1, 0.1, 1, 5].map((d) => <button key={d} className="ghost-btn" onClick={() => rotate(d)}>{d > 0 ? "+" : ""}{String(d).replace(".", ",")}°</button>)}</div>
          <div className="row-btns">
            <input type="number" step={0.1} aria-label="Girar modelo (graus)" placeholder="Ângulo, ex.: 12,5" value={turn} onChange={(e) => setTurn(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { rotate(parseFloat(turn) || 0); setTurn(""); } }} />
            <button className="ghost-btn" disabled={!parseFloat(turn)} onClick={() => { rotate(parseFloat(turn) || 0); setTurn(""); }}>Girar</button>
          </div>
        </section>
      </>}

      {cur === "view" && value && <>
        <section className="pm-sec">
          <h4>Transparência</h4>
          <Transp label="Modelo" value={p.transp} onChange={p.onTransp} />
          <Transp label="Satélite" value={p.mapTransp} onChange={p.onMapTransp} />
        </section>
      </>}

      {cur === "3d" && value && <>
        <section className="pm-sec">
          <h4>Tipo de mapa</h4>
          {([["flat", "Mapa plano", "Só a imagem de satélite no chão."], ["open", "Mapa com relevo (aberto, sem token)", "O mapa plano (Google, Esri ou Bing, abaixo) dobrado sobre o terreno de dados abertos (AWS Terrain Tiles, ~30 m). Não precisa de conta."], ["terrain", "Mapa com relevo detalhado (Cesium)", "Cesium World Terrain, mais fino em muitas cidades; precisa do token do Cesium ion."], ["photo", "Mapa com relevo fotorrealista e edificações vizinhas tridimensionais", "Cidade 3D fotorrealista do Google (relevo e prédios com textura); precisa do token do Cesium ion."]] as const).map(([k, l, d]) => {
            const curMode = v3.open ? "open" : v3.photo ? "photo" : v3.terrain ? "terrain" : "flat";
            return (
              <label key={k} className={`gm-mode${curMode === k ? " on" : ""}`}>
                <input type="radio" name="gm-mode" checked={curMode === k} disabled={(k === "terrain" || k === "photo") && !c3.token}
                  onChange={() => c3.setV3d({ terrain: k === "terrain", buildings: false, photo: k === "photo", open: k === "open" })} />
                <span><b>{l}</b><small className="muted">{d}</small></span>
              </label>
            );
          })}
          {v3.terrain && !v3.photo && !v3.open && (
            <label className="f">Imagem sobre o relevo
              <div className="seg" role="radiogroup" aria-label="Imagem sobre o relevo">
                <button role="radio" aria-checked={(v3.imagery ?? "esri") === "esri"} className={(v3.imagery ?? "esri") === "esri" ? "on" : ""} onClick={() => c3.setV3d({ imagery: "esri" })}>Esri</button>
                <button role="radio" aria-checked={v3.imagery === "bing"} className={v3.imagery === "bing" ? "on" : ""} disabled={!c3.token} title={c3.token ? "Bing Maps Aerial, servido pelo Cesium ion" : "Precisa do token do Cesium ion"} onClick={() => c3.setV3d({ imagery: "bing" })}>Bing (via Cesium ion)</button>
              </div>
            </label>
          )}
          {!c3.token && <p className="small warn">O relevo detalhado, a imagem do Bing e a cidade 3D precisam de um token do Cesium ion (conta gratuita em cesium.com/ion): cole na aba ⚙️ Chaves. O relevo aberto funciona sem token.</p>}
        </section>
        {!v3.terrain && !v3.photo && (
        <section className="pm-sec">
          <h4>Fonte do mapa plano</h4>
          <SatSource onChange={p.onKey} at={{ lat: value.lat, lng: value.lng }} cesium={!!c3.token} />
          <h4>Qualidade</h4>
          <div className="seg" role="group" aria-label="Qualidade do mapa">
            {([["low", "Leve"], ["medium", "Média"], ["high", "Alta"]] as const).map(([k, l]) => <button key={k} className={p.quality === k ? "on" : ""} aria-pressed={p.quality === k} onClick={() => p.onQuality(k)}>{l}</button>)}
          </div>
          <h4>Área além do modelo</h4>
          <div className="seg" role="group" aria-label="Área do mapa além do modelo">
            {MAP_MARGINS.map(([m, l]) => <button key={m} className={p.margin === m ? "on" : ""} aria-pressed={p.margin === m} title={`${m} m em volta do modelo`} onClick={() => p.onMargin(m)}>{l}</button>)}
          </div>
          <p className="muted small">Menos área e qualidade Leve deixam a câmera mais fluida.</p>
        </section>
        )}
        {!v3.open && (v3.terrain || v3.photo) && c3.token && (
          <section className="pm-sec">
            <h4>Ajustes do 3D</h4>
            <Transp label="Transparência do 3D" value={v3.transp} onChange={(t) => c3.setV3d({ transp: t })} />
            <label className="f">Altura do 3D (m)
              <span className="row-btns">
                <button className="ghost-btn" onClick={() => c3.setV3d({ dz: +(v3.dz - 0.5).toFixed(2) })}>−0,5</button>
                <input type="number" step={0.1} aria-label="Ajuste da altura do 3D (m)" value={v3.dz} onChange={(e) => { const z = parseFloat(e.target.value); if (Number.isFinite(z)) c3.setV3d({ dz: z }); }} />
                <button className="ghost-btn" onClick={() => c3.setV3d({ dz: +(v3.dz + 0.5).toFixed(2) })}>+0,5</button>
                <button className="ghost-btn" title="Esquece a altura encaixada desta vista e mede o terreno de novo" onClick={c3.refit}>Automático</button>
              </span>
            </label>
            <p className="muted small">{c3.height3d !== null ? `O terreno do 3D no ponto do mapa (${c3.height3d.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} m no elipsoide) foi posto na cota do satélite.` : "Procurando a altura do terreno no ponto do mapa…"} Os prédios do 3D podem incluir construções que a obra substitui.</p>
          </section>
        )}
      </>}

      {cur === "street" && value && <>
        <section className="pm-sec">
          <h4>Vista da rua (Google Street View)</h4>
          <p className="small">Veja o modelo a partir de uma foto 360° do Street View, na posição e na direção em que ela foi tirada. Encaixe o modelo no mapa antes, para ele aparecer no lugar certo da foto.</p>
          {!googleKey() && <p className="small warn">Precisa da chave do Google com a Map Tiles API ativa (aba ⚙️ Chaves).</p>}
          <button className="primary full" disabled={!googleKey()} onClick={() => { p.onClose(); openStreetView({ geo: value, transp: p.transp, onTransp: p.onTransp, onLog }); }}>📍 Escolher o ponto na vista</button>
          <button className="ghost-btn full" disabled={!googleKey()} onClick={() => { p.onClose(); openStreetView({ geo: value, transp: p.transp, onTransp: p.onTransp, onLog, start: { lat: value.lat, lng: value.lng } }); }}>Panorama mais perto do ponto do mapa</button>
          <p className="muted small">Dentro da vista: arraste para olhar em volta, use as setas para andar até o próximo panorama e corrija altura, giro e posição se a foto não casar com o modelo.</p>
        </section>
      </>}

      {cur === "opt" && <>
        <section className="pm-sec">
          <h4>Chave do Google (opcional)</h4>
          <p className="muted small">Usada no satélite do Google e nas sugestões de endereço (ative Map Tiles API e Places API (New) na chave).</p>
          <span className="row-btns">
            <input type="password" autoComplete="off" aria-label="Chave do Google Maps" placeholder="Sem chave: satélite da Esri" value={key} onChange={(e) => setKey(e.target.value)} />
            <button className="ghost-btn" onClick={() => { setGoogleKey(key); p.onKey(); onLog(key.trim() ? "🗺️ Chave do Google salva: tentando o satélite do Google (veja a fonte em Mapa › Chaves)." : "🗺️ Sem chave do Google: satélite da Esri."); }}>Salvar</button>
          </span>
        </section>
        <section className="pm-sec">
          <h4>Token do Cesium ion (relevo 3D)</h4>
          <span className="row-btns">
            <input type="password" autoComplete="off" aria-label="Token do Cesium ion" placeholder="eyJ…" value={tok} onChange={(e) => setTok(e.target.value)} />
            <button className="ghost-btn" onClick={() => { c3.setToken(tok); onLog(tok.trim() ? "🏙️ Token do Cesium ion salvo neste navegador." : "🏙️ Token do Cesium ion removido."); }}>Salvar</button>
          </span>
        </section>
        <p className="muted small">Chave e token ficam só neste navegador.</p>
      </>}
    </div>
  );
}
