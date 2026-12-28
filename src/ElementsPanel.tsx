// Port of the Elements tab of IFC Merger Online (ElementsPanel.tsx + HiddenGroups.tsx), with the AI helper when there is a server.
import { useMemo, useState } from "react";
import ModelTree from "./ModelTree";
import AiSuggest from "./server/AiSuggest";
import {
  applyProfile, EMPTY_FILTERS, excludedIds, familyKey, groupBy, restoreIds, setStorey, setStoreyType, storeyTree,
  type ElementFilters, type ElementMeta, type FilterProfile,
} from "./lib/ifc-categories";

type Mode = "tree" | "type" | "storey" | "family";
const FIELD: Record<Mode, "types" | "storeys" | "families"> = { tree: "storeys", type: "types", storey: "storeys", family: "families" };
const MODES: [Mode, string][] = [["tree", "Árvore"], ["storey", "Pavimento"], ["type", "Categoria"], ["family", "Família"]];

interface Props {
  models: { id: string; name: string; meta?: ElementMeta[]; filters: ElementFilters; ghost: number[] }[];
  onGhost: (id: string, ids: number[]) => void;
  picked: string | null;
  onPick: (id: string) => void;
  profiles: FilterProfile[];
  onChange: (id: string, f: ElementFilters) => void;
  onSaveProfile: (p: FilterProfile) => void;
  onDeleteProfile: (name: string) => void;
  onSelect: (model: string, id: number) => void;
  selected: { modelId: string; localId: number } | null;
}

const Switch = ({ on, label, onChange }: { on: boolean; label: string; onChange: (on: boolean) => void }) => (
  <input type="checkbox" role="switch" className="switch" aria-label={label} checked={on} onChange={(e) => onChange(e.target.checked)} />
);

export default function ElementsPanel({ models, picked, onPick, onGhost, profiles, onChange, onSaveProfile, onDeleteProfile, onSelect, selected }: Props) {
  const [mode, setMode] = useState<Mode>("tree");
  const [q, setQ] = useState("");
  const [profileName, setProfileName] = useState("");
  const [open, setOpen] = useState<Set<string> | null>(null);
  const cur = models.find((m) => m.id === picked) ?? models[0];
  const id = cur?.id ?? "";
  const list = cur?.meta;
  const f = cur?.filters ?? EMPTY_FILTERS;
  const groups = useMemo(() => (list && mode !== "tree" ? groupBy(list, mode) : []), [list, mode]);
  const ql = q.toLowerCase();
  const shown = groups.filter((g) => `${g.label} ${g.sub}`.toLowerCase().includes(ql));
  const off = new Set(f[FIELD[mode]]);
  const tree = useMemo(() => (list && mode === "storey" ? storeyTree(list) : []), [list, mode]);
  const shownTree = tree.map((n) => (n.storey.toLowerCase().includes(ql) ? n : { ...n, types: n.types.filter((g) => `${g.label} ${g.sub}`.toLowerCase().includes(ql)) })).filter((n) => n.types.length);
  const stOff = new Set(f.storeyTypes ?? []);
  const openSet = open ?? new Set(tree[0] ? [tree[0].storey] : []);
  const outIds = useMemo(() => (list ? [...excludedIds(list, f)] : []), [list, f]);

  const set = (keys: string[]) => onChange(id, { ...f, [FIELD[mode]]: keys });
  const toggle = (key: string, on: boolean) => set(on ? [...off].filter((k) => k !== key) : [...off, key]);
  const allOn = () => onChange(id, mode === "storey"
    ? shownTree.reduce<ElementFilters>((a, n) => setStorey(a, n.storey, true), { ...f, ids: [] })
    : { ...f, ids: [], [FIELD[mode]]: [...off].filter((k) => !shown.some((g) => g.key === k)) });
  const allOff = () => (mode === "storey"
    ? onChange(id, shownTree.reduce((a, n) => setStorey(setStorey(a, n.storey, true), n.storey, false), f))
    : set([...new Set([...off, ...shown.map((g) => g.key)])]));

  // The tree lists every model, so there a profile is for all of them; the other tabs work on the chosen one.
  const apply = (p: FilterProfile) => { for (const m of mode === "tree" ? models : cur ? [cur] : []) if (m.meta) onChange(m.id, p.everything ? { ...EMPTY_FILTERS } : applyProfile(p, m.meta)); };

  if (!models.length) return <p className="muted small pad">Adicione arquivos IFC para escolher os elementos.</p>;
  const badge = (g: { sub: string; noGeom?: boolean }) => g.noGeom && <span className="chip">{g.sub === "IFCOPENINGELEMENT" ? "vazio · sem volume" : "sem geometria"}</span>;
  return (
    <div className="elements">
      {mode !== "tree" && <select aria-label="Modelo" value={id} onChange={(e) => onPick(e.target.value)}>
        {models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
      </select>}
      <AiSuggest modelId={id} modelName={mode === "tree" && models.length > 1 ? cur?.name : undefined} meta={list} filters={f} onApply={(nf) => onChange(id, nf)} />
      <div className="seg">{MODES.map(([k, l]) => <button key={k} className={mode === k ? "on" : ""} onClick={() => setMode(k)}>{l}</button>)}</div>
      <input className="search" aria-label="Buscar" placeholder={mode === "tree" ? "Buscar: nome, categoria, propriedade ou campo=valor…" : "Buscar…"} value={q} onChange={(e) => setQ(e.target.value)} />
      {mode === "tree" ? <ModelTree models={models} onChange={onChange} onSelect={onSelect} selected={selected} q={q} /> : <>
      <div className="line">
        <button className="ghost" onClick={allOn}>Ligar tudo</button>
        <button className="ghost" onClick={allOff}>Desligar tudo</button>
        <span className="mono muted out">{outIds.length.toLocaleString("pt-BR")} fora</span>
      </div>
      {outIds.length > 0 && list && (
        <HiddenGroups title="Ocultados" ids={outIds} meta={list} allLabel="Mostrar todos" oneLabel="Mostrar"
          onSet={(keep) => { const k = new Set(keep); onChange(id, keep.length ? restoreIds(list, f, outIds.filter((x) => !k.has(x))) : { ...EMPTY_FILTERS }); }} />
      )}
      {(cur?.ghost.length ?? 0) > 0 && list && (
        <HiddenGroups title="Transparentes" ids={cur!.ghost} meta={list} allLabel="Restaurar todos" oneLabel="Restaurar" onSet={(keep) => onGhost(id, keep)} />
      )}
      <div className="groups">
        {!list && <p className="muted small">Carregando elementos…</p>}
        {mode === "storey" && shownTree.map((n) => {
          const whole = off.has(n.storey), some = n.types.some((g) => stOff.has(g.key)), isOpen = openSet.has(n.storey) || !!q;
          return (
            <div key={n.storey} className="storey">
              <div className="grow-row">
                <button className={`chev ${isOpen ? "open" : ""}`} aria-label={`${isOpen ? "Fechar" : "Abrir"} ${n.storey}`}
                  onClick={() => setOpen(() => { const x = new Set(openSet); if (x.has(n.storey)) x.delete(n.storey); else x.add(n.storey); return x; })}>›</button>
                <span className="txt"><b title={n.storey}>{n.storey}</b>{!whole && some && <small className="mono muted">parcial</small>}</span>
                <span className="mono muted">{n.count.toLocaleString("pt-BR")}</span>
                <Switch label={`Pavimento ${n.storey}`} on={!whole} onChange={(on) => onChange(id, setStorey(f, n.storey, on))} />
              </div>
              {isOpen && (
                <div className="sub">
                  {n.types.map((g) => (
                    <label key={g.key} className="grow-row item">
                      <span className="txt"><span title={g.label}>{g.label}</span><small className="mono muted">{g.sub}{badge(g)}</small></span>
                      <span className="mono muted">{g.count.toLocaleString("pt-BR")}</span>
                      <Switch label={`${g.label} em ${n.storey}`} on={!whole && !stOff.has(g.key)} onChange={(on) => onChange(id, setStoreyType(f, n, g.key, on))} />
                    </label>
                  ))}
                </div>
              )}
            </div>
          );
        })}
        {mode !== "storey" && shown.map((g) => (
          <label key={g.key} className="grow-row item">
            <span className="txt">
              <span title={g.label}>{g.label}</span>
              {(g.sub || g.noGeom) && <small className="mono muted">{g.sub}{badge(g)}</small>}
              {g.sub === "IFCOPENINGELEMENT" && off.has(g.key) && <small className="warn">Sem as aberturas, paredes e lajes ficam sem os vãos em outros programas.</small>}
              {g.sub === "IFCSPACE" && off.has(g.key) && <small className="muted">Espaços saem só da vista; continuam no IFC final.</small>}
            </span>
            <span className="mono muted">{g.count.toLocaleString("pt-BR")}</span>
            <Switch label={g.label} on={!off.has(g.key)} onChange={(on) => toggle(g.key, on)} />
          </label>
        ))}
      </div>
      </>}
      <div className="profiles">
        <p className="mono muted caps">Perfis de filtro</p>
        <div className="line">
          <input aria-label="Nome do perfil" placeholder="Nome do perfil" value={profileName} onChange={(e) => setProfileName(e.target.value)} />
          <button disabled={!profileName.trim()} onClick={() => { onSaveProfile({ name: profileName.trim(), offTypes: f.types, offStoreys: f.storeys, offFamilies: f.families }); setProfileName(""); }}>Salvar perfil</button>
        </div>
        {profiles.map((p) => (
          <div key={p.name} className="grow-row">
            <span className="txt">{p.name}</span>
            <button className="ghost" disabled={mode === "tree" ? !models.some((m) => m.meta) : !list} title={mode === "tree" && models.length > 1 ? "Vale para todos os modelos" : undefined} onClick={() => apply(p)}>Aplicar</button>
            <button className="icon sm" aria-label={`Excluir perfil ${p.name}`} disabled={p.builtin} onClick={() => onDeleteProfile(p.name)}>✕</button>
          </div>
        ))}
      </div>
    </div>
  );
}

function HiddenGroups({ title, ids, meta, allLabel, oneLabel, onSet }: { title: string; ids: number[]; meta: ElementMeta[]; allLabel: string; oneLabel: string; onSet: (ids: number[]) => void }) {
  const [open, setOpen] = useState(false);
  const [exp, setExp] = useState<string | null>(null);
  const groups = useMemo(() => {
    const byId = new Map(meta.map((m) => [m.id, m]));
    const g = new Map<string, { label: string; sub: string; items: { id: number; name: string }[] }>();
    for (const id of ids) {
      const m = byId.get(id);
      const key = m ? familyKey(m) : "?";
      if (!g.has(key)) g.set(key, { label: m?.family || "Outros", sub: m?.type ?? "", items: [] });
      g.get(key)!.items.push({ id, name: m?.name || `#${id}` });
    }
    return [...g.entries()].sort((a, b) => b[1].items.length - a[1].items.length);
  }, [ids, meta]);
  const remove = (rm: number[]) => { const s = new Set(rm); onSet(ids.filter((x) => !s.has(x))); };
  return (
    <div className="hidden-groups">
      <div className="line">
        <button className="link" onClick={() => setOpen(!open)} aria-expanded={open}><span className={`chev ${open ? "open" : ""}`}>›</span> {title} ({ids.length.toLocaleString("pt-BR")})</button>
        <button className="ghost" onClick={() => onSet([])}>{allLabel}</button>
      </div>
      {open && (
        <div className="hg-list">
          {groups.map(([key, g]) => (
            <div key={key}>
              <div className="grow-row">
                <button className="link txt" onClick={() => setExp(exp === key ? null : key)}><span className={`chev ${exp === key ? "open" : ""}`}>›</span> <span title={g.label}>{g.label}</span>{g.sub && <small className="mono muted"> {g.sub}</small>}</button>
                <span className="mono muted">{g.items.length}</span>
                <button className="ghost" onClick={() => remove(g.items.map((i) => i.id))}>{oneLabel}</button>
              </div>
              {exp === key && g.items.map((i) => (
                <div key={i.id} className="grow-row leaf">
                  <span className="txt small" title={i.name}>{i.name} <span className="mono muted">#{i.id}</span></span>
                  <button className="ghost" onClick={() => remove([i.id])}>{oneLabel}</button>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
