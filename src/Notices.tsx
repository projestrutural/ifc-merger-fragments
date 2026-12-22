// Notices in the 3D view, in front of everything (IFC Merger Online: "Um aviso aparece na vista 3D e no cartão do
// modelo"): a large file waiting in light loading, and the progress of models still being converted or drawn.
import { useState } from "react";
import type { Model } from "./model";
import { WAIT3D } from "./model";

const mb = (n: number) => `${(n / 1e6).toFixed(1).replace(".", ",")} MB`; // as in the model card

export default function ViewNotices({ models, onGenerate, onChoose }: { models: Model[]; onGenerate: (m: Model) => void; onChoose: (m: Model) => void }) {
  const [later, setLater] = useState<Set<string>>(new Set());
  const wait = models.filter((m) => m.status === WAIT3D && !later.has(m.id));
  const busy = models.filter((m) => m.status && m.status !== WAIT3D && m.status !== "Falhou");
  if (!wait.length && !busy.length) return null;
  return (
    <div className="view-notices" onClick={(e) => e.stopPropagation()}>
      {wait.map((m) => (
        <div key={m.id} className="card notice-light" role="alertdialog" aria-label={`Carregamento leve de ${m.name}`}>
          <b>🪶 Arquivo grande: carregamento leve</b>
          <div className="nl-name">{m.name} · {mb(m.size)}</div>
          <p className="small">Já li a lista de {m.elements.toLocaleString("pt-BR")} elementos, mas o 3D ainda não foi gerado. Para ficar mais leve, desligue o que não precisa (mobiliário, espaços, aberturas…) antes de gerar.{m.out ? ` Hoje ${m.out.toLocaleString("pt-BR")} elementos estão desligados.` : ""}</p>
          <div className="row-btns">
            <button className="primary sm" onClick={() => onGenerate(m)}>Gerar 3D agora</button>
            <button className="ghost-btn" onClick={() => onChoose(m)}>Escolher elementos</button>
            <button className="ghost-btn" onClick={() => setLater((s) => new Set(s).add(m.id))}>Depois</button>
          </div>
        </div>
      ))}
      {busy.map((m) => (
        <div key={m.id} className="card notice-busy" role="status">
          <div className="nb-row"><span className="nl-name">{m.status}{m.pct != null ? ` ${m.pct}%` : "…"}</span><span className="muted small">{mb(m.size)}</span></div>
          <div className="muted small nl-file">{m.name}</div>
          {m.pct != null && <div className="bar"><i style={{ width: `${m.pct}%` }} /></div>}
        </div>
      ))}
    </div>
  );
}
