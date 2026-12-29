// Notices in the 3D view, in front of everything (IFC Merger Online: "Um aviso aparece na vista 3D e no cartão do
// modelo"): a large file waiting in light loading, and the progress of models still being converted or drawn.
import { useState } from "react";
import type { Model } from "./model";
import { WAIT3D } from "./model";
import { sizeText, UNIT_NAME } from "./lib/unit-check";

/** Height of the notices at the foot of the view: the window of the models ends above them (--notice-h). */
function room(el: HTMLElement | null) {
  const stage = el?.closest<HTMLElement>(".stage"); if (!el || !stage) return;
  const put = () => stage.style.setProperty("--notice-h", `${Math.max(0, ...[...stage.querySelectorAll<HTMLElement>(".view-notices")].map((e) => (e.offsetHeight ? e.offsetHeight + 8 : 0)))}px`);
  put(); const o = new ResizeObserver(put); o.observe(el); return () => { o.disconnect(); requestAnimationFrame(put); };
}

const mb = (n: number) => `${(n / 1e6).toFixed(1).replace(".", ",")} MB`; // as in the model card

export default function ViewNotices({ models, onGenerate, onChoose, onUnit, onSaveIfc }: { models: Model[]; /** correct the unit of the file, or keep it */ onUnit: (m: Model, fix: boolean) => void; onSaveIfc: (m: Model) => void; onGenerate: (m: Model) => void; onChoose: (m: Model) => void }) {
  const [later, setLater] = useState<Set<string>>(new Set());
  const wait = models.filter((m) => m.status === WAIT3D && !later.has(m.id));
  const [seen, setSeen] = useState<Set<string>>(new Set());
  const unit = models.filter((m) => m.unit && !m.status), fixed = models.filter((m) => m.unitSet === "fixed" && !m.status && m.justFixed && !seen.has(m.id));
  const busy = models.filter((m) => m.status && m.status !== WAIT3D && m.status !== "Falhou");
  if (!wait.length && !busy.length && !unit.length && !fixed.length) return null;
  return (
    <div ref={room} className="view-notices" onClick={(e) => e.stopPropagation()}>
      {unit.map((m) => (
        <div key={m.id} className="card notice-light" role="alertdialog" aria-label={`Unidade de ${m.name}`}>
          <b>📏 A unidade deste arquivo parece errada</b>
          <div className="nl-name">{m.name}</div>
          <p className="small">O arquivo diz que está em <b>{m.unit!.said}</b>, e assim o modelo mede <b>{sizeText(m.unit!.now)}</b>. Em <b>{UNIT_NAME[m.unit!.to]}</b> ele mediria <b>{sizeText(m.unit!.then)}</b>. A correção vale para este projeto e para o IFC gerado; o arquivo no seu computador não muda.</p>
          <div className="row-btns">
            <button className="primary sm" onClick={() => onUnit(m, true)}>Corrigir para {UNIT_NAME[m.unit!.to]}</button>
            <button className="ghost-btn" onClick={() => onUnit(m, false)}>Manter como está</button>
          </div>
        </div>
      ))}
      {fixed.map((m) => (
        <div key={m.id} className="card notice-busy" role="status">
          <div className="nb-row"><span className="nl-name">Unidade corrigida</span><span className="row-btns"><button className="ghost-btn" onClick={() => onSaveIfc(m)}>Baixar IFC corrigido</button><button className="icon sm" aria-label="Fechar" onClick={() => setSeen((s) => new Set(s).add(m.id))}>✕</button></span></div>
          <div className="muted small nl-file">{m.name}</div>
        </div>
      ))}
      {wait.map((m) => (
        <div key={m.id} className="card notice-light" role="alertdialog" aria-label={`Carregamento leve de ${m.name}`}>
          <b>🪶 Arquivo grande: carregamento leve</b>
          <div className="nl-name">{m.name} · {mb(m.size)}</div>
          <p className="small">Já li a lista de {m.elements.toLocaleString("pt-BR")} elementos, mas o 3D ainda não foi gerado. Para ficar mais leve, desligue o que não precisa (mobiliário, espaços, aberturas…) antes de gerar.{m.out ? ` Hoje ${m.out.toLocaleString("pt-BR")} elementos estão desligados.` : ""}</p>
          <div className="row-btns">
            <button className="primary sm" onClick={() => onGenerate(m)}>Gerar 3D agora</button>
            <button className="ghost-btn nl-choose" onClick={() => onChoose(m)}>Escolher elementos</button>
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

/** The map (satellite and 3D terrain) is at another height than the models' ground: tell the user and let them
 *  choose to move every model (DZ) onto the terrain, or keep it as it is. */
export function HeightNotice({ g }: { g: { height: number | null; moveToTerrain: () => void; keepHeight: () => void; hMoved: { dz: number } | null; undoMove: () => void; closeMoved: () => void } }) {
  if (g.height === null && !g.hMoved) return null;
  const n = (v: number) => Math.abs(v).toLocaleString("pt-BR", { maximumFractionDigits: 2 });
  return (
    <div ref={room} className="view-notices height-notice" onClick={(e) => e.stopPropagation()}>
      {g.height !== null ? (
        <div className="card notice-light" role="alertdialog" aria-label="Altura do terreno">
          <b>⛰️ O terreno não coincide com o chão do modelo</b>
          <p className="small">O terreno do mapa (satélite e relevo 3D) está <b>{n(g.height)} m {g.height > 0 ? "acima" : "abaixo"}</b> do chão dos modelos. Para encaixar, os modelos precisam {g.height > 0 ? "subir" : "descer"} {n(g.height)} m. Isso muda o DZ de todos os modelos e também o IFC gerado.</p>
          <div className="row-btns">
            <button className="primary sm" onClick={g.moveToTerrain}>{g.height > 0 ? "Subir" : "Descer"} os modelos {n(g.height)} m</button>
            <button className="ghost-btn" onClick={g.keepHeight}>Manter como está</button>
          </div>
        </div>
      ) : g.hMoved && (
        <div className="card notice-busy" role="status">
          <div className="nb-row"><span className="nl-name">Modelos {g.hMoved.dz > 0 ? "erguidos" : "baixados"} {n(g.hMoved.dz)} m (DZ)</span>
            <span className="row-btns"><button className="ghost-btn" onClick={g.undoMove}>Desfazer</button><button className="icon sm" aria-label="Fechar" onClick={g.closeMoved}>✕</button></span></div>
        </div>
      )}
    </div>
  );
}
