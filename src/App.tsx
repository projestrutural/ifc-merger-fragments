import { useCallback, useEffect, useRef, useState } from "react";
import { Viewer, type Background, type Picked } from "./viewer";
import type { Placement } from "./lib/ifc-merge";
import { loadProject, saveProject, storageInfo, type StoredProject } from "./lib/store";
import type { ConvertJob, ConvertReply } from "./workers/convert.worker";
import type { MergeJob, MergeReply } from "./workers/merge.worker";

// Types that start hidden (out of the view and of the merge), as in IFC Merger Online.
// Spaces (rooms) start hidden like in IFC Merger Online: some models carry rooms far from the building. They still go to the merged IFC.
const VIEW_ONLY = new Set(["IFCSPACE"]);
const DEFAULT_OFF = ["IFCSPACE", "IFCFURNISHINGELEMENT", "IFCFURNITURE", "IFCSYSTEMFURNITUREELEMENT", "IFCSANITARYTERMINAL", "IFCFLOWTERMINAL", "IFCBUILDINGELEMENTPROXY"];
// Same model colours as IFC Merger Online.
const PALETTE = ["#38bdf8", "#f59e0b", "#e879f9", "#4ade80", "#a78bfa", "#fb7185"];
const ZERO: Placement = { dx: 0, dy: 0, dz: 0, angle: 0, cx: 0, cy: 0 };

interface Model {
  id: string; name: string; size: number; ifc: Blob; frag?: Blob; placement: Placement; color: string; visible: boolean; opacity: number;
  hiddenCats: string[]; excluded: number[]; cats: Record<string, number>; elements: number; status: string; pct?: number;
}
interface Log { t: string; text: string; kind?: "ok" | "warn" | "err" }

const uid = () => Math.random().toString(36).slice(2, 10);
const fmtN = (n: number) => (Math.round(n * 1000) / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 3 });
const mb = (n: number) => `${(n / 1e6).toFixed(1).replace(".", ",")} MB`;
const s = (ms: number) => `${(ms / 1000).toFixed(1).replace(".", ",")} s`;
const now = () => new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
const base = () => new URL(".", document.baseURI).href;

export default function App() {
  const host = useRef<HTMLDivElement>(null);
  const viewer = useRef<Viewer | null>(null);
  const [models, setModels] = useState<Model[]>([]);
  const [noGL, setNoGL] = useState(false);
  const [drag, setDrag] = useState(false);
  const modelsRef = useRef<Model[]>([]);
  modelsRef.current = models;
  const [sel, setSel] = useState<string | null>(null);
  const [tab, setTab] = useState<"models" | "elements">("models");
  const [log, setLog] = useState<Log[]>([]);
  const [logOpen, setLogOpen] = useState(false);
  const [dark, setDark] = useState(() => localStorage.getItem("ifm-theme") === "dark");
  const [bg, setBg] = useState<Background>(() => (localStorage.getItem("ifm-bg") as Background) || "theme");
  const [grid, setGrid] = useState(() => localStorage.getItem("ifm-grid") !== "0");
  const [tint, setTint] = useState(true);
  const tintRef = useRef(true);
  tintRef.current = tint;
  const [lookOpen, setLookOpen] = useState(false);
  const [picked, setPicked] = useState<Picked | null>(null);
  const pickedRef = useRef<Picked | null>(null);
  const [props, setProps] = useState<[string, string][]>([]);
  const [merged, setMerged] = useState<{ bytes: Uint8Array; name: string; entities: number } | null>(null);
  const [merging, setMerging] = useState(false);
  const [project, setProject] = useState<{ id: string; title: string; saved?: string }>({ id: uid(), title: "Novo projeto" });
  const [resume, setResume] = useState<StoredProject | null>(null);
  const [sheet, setSheet] = useState(true);
  const queue = useRef<Promise<void>>(Promise.resolve());

  const say = useCallback((text: string, kind?: Log["kind"]) => setLog((l) => [...l.slice(-199), { t: now(), text, kind }]), []);
  const patch = useCallback((id: string, p: Partial<Model>) => setModels((ms) => ms.map((m) => (m.id === id ? { ...m, ...p } : m))), []);

  useEffect(() => {
    let v: Viewer;
    try { v = new Viewer(host.current!, new URL("fragments-worker.mjs", base()).href); }
    catch { setNoGL(true); return; }
    storageInfo().catch(() => {});
    viewer.current = v;
    if (new URLSearchParams(location.search).has("debug")) (window as unknown as { viewer: Viewer }).viewer = v; // for automated checks
    // The last project's name is kept apart so "Continuar" shows at once; its files load only when chosen.
    try { const last = JSON.parse(localStorage.getItem("ifm-last") || "null") as { id: string; title: string; n: number } | null; if (last?.n) setResume({ id: last.id, title: last.title, updated: 0, models: Array(last.n) } as StoredProject); } catch { /* no saved project */ }
    return () => v.dispose();
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    localStorage.setItem("ifm-theme", dark ? "dark" : "light");
    localStorage.setItem("ifm-bg", bg);
    localStorage.setItem("ifm-grid", grid ? "1" : "0");
    viewer.current?.setLook(bg, dark, grid);
  }, [dark, bg, grid]);

  // Autosave a few seconds after the last change; the .frag is saved so reopening skips the conversion.
  useEffect(() => {
    if (!models.length || models.some((m) => !m.frag)) return;
    const h = setTimeout(async () => {
      try {
        await saveProject({ id: project.id, title: project.title, updated: Date.now(), models: models.map((m) => ({ id: m.id, name: m.name, ifc: m.ifc, frag: m.frag!, placement: m.placement, hiddenCats: m.hiddenCats, color: m.color, visible: m.visible, opacity: m.opacity })) });
        localStorage.setItem("ifm-last", JSON.stringify({ id: project.id, title: project.title, n: models.length }));
        setProject((p) => ({ ...p, saved: now() }));
      } catch (e) {
        const st = await storageInfo();
        say(`Não foi possível salvar o projeto neste navegador (${e instanceof Error ? e.message : e}). Espaço usado ${st.usedMB} de ${st.quotaMB} MB. O trabalho continua aberto; só a reabertura rápida fica indisponível.`, "err");
      }
    }, 2500);
    return () => clearTimeout(h);
  }, [models, project.id, project.title, say]);

  const applyCats = useCallback(async (m: Model, hidden: string[]) => {
    const v = viewer.current!;
    const hiddenIds = await v.hideCategories(m.id, hidden);
    const mergeOut = hidden.filter((c) => !VIEW_ONLY.has(c));
    const excluded = mergeOut.length === hidden.length ? hiddenIds : await v.categoryIds(m.id, mergeOut);
    patch(m.id, { hiddenCats: hidden, excluded });
    setMerged(null);
  }, [patch]);

  const show = useCallback(async (m: Model, frag: Uint8Array, first: boolean) => {
    const v = viewer.current!;
    const t0 = performance.now();
    const model = await v.load(m.id, frag, m.placement);
    const cats: Record<string, number> = {};
    const geo = new Set(await model.getItemsIdsWithGeometry());
    const byCat = await model.getItemsOfCategories([/.*/]);
    for (const [c, ids] of Object.entries(byCat)) { const n = ids.filter((i) => geo.has(i)).length; if (n) cats[c] = n; }
    let hidden = m.hiddenCats.length ? m.hiddenCats : DEFAULT_OFF.filter((c) => cats[c]);
    const visibleLeft = Object.entries(cats).filter(([c]) => !hidden.includes(c)).reduce((a, [, n]) => a + n, 0);
    if (!m.hiddenCats.length && visibleLeft === 0 && cats.IFCBUILDINGELEMENTPROXY) {
      hidden = hidden.filter((c) => c !== "IFCBUILDINGELEMENTPROXY");
      say(`${m.name}: todos os elementos são genéricos (IfcBuildingElementProxy), então foram mantidos ligados.`, "warn");
    }
    patch(m.id, { cats, elements: geo.size, status: "", pct: undefined });
    await applyCats({ ...m, cats }, hidden);
    if (!m.visible) v.setVisible(m.id, false);
    if (m.opacity < 1) await v.setOpacity(m.id, m.opacity);
    if (tint) await v.tint(m.id, m.color);
    if (first) v.fit();
    say(`${m.name}: aberto em ${s(performance.now() - t0)} · ${geo.size.toLocaleString("pt-BR")} elementos com geometria.`, "ok");
  }, [applyCats, patch, say, tint]);

  const convert = useCallback((m: Model) => {
    queue.current = queue.current.then(() => new Promise<void>((done) => {
      const w = new Worker(new URL("./workers/convert.worker.ts", import.meta.url), { type: "module" });
      patch(m.id, { status: "Convertendo", pct: 0 });
      m.ifc.arrayBuffer().then((buf) => {
        w.onmessage = async (ev: MessageEvent<ConvertReply>) => {
          const r = ev.data;
          if (r.kind === "progress") { patch(m.id, { pct: r.pct }); return; }
          w.terminate();
          if (r.kind === "error") { patch(m.id, { status: "Falhou" }); say(`${m.name}: a conversão falhou — ${r.message}`, "err"); done(); return; }
          say(`${m.name}: convertido em ${s(r.ms)} · ${mb(m.size)} de IFC → ${mb(r.frag.length)} de .frag.`, "ok");
          const frag = new Blob([r.frag]);
          patch(m.id, { frag, status: "Abrindo" });
          try { await show({ ...m, frag }, r.frag, modelsRef.current.filter((x) => x.frag || x.id === m.id).length <= 1); } catch (e) { say(`${m.name}: não abriu — ${e instanceof Error ? e.message : e}`, "err"); }
          done();
        };
        w.postMessage({ id: m.id, bytes: new Uint8Array(buf), wasmPath: new URL("wasm/", base()).href } satisfies ConvertJob, [buf]);
      });
    }));
  }, [patch, say, show]);

  const addFiles = useCallback(async (files: FileList | File[]) => {
    const list = [...files].filter((f) => /\.ifc$/i.test(f.name));
    if (!list.length) { say("Só arquivos .ifc podem ser adicionados.", "warn"); return; }
    setResume(null);
    const existing = modelsRef.current;
    const added: Model[] = [];
    for (const f of list) {
      if (existing.some((m) => m.name === f.name && m.size === f.size)) { say(`${f.name} já está aberto e foi ignorado.`, "warn"); continue; }
      const i = existing.length + added.length;
      added.push({ id: uid(), name: f.name, size: f.size, ifc: f, placement: { ...ZERO }, color: PALETTE[i % PALETTE.length], visible: true, opacity: 1, hiddenCats: [], excluded: [], cats: {}, elements: 0, status: "Na fila" });
    }
    if (!added.length) return;
    if (!existing.length) setProject((p) => ({ ...p, title: added[0].name.replace(/\.ifc$/i, "") }));
    setModels((ms) => [...ms, ...added]);
    if (!sel) setSel(added[0].id);
    setMerged(null);
    say(`${added.length} arquivo(s) adicionado(s). Espaços, mobiliário, louças e genéricos começam desligados; ligue na guia Elementos.`);
    added.forEach(convert);
  }, [convert, say, sel]);

  const reopen = useCallback(async (meta: StoredProject) => {
    setResume(null);
    const p = await loadProject(meta.id);
    if (!p) { say("O projeto salvo não foi encontrado neste navegador.", "err"); return; }
    setProject({ id: p.id, title: p.title });
    const ms: Model[] = p.models.map((m) => ({ ...m, opacity: m.opacity ?? 1, size: m.ifc.size, excluded: [], cats: {}, elements: 0, status: "Abrindo" }));
    setModels(ms);
    setSel(ms[0]?.id ?? null);
    const t0 = performance.now();
    for (const [i, m] of ms.entries()) { const frag = new Uint8Array(await m.frag!.arrayBuffer()); await show(m, frag, i === 0); }
    say(`Projeto reaberto em ${s(performance.now() - t0)}, sem reconverter os IFC.`, "ok");
  }, [show, say]);

  const setOpacity = (m: Model, opacity: number) => {
    patch(m.id, { opacity });
    void viewer.current?.setOpacity(m.id, opacity);
  };
  // "Ver só este": only this model stays visible and the camera frames it.
  const soloModel = (m: Model) => {
    for (const x of modelsRef.current) { patch(x.id, { visible: x.id === m.id }); viewer.current?.setVisible(x.id, x.id === m.id); }
    setSel(m.id);
    viewer.current?.fit();
  };

  const remove = async (m: Model) => {
    await viewer.current?.remove(m.id);
    setModels((ms) => ms.filter((x) => x.id !== m.id));
    if (sel === m.id) setSel(models.find((x) => x.id !== m.id)?.id ?? null);
    setMerged(null);
  };

  const setPlacement = (m: Model, p: Placement) => { patch(m.id, { placement: p }); viewer.current?.place(m.id, p); setMerged(null); };

  const toggleTint = async () => {
    const on = !tint;
    setTint(on);
    for (const m of models) await viewer.current?.tint(m.id, on ? m.color : null);
  };

  const clearPick = useCallback(async () => {
    const v = viewer.current;
    if (!v || !pickedRef.current) return;
    await v.select(null, pickedRef.current, new Map(modelsRef.current.map((m) => [m.id, tintRef.current ? m.color : null])));
    pickedRef.current = null;
    setPicked(null);
  }, []);
  // Esc clears the selection, as in IFC Merger Online.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") void clearPick(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [clearPick]);

  const onPick = async (e: React.MouseEvent) => {
    const v = viewer.current;
    if (!v || (e.target as HTMLElement).tagName !== "CANVAS" || !v.isClick(e)) return;
    const p = await v.pick(e);
    await v.select(p, pickedRef.current, new Map(models.map((m) => [m.id, tint ? m.color : null])));
    pickedRef.current = p;
    setPicked(p);
    setProps([]);
    if (!p) return;
    const data = await v.model(p.modelId)?.getItemsData([p.localId], { attributesDefault: true, relations: { IsDefinedBy: { attributes: true, relations: true }, DefinesOcurrence: { attributes: false, relations: false } } } as never);
    const rows: [string, string][] = [["Modelo", models.find((m) => m.id === p.modelId)?.name ?? ""], ["ID no IFC", `#${p.localId}`]];
    type Node = Record<string, unknown>;
    const val = (n: Node, k: string) => { const x = n[k] as { value?: unknown } | undefined; return x && typeof x === "object" && "value" in x ? String(x.value) : undefined; };
    const label: Record<string, string> = { _category: "Tipo IFC", _guid: "GlobalId", Name: "Nome", Description: "Descrição", ObjectType: "Tipo", Tag: "Tag" };
    const top = (data?.[0] ?? {}) as Node;
    for (const k of Object.keys(label)) { const v = val(top, k); if (v) rows.push([label[k], v]); }
    // Property sets: one heading per set, then "property: value" (single values only).
    const sets = (top.IsDefinedBy as Node[] | undefined) ?? [];
    for (const set of sets) {
      const props = (set.HasProperties as Node[] | undefined) ?? (set.Quantities as Node[] | undefined) ?? [];
      if (!props.length) continue;
      rows.push([`§ ${val(set, "Name") ?? "Propriedades"}`, ""]);
      for (const p of props) {
        const v = val(p, "NominalValue") ?? val(p, "LengthValue") ?? val(p, "AreaValue") ?? val(p, "VolumeValue") ?? val(p, "CountValue") ?? val(p, "WeightValue");
        if (v !== undefined) rows.push([val(p, "Name") ?? "", v]);
      }
    }
    setProps(rows.slice(0, 200));
  };

  const merge = async () => {
    const ready = models.filter((m) => m.frag);
    if (!ready.length || merging) return;
    setMerging(true);
    const t0 = performance.now();
    say(`Gerando o IFC final de ${ready.length} modelo(s)…`);
    try {
      const files = await Promise.all(ready.map(async (m) => ({ name: m.name, bytes: new Uint8Array(await m.ifc.arrayBuffer()), placement: m.placement, excludedIds: m.excluded })));
      const w = new Worker(new URL("./workers/merge.worker.ts", import.meta.url), { type: "module" });
      const r = await new Promise<MergeReply>((ok) => { w.onmessage = (e) => ok(e.data); w.onerror = (e) => ok({ ok: false, message: e.message || "o processo de merge parou (memória insuficiente?)" }); w.postMessage({ files } satisfies MergeJob, files.map((f) => f.bytes.buffer)); });
      w.terminate();
      if (!r.ok) throw new Error(r.message);
      r.log.forEach((l) => say(l));
      const name = ready.length === 1 ? ready[0].name.replace(/\.ifc$/i, "_editado.ifc") : (project.title ? `${project.title}_merged_output.ifc` : "merged_output.ifc");
      setMerged({ bytes: r.bytes, name, entities: r.entityCount });
      say(`IFC final pronto em ${s(performance.now() - t0)} · ${r.entityCount.toLocaleString("pt-BR")} entidades · ${mb(r.bytes.length)}. A vista já mostra o resultado.`, "ok");
    } catch (e) { say(`O merge falhou: ${e instanceof Error ? e.message : e}`, "err"); }
    setMerging(false);
  };

  const download = () => {
    if (!merged) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([merged.bytes], { type: "application/x-step" }));
    a.download = merged.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };

  const cur = models.find((m) => m.id === sel) ?? null;
  const step = merged ? 3 : models.length ? 2 : 1;
  const busy = models.some((m) => !m.frag && m.status !== "Falhou");

  if (noGL) return (
    <div className="nogl"><div className="drop">
      <b>Este navegador não está mostrando 3D</b>
      <span>O IFC Merger precisa de WebGL. Ative a aceleração por hardware nas configurações do navegador ou abra em Chrome, Edge ou Firefox atualizados.</span>
    </div></div>
  );

  return (
    <div
      className="app"
      onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDrag(true); } }}
      onDragLeave={(e) => { if (!e.relatedTarget) setDrag(false); }}
      onDrop={(e) => { e.preventDefault(); setDrag(false); if (e.dataTransfer.files.length) void addFiles(e.dataTransfer.files); }}
    >
      {drag && <div className="dropzone">Solte os arquivos IFC para adicionar</div>}
      <header className="top">
        <div className="brand">
          <div className="logo">JB</div>
          <div>
            <input className="title" value={project.title} onChange={(e) => setProject((p) => ({ ...p, title: e.target.value }))} aria-label="Título do projeto" />
            <div className="muted small">{project.saved ? `Salvo às ${project.saved}` : "IFC Merger · Fragments"}</div>
          </div>
        </div>
        <nav className="steps" aria-label="Etapas">
          {["Arquivos", "Ajustar", "Exportar"].map((t, i) => (
            <div key={t} className={`step ${step === i + 1 ? "on" : step > i + 1 ? "done" : ""}`}><span>{step > i + 1 ? "✓" : i + 1}</span>{t}</div>
          ))}
        </nav>
        <div className="actions">
          <div className="pop-wrap">
            <button className="ghost-btn" onClick={() => setLookOpen((o) => !o)}>Aparência</button>
            {lookOpen && (
              <div className="card pop">
                <b>Aparência</b>
                <div className="muted small">Tema</div>
                <div className="seg"><button className={!dark ? "on" : ""} onClick={() => setDark(false)}>Claro</button><button className={dark ? "on" : ""} onClick={() => setDark(true)}>Escuro</button></div>
                <div className="muted small">Fundo do 3D</div>
                <div className="swatches">
                  {(["theme", "sky", "grey", "white", "black"] as Background[]).map((b) => <button key={b} className={`sw sw-${b} ${bg === b ? "on" : ""}`} onClick={() => setBg(b)} title={{ theme: "Tema", sky: "Céu", grey: "Cinza", white: "Branco", black: "Preto" }[b]} />)}
                </div>
                <label className="check"><input type="checkbox" checked={grid} onChange={(e) => setGrid(e.target.checked)} /> Mostrar grid</label>
              </div>
            )}
          </div>
          <button className="primary" disabled={!models.length || busy || merging} onClick={merge}>{merging ? "Gerando…" : models.length === 1 ? "Gerar IFC" : "Iniciar merge"}</button>
          {merged && <button className="accent" onClick={download}>Baixar IFC</button>}
        </div>
      </header>

      <main className="stage" onClick={onPick}>
        <div ref={host} className="canvas" />
        {!models.length && (
          <div className="empty">
            <label className="drop">
              <input type="file" accept=".ifc,.IFC" multiple hidden onChange={(e) => e.target.files && addFiles(e.target.files)} />
              <b>Adicionar arquivos IFC</b>
              <span className="muted">clique ou arraste aqui · o 1º é a base</span>
            </label>
            {resume && <button className="ghost" onClick={() => reopen(resume)}>Continuar “{resume.title}” ({resume.models.length} modelo(s))</button>}
          </div>
        )}

        {models.length > 0 && (
          <aside className={`card side ${sheet ? "" : "closed"}`} onClick={(e) => e.stopPropagation()}>
            <button className="handle" onClick={() => setSheet((o) => !o)} aria-label="Recolher painel" />
            <div className="seg tabs"><button className={tab === "models" ? "on" : ""} onClick={() => setTab("models")}>Modelos</button><button className={tab === "elements" ? "on" : ""} onClick={() => setTab("elements")}>Elementos</button></div>
            {tab === "models" && (
              <div className="list">
                {models.map((m, i) => (
                  <div key={m.id} className={`row ${sel === m.id ? "sel" : ""}`} onClick={() => setSel(m.id)}>
                    <div className="line">
                      <span className="dot" style={{ background: m.color }} />
                      <span className="name" title={m.name}>{m.name}</span>
                      {i === 0 && <span className="tag">BASE</span>}
                      <button className="icon sm" title={m.visible ? "Ocultar" : "Mostrar"} onClick={(e) => { e.stopPropagation(); patch(m.id, { visible: !m.visible }); viewer.current?.setVisible(m.id, !m.visible); }}>{m.visible ? "👁" : "◌"}</button>
                      <button className="icon sm" title="Ver só este" aria-label="Ver só este" onClick={(e) => { e.stopPropagation(); soloModel(m); }}>◎</button>
                      <button className="icon sm" title="Remover" onClick={(e) => { e.stopPropagation(); remove(m); }}>✕</button>
                    </div>
                    <div className="muted small">{mb(m.size)} · {m.status ? `${m.status}${m.pct != null ? ` ${m.pct}%` : "…"}` : `${m.elements.toLocaleString("pt-BR")} elementos`}</div>
                    {m.pct != null && <div className="bar"><i style={{ width: `${m.pct}%` }} /></div>}
                    <div className="summary">
                      <div>DX {fmtN(m.placement.dx)} · DY {fmtN(m.placement.dy)} · DZ {fmtN(m.placement.dz ?? 0)} m</div>
                      <div>Ângulo {fmtN(m.placement.angle)}° · Centro X {fmtN(m.placement.cx ?? 0)} · Y {fmtN(m.placement.cy ?? 0)} m</div>
                    </div>
                    {m.frag && (
                      <div className="opacity" title="Duplo clique volta para 0%" onClick={(e) => e.stopPropagation()} onDoubleClick={() => setOpacity(m, 1)}>
                        <span>Transparência</span>
                        <input type="range" min={0} max={90} step={5} aria-label={`Transparência de ${m.name}`} value={Math.round((1 - m.opacity) * 100)} onChange={(e) => setOpacity(m, 1 - Number(e.target.value) / 100)} />
                        <span className="pct">{Math.round((1 - m.opacity) * 100)}%</span>
                      </div>
                    )}
                    {sel === m.id && m.frag && (
                      <div className="adjust" onClick={(e) => e.stopPropagation()}>
                        <b>Ajustes do modelo</b>
                        <div className="grid3">
                          {([["dx", "DX (m)"], ["dy", "DY (m)"], ["dz", "DZ (m)"], ["angle", "Ângulo (°)"], ["cx", "Centro X (m)"], ["cy", "Centro Y (m)"]] as const).map(([k, label]) => (
                            <label key={k}><span>{label}</span><input type="number" step={k === "angle" ? 0.1 : 0.01} value={m.placement[k] ?? 0} onChange={(e) => setPlacement(m, { ...m.placement, [k]: Number(e.target.value) || 0 })} /></label>
                          ))}
                        </div>
                        {models.length > 1 && (
                          <select value="" onChange={(e) => { const src = models.find((x) => x.id === e.target.value); if (src) setPlacement(m, { ...src.placement }); }}>
                            <option value="">Copiar encaixe de…</option>
                            {models.filter((x) => x.id !== m.id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                          </select>
                        )}
                      </div>
                    )}
                  </div>
                ))}
                <label className="add">
                  <input type="file" accept=".ifc,.IFC" multiple hidden onChange={(e) => e.target.files && addFiles(e.target.files)} />
                  + Adicionar arquivos IFC
                </label>
              </div>
            )}
            {tab === "elements" && (
              <div className="list">
                <select value={sel ?? ""} onChange={(e) => setSel(e.target.value)}>{models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
                {cur && (
                  <>
                    <div className="muted small">O que fica desligado sai da vista e do IFC final (exceto espaços, que só saem da vista).</div>
                    {Object.entries(cur.cats).sort((a, b) => b[1] - a[1]).map(([c, n]) => (
                      <label key={c} className="check cat">
                        <input type="checkbox" checked={!cur.hiddenCats.includes(c)} onChange={(e) => applyCats(cur, e.target.checked ? cur.hiddenCats.filter((x) => x !== c) : [...cur.hiddenCats, c])} />
                        <span>{c.replace(/^IFC/, "").toLowerCase()}{VIEW_ONLY.has(c) && <span className="muted"> · só na vista, sempre vai para o IFC</span>}</span><span className="muted">{n.toLocaleString("pt-BR")}</span>
                      </label>
                    ))}
                  </>
                )}
              </div>
            )}
          </aside>
        )}

        {picked && props.length > 0 && (
          <aside className="card props" onClick={(e) => e.stopPropagation()}>
            <div className="line"><b>Elemento selecionado</b><button className="icon sm" onClick={() => void clearPick()}>✕</button></div>
            <dl>{props.map(([k, v], i) => k.startsWith("§ ") ? <h4 key={i}>{k.slice(2)}</h4> : <div key={i}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
          </aside>
        )}

        <div className="card toolbar" onClick={(e) => e.stopPropagation()}>
          <button onClick={() => { setTab("models"); setSheet(true); }}>Modelos</button>
          <button onClick={() => viewer.current?.fit()}>Enquadrar</button>
          <label className="check"><input type="checkbox" checked={tint} onChange={toggleTint} /> Cor por modelo</label>
        </div>

        <div className={`card log ${logOpen ? "open" : ""}`} onClick={(e) => e.stopPropagation()}>
          <button className="loghead" onClick={() => setLogOpen((o) => !o)}>{logOpen ? "▾" : "▸"} Log · {log.length} mensagens{!logOpen && log.length ? ` — ${log[log.length - 1].text}` : ""}</button>
          {logOpen && <div className="logbody">{[...log].reverse().map((l, i) => <div key={i} className={l.kind}>{l.t} · {l.text}</div>)}</div>}
        </div>
      </main>
    </div>
  );
}
