// Element tree (as in Navisworks): model › storey › category › element. The eye shows and changes what is visible
// (the same switches as the rest of the Elements tab, so the merged IFC follows); clicking an element selects it and
// its properties open in the selection card. A pick in the 3D opens the tree on that element.
import { useEffect, useMemo, useRef, useState } from "react";
import { propertyIndex, propMatch } from "./lib/app-bus";
import { excludedIds, restoreIds, setStorey, setStoreyType, storeyTree, typeLabel, type ElementFilters, type ElementMeta, type StoreyNode } from "./lib/ifc-categories";

interface TM { id: string; name: string; meta?: ElementMeta[]; filters: ElementFilters }
const PAGE = 200;

function Eye({ state, label, onClick }: { state: "on" | "off" | "part"; label: string; onClick: () => void }) {
  return (
    <button className={`tree-eye ${state}`} aria-label={`${state === "off" ? "Mostrar" : "Ocultar"} ${label}`} title={state === "off" ? "Oculto · clique para mostrar" : state === "part" ? "Parte oculta · clique para ocultar tudo" : "Visível · clique para ocultar"}
      onClick={(e) => { e.stopPropagation(); onClick(); }}>
      <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" fill="none" stroke="currentColor" strokeWidth="2" /><circle cx="12" cy="12" r="3" fill="currentColor" />{state === "off" && <path d="M4 4l16 16" stroke="currentColor" strokeWidth="2.2" />}</svg>
    </button>
  );
}

export default function ModelTree({ models, onChange, onSelect, selected, q }: {
  models: TM[]; onChange: (id: string, f: ElementFilters) => void; onSelect: (model: string, id: number) => void;
  selected: { modelId: string; localId: number } | null; q: string;
}) {
  const [open, setOpen] = useState<Set<string>>(() => new Set(models[0] ? [`m:${models[0].id}`] : []));
  const [more, setMore] = useState<Record<string, number>>({});
  const selRef = useRef<HTMLDivElement | null>(null);
  const ql = q.trim().toLowerCase();
  // Properties are read only when the search needs them (once per model), so "Tag=V201" or "fck: 30" finds elements.
  const [idx, setIdx] = useState<Map<string, Map<number, string>>>(new Map()), [busy, setBusy] = useState<string | null>(null), asked = useRef(new Set<string>());
  useEffect(() => {
    if (!ql) return;
    const t = setTimeout(() => { void (async () => {
      for (const m of models) {
        if (!m.meta || asked.current.has(m.id)) continue;
        asked.current.add(m.id); const ids = m.meta.map((e) => e.id);
        const map = await propertyIndex(m.id, ids, (d) => setBusy(`Lendo propriedades de ${m.name.replace(/\.ifc$/i, "")}… ${Math.round((100 * d) / ids.length)}%`));
        setIdx((x) => new Map(x).set(m.id, map));
      }
      setBusy(null);
    })(); }, 400);
    return () => clearTimeout(t);
  }, [ql, models]);

  const data = useMemo(() => models.map((m) => {
    const meta = m.meta ?? [], out = excludedIds(meta, m.filters), tree = storeyTree(meta);
    const by = new Map<string, ElementMeta[]>();
    for (const e of meta) { const k = `${e.storey}|${e.type}`; const l = by.get(k); if (l) l.push(e); else by.set(k, [e]); }
    return { m, meta, out, tree, by };
  }), [models]);

  // A pick (3D or tree) opens its branch and scrolls to it.
  useEffect(() => {
    if (!selected) return;
    const d = data.find((x) => x.m.id === selected.modelId), e = d?.meta.find((x) => x.id === selected.localId);
    if (!d || !e) return;
    setOpen((o) => new Set([...o, `m:${d.m.id}`, `s:${d.m.id}:${e.storey}`, `t:${d.m.id}:${e.storey}|${e.type}`]));
    setTimeout(() => selRef.current?.scrollIntoView({ block: "nearest" }), 50);
  }, [selected, data]);

  const tog = (k: string) => setOpen((o) => { const x = new Set(o); if (x.has(k)) x.delete(k); else x.add(k); return x; });
  const state = (ids: ElementMeta[], out: Set<number>) => { let n = 0; for (const e of ids) if (out.has(e.id)) n++; return n === 0 ? "on" : n === ids.length ? "off" : "part"; };
  const match = (e: ElementMeta, mid: string) => !ql || propMatch(`nome: ${e.name ?? ""}\ncategoria: ${typeLabel(e.type)}\nclasse: ${e.type}\nfamília: ${e.family}\nid: ${e.id}\npavimento: ${e.storey}${e.material ? `\nmaterial: ${e.material}` : ""}\n`.toLowerCase() + (idx.get(mid)?.get(e.id) ?? ""), ql);

  if (!models.length) return <p className="muted small pad">Adicione arquivos IFC para ver a árvore.</p>;
  return (
    <div className="tree" role="tree" aria-label="Árvore de elementos">
      {busy && <p className="muted small pad" role="status">{busy}</p>}
      {ql && !busy && <p className="muted small tree-hint">Dica: <span className="mono">campo=valor</span> procura numa propriedade (ex.: <span className="mono">Tag=V201</span>, <span className="mono">Titulo: L40</span>).</p>}
      {data.map(({ m, meta, out, tree, by }) => {
        const mk = `m:${m.id}`, mOpen = open.has(mk) || !!ql, ms = meta.length ? state(meta, out) : "on";
        const hideAll = () => onChange(m.id, tree.reduce<ElementFilters>((f, n) => setStorey(setStorey(f, n.storey, true), n.storey, false), { ...m.filters, ids: [] }));
        return (
          <div key={m.id} role="treeitem" aria-expanded={mOpen}>
            <div className="tree-row lv0" onClick={() => tog(mk)}>
              <span className={`chev ${mOpen ? "open" : ""}`}>›</span><span className="tree-ic">📄</span>
              <span className="txt" title={m.name}><b>{m.name.replace(/\.ifc$/i, "")}</b></span>
              <span className="mono muted">{(meta.length - out.size).toLocaleString("pt-BR")}/{meta.length.toLocaleString("pt-BR")}</span>
              <Eye state={ms} label={m.name} onClick={() => (ms === "off" ? onChange(m.id, restoreIds(meta, m.filters, meta.map((e) => e.id))) : hideAll())} />
            </div>
            {!m.meta && mOpen && <p className="muted small pad">Carregando elementos…</p>}
            {mOpen && tree.map((n: StoreyNode) => {
              const sk = `s:${m.id}:${n.storey}`, sIds = n.types.flatMap((g) => by.get(g.key) ?? []), shownS = sIds.filter((e) => match(e, m.id));
              if (!shownS.length) return null;
              const sOpen = open.has(sk) || !!ql, ss = state(sIds, out);
              return (
                <div key={sk} role="group">
                  <div className="tree-row lv1" onClick={() => tog(sk)}>
                    <span className={`chev ${sOpen ? "open" : ""}`}>›</span><span className="tree-ic">🏢</span>
                    <span className="txt" title={n.storey}>{n.storey || "(sem pavimento)"}</span>
                    <span className="mono muted">{n.count.toLocaleString("pt-BR")}</span>
                    <Eye state={ss} label={n.storey} onClick={() => onChange(m.id, ss === "off" ? restoreIds(meta, m.filters, sIds.map((e) => e.id)) : setStorey(m.filters, n.storey, false))} />
                  </div>
                  {sOpen && n.types.map((g) => {
                    const tk = `t:${m.id}:${g.key}`, els = by.get(g.key) ?? [], shownT = els.filter((e) => match(e, m.id));
                    if (!shownT.length) return null;
                    const tOpen = open.has(tk) || (!!ql && shownT.length <= 50), ts = state(els, out), lim = more[tk] ?? PAGE;
                    return (
                      <div key={tk} role="group">
                        <div className="tree-row lv2" onClick={() => tog(tk)}>
                          <span className={`chev ${tOpen ? "open" : ""}`}>›</span><span className="tree-ic">▦</span>
                          <span className="txt" title={g.sub}>{g.label}</span>
                          <span className="mono muted">{g.count.toLocaleString("pt-BR")}</span>
                          <Eye state={ts} label={`${g.label} em ${n.storey}`} onClick={() => onChange(m.id, ts === "off" ? restoreIds(meta, m.filters, els.map((e) => e.id)) : setStoreyType(m.filters, n, g.key, false))} />
                        </div>
                        {tOpen && <>
                          {shownT.slice(0, lim).map((e) => {
                            const isSel = selected?.modelId === m.id && selected.localId === e.id, off = out.has(e.id);
                            return (
                              <div key={e.id} ref={isSel ? selRef : undefined} role="treeitem" aria-selected={isSel} className={`tree-row lv3 leaf${isSel ? " sel" : ""}${off ? " off" : ""}`}
                                onClick={() => { if (!off) onSelect(m.id, e.id); }} title={off ? "Oculto: mostre para selecionar" : `#${e.id} · clique para selecionar e ver as propriedades`}>
                                <span className="tree-ic">◇</span>
                                <span className="txt">{e.name || e.family || typeLabel(e.type)}{e.geom === false && <small className="muted"> · sem 3D</small>}</span>
                                <Eye state={off ? "off" : "on"} label={e.name ?? `#${e.id}`} onClick={() => onChange(m.id, off ? restoreIds(meta, m.filters, [e.id]) : { ...m.filters, ids: [...(m.filters.ids ?? []), e.id] })} />
                              </div>
                            );
                          })}
                          {shownT.length > lim && <button className="link small tree-more" onClick={() => setMore((x) => ({ ...x, [tk]: lim + PAGE }))}>Mostrar mais {Math.min(PAGE, shownT.length - lim)} de {shownT.length - lim}…</button>}
                        </>}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
