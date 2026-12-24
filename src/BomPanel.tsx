// "Materiais" tab, translated from IFC Merger Online (BomPanel.tsx): concrete structure (volume, formwork, estimated
// steel), structural masonry (blocks by size, mortar, grout) and steel structure by profile (length, kg/m, weight),
// total or per storey, saved classifications, Excel (with a criteria sheet) and CSV.
// With the local server (Raspberry Pi) there is "Classificar com IA", and saved classifications are shared by the whole team.
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { BLOCK_FAMILIES, blockSize, bomNotes, buildBom, isSteelMember, linearWeight, byStorey, totalOf, classKey, classifyByRules, dimsLabel, sizeFromName, type BlockDims, classItems, DEFAULT_RATES, GROUPS, sanitizeAssign, SLABS, summarize, type Assignment, type BomRow, type Group, type Slab } from "./lib/bom";
import { downloadCsv, downloadXlsx } from "./lib/bom-export";
import type { ElementMeta } from "./lib/ifc-categories";
import { STEEL_DENSITY } from "./lib/steel-profile";
import { useServer } from "./server/context";

const MODES = ["Estrutura de concreto", "Alvenaria estrutural", "Estrutura metálica"] as const;
type Mode = (typeof MODES)[number];
const DENSITY_KEY = "ifc-merger:bom-steel-density";
const PROFILES_KEY = "ifc-merger:bom-profiles";
const RATES_KEY = "ifc-merger:bom-rates";
const CONCRETE: Group[] = ["pilar", "viga", "laje", "fundacao", "estaca"];
const f = (n: number, d = 2) => n.toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d });

interface Props {
  models: { id: string; name: string; meta?: ElementMeta[]; excluded: number[] }[];
  /** Fills in volumes/areas/sizes and steel profiles of a model (measured once, on first use). */
  measure: (id: string) => Promise<void>; measuring: string | null;
}

export default function BomPanel({ models, measure, measuring }: Props) {
  const [picked, setPicked] = useState("");
  const id = models.some((m) => m.id === picked) ? picked : (models[0]?.id ?? "");
  const model = models.find((m) => m.id === id);
  const list = model?.meta;
  const measured = !!list?.some((m) => m.volume !== undefined || m.dims !== undefined);
  useEffect(() => { if (id && list && !measured && measuring !== id) void measure(id); }, [id, list, measured, measuring, measure]);
  const items = useMemo(() => (list ? classItems(list, 5000) : []), [list]);
  const masonry = useMemo(() => !!list && list.filter((m) => /^(P|PCN|PC|GRT)/i.test(m.name ?? "") && m.type === "IFCMEMBER").length > list.length / 3, [list]);
  const [mode, setMode] = useState<Mode | "">("");
  const steelCount = useMemo(() => (list ?? []).filter(isSteelMember).length, [list]);
  const md: Mode = mode || (list && steelCount > list.filter((m) => m.geom !== false).length / 2 ? "Estrutura metálica" : masonry ? "Alvenaria estrutural" : "Estrutura de concreto");
  const [density, setDensity] = useState(STEEL_DENSITY);
  const [asg, setAsg] = useState<Assignment>({});
  const [jh, setJh] = useState(1), [jv, setJv] = useState(1);
  const [rates, setRates] = useState<Partial<Record<Group, number>>>(DEFAULT_RATES);
  const [rows, setRows] = useState<BomRow[] | null>(null);
  const [view, setView] = useState<"total" | "storey">("total");
  const [profiles, setProfiles] = useState<Record<string, Assignment>>({});
  const [pname, setPname] = useState("");
  useEffect(() => {
    try { setProfiles(JSON.parse(localStorage.getItem(PROFILES_KEY) ?? "{}") as Record<string, Assignment>); } catch { /* ignore */ }
    try { const r = localStorage.getItem(RATES_KEY); if (r) setRates(JSON.parse(r) as Partial<Record<Group, number>>); } catch { /* ignore */ }
    const d = Number(localStorage.getItem(DENSITY_KEY)); if (d > 0) setDensity(d);
  }, []);
  useEffect(() => { setAsg(list ? classifyByRules(list) : {}); setRows(null); }, [list]);
  const pending = items.filter((i) => !asg[i.key]).length;
  // AI: only the items still without a group are sent, in batches; what the person or the rules already chose stays.
  const srv = useServer();
  const [ai, setAi] = useState(""), [err, setErr] = useState(""), aiFor = useRef<ElementMeta[] | undefined>(undefined);
  aiFor.current = list;
  useEffect(() => { setErr(""); setAi(""); }, [list]);
  const classify = async () => {
    const todo = items.filter((i) => !asg[i.key]), keys = new Set(items.map((i) => i.key)), of = list;
    setErr("");
    for (let k = 0; k < todo.length; k += 100) {
      setAi(todo.length > 100 ? `Classificando ${Math.min(k + 100, todo.length)} de ${todo.length}…` : "Classificando…");
      try {
        const r = await srv.team<{ itens: { chave: string; grupo: string; laje?: string; motivo: string }[]; aviso?: string }>("ia/classificar", { modo: md, itens: todo.slice(k, k + 100).map((i) => ({ chave: i.key, tipo: i.type, familia: i.family, nome: i.name, qtd: i.count, dims: i.dims, volume: i.volume })) });
        if (aiFor.current !== of) return; // another model was chosen meanwhile
        const got = sanitizeAssign(r.itens.map((x) => ({ key: x.chave, group: x.grupo, slab: x.laje, reason: x.motivo ? `IA: ${x.motivo}` : "IA" })), keys);
        setAsg((a) => ({ ...got, ...a })); setRows(null);
        if (r.aviso) { setErr(r.aviso); break; }
      } catch (e) { if (aiFor.current === of) setErr(e instanceof Error ? e.message : "Não foi possível falar com a IA."); break; }
    }
    if (aiFor.current === of) setAi("");
  };
  const [shared, setShared] = useState<Record<string, Assignment>>({}), [saving, setSaving] = useState("");
  useEffect(() => { if (srv.info?.equipe) void srv.team<Record<string, Assignment>>("classificacoes").then(setShared).catch(() => undefined); }, [srv.info?.equipe]); // eslint-disable-line react-hooks/exhaustive-deps
  const dropProfile = async (n: string) => {
    if (!window.confirm(`Apagar a classificação “${n}”${n in shared ? " do servidor, para toda a equipe" : ""}?`)) return;
    try { if (n in shared) setShared(await srv.team("classificacoes", { nome: n }, "DELETE")); } catch (e) { setErr(e instanceof Error ? e.message : "Não foi possível apagar."); return; }
    if (n in profiles) { const { [n]: _x, ...rest } = profiles; setProfiles(rest); localStorage.setItem(PROFILES_KEY, JSON.stringify(rest)); }
  };
  const sizes = useMemo(() => {
    const out: Record<string, BlockDims> = {};
    for (const m of list ?? []) { const k = classKey(m); if (!out[k]) { const b = blockSize(m.dims); if (b) out[k] = b; } }
    return out;
  }, [list]);
  const setOne = (k: string, g: Group, slab?: Slab) => {
    setAsg((a) => {
      const it = items.find((i) => i.key === k);
      const size = g === "bloco" || g === "canaleta" ? a[k]?.size ?? sizeFromName(it?.name) ?? sizes[k] : undefined;
      return { ...a, [k]: { group: g, ...(g === "laje" ? { slab: slab ?? a[k]?.slab ?? "macica" } : {}), ...(size ? { size } : {}) } };
    });
    setRows(null);
  };
  const setSize = (k: string, size: BlockDims) => { setAsg((a) => (a[k] ? { ...a, [k]: { ...a[k]!, size } } : a)); setRows(null); };
  const generate = () => {
    if (!list) return;
    localStorage.setItem(RATES_KEY, JSON.stringify(rates));
    localStorage.setItem(DENSITY_KEY, String(density));
    setRows(buildBom(list, asg, new Set(model?.excluded ?? []), { jointH: jh / 100, jointV: jv / 100, rates, steelDensity: density || STEEL_DENSITY }));
  };
  const summary = rows ? summarize(rows) : [];
  const modelName = model?.name.replace(/\.ifc$/i, "") ?? "modelo";
  const notes = bomNotes({ model: modelName, mode: md, rates, jointH: jh, jointV: jv, steelDensity: density || STEEL_DENSITY });
  const isMetal = (r: BomRow) => r.group === "metalica";
  const hasMetalGroup = md === "Estrutura metálica" || Object.values(asg).some((x) => x.group === "metalica");
  const others = summary.filter((r) => !isMetal(r));
  const metalTable = rows && summary.some(isMetal) ? (
    <table className="bom-table">
      <caption>Estrutura metálica</caption>
      <thead><tr><th>Perfil</th><th>Qtd.</th><th>Comp. m</th><th>kg/m</th><th>Peso kg</th></tr></thead>
      <tbody>
        {(view === "total" ? [{ storey: "", rows: summary.filter(isMetal), total: null as BomRow | null }] : byStorey(rows.filter(isMetal))).map((b) => (
          <Fragment key={b.storey || "all"}>
            {b.storey && <tr className="storey"><td colSpan={5}>{b.storey}</td></tr>}
            {b.rows.map((r) => <MetalRow key={`${r.item}|${r.storey}`} r={r} label={<>{r.item}{r.detail && <small className="muted block">{r.detail}</small>}</>} />)}
            {b.total && <MetalRow r={b.total} bold total label={`Subtotal ${b.storey}`} />}
          </Fragment>
        ))}
        <MetalRow r={totalOf(summary.filter(isMetal))} bold total label="Total da estrutura metálica" />
      </tbody>
    </table>
  ) : null;
  const saveProfile = () => {
    const n = pname.trim(); if (!n) return;
    const p = { ...profiles, [n]: asg }; setProfiles(p); localStorage.setItem(PROFILES_KEY, JSON.stringify(p)); setPname("");
    if (srv.info) { setErr(""); setSaving("Salvando no servidor…"); void srv.team<Record<string, Assignment>>("classificacoes", { nome: n, itens: asg }, "PUT").then((t) => { setShared(t); setSaving(`✓ “${n}” salva no servidor para toda a equipe.`); }).catch((e) => { setSaving(""); setErr(`Salva só neste navegador: ${e instanceof Error ? e.message : e}`); }); }
  };
  const applyProfile = (n: string) => { const p = shared[n] ?? profiles[n]; if (p) { setAsg((a) => ({ ...a, ...Object.fromEntries(Object.entries(p).filter(([k]) => items.some((i) => i.key === k))) })); setRows(null); } };

  if (!models.length) return <p className="muted pad">Adicione arquivos IFC para gerar a lista de materiais.</p>;
  return (
    <div className="bom">
      <select aria-label="Modelo" value={id} onChange={(e) => setPicked(e.target.value)}>
        {models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
      </select>
      <div className="seg">{MODES.map((k) => <button key={k} className={md === k ? "on" : ""} onClick={() => setMode(k)}>{k}</button>)}</div>
      {!list ? <p className="muted small">Carregando elementos…</p> : measuring === id ? <p className="muted small">Medindo volumes, áreas e perfis…</p> : (
        <>
          <p className="muted small">{pending > 0 ? `${pending} item(ns) sem grupo: escolha o grupo de cada um.` : "Tudo classificado."}</p>
          {srv.info?.ia && <button className="primary sm wide" disabled={!!ai || !pending} onClick={() => void classify()}>{ai || `✨ Classificar com IA ${pending ? `(${pending} sem grupo)` : "(tudo classificado)"}`}</button>}
          {err && <p role="alert" className="err-text small">{err}</p>}
          <div className="bom-items">
            {items.map((i) => {
              const a = asg[i.key];
              return (
                <div key={i.key} className="bom-item">
                  <span className="name" title={i.key}>{i.name && i.key.endsWith(i.name) ? i.name : i.family} <span className="muted">· {i.count}</span></span>
                  <span className="mono muted tiny" title={a?.reason}>{i.type}{a?.reason ? ` · ${a.reason}` : ""}</span>
                  <select aria-label={`Grupo de ${i.key}`} value={a?.group ?? ""} onChange={(e) => setOne(i.key, e.target.value as Group)}>
                    <option value="" disabled>—</option>
                    {Object.entries(GROUPS).map(([g, l]) => <option key={g} value={g}>{l}</option>)}
                  </select>
                  {a?.group === "laje" && (
                    <select aria-label={`Tipo de laje de ${i.key}`} value={a.slab ?? "macica"} onChange={(e) => setOne(i.key, "laje", e.target.value as Slab)}>
                      {Object.entries(SLABS).map(([s, l]) => <option key={s} value={s}>{l}</option>)}
                    </select>
                  )}
                  {(a?.group === "bloco" || a?.group === "canaleta") && <BlockSizePicker id={i.key} value={a.size ?? sizeFromName(i.name) ?? sizes[i.key]} extra={[sizeFromName(i.name), sizes[i.key]]} onChange={(b) => setSize(i.key, b)} />}
                </div>
              );
            })}
          </div>
          <div className="row-btns">
            <input aria-label="Nome da classificação" placeholder="Nome da classificação" value={pname} onChange={(e) => setPname(e.target.value)} />
            <button className="ghost-btn" disabled={!pname.trim()} onClick={saveProfile}>Salvar classificação</button>
          </div>
          {saving && <p role="status" className="muted small">{saving}</p>}
          {(() => { const all = [...new Set([...Object.keys(shared), ...Object.keys(profiles)])]; return all.length > 0 && <div className="row-btns">{all.map((n) => <span key={n} className="cls-chip"><button className="ghost-btn" onClick={() => applyProfile(n)}>Aplicar “{n}”</button><button className="icon sm" aria-label={`Apagar classificação ${n}`} onClick={() => void dropProfile(n)}>✕</button></span>)}</div>; })()}
          {md === "Estrutura metálica" ? null : md === "Alvenaria estrutural" ? (
            <div className="bom-params">
              <label><span className="muted small">Junta horizontal (cm)</span><input type="number" step="0.1" value={jh} onChange={(e) => { setJh(Number(e.target.value) || 0); setRows(null); }} /></label>
              <label><span className="muted small">Junta vertical (cm)</span><input type="number" step="0.1" value={jv} onChange={(e) => { setJv(Number(e.target.value) || 0); setRows(null); }} /></label>
            </div>
          ) : (
            <div className="bom-params">
              <b className="small">Taxa de aço estimada (kg/m³)</b>
              <p className="muted small">Valores sugeridos de referência, não lidos do modelo. O arquivo IFC não traz armadura — ajuste conforme o projeto.</p>
              {CONCRETE.map((g) => <label key={g}><span className="muted small">{GROUPS[g]} — sugerido (kg/m³)</span><input type="number" value={rates[g] ?? 0} onChange={(e) => { setRates((r) => ({ ...r, [g]: Number(e.target.value) || 0 })); setRows(null); }} /></label>)}
            </div>
          )}
          {hasMetalGroup && (
            <div className="bom-params">
              <label><span className="muted small">Massa específica do aço (kg/m³)</span><input type="number" value={density} onChange={(e) => { setDensity(Number(e.target.value) || 0); setRows(null); }} /></label>
              <p className="muted small">Peso dos perfis pela seção e pelo comprimento do modelo. Chapas de ligação, parafusos, soldas e perdas não são somados.</p>
            </div>
          )}
          <button className="primary sm wide" onClick={generate}>Gerar lista</button>
          {rows && (
            <div className="bom-result">
              <div className="seg">{([["total", "Total"], ["storey", "Por pavimento"]] as const).map(([k, l]) => <button key={k} className={view === k ? "on" : ""} onClick={() => setView(k)}>{l}</button>)}</div>
              {md === "Estrutura metálica" && metalTable}
              {others.length > 0 && (
                <table className="bom-table">
                  <thead><tr><th>Item</th><th>Qtd.</th><th>m³</th><th>{md === "Alvenaria estrutural" ? "Argam. m³" : "Fôrma m²"}</th>{md !== "Alvenaria estrutural" && <th>Aço est. kg</th>}</tr></thead>
                  <tbody>
                    {(view === "total" ? [{ storey: "", rows: others, total: null as BomRow | null }] : byStorey(rows.filter((r) => !isMetal(r)))).map((b) => (
                      <Fragment key={b.storey || "all"}>
                        {b.storey && <tr className="storey"><td colSpan={5}>{b.storey}</td></tr>}
                        {b.rows.map((r) => <Row key={`${r.group}|${r.item}|${r.storey}`} r={r} masonry={md === "Alvenaria estrutural"} label={<>{GROUPS[r.group]}{r.item && <span className="muted"> · {r.item}</span>}</>} />)}
                        {b.total && <Row r={b.total} bold masonry={md === "Alvenaria estrutural"} label={`Subtotal ${b.storey}`} />}
                      </Fragment>
                    ))}
                    <Row r={totalOf(others)} bold masonry={md === "Alvenaria estrutural"} label="Total geral" />
                  </tbody>
                </table>
              )}
              {md !== "Estrutura metálica" && metalTable}
              {!summary.length && <p className="muted small">Nenhum elemento classificado.</p>}
              <div className="row-btns">
                <button className="ghost-btn" onClick={() => void downloadXlsx(summary, rows, notes, `lista_materiais_${modelName}.xlsx`)}>Baixar Excel</button>
                <button className="ghost-btn" onClick={() => downloadCsv(rows, `lista_materiais_${modelName}.csv`)}>Baixar CSV</button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

const dkey = (b: BlockDims) => `${b.w}x${b.h}x${b.l}`;
function BlockSizePicker({ id, value, extra, onChange }: { id: string; value: BlockDims | undefined; extra: (BlockDims | null | undefined)[]; onChange: (b: BlockDims) => void }) {
  const known = new Set(BLOCK_FAMILIES.flatMap((fm) => fm.sizes.map(dkey)));
  const others = [...new Map(extra.filter((b): b is BlockDims => !!b && !known.has(dkey(b))).map((b) => [dkey(b), b])).values()];
  const [custom, setCustom] = useState(false);
  const isCustom = custom || (!!value && !known.has(dkey(value)) && !others.some((b) => dkey(b) === dkey(value)));
  return (
    <>
      <select aria-label={`Tamanho de ${id}`} value={isCustom ? "custom" : value ? dkey(value) : ""}
        onChange={(e) => {
          if (e.target.value === "custom") { setCustom(true); return; }
          setCustom(false);
          const b = [...BLOCK_FAMILIES.flatMap((fm) => fm.sizes), ...others].find((x) => dkey(x) === e.target.value);
          if (b) onChange(b);
        }}>
        <option value="" disabled>Tamanho (L×A×C)</option>
        {others.length > 0 && <optgroup label="Sugerido / medido">{others.map((b) => <option key={dkey(b)} value={dkey(b)}>{dimsLabel(b)}</option>)}</optgroup>}
        {BLOCK_FAMILIES.map((fm) => <optgroup key={fm.label} label={fm.label}>{fm.sizes.map((b) => <option key={dkey(b)} value={dkey(b)}>{dimsLabel(b)}</option>)}</optgroup>)}
        <option value="custom">Personalizado…</option>
      </select>
      {isCustom && (
        <span className="grid3">
          {(["w", "h", "l"] as const).map((k) => (
            <input key={k} type="number" aria-label={`${{ w: "Largura", h: "Altura", l: "Comprimento" }[k]} (cm) de ${id}`} placeholder={{ w: "Larg.", h: "Alt.", l: "Comp." }[k]}
              value={value?.[k] ?? ""} onChange={(e) => onChange({ w: value?.w ?? 14, h: value?.h ?? 19, l: value?.l ?? 39, [k]: Number(e.target.value) || 0 })} />
          ))}
        </span>
      )}
    </>
  );
}

function Row({ r, label, masonry, bold }: { r: BomRow; label: ReactNode; masonry: boolean; bold?: boolean }) {
  return (
    <tr className={bold ? "bold" : ""}>
      <td>{label}</td><td className="num">{r.count.toLocaleString("pt-BR")}</td><td className="num">{f(r.volume, 3)}</td>
      <td className="num">{masonry ? f(r.mortar, 3) : f(r.form)}</td>{!masonry && <td className="num">{f(r.steel, 0)}</td>}
    </tr>
  );
}
function MetalRow({ r, label, bold, total }: { r: BomRow; label: ReactNode; bold?: boolean; total?: boolean }) {
  return (
    <tr className={bold ? "bold" : ""}>
      <td>{label}</td><td className="num">{r.count.toLocaleString("pt-BR")}</td><td className="num">{f(r.length)}</td>
      <td className="num">{total ? "—" : f(linearWeight(r))}</td><td className="num">{f(r.weight, 1)}</td>
    </tr>
  );
}
