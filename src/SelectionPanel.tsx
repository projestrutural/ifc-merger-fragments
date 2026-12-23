// Port of the "Elemento selecionado" panel of IFC Merger Online (SelectionPanel in MergerApp.tsx).
import { useState } from "react";
import { TextureRow } from "./Textures";

export type V3 = [number, number, number];
export interface Box { min: number[]; max: number[]; center: number[] }
export interface SelInfo {
  type: string; name: string; id: number; model: string;
  pointLocal: V3; pointScene: V3; boxLocal: Box; boxScene: Box;
  insertionLocal: V3 | null; insertionScene: V3 | null; insertionError?: string;
}

const f3 = (v: number) => v.toLocaleString("pt-BR", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const fmtV = (v: readonly number[] | null) => (v ? v.map(f3).join("; ") : "calculando…");

interface Props {
  sel: SelInfo; props: [string, string][];
  onCenter: (p: V3) => void; onHide: (all: boolean | 2) => void; onGhost: (all: boolean | 2) => void; onClose: () => void;
  stacked: number; onHideStack: () => void; onCloud: () => void; onReference: () => void;
  /** Project X/Y → latitude/longitude when the site location is set. */
  latLng?: ((x: number, y: number) => { lat: number; lng: number }) | null;
}

export default function SelectionPanel({ sel, props, onCenter, onHide, onGhost, onClose, stacked, onHideStack, onCloud, onReference, latLng }: Props) {
  const [tab, setTab] = useState<"local" | "world">("local");
  const local = tab === "local";
  const point = local ? sel.pointLocal : sel.pointScene;
  const ins = local ? sel.insertionLocal : sel.insertionScene;
  const box = local ? sel.boxLocal : sel.boxScene;
  const [copied, setCopied] = useState(false);
  const copy = () => {
    const t = [
      `${sel.type} ${sel.name} (#${sel.id}) — ${sel.model}`,
      `Sistema: ${local ? "original do arquivo" : "cena (reposicionado)"} · X, Y, Z em metros`,
      `Ponto clicado: ${fmtV(point)}`,
      `Inserção: ${fmtV(ins)}`,
      `Caixa centro: ${fmtV(box.center)}`,
      `Caixa mín.: ${fmtV(box.min)}`,
      `Caixa máx.: ${fmtV(box.max)}`,
    ].join("\n");
    void navigator.clipboard?.writeText(t).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); });
  };
  return (
    <aside className="card props" role="region" aria-label="Elemento selecionado" onClick={(e) => e.stopPropagation()}>
      <div className="sel-head">
        <div className="txt">
          <b title={`${sel.type} ${sel.name}`}>{sel.type || "Elemento"} {sel.name && <span className="muted">· {sel.name}</span>}</b>
          <small className="mono muted">#{sel.id} · {sel.model}</small>
        </div>
        <button className="icon sm" aria-label="Fechar seleção" onClick={onClose}>✕</button>
      </div>
      <div className="seg">
        <button className={local ? "on" : ""} onClick={() => setTab("local")}>Original do arquivo</button>
        <button className={!local ? "on" : ""} onClick={() => setTab("world")}>Na cena (reposicionado)</button>
      </div>
      <p className="muted small">X, Y, Z em metros</p>
      <dl className="coords mono">
        <div><dt>Ponto clicado</dt><dd>{fmtV(point)}</dd></div>
        <div><dt>Inserção</dt><dd title={sel.insertionError}>{sel.insertionError ? "não encontrada" : fmtV(ins)}</dd></div>
        <div><dt>Caixa centro</dt><dd>{fmtV(box.center)}</dd></div>
        <div><dt>Caixa mín.</dt><dd>{fmtV(box.min)}</dd></div>
        <div><dt>Caixa máx.</dt><dd>{fmtV(box.max)}</dd></div>
      </dl>
      {latLng && (
        <div className="latlng">
          <p className="muted small">Latitude, longitude (localização da obra)</p>
          {([["Ponto clicado", sel.pointScene], ["Inserção", sel.insertionScene]] as const).map(([label, v]) => {
            if (!v) return null;
            const l = latLng(v[0], v[1]), t = `${l.lat.toFixed(7)}, ${l.lng.toFixed(7)}`;
            return (
              <div key={label} className="ll-row mono">
                <span className="muted">{label}</span><span className="ll">{t}</span>
                <button className="icon sm" aria-label={`Copiar latitude e longitude (${label})`} onClick={() => void navigator.clipboard?.writeText(t)}>⧉</button>
                <a className="icon sm" aria-label={`Abrir no Google Maps (${label})`} href={`https://www.google.com/maps/search/?api=1&query=${l.lat.toFixed(7)},${l.lng.toFixed(7)}`} target="_blank" rel="noreferrer">↗</a>
              </div>
            );
          })}
        </div>
      )}
      <div className="sel-actions">
        <button className="ghost" onClick={() => onCenter(sel.pointLocal)}>⌖ Usar como centro de rotação</button>
        <button className="ghost" disabled={!sel.insertionLocal} onClick={() => sel.insertionLocal && onCenter(sel.insertionLocal)}>⌖ Usar inserção como centro</button>
        <button className="ghost" onClick={onReference} title="Marque um elemento neste modelo e o correspondente no modelo base; depois use Encaixar por elementos">📌 Marcar como referência de encaixe</button>
        <button className="ghost" onClick={onCloud}>☁ Nuvem neste elemento</button>
        <button className="ghost" onClick={copy}>{copied ? "Copiado" : "Copiar coordenadas"}</button>
      </div>
      <div className="sel-grid">
        <span className="muted">Ocultar</span>
        <button className="ghost" onClick={() => onHide(false)}>Só este elemento</button>
        <button className="ghost" onClick={() => onHide(true)}>Todos do mesmo tipo</button>
        <button className="ghost" onClick={() => onHide(2)}>Todos do mesmo tipo no mesmo pavimento</button>
        {stacked > 0 && (
          <p className="stack-note">
            Há mais {stacked} elemento(s) logo atrás deste ponto. Ao ocultar só este, o de trás pode parecer o mesmo.{" "}
            <button className="link inline" onClick={onHideStack}>Ocultar tudo neste ponto ({stacked + 1})</button>
          </p>
        )}
        <span className="muted">Transparente</span>
        <button className="ghost" aria-label="Transparente: só este elemento" onClick={() => onGhost(false)}>Só este elemento</button>
        <button className="ghost" aria-label="Transparente: todos do mesmo tipo" onClick={() => onGhost(true)}>Todos do mesmo tipo</button>
        <button className="ghost" aria-label="Transparente: mesmo tipo neste pavimento" onClick={() => onGhost(2)}>Todos do mesmo tipo no mesmo pavimento</button>
      </div>
      <TextureRow model={sel.model} id={sel.id} props={props} />
      {props.length > 0 && (
        <dl className="psets">{props.map(([k, v], i) => (k.startsWith("§ ") ? <h4 key={i}>{k.slice(2)}</h4> : <div key={i}><dt>{k}</dt><dd>{v}</dd></div>))}</dl>
      )}
    </aside>
  );
}
