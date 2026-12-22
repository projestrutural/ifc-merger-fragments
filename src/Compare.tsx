// Revision comparison UI, translated from IFC Merger Online: CompareDialog, ComparePanel, DiffElementCard,
// ReviewButtons and ReviewList (same texts, options and keyboard shortcuts; plain HTML instead of shadcn/ui).
import { useEffect, useMemo, useRef, useState } from "react";
import { typeLabel } from "./lib/ifc-categories";
import { STATUS_LABEL } from "./lib/model-diff-client";
import type { DiffResult, DiffRow, DiffStatus } from "./lib/model-diff";
import { COLORS as DIFF_COLORS, type BeforeAfter, type CompareShow, type FocusView } from "./lib/diff-view";
import { nameSimilarity, suggestPair } from "./lib/revision";
import { pairLabel, VERDICTS, VERDICT_COLOR, VERDICT_LABEL, type ReviewEntry, type Verdict } from "./lib/review";

export interface CompareModel { id: string; name: string; ready: boolean; types: string[] }

/** Pick any two loaded models (old and new revision) and start the revision comparison. */
export function CompareDialog({ models, onClose, onCompare }: { models: CompareModel[]; onClose: () => void; onCompare: (oldId: string, newId: string) => void }) {
  const ready = models.filter((m) => m.ready);
  const [oldId, setOld] = useState(() => { const p = suggestPair(ready.map((m) => m.name)); return p ? ready[p[0]]!.id : ready[0]?.id ?? ""; });
  const [newId, setNew] = useState(() => { const p = suggestPair(ready.map((m) => m.name)); return p ? ready[p[1]]!.id : ready[1]?.id ?? ""; });
  const o = models.find((m) => m.id === oldId), n = models.find((m) => m.id === newId);
  const warn = useMemo(() => {
    if (!o || !n) return [];
    const w: string[] = [];
    if (nameSimilarity(o.name, n.name) < 0.5) w.push("Os nomes não parecem do mesmo modelo; a comparação usa os GUIDs e a posição dos elementos.");
    const A = new Set(o.types), B = new Set(n.types), inter = [...A].filter((t) => B.has(t)).length, uni = new Set([...A, ...B]).size;
    if (uni && inter / uni < 0.3) w.push("Os tipos de elemento quase não coincidem: talvez sejam disciplinas diferentes.");
    return w;
  }, [o, n]);
  const pick = (label: string, value: string, set: (v: string) => void) => (
    <label className="field"><span className="small">{label}</span>
      <select value={value} onChange={(e) => set(e.target.value)}>
        <option value="" disabled>Escolha um modelo</option>
        {models.map((m) => <option key={m.id} value={m.id} disabled={!m.ready}>{m.name}{!m.ready ? " — gere o 3D para comparar" : ""}</option>)}
      </select>
    </label>
  );
  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label="Comparar revisões" onClick={onClose}>
      <div className="card modal-box" onClick={(e) => e.stopPropagation()}>
        <h3>Comparar revisões</h3>
        <p className="muted small">Escolha dois modelos já carregados. A nova recebe o encaixe da antiga e os outros modelos ficam ocultos até você sair da comparação.</p>
        {pick("Revisão antiga", oldId, setOld)}
        <button className="ghost-btn center" onClick={() => { setOld(newId); setNew(oldId); }}>⇅ Inverter</button>
        {pick("Revisão nova", newId, setNew)}
        {warn.map((w) => <p key={w} className="warn-box small">{w}</p>)}
        <div className="row-btns end">
          <button className="ghost-btn" onClick={onClose}>Cancelar</button>
          <button className="primary sm" disabled={!o?.ready || !n?.ready || oldId === newId} onClick={() => { onClose(); onCompare(oldId, newId); }}>Comparar</button>
        </div>
      </div>
    </div>
  );
}

interface PanelProps {
  oldName: string; newName: string; result: DiffResult | null; error: string | null; busy: string | null; noGeom: boolean;
  show: CompareShow; onShow: (v: CompareShow) => void; equal: "ghost" | "hide"; onEqual: (m: "ghost" | "hide") => void;
  ignored: string[]; onIgnored: (keys: string[]) => void; onGo: (row: DiffRow) => void;
  onReplace: () => void; onKeep: () => void; onDiscard: () => void; discardLabel: string; onExport: () => void;
  verdictOf: (row: DiffRow) => Verdict | null; onApproveRest: () => void; onExportBcf: () => void;
  colorByVerdict: boolean; onColorByVerdict: (v: boolean) => void;
}

export function ComparePanel(p: PanelProps) {
  const [tab, setTab] = useState<Exclude<DiffStatus, "same">>("changed");
  const [group, setGroup] = useState<"type" | "storey">("type");
  const r = p.result;
  const groups = useMemo(() => {
    const m = new Map<string, Record<DiffStatus, number>>();
    for (const x of r?.rows ?? []) {
      const k = group === "type" ? typeLabel(x.type) : x.storey;
      const c = m.get(k) ?? { same: 0, changed: 0, added: 0, removed: 0 };
      c[x.status]++; m.set(k, c);
    }
    return [...m.entries()].filter(([, c]) => c.changed + c.added + c.removed > 0).sort((a, b) => a[0].localeCompare(b[0]));
  }, [r, group]);
  const [vf, setVf] = useState<Verdict | "none" | "all">("all");
  const diffs = (r?.rows ?? []).filter((x) => x.status !== "same");
  const vc = { approved: 0, review: 0, rejected: 0, none: 0 } as Record<Verdict | "none", number>;
  for (const x of diffs) vc[p.verdictOf(x) ?? "none"]++;
  const list = (r?.rows ?? []).filter((x) => x.status === tab && (vf === "all" || (p.verdictOf(x) ?? "none") === vf));
  const props = Object.entries(r?.propCounts ?? {}).sort((a, b) => b[1] - a[1]);
  const toggle = (k: string, on: boolean) => p.onIgnored(on ? [...p.ignored, k] : p.ignored.filter((x) => x !== k));
  return (
    <div className="cmp">
      <div>
        <b>Comparação de revisões</b>
        <p className="mono tiny muted brk">{p.oldName} → {p.newName}</p>
        <p className="muted small">Os outros modelos ficam ocultos até sair da comparação.</p>
      </div>
      {p.error && <p className="err-text">Não foi possível comparar: {p.error}</p>}
      {!r && !p.error && <p className="muted">⏳ {p.busy ?? "Comparando elementos…"}</p>}
      {p.noGeom && <p className="warn-box small">Um dos modelos está no carregamento leve: geometria e posição só são comparadas depois de “Gerar 3D”.</p>}
      {r && (
        <>
          <div className="cmp-counts">
            {(["changed", "added", "removed", "same"] as const).map((k) => (
              <div key={k} className="cmp-count"><span className="muted small">{k !== "same" && <i style={{ background: DIFF_COLORS[k] }} />}{STATUS_LABEL[k]}</span><b className="mono">{r.counts[k].toLocaleString("pt-BR")}</b></div>
            ))}
          </div>
          <div>
            <div className="small">Mostrar</div>
            <div className="seg" role="group" aria-label="Revisão visível">
              {([["old", "Antiga"], ["new", "Nova"], ["both", "Ambas"]] as const).map(([k, l]) => <button key={k} aria-pressed={p.show === k} className={p.show === k ? "on" : ""} onClick={() => p.onShow(k)}>{l}</button>)}
            </div>
            {p.show === "both" && <p className="muted tiny">Versão antiga dos alterados em vermelho transparente, nova em amarelo.</p>}
            <p className="muted tiny">Clique num item da lista ou no 3D para ver antes × depois.</p>
          </div>
          <label className="check small"><input type="checkbox" checked={p.equal === "hide"} onChange={(e) => p.onEqual(e.target.checked ? "hide" : "ghost")} /> Ocultar iguais (senão ficam transparentes)</label>
          <section>
            <div className="small">Pareceres</div>
            <div className="cmp-verdicts" role="group" aria-label="Filtrar por parecer">
              {([...VERDICTS, "none"] as const).map((k) => (
                <button key={k} aria-pressed={vf === k} className={vf === k ? "on" : ""} onClick={() => setVf(vf === k ? "all" : k)}>
                  <span className="tiny" style={k !== "none" ? { color: VERDICT_COLOR[k] } : {}}>{k === "none" ? "Sem parecer" : VERDICT_LABEL[k]}</span><b className="mono">{vc[k]}</b>
                </button>
              ))}
            </div>
            <p className="muted tiny">{vf === "all" ? "Clique num contador para filtrar a lista." : "Lista filtrada; clique de novo para ver todas."}</p>
            <label className="check small"><input type="checkbox" checked={p.colorByVerdict} onChange={(e) => p.onColorByVerdict(e.target.checked)} /> Cores do 3D pelo parecer</label>
            <div className="row-btns">
              <button className="ghost-btn" disabled={vc.none === 0} onClick={() => { if (window.confirm(`Aprovar as ${vc.none} alteração(ões) ainda sem parecer?`)) p.onApproveRest(); }}>Aprovar todas as restantes</button>
              <button className="ghost-btn" disabled={vc.none === diffs.length} onClick={p.onExportBcf}>⬇ Exportar pareceres (BCF)</button>
            </div>
          </section>
          <section>
            <div className="small">Propriedades com diferenças</div>
            {props.length === 0 ? <p className="muted tiny">Nenhuma propriedade mudou.</p> : (
              <ul className="cmp-props">
                {props.map(([k, n]) => (
                  <li key={k}><span className={p.ignored.includes(k) ? "muted strike" : ""} title={k}>{k} <span className="muted">({n})</span></span>
                    <label className="check tiny"><input type="checkbox" aria-label={`Ignorar ${k}`} checked={p.ignored.includes(k)} onChange={(e) => toggle(k, e.target.checked)} /> Ignorar</label></li>
                ))}
              </ul>
            )}
          </section>
          <section>
            <div className="line"><span className="small">Diferenças por {group === "type" ? "categoria" : "pavimento"}</span><button className="link tiny" onClick={() => setGroup(group === "type" ? "storey" : "type")}>Ver por {group === "type" ? "pavimento" : "categoria"}</button></div>
            <ul className="cmp-groups mono tiny">
              {groups.map(([k, c]) => <li key={k}><span className="sans">{k}</span><span><span style={{ color: DIFF_COLORS.changed }}>{c.changed}</span> · <span style={{ color: DIFF_COLORS.added }}>{c.added}</span> · <span style={{ color: DIFF_COLORS.removed }}>{c.removed}</span></span></li>)}
            </ul>
          </section>
          <section>
            <div className="seg" role="tablist">
              {(["changed", "added", "removed"] as const).map((k) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{STATUS_LABEL[k]} ({r.counts[k]})</button>)}
            </div>
            <ul className="cmp-list">
              {list.slice(0, 300).map((x) => (
                <li key={`${x.oldId}-${x.newId}`}><button onClick={() => p.onGo(x)}>
                  <span className="t">{(() => { const v = p.verdictOf(x); return v ? <i className="dot" style={{ background: VERDICT_COLOR[v] }} title={VERDICT_LABEL[v]} /> : null; })()}{typeLabel(x.type)}{x.name ? ` · ${x.name}` : ""}</span>
                  <span className="muted tiny">{x.storey}{x.aspects.length ? ` — ${x.aspects.join(", ")}` : ""}{x.props.length ? ` (${x.props.slice(0, 3).join(", ")}${x.props.length > 3 ? "…" : ""})` : ""}</span>
                </button></li>
              ))}
              {list.length > 300 && <li className="muted tiny">+{list.length - 300} — veja todos na planilha</li>}
              {list.length === 0 && <li className="muted tiny">Nenhum.</li>}
            </ul>
          </section>
          <button className="ghost-btn" onClick={p.onExport}>⬇ Exportar diferenças (Excel)</button>
        </>
      )}
      <div className="cmp-end">
        <button className="primary sm" onClick={p.onReplace}>Substituir pela nova revisão</button>
        <button className="ghost-btn" onClick={p.onKeep}>Manter as duas</button>
        <button className="ghost-btn" onClick={p.onDiscard}>{p.discardLabel}</button>
      </div>
    </div>
  );
}

/** Aprovada / Revisar / Reprovada toggle; clicking the active one clears it. */
export function ReviewButtons({ value, onChange }: { value: Verdict | null; onChange: (v: Verdict | null) => void }) {
  return (
    <div className="row-btns" role="group" aria-label="Parecer da alteração">
      {VERDICTS.map((v) => <button key={v} aria-pressed={value === v} className="verdict" style={value === v ? { background: VERDICT_COLOR[v], borderColor: VERDICT_COLOR[v], color: "#fff" } : { borderColor: VERDICT_COLOR[v] }} onClick={() => onChange(value === v ? null : v)}>{VERDICT_LABEL[v]}</button>)}
    </div>
  );
}

interface CardProps {
  row: DiffRow; table: (all: boolean) => BeforeAfter[]; view: FocusView; onView: (v: FocusView) => void;
  index: number; total: number; onStep: (d: 1 | -1) => void; onClose: () => void;
  verdict: Verdict | null; note: string; onVerdict: (v: Verdict | null) => void; onNote: (t: string) => void; autoNext: boolean; onAutoNext: (v: boolean) => void;
}

/** Before/after card of the selected element in a revision comparison. */
export function DiffElementCard(p: CardProps) {
  const [blink, setBlink] = useState(false);
  const [all, setAll] = useState(false);
  const pair = p.row.oldId !== undefined && p.row.newId !== undefined;
  const { onView, view } = p;
  useEffect(() => {
    if (!blink || !pair) return;
    const t = window.setInterval(() => onView(view === "old" ? "new" : "old"), 700);
    return () => window.clearInterval(t);
  }, [blink, pair, view, onView]);
  const give = useRef<(v: Verdict) => void>(() => undefined);
  give.current = (v: Verdict) => { const same = p.verdict === v; p.onVerdict(same ? null : v); if (!same && p.autoNext) p.onStep(1); };
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (e.code === "Space" && pair) { e.preventDefault(); setBlink(false); onView(view === "old" ? "new" : "old"); }
      const v = ({ KeyA: "approved", KeyR: "review", KeyX: "rejected" } as const)[e.code as "KeyA"];
      if (v && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); give.current(v); }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [pair, view, onView]);
  const [note, setNote] = useState(p.note);
  useEffect(() => setNote(p.note), [p.note, p.row]);
  const rows = p.table(all);
  const pick = (v: FocusView) => { setBlink(false); p.onView(v); };
  return (
    <aside className="card props diff-card" onClick={(e) => e.stopPropagation()}>
      <div className="sel-head">
        <div className="txt">
          <small className="muted">{STATUS_LABEL[p.row.status]} · {p.index + 1} de {p.total}</small>
          <b>{typeLabel(p.row.type)}{p.row.name ? ` · ${p.row.name}` : ""}</b>
          <small className="muted">{p.row.storey}{p.row.aspects.length ? ` — ${p.row.aspects.join(", ")}` : ""}</small>
        </div>
        <div className="row">
          <button className="icon sm" aria-label="Anterior" onClick={() => p.onStep(-1)}>‹</button>
          <button className="icon sm" aria-label="Próximo" onClick={() => p.onStep(1)}>›</button>
          <button className="icon sm" aria-label="Fechar comparação do elemento" onClick={p.onClose}>✕</button>
        </div>
      </div>
      <div className="diff-review">
        <ReviewButtons value={p.verdict} onChange={(v) => (v ? give.current(v) : p.onVerdict(null))} />
        <textarea aria-label="Observação do parecer" placeholder="Observação (opcional)" value={note} onChange={(e) => setNote(e.target.value)} onBlur={() => { if (note !== p.note) p.onNote(note); }} />
        <div className="line tiny muted"><span>Atalhos: A aprova · R revisar · X reprova</span><label className="check tiny"><input type="checkbox" checked={p.autoNext} onChange={(e) => p.onAutoNext(e.target.checked)} /> Avançar após o parecer</label></div>
      </div>
      {pair && (
        <>
          <div className="seg" role="group" aria-label="Versão do elemento">
            {([["old", "Antes"], ["new", "Depois"], ["overlay", "Sobrepor"]] as const).map(([k, l]) => <button key={k} aria-pressed={p.view === k} className={p.view === k ? "on" : ""} onClick={() => pick(k)}>{l}</button>)}
          </div>
          <label className="check small"><input type="checkbox" checked={blink} onChange={(e) => { setBlink(e.target.checked); if (e.target.checked && p.view === "overlay") p.onView("old"); }} /> Piscar entre antes e depois</label>
          <p className="muted tiny">Barra de espaço alterna. Vermelho = antes, amarelo = depois; a seta liga a posição antiga à nova.</p>
        </>
      )}
      <div className="line"><b className="small">Propriedades</b><label className="check tiny"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Mostrar todas</label></div>
      <table className="ba-table">
        <thead><tr><th>Propriedade</th><th>Antes</th><th>Depois</th></tr></thead>
        <tbody>
          {rows.map((x) => (
            <tr key={x.key} className={x.ignored ? "muted strike" : ""}>
              <td title={x.key}>{x.key}</td>
              <td className={`mono ${x.diff && !x.ignored ? "before" : ""}`}>{x.before}</td>
              <td className={`mono ${x.diff && !x.ignored ? "after" : ""}`}>{x.after}</td>
            </tr>
          ))}
          {rows.length === 0 && <tr><td colSpan={3} className="muted">Nenhuma propriedade diferente.</td></tr>}
        </tbody>
      </table>
    </aside>
  );
}

/** "Pareceres da revisão": verdicts kept after the comparison, grouped by verdict. */
export function ReviewList({ reviews, canGo, onGo }: { reviews: ReviewEntry[]; canGo: (e: ReviewEntry) => boolean; onGo: (e: ReviewEntry) => void }) {
  const [open, setOpen] = useState(false);
  if (!reviews.length) return null;
  const pairs = [...new Set(reviews.map((r) => pairLabel(r.oldName, r.newName)))];
  return (
    <div className="review-list">
      <button className="loghead" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? "▾" : "▸"} Pareceres da revisão ({reviews.length})
        <span className="mono">{VERDICTS.map((v) => <span key={v} style={{ color: VERDICT_COLOR[v], marginLeft: 6 }}>{reviews.filter((r) => r.verdict === v).length}</span>)}</span>
      </button>
      {open && (
        <div className="review-body">
          {pairs.length > 1 || <p className="muted tiny">{pairs[0]}</p>}
          {VERDICTS.map((v) => {
            const l = reviews.filter((r) => r.verdict === v);
            if (!l.length) return null;
            return (
              <section key={v}>
                <b className="tiny" style={{ color: VERDICT_COLOR[v] }}>{VERDICT_LABEL[v]} ({l.length})</b>
                <ul>
                  {l.map((e) => (
                    <li key={`${e.oldName}|${e.newName}|${e.key}`}>
                      <div>
                        <div className="small">{typeLabel(e.type)}{e.name ? ` · ${e.name}` : ""}</div>
                        <div className="muted tiny">{e.storey} · {new Date(e.date).toLocaleString("pt-BR")}{pairs.length > 1 ? ` · ${pairLabel(e.oldName, e.newName)}` : ""}</div>
                        {e.note && <div className="tiny"><i>{e.note}</i></div>}
                      </div>
                      <button className="icon sm" aria-label="Ir até" disabled={!canGo(e)} title={canGo(e) ? "Ir até" : "Modelo não está aberto"} onClick={() => onGo(e)}>⌖</button>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
