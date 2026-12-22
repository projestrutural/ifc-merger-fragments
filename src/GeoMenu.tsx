// "Localização da obra", translated from IFC Merger Online's GeoMenu: satellite on the floor around a model point.
// Differences: imagery is Esri by default (Google with a key the user pastes, since the original key is tied to its domain).
import { useEffect, useState } from "react";
import { groundZOf, mapsLink, parseLatLngText, readSiteLatLng, validLatLng, type Geo, type MapQuality } from "./lib/geo";
import { googleKey, setGoogleKey } from "./lib/satellite";
import type { View3D } from "./useGeo";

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
  cesium: { token: string; setToken: (t: string) => void; v3d: View3D; setV3d: (p: Partial<View3D>) => void; height3d: number | null };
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
  return (
    <div className="card pop geo-menu" role="dialog" aria-label="Localização da obra">
      <b>Localização da obra</b>
      <div className="muted small">Mostra o satélite no chão. Vai junto no projeto salvo.</div>
      <button className="ghost-btn full" disabled={!p.models.length} onClick={() => void fromIfc()}>📍 Ler do IFC (terreno)</button>
      <label className="f">Colar link do Google Maps ou "lat, lng"
        <input type="text" placeholder="https://www.google.com/maps/@-23.55,-46.63,17z" value={text} onChange={(e) => fromText(e.target.value)} />
      </label>
      {text && !parseLatLngText(text) && <p className="err-text small">Não encontrei coordenadas nesse texto. Abra o local no Google Maps e copie o endereço da barra do navegador.</p>}
      <div className="grid2">
        <Num label="Latitude (°)" value={draft.lat} onChange={(lat) => set({ lat })} step={0.0001} />
        <Num label="Longitude (°)" value={draft.lng} onChange={(lng) => set({ lng })} step={0.0001} />
      </div>
      <div className="muted small">Ponto do modelo que fica nessa coordenada (m)</div>
      <div className="grid2">
        <Num label="X" value={draft.x} onChange={(x) => set({ x })} step={0.5} />
        <Num label="Y" value={draft.y} onChange={(y) => set({ y })} step={0.5} />
      </div>
      <button className="ghost-btn full" disabled={!p.selPoint} onClick={() => p.selPoint && set({ x: +p.selPoint.x.toFixed(3), y: +p.selPoint.y.toFixed(3) })}>⌖ Usar ponto do elemento selecionado</button>
      {value ? (
        <>
          <hr />
          <label className="check"><input type="checkbox" checked={value.show} onChange={(e) => onChange({ ...value, show: e.target.checked })} /> Mostrar satélite</label>
          <label className="f">Cota Z do mapa (m)
            <span className="row-btns">
              <input type="number" step={0.1} aria-label="Cota Z do mapa (m)" value={mapZText} onChange={(e) => setMapZText(e.target.value)} onBlur={applyMapZ} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
              <button className="ghost-btn" onClick={() => { const { mapZ: _m, ...g } = value; onChange(g); setMapZText(String(groundZOf(g) ?? 0)); }}>Automático</button>
            </span>
          </label>
          <div className="muted small">Altura em relação ao Z do modelo. Negativo = abaixo. Move só o mapa.</div>
          <button className="primary sm full" disabled={!value.show} onClick={() => { p.onClose(); p.onFit(); }}>🪄 Encaixar no mapa (pontos ou automático)</button>
          <button className="ghost-btn full" disabled={!value.show} onClick={p.onRecenter}>⌖ Centralizar mapa no modelo</button>
          <hr />
          <p className="sec">Exibição</p>
          <Transp label="Transparência do modelo" value={p.transp} onChange={p.onTransp} />
          <Transp label="Transparência do satélite" value={p.mapTransp} onChange={p.onMapTransp} />
          <div className="muted small">Qualidade do mapa</div>
          <div className="seg" role="group" aria-label="Qualidade do mapa">
            {([["low", "Leve"], ["medium", "Média"], ["high", "Alta"]] as const).map(([k, l]) => <button key={k} className={p.quality === k ? "on" : ""} aria-pressed={p.quality === k} onClick={() => p.onQuality(k)}>{l}</button>)}
          </div>
          <div className="muted small">Área do mapa além do modelo</div>
          <div className="seg" role="group" aria-label="Área do mapa além do modelo">
            {MAP_MARGINS.map(([m, l]) => <button key={m} className={p.margin === m ? "on" : ""} aria-pressed={p.margin === m} title={`${m} m em volta do modelo`} onClick={() => p.onMargin(m)}>{l}</button>)}
          </div>
          <div className="muted small">Menos área e qualidade Leve deixam a câmera mais fluida.</div>
          <hr />
          <p className="sec">Girar modelo</p>
          <div className="muted small" title="Gira em torno do ponto do modelo acima. O mapa fica fixo, com o norte para cima, e o giro vai para o IFC.">Graus anti-horários, em torno do ponto acima.</div>
          <div className="grid6">{[-5, -1, -0.1, 0.1, 1, 5].map((d) => <button key={d} className="ghost-btn" onClick={() => rotate(d)}>{d > 0 ? "+" : ""}{String(d).replace(".", ",")}°</button>)}</div>
          <div className="row-btns">
            <input type="number" step={0.1} aria-label="Girar modelo (graus)" placeholder="Ângulo, ex.: 12,5" value={turn} onChange={(e) => setTurn(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { rotate(parseFloat(turn) || 0); setTurn(""); } }} />
            <button className="ghost-btn" disabled={!parseFloat(turn)} onClick={() => { rotate(parseFloat(turn) || 0); setTurn(""); }}>Girar</button>
          </div>
          <hr />
          <p className="sec">Relevo e vizinhança em 3D (Cesium)</p>
          {!c3.token && <div className="muted small">Cole abaixo um token do Cesium ion (conta gratuita em cesium.com/ion) para ligar o 3D.</div>}
          <label className="check"><input type="checkbox" disabled={!c3.token || v3.photo} checked={v3.terrain && !v3.photo} onChange={(e) => c3.setV3d({ terrain: e.target.checked })} /> Relevo do terreno com imagem aérea</label>
          <label className="check"><input type="checkbox" disabled={!c3.token || v3.photo} checked={v3.buildings && !v3.photo} onChange={(e) => c3.setV3d({ buildings: e.target.checked })} /> Edifícios da vizinhança (OpenStreetMap)</label>
          <label className="check"><input type="checkbox" disabled={!c3.token} checked={v3.photo} onChange={(e) => c3.setV3d({ photo: e.target.checked })} /> Cidade fotorrealista (Google 3D, no lugar dos dois acima)</label>
          {(v3.terrain || v3.buildings || v3.photo) && c3.token && <>
            <Transp label="Transparência do 3D" value={v3.transp} onChange={(t) => c3.setV3d({ transp: t })} />
            <label className="f">Ajuste da altura do 3D (m)
              <span className="row-btns">
                <button className="ghost-btn" onClick={() => c3.setV3d({ dz: +(v3.dz - 0.5).toFixed(2) })}>−0,5</button>
                <input type="number" step={0.1} aria-label="Ajuste da altura do 3D (m)" value={v3.dz} onChange={(e) => { const z = parseFloat(e.target.value); if (Number.isFinite(z)) c3.setV3d({ dz: z }); }} />
                <button className="ghost-btn" onClick={() => c3.setV3d({ dz: +(v3.dz + 0.5).toFixed(2) })}>+0,5</button>
              </span>
            </label>
            <div className="muted small">{c3.height3d !== null ? `O terreno do 3D no ponto do mapa (${c3.height3d.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} m no elipsoide) foi posto na cota do satélite.` : "Procurando a altura do terreno no ponto do mapa…"} Os prédios do 3D podem incluir construções que a obra substitui.</div>
          </>}
          <label className="f">Token do Cesium ion (fica só neste navegador)
            <span className="row-btns">
              <input type="password" autoComplete="off" placeholder="eyJ…" value={tok} onChange={(e) => setTok(e.target.value)} />
              <button className="ghost-btn" onClick={() => { c3.setToken(tok); onLog(tok.trim() ? "🏙️ Token do Cesium ion salvo neste navegador." : "🏙️ Token do Cesium ion removido."); }}>Salvar</button>
            </span>
          </label>
          <hr />
          <label className="check"><input type="checkbox" checked={p.writeProps} onChange={(e) => p.onWriteProps(e.target.checked)} /> Gravar latitude/longitude no IFC gerado</label>
          <div className="row-btns">
            <a className="ghost-btn" href={mapsLink(value.lat, value.lng)} target="_blank" rel="noreferrer">↗ Abrir no Google Maps</a>
            <button className="ghost-btn" onClick={() => { onChange(null); onLog("🌎 Localização da obra removida."); }}>🗑 Remover</button>
          </div>
        </>
      ) : (
        <button className="primary sm full" disabled={!ok} onClick={() => { onChange({ ...draft, show: true }); onLog(`🌎 Satélite ligado em ${draft.lat.toFixed(6)}, ${draft.lng.toFixed(6)}.`); }}>Mostrar satélite</button>
      )}
      <hr />
      <label className="f">Chave do Google Maps (opcional; fica só neste navegador)
        <span className="row-btns">
          <input type="password" autoComplete="off" placeholder="Sem chave: satélite da Esri" value={key} onChange={(e) => setKey(e.target.value)} />
          <button className="ghost-btn" onClick={() => { setGoogleKey(key); p.onKey(); onLog(key.trim() ? "🗺️ Chave do Google salva: o satélite passa a vir do Google." : "🗺️ Sem chave do Google: satélite da Esri."); }}>Salvar</button>
        </span>
      </label>
      <div className="muted small">As imagens de satélite podem ter alguns anos e não mostrar a obra atual.</div>
    </div>
  );
}
