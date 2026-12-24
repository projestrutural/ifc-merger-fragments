// "Ajuda da IA" in the Elements tab, translated from IFC Merger Online's AiSuggest.tsx: the AI only suggests;
// nothing changes until "Aplicar sugestão".
import { useEffect, useState } from "react";
import { familyKey, typeLabel, type ElementFilters, type ElementMeta } from "../lib/ifc-categories";
import { useServer } from "./context";

const PRESETS = ["Compatibilização", "Quantitativo", "Apresentação", "Coordenação de instalações"];
interface Rec { chave: string; motivo: string }
interface Suggestion { resumo: string; tipos: Rec[]; pavimentos: Rec[]; familias: Rec[] }

/** Short description of a model for the AI; the IFC itself is never sent. */
function summarize(meta: ElementMeta[]) {
  const t = new Map<string, number>(), s = new Map<string, number>(), f = new Map<string, number>(), up = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
  for (const m of meta) { up(t, m.type); up(s, m.storey); up(f, familyKey(m)); }
  const list = (m: Map<string, number>) => [...m].map(([chave, qtd]) => ({ chave, qtd })).sort((a, b) => b.qtd - a.qtd);
  return { tipos: list(t).map((x) => ({ ...x, nome: typeLabel(x.chave) })), pavimentos: [...s].map(([chave, qtd]) => ({ chave, qtd })), familias: list(f).slice(0, 300) };
}
export default function AiSuggest({ modelId, modelName, meta, filters, onApply }: { modelId: string; modelName?: string; meta: ElementMeta[] | undefined; filters: ElementFilters; onApply: (f: ElementFilters) => void }) {
  const srv = useServer();
  const [open, setOpen] = useState(false), [goal, setGoal] = useState(""), [busy, setBusy] = useState(false), [err, setErr] = useState("");
  const [sug, setSug] = useState<{ model: string; s: Suggestion } | null>(null);
  useEffect(() => { setSug(null); setErr(""); }, [modelId]);
  if (!srv.info) return null;
  const s = sug?.model === modelId ? sug.s : null;
  const ask = async () => {
    if (!meta) return;
    setBusy(true); setErr(""); setSug(null);
    try { const r = await srv.team<Suggestion>("ia/filtros", { objetivo: goal.trim(), resumo: summarize(meta) }); setSug({ model: modelId, s: r }); }
    catch (e) { setErr(e instanceof Error ? e.message : "Não foi possível falar com a IA."); }
    setBusy(false);
  };
  // The suggestion replaces categories, storeys and families; elements hidden one by one by the person stay hidden.
  const apply = () => { if (!s) return; onApply({ ...filters, types: s.tipos.map((r) => r.chave), storeys: s.pavimentos.map((r) => r.chave), families: s.familias.map((r) => r.chave), storeyTypes: [] }); setSug(null); };
  const rows: [string, Rec[], (k: string) => string][] = s ? [["Categorias", s.tipos, typeLabel], ["Pavimentos", s.pavimentos, (k) => k], ["Famílias", s.familias, (k) => k.slice(k.indexOf("|") + 1) || k]] : [];
  const total = s ? s.tipos.length + s.pavimentos.length + s.familias.length : 0;
  return (
    <div className="ai-box">
      <button type="button" className="link ai-head" aria-expanded={open} onClick={() => setOpen(!open)}><span className={`chev ${open ? "open" : ""}`}>›</span> ✨ Ajuda da IA <span className="muted small">sugere o que desligar</span></button>
      {open && <div className="ai-body">
        {modelName && <p className="muted small">Modelo: <b>{modelName}</b> (escolha outro na guia Modelos)</p>}
        {!srv.info.ia ? <p className="muted small">A IA ainda não foi configurada neste servidor. No Raspberry Pi: <code>sudo ifc-merger ia</code></p> : <>
          <textarea aria-label="Objetivo do modelo" placeholder="Objetivo, ex.: compatibilizar estrutura com arquitetura" value={goal} maxLength={1000} rows={2} onChange={(e) => setGoal(e.target.value)} />
          <div className="row-btns">{PRESETS.map((p) => <button key={p} className="ghost-btn" onClick={() => setGoal(p)}>{p}</button>)}</div>
          <button className="primary sm" disabled={!meta || goal.trim().length < 3 || busy} onClick={() => void ask()}>{busy ? "Analisando o modelo…" : "Sugerir"}</button>
        </>}
        {err && <p role="alert" className="err-text small">{err}</p>}
        {s && <div className="ai-sug">
          <p className="small">{s.resumo}</p>
          <p className="muted small">{total ? `A IA sugere desligar ${s.tipos.length} categoria(s), ${s.pavimentos.length} pavimento(s) e ${s.familias.length} família(s). O resto fica ligado.` : "A IA sugere manter tudo ligado."}</p>
          <div className="ai-list">{rows.map(([t, l, name]) => l.length > 0 && <div key={t}><b className="small">{t}</b>{l.map((r) => <div key={r.chave} className="small"><span>{name(r.chave)}</span>{r.motivo && <span className="muted"> · {r.motivo}</span>}</div>)}</div>)}</div>
          <div className="row-btns"><button className="primary sm" onClick={apply}>Aplicar sugestão</button><button className="ghost-btn" onClick={() => setSug(null)}>Descartar</button></div>
        </div>}
      </div>}
    </div>
  );
}
