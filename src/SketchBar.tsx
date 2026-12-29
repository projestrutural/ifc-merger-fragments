// Port of the sketch toolbar of IFC Merger Online (SketchBar.tsx, CommentViewCard.tsx, ImageViewDialog.tsx).
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import ToolIcon from "./ToolIcon";
import { brDate, DISCIPLINES, filterOn, KIND_LABEL, matchFilter, PRIORITIES, PRIORITY_COLOR, STATUSES, STATUS_COLOR, type Sketch, type SketchFilter, type SketchKind } from "./lib/sketch";

const COLORS = ["#ef4444", "#facc15", "#22c55e", "#38bdf8", "#ffffff"];
const TOOLS: { k: SketchKind; icon: string; hint: string }[] = [
  { k: "line", icon: "—", hint: "toque no início e no fim" },
  { k: "arrow", icon: "↗", hint: "toque no início e na ponta; fica de frente para esta vista" },
  { k: "rect", icon: "▢", hint: "toque em um canto e no canto oposto; fica de frente para esta vista" },
  { k: "circle", icon: "○", hint: "toque no centro e na borda" },
  { k: "cloud", icon: "☁", hint: "toque em um canto e no canto oposto; fica de frente para esta vista" },
  { k: "text", icon: "T", hint: "toque onde o texto deve ficar" },
  { k: "image", icon: "▣", hint: "cole (Ctrl+V) ou escolha um arquivo, depois toque em um canto e no canto oposto; fica de frente para esta vista" },
];

interface Props {
  /** Row of the tool bar: the kinds of sketch go there while "Desenhar" is open. */ slot?: HTMLElement | null;
  tool: SketchKind | null; onTool: (k: SketchKind | null) => void; color: string; onColor: (c: string) => void;
  sketches: Sketch[]; modelName: (key?: string) => string | undefined; selected: string | null; onSelect: (id: string | null) => void;
  onUpdate: (id: string, patch: Partial<Sketch>) => void; onDelete: (id: string) => void; onFocus: (id: string) => void;
  onUndo: () => void; onClear: () => void; focusComment: number; onDone: () => void;
  pendingImage: string | null; onImage: (f: Blob) => void; onView: (id: string) => void;
  filter: SketchFilter; onFilter: (f: SketchFilter) => void; /** "Salvar vista"; `onRenew`: the same one, with what is on the screen now */ onSaveView?: () => void; onRenew: (id: string) => void;
}

const Swatches = ({ value, onPick }: { value: string; onPick: (c: string) => void }) => (
  <div className="swatches">
    {COLORS.map((c) => <button key={c} type="button" aria-label={`Cor ${c}`} aria-pressed={value === c} className={value === c ? "on" : ""} style={{ background: c }} onClick={() => onPick(c)} />)}
  </div>
);

export default function SketchBar(p: Props) {
  const { tool, onTool, color, onColor, sketches, modelName, selected, onSelect, onUpdate, onDelete, onFocus, onUndo, onClear, focusComment, onDone, pendingImage, onImage, onView } = p;
  const commentRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { const t = commentRef.current; if (!focusComment || !t) return; t.focus(); t.setSelectionRange(t.value.length, t.value.length); }, [focusComment, selected]);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (tool !== "image") return;
    const onPaste = (e: ClipboardEvent) => { const f = [...(e.clipboardData?.items ?? [])].find((i) => i.type.startsWith("image/"))?.getAsFile(); if (f) { e.preventDefault(); onImage(f); } };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [tool, onImage]);
  const [open, setOpen] = useState(true);
  const [filtOpen, setFiltOpen] = useState(false);
  const [list, setList] = useState(false);
  useEffect(() => { if (selected) setOpen(false); }, [selected]);
  const t = TOOLS.find((x) => x.k === tool);
  const sel = sketches.find((s) => s.id === selected);
  const kinds = <div className="sk-tools">
                {TOOLS.map(({ k, icon }) => (
                  <button key={k} type="button" title={KIND_LABEL[k]} aria-label={KIND_LABEL[k]} aria-pressed={tool === k} className={tool === k ? "on" : ""} onClick={() => onTool(tool === k ? null : k)}>
                    <span className="ic">{icon}</span><span>{KIND_LABEL[k]}</span>
                  </button>
                ))}
              </div>;
  return (
    <>
      {p.slot && createPortal(kinds, p.slot)}
      {!sel && (
        <div className="sketchbar" role="region" aria-label="Rascunhos" onClick={(e) => e.stopPropagation()}>
          {open && (
            <div className="card sk-panel">
              {p.slot ? null : kinds}
              {tool === "image" && (
                <div className="sk-image">
                  {pendingImage ? <img src={pendingImage} alt="Imagem a inserir" /> : <div className="ph" />}
                  <div>
                    <button className="ghost" onClick={() => fileRef.current?.click()}>Escolher arquivo</button>
                    <p className="muted small">{pendingImage ? "Pronta: toque nos dois cantos no 3D." : "ou cole uma figura (Ctrl+V)"}</p>
                  </div>
                </div>
              )}
              <Swatches value={color} onPick={onColor} />
              {p.onSaveView && <button className="ghost sk-view" title="Guarda a posição, o ângulo, os modelos e elementos ligados, ocultos ou transparentes e o corte" onClick={p.onSaveView}><ToolIcon name="vistas" />Salvar vista</button>}
              <p className="muted small">{t ? `${KIND_LABEL[t.k]}: ${t.hint}.` : "Escolha uma ferramenta, ou toque num rascunho para editá-lo."}</p>
              <div className="sk-foot">
                <div className="sk-list-wrap">
                  <button className="ghost" disabled={!sketches.length} aria-label="Lista de rascunhos" aria-expanded={list} onClick={() => { setList(!list); setFiltOpen(false); }}>Lista ({filterOn(p.filter) ? `${sketches.filter((s) => matchFilter(s, p.filter)).length} de ` : ""}{sketches.length}) ▾</button>
                  <button className={filterOn(p.filter) ? "primary sm" : "ghost"} disabled={!sketches.length} aria-label="Filtrar comentários" aria-expanded={filtOpen} onClick={() => { setFiltOpen(!filtOpen); setList(false); }}>⛃ Filtros{filterOn(p.filter) ? " ●" : ""}</button>
                  {filtOpen && <FilterPanel sketches={sketches} value={p.filter} onChange={p.onFilter} />}
                  {list && sketches.length > 0 && (
                    <div className="card sk-list" role="menu">
                      {sketches.map((s, i) => !matchFilter(s, p.filter) ? null : (
                        <button key={s.id} role="menuitem" className={s.id === selected ? "on" : ""} onClick={() => { setList(false); onSelect(s.id); if (s.view) onFocus(s.id); }}>
                          {s.image || s.view?.mini ? <img src={s.image ?? s.view!.mini} alt="" /> : <span className="dot" style={{ background: s.color }} />}
                          <span className="txt1">{s.priority && <span className="prio-dot" title={s.priority} style={{ background: PRIORITY_COLOR[s.priority] }} />}{s.status === "Concluído" ? "✓ " : ""}{i + 1}. {KIND_LABEL[s.kind]}{s.text ? ` "${s.text}"` : ""}{s.comment ? ` — ${s.comment}` : ""}<span className="muted"> {s.view ? "" : ` · ${(s.model && modelName(s.model)) || "solto"}`}</span></span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <button className="icon sm" title="Desfazer" aria-label="Desfazer" onClick={onUndo} disabled={!sketches.length}>↶</button>
                <button className="icon sm danger" title="Apagar todos" aria-label="Apagar todos" onClick={onClear} disabled={!sketches.length}>🗑</button>
                <button className="primary sm" onClick={onDone}>✓ Ok</button>
              </div>
            </div>
          )}
          <button type="button" className="sk-fab" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label={open ? "Recolher ferramentas de rascunho" : "Abrir ferramentas de rascunho"}>
            {open ? "✕" : (t?.icon ?? "✎")}
          </button>
        </div>
      )}
      <input ref={fileRef} type="file" accept=".bmp,.jpg,.jpeg,.png,image/bmp,image/jpeg,image/png" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) onImage(f); e.target.value = ""; }} />
      {sel && (
        <div className="card sk-edit" role="region" aria-label="Editar rascunho" onClick={(e) => e.stopPropagation()}>
          <div className="sel-head">
            <b className="txt1">Editar: {KIND_LABEL[sel.kind]} {!sel.view && <span className="muted">· {(sel.model && modelName(sel.model)) || "solto"}</span>}</b>
            <button className="icon sm" aria-label="Fechar edição" onClick={() => onSelect(null)}>✕</button>
          </div>
          {sel.view?.mini && <img className="sk-mini" src={sel.view.mini} alt="Vista salva" />}
          {sel.view && <label className="field">Nome da vista<input value={sel.text ?? ""} onChange={(e) => onUpdate(sel.id, { text: e.target.value })} /></label>}
          <label className="field">Comentário
            <textarea ref={commentRef} value={sel.comment ?? ""} rows={3} placeholder="Descreva o que precisa ser revisto…" onChange={(e) => onUpdate(sel.id, { comment: e.target.value })} />
          </label>
          <FollowUp sel={sel} onUpdate={onUpdate} />
          {sel.kind === "text" && (
            <label className="field">Texto<input value={sel.text ?? ""} onChange={(e) => onUpdate(sel.id, { text: e.target.value })} /></label>
          )}
          <div className="line wrap">
            {!sel.view && <Swatches value={sel.color} onPick={(c) => onUpdate(sel.id, { color: c })} />}
            <button className="ghost" onClick={() => onFocus(sel.id)}>⌖ Ir até</button>
            {sel.view && <button className="ghost" title="Troca a posição e o que está visível pelo que está na tela agora" onClick={() => p.onRenew(sel.id)}>Atualizar</button>}
            {sel.image && <button className="ghost" onClick={() => onView(sel.id)}>Ampliar</button>}
            <button className="ghost danger" onClick={() => onDelete(sel.id)}>Apagar</button>
            <button className="primary sm push" onClick={onDone}>✓ Ok</button>
          </div>
        </div>
      )}
    </>
  );
}

const today = () => new Date().toLocaleDateString("pt-BR");
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** Show only the comments with the chosen characteristics (3D and list). */
function FilterPanel({ sketches, value, onChange }: { sketches: Sketch[]; value: SketchFilter; onChange: (f: SketchFilter) => void }) {
  const flip = (k: "status" | "priority" | "disciplines" | "owner", v: string) => {
    const cur = value[k] ?? [];
    onChange({ ...value, [k]: cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v] });
  };
  const owners = [...new Set(sketches.map((s) => s.owner?.trim() || s.ownerEmail || "").filter(Boolean))].sort();
  const discs = [...new Set([...DISCIPLINES, ...sketches.flatMap((s) => s.disciplines ?? [])])];
  const group = (title: string, k: "status" | "priority" | "disciplines" | "owner", opts: string[], none?: string) => (
    <div className="field"><span>{title}</span>
      <div className="chips">
        {opts.map((o) => <button key={o} type="button" aria-pressed={!!value[k]?.includes(o)} className={value[k]?.includes(o) ? "chip on" : "chip"} onClick={() => flip(k, o)}>{o}</button>)}
        {none && <button type="button" aria-pressed={!!value[k]?.includes("—")} className={value[k]?.includes("—") ? "chip on" : "chip"} onClick={() => flip(k, "—")}>{none}</button>}
      </div>
    </div>
  );
  const n = sketches.filter((s) => matchFilter(s, value)).length;
  return (
    <div className="card sk-filter" role="dialog" aria-label="Filtros dos comentários">
      {group("Situação", "status", STATUSES, "Sem situação")}
      {group("Prioridade", "priority", PRIORITIES, "Sem prioridade")}
      {group("Disciplinas", "disciplines", discs)}
      {owners.length > 0 && group("Responsável", "owner", owners, "Sem responsável")}
      <label className="check small"><input type="checkbox" checked={!!value.late} onChange={(e) => onChange({ ...value, late: e.target.checked })} /> Só com prazo vencido (não concluídos)</label>
      <div className="line"><span className="muted small">{n} de {sketches.length} comentário(s) aparecem</span><button className="ghost push" disabled={!filterOn(value)} onClick={() => onChange({})}>Limpar filtros</button></div>
    </div>
  );
}

/** Disciplines involved: one or several of the list, plus any other typed in "Outra". */
function Disciplines({ value, onChange }: { value: string[]; onChange: (d: string[]) => void }) {
  const others = value.filter((d) => !DISCIPLINES.includes(d));
  const [other, setOther] = useState(others.length > 0);
  const [text, setText] = useState(others.join(", "));
  const toggle = (d: string) => onChange(value.includes(d) ? value.filter((x) => x !== d) : [...value, d]);
  const setOthers = (t: string) => { setText(t); onChange([...value.filter((d) => DISCIPLINES.includes(d)), ...t.split(/[,;]/).map((x) => x.trim()).filter(Boolean)]); };
  return (
    <div className="field"><span>Disciplinas envolvidas</span>
      <div className="chips" role="group" aria-label="Disciplinas envolvidas">
        {DISCIPLINES.map((d) => <button key={d} type="button" aria-pressed={value.includes(d)} className={value.includes(d) ? "chip on" : "chip"} onClick={() => toggle(d)}>{d}</button>)}
        <button type="button" aria-pressed={other} className={other ? "chip on" : "chip"} onClick={() => { if (other) setOthers(""); setOther(!other); }}>Outra</button>
      </div>
      {other && <input aria-label="Outras disciplinas" placeholder="Ex.: Incêndio, Ar-condicionado (separe por vírgula)" value={text} onChange={(e) => setOthers(e.target.value)} />}
    </div>
  );
}

/** Follow-up fields of a comment: priority, due date, today's date (read only), responsible name and e-mail. */
function FollowUp({ sel, onUpdate }: { sel: Sketch; onUpdate: (id: string, patch: Partial<Sketch>) => void }) {
  const set = (patch: Partial<Sketch>) => onUpdate(sel.id, { ...(sel.created ? {} : { created: new Date().toISOString() }), ...patch });
  const late = !!sel.due && sel.due < new Date().toISOString().slice(0, 10);
  const badMail = !!sel.ownerEmail && !EMAIL.test(sel.ownerEmail);
  return (
    <div className="followup">
      <div className="field"><span>Situação</span>
        <div className="chips" role="group" aria-label="Situação">
          {STATUSES.map((st) => <label key={st} className={sel.status === st ? "chip on" : "chip"} style={sel.status === st ? { background: STATUS_COLOR[st], borderColor: STATUS_COLOR[st] } : undefined}>
            <input type="checkbox" checked={sel.status === st} onChange={() => set({ status: sel.status === st ? undefined : st })} /> {st}</label>)}
        </div>
      </div>
      <div className="field"><span>Grau de prioridade</span>
        <div className="seg prio" role="radiogroup" aria-label="Grau de prioridade">
          {PRIORITIES.map((p) => <button key={p} type="button" role="radio" aria-checked={sel.priority === p} className={sel.priority === p ? "on" : ""} style={sel.priority === p ? { background: PRIORITY_COLOR[p], color: "#fff" } : undefined} onClick={() => set({ priority: sel.priority === p ? undefined : p })}>{p}</button>)}
        </div>
      </div>
      <Disciplines value={sel.disciplines ?? []} onChange={(d) => set({ disciplines: d.length ? d : undefined })} />
      <div className="fu-grid">
        <label className="field">Data limite para conclusão<input type="date" value={sel.due ?? ""} onChange={(e) => set({ due: e.target.value || undefined })} />{late && <span className="err-text small">Prazo vencido</span>}</label>
        <label className="field">Data atual<input value={today()} readOnly tabIndex={-1} aria-readonly="true" title={sel.created ? `Registrado em ${brDate(sel.created)}` : undefined} /></label>
        <label className="field">Nome do responsável<input value={sel.owner ?? ""} autoComplete="name" onChange={(e) => set({ owner: e.target.value || undefined })} /></label>
        <label className="field">E-mail do responsável<input type="email" inputMode="email" autoComplete="email" value={sel.ownerEmail ?? ""} onChange={(e) => set({ ownerEmail: e.target.value.trim() || undefined })} />{badMail && <span className="err-text small">E-mail inválido</span>}</label>
      </div>
      {sel.created && <span className="muted small">Registrado em {brDate(sel.created)}</span>}
    </div>
  );
}

/** Read-only view of a sketch comment opened by clicking it in 3D. */
export function CommentViewCard({ sketch, modelName, onClose, onGo, onEdit }: { sketch: Sketch | null; modelName: (k?: string) => string | undefined; onClose: () => void; onGo: (id: string) => void; onEdit: (id: string) => void }) {
  if (!sketch) return null;
  const owner = modelName(sketch.model);
  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label="Comentário do rascunho" onClick={onClose}>
      <div className="card modal-box" onClick={(e) => e.stopPropagation()}>
        <h3><span className="dot" style={{ background: sketch.color }} /> {KIND_LABEL[sketch.kind]}{owner && <span className="muted small"> · {owner}</span>}</h3>
        <p className="pre">{sketch.comment}</p>
        {!!sketch.disciplines?.length && <p className="small">Disciplinas: {sketch.disciplines.join(", ")}</p>}
        {sketch.status && <p className="small"><span className="prio-tag" style={{ background: STATUS_COLOR[sketch.status] }}>{sketch.status}</span></p>}
        {(sketch.priority || sketch.due || sketch.owner || sketch.ownerEmail) && (
          <p className="small">
            {sketch.priority && <span className="prio-tag" style={{ background: PRIORITY_COLOR[sketch.priority] }}>{sketch.priority}</span>}
            {sketch.due && <> Prazo: <b>{brDate(sketch.due)}</b></>}
            {(sketch.owner || sketch.ownerEmail) && <> · Responsável: {sketch.owner}{sketch.ownerEmail && <> {sketch.owner ? `<${sketch.ownerEmail}>` : sketch.ownerEmail}</>}</>}
          </p>
        )}
        <div className="line end">
          <button className="ghost" onClick={() => { onGo(sketch.id); onClose(); }}>Ir até</button>
          <button className="ghost" onClick={() => onEdit(sketch.id)}>Editar</button>
          <button className="primary sm" onClick={onClose}>Fechar</button>
        </div>
      </div>
    </div>
  );
}

/** Flat, enlarged view of an image sketch. */
export function ImageViewDialog({ sketch, onClose }: { sketch: Sketch | null; onClose: () => void }) {
  if (!sketch?.image) return null;
  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label="Imagem do rascunho" onClick={onClose}>
      <div className="card modal-box wide" onClick={(e) => e.stopPropagation()}>
        <div className="sel-head"><h3>Imagem do rascunho</h3><button className="icon sm" aria-label="Fechar" onClick={onClose}>✕</button></div>
        <p className="muted small">{sketch.comment?.trim() || "Sem comentário"}</p>
        <img className="big" src={sketch.image} alt={sketch.comment || "Imagem do rascunho"} />
      </div>
    </div>
  );
}
