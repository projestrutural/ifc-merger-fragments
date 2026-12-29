// Clash detection ("Interferências"): elements of group A whose surfaces cross elements of group B.
// Boxes first (fast), then the triangles of the elements whose boxes overlap, both in a worker. Each clash can be shown
// (both elements lit, camera on the spot), ignored, or kept as a comment (a cloud), which then goes to the BCF.
import ToolIcon from "./ToolIcon";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import * as THREE from "three";
import type { Viewer } from "./viewer";
import type { Model } from "./model";
import { typeLabel } from "./lib/ifc-categories";
import { newSketchId, type P3, type Sketch } from "./lib/sketch";

interface Group { model: string; types: string[] }
interface Clash { n: number; a: { model: string; id: number }; b: { model: string; id: number }; at: P3; depth: number; state: "novo" | "ignorado" | "comentado" }
const NEVER = new Set(["IFCSPACE", "IFCOPENINGELEMENT", "IFCANNOTATION", "IFCGRID", "IFCSITE", "IFCBUILDING", "IFCBUILDINGSTOREY", "IFCVIRTUALELEMENT", "IFCZONE"]);
const fmt = (v: number, d = 2) => v.toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d });

export default function ClashTool({ viewer, models, tint, say, onSave, onOpen }: {
  /** before it opens: the other tools go away */ onOpen?: () => void; viewer: () => Viewer | null; models: Model[]; tint: boolean; say: (t: string, k?: "ok" | "warn" | "err") => void; onSave: (sk: Sketch[]) => void;
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => { const h = () => setOpen(false); addEventListener("ifm-tool", h); return () => removeEventListener("ifm-tool", h); }, []);
  const ready = models.filter((m) => m.visible && m.meta && m.frag);
  const [ga, setGa] = useState<Group>({ model: "", types: [] }), [gb, setGb] = useState<Group>({ model: "", types: [] });
  const [tol, setTol] = useState("0,01"), [busy, setBusy] = useState<string | null>(null), [list, setList] = useState<Clash[] | null>(null), [cur, setCur] = useState<number | null>(null), [hideDone, setHideDone] = useState(true);
  const lit = useRef<{ model: string; id: number }[]>([]);

  // Sensible start: the first two models (structure against the rest when the names say so).
  useEffect(() => {
    if (!open || ga.model) return;
    const st = ready.find((m) => /EST|ESTR|STRUCT/i.test(m.name)) ?? ready[0], other = ready.find((m) => m !== st) ?? st;
    if (st) setGa({ model: st.id, types: [] }); if (other) setGb({ model: other.id, types: [] });
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const typesOf = (id: string) => {
    const m = models.find((x) => x.id === id); if (!m?.meta) return [];
    const off = new Set(m.excluded), c = new Map<string, number>();
    for (const e of m.meta) if (!off.has(e.id) && e.geom !== false && !NEVER.has(e.type.toUpperCase())) c.set(e.type, (c.get(e.type) ?? 0) + 1);
    return [...c.entries()].sort((a, b) => b[1] - a[1]);
  };
  const idsOf = (g: Group) => {
    const m = models.find((x) => x.id === g.model); if (!m?.meta) return [];
    const off = new Set(m.excluded), want = new Set(g.types);
    return m.meta.filter((e) => !off.has(e.id) && e.geom !== false && !NEVER.has(e.type.toUpperCase()) && (!want.size || want.has(e.type))).map((e) => e.id);
  };
  const nameOf = (r: { model: string; id: number }) => {
    const m = models.find((x) => x.id === r.model), e = m?.meta?.find((x) => x.id === r.id);
    return { el: e ? `${typeLabel(e.type)}${e.name ? ` ${e.name}` : ""}` : `#${r.id}`, model: m?.name.replace(/\.ifc$/i, "") ?? "", storey: e?.storey ?? "" };
  };

  const unlight = async () => {
    const v = viewer(); if (!v) return;
    for (const r of lit.current) {
      const m = v.model(r.model), mod = models.find((x) => x.id === r.model); if (!m) continue;
      await m.resetHighlight([r.id]);
      if (tint && mod) await m.setColor([r.id], new THREE.Color(mod.color) as never);
    }
    lit.current = []; await v.fragments.update(true); v.request();
  };
  const show = async (c: Clash) => {
    const v = viewer(); if (!v) return;
    await unlight(); setCur(c.n);
    for (const [r, col] of [[c.a, "#ef4444"], [c.b, "#facc15"]] as const) {
      const m = v.model(r.model); if (!m) continue;
      await m.resetColor([r.id]);
      await m.highlight([r.id], { color: new THREE.Color(col), renderedFaces: 2, opacity: 1, transparent: false } as never);
      lit.current.push(r);
    }
    await v.fragments.update(true);
    v.lookAt(c.at, 6);
  };
  useEffect(() => { if (!open) void unlight(); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async () => {
    const v = viewer(); if (!v) return;
    const t = Math.max(0, Number(tol.replace(",", ".")) || 0);
    const A = idsOf(ga), B = idsOf(gb), same = ga.model === gb.model && ga.types.join() === gb.types.join();
    if (!A.length || !B.length) { say("⚠️ Escolha elementos nos dois grupos.", "warn"); return; }
    await unlight(); setList(null); setCur(null);
    const w = new Worker(new URL("./workers/clash.worker.ts", import.meta.url), { type: "module" });
    const ask = <T,>(msg: unknown, tr: Transferable[] = []) => new Promise<T>((ok, no) => {
      w.onmessage = (e) => { if (e.data.kind === "progress") setBusy(`Comparando superfícies… ${Math.round((100 * e.data.done) / Math.max(1, e.data.total))}%`); else if (e.data.kind === "error") no(new Error(e.data.error)); else ok(e.data as T); };
      w.onerror = (e) => no(new Error(e.message || "a comparação parou"));
      w.postMessage(msg, tr);
    });
    try {
      // Shape of every element (world metres, 9 floats per triangle); boxes come from it (getBoxes gives item-local boxes).
      const key = (mod: string, id: number) => `${mod}:${id}`, tris: Record<string, Float32Array> = {}, p = new THREE.Vector3();
      const total = A.length + (same ? 0 : B.length); let done = 0;
      const read = async (mod: string, ids: number[]) => {
        const m = v.model(mod)!; m.object.updateMatrixWorld(true); const mw = m.object.matrixWorld;
        for (let k = 0; k < ids.length; k += 150) {
          const part = ids.slice(k, k + 150), geos = await m.getItemsGeometry(part);
          geos.forEach((meshes, i) => {
            const out: number[] = [];
            for (const md of meshes) {
              if (!md.positions || !md.indices) continue;
              const T = new THREE.Matrix4().multiplyMatrices(mw, md.transform as unknown as THREE.Matrix4);
              for (let q = 0; q < md.indices.length; q++) { const vi = md.indices[q]! * 3; p.set(md.positions[vi]!, md.positions[vi + 1]!, md.positions[vi + 2]!).applyMatrix4(T); out.push(p.x, p.y, p.z); }
            }
            tris[key(mod, part[i]!)] = new Float32Array(out);
          });
          done += part.length; setBusy(`Lendo a forma dos elementos… ${Math.round((100 * done) / total)}%`);
          await new Promise((r) => setTimeout(r, 0));
        }
      };
      await read(ga.model, A); if (!same) await read(gb.model, B);
      const boxes = (mod: string, ids: number[]) => {
        const f = new Float32Array(ids.length * 6);
        ids.forEach((id, i) => {
          const t = tris[key(mod, id)], b = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9];
          if (t) for (let q = 0; q < t.length; q += 3) for (let k = 0; k < 3; k++) { if (t[q + k]! < b[k]!) b[k] = t[q + k]!; if (t[q + k]! > b[k + 3]!) b[k + 3] = t[q + k]!; }
          f.set(b, i * 6);
        });
        return f;
      };
      const fa = boxes(ga.model, A), fb = same ? fa : boxes(gb.model, B);
      setBusy("Procurando elementos próximos…");
      const { pairs } = await ask<{ pairs: [number, number, number][] }>({ kind: "pairs", a: fa, b: fb, same, tol: t });
      if (!pairs.length) { setList([]); say("✅ Nenhuma interferência entre os grupos escolhidos."); return; }
      const top = pairs.sort((p, q) => q[2] - p[2]).slice(0, 4000);
      const pk: [string, string][] = top.map(([i, j]) => [key(ga.model, A[i]!), key(gb.model, (same ? A : B)[j]!)]);
      const depth = new Map(pk.map((x, n) => [x.join("|"), top[n]![2]]));
      setBusy("Comparando superfícies…");
      const { hits } = await ask<{ hits: { a: string; b: string; at: number[] }[] }>({ kind: "tris", tris: Object.fromEntries(pk.flat().map((k) => [k, tris[k]!])), pairs: pk, tol: t });
      const o = v.geoTools.h.origin(), split = (s: string) => { const i = s.lastIndexOf(":"); return { model: s.slice(0, i), id: Number(s.slice(i + 1)) }; };
      const res: Clash[] = hits.map((h, n) => ({ n: n + 1, a: split(h.a), b: split(h.b), at: [h.at[0]! - o.x, h.at[1]! - o.y, h.at[2]! - o.z], depth: depth.get(`${h.a}|${h.b}`) ?? 0, state: "novo" }));
      setList(res);
      say(res.length ? `⚠️ ${res.length} interferência(s) encontrada(s)${pairs.length > top.length ? ` (analisados os ${top.length} pares mais sobrepostos de ${pairs.length})` : ""}.` : "✅ Nenhuma interferência: as caixas se tocam, mas as superfícies não se cruzam.", res.length ? "warn" : "ok");
    } catch (e) { say(`⚠️ A detecção de interferências falhou: ${e instanceof Error ? e.message : e}`, "err"); }
    finally { w.terminate(); setBusy(null); }
  };

  const comment = (cs: Clash[]) => {
    const v = viewer(); if (!v || !cs.length) return;
    const cam = v.camera, r = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0), u = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
    onSave(cs.map((c) => {
      const A = nameOf(c.a), B = nameOf(c.b), s = 0.6, d = r.clone().add(u).multiplyScalar(s);
      return {
        id: newSketchId(), kind: "cloud", color: "#ef4444", points: [[c.at[0] - d.x, c.at[1] - d.y, c.at[2] - d.z], [c.at[0] + d.x, c.at[1] + d.y, c.at[2] + d.z]] as P3[],
        basis: { right: [r.x, r.y, r.z], up: [u.x, u.y, u.z] },
        comment: `Interferência ${c.n}: ${A.el} (${A.model}) × ${B.el} (${B.model})${A.storey ? ` · ${A.storey}` : ""}`,
        created: new Date().toISOString(), status: "Verificar", priority: "Importante",
      } as Sketch;
    }));
    const ns = new Set(cs.map((c) => c.n)); setList((l) => l?.map((c) => (ns.has(c.n) ? { ...c, state: "comentado" } : c)) ?? null);
    say(`💬 ${cs.length} interferência(s) salva(s) como comentário (vão no BCF).`);
  };

  const shown = useMemo(() => (list ?? []).filter((c) => !hideDone || c.state === "novo"), [list, hideDone]);
  const group = (title: string, g: Group, set: (g: Group) => void, color: string) => (
    <div className="clash-group" style={{ borderColor: color }}>
      <div className="line"><b style={{ color }}>{title}</b>
        <select value={g.model} onChange={(e) => set({ model: e.target.value, types: [] })} aria-label={`Modelo do ${title}`}>
          {ready.map((m) => <option key={m.id} value={m.id}>{m.name.replace(/\.ifc$/i, "")}</option>)}
        </select></div>
      <div className="chips">
        <button type="button" className={!g.types.length ? "chip on" : "chip"} onClick={() => set({ ...g, types: [] })}>Todas as categorias</button>
        {typesOf(g.model).slice(0, 18).map(([t, n]) => <button key={t} type="button" className={g.types.includes(t) ? "chip on" : "chip"} onClick={() => set({ ...g, types: g.types.includes(t) ? g.types.filter((x) => x !== t) : [...g.types, t] })}>{typeLabel(t)} {n}</button>)}
      </div>
    </div>
  );
  const stage = typeof document !== "undefined" ? document.querySelector(".stage") : null;
  return (<>
    <button className={open ? "on" : ""} aria-pressed={open} disabled={!ready.length} onClick={() => { const next = !open; onOpen?.(); setOpen(next); }} title="Encontrar elementos que se cruzam entre modelos ou categorias"><ToolIcon name="interferencias" />Interferências</button>
    {open && stage && createPortal(
      <div className="card clash-panel" role="dialog" aria-label="Interferências" onClick={(e) => e.stopPropagation()}>
        <div className="sel-head"><b>Interferências (clash)</b><button className="icon sm" aria-label="Fechar interferências" onClick={() => setOpen(false)}>✕</button></div>
        {group("Grupo A", ga, setGa, "#ef4444")}
        {group("Grupo B", gb, setGb, "#eab308")}
        <div className="line">
          <label className="small">Ignorar sobreposições até (m)<input inputMode="decimal" value={tol} onChange={(e) => setTol(e.target.value)} style={{ width: "5rem", marginLeft: 6 }} /></label>
          <button className="primary sm push" disabled={!!busy} onClick={() => void run()}>{busy ? "Analisando…" : "Detectar"}</button>
        </div>
        {busy && <p className="muted small" role="status">{busy}</p>}
        {list && (<>
          <div className="line small"><b>{list.filter((c) => c.state === "novo").length} pendente(s)</b><span className="muted">de {list.length}</span>
            <label className="check push"><input type="checkbox" checked={hideDone} onChange={(e) => setHideDone(e.target.checked)} /> Só pendentes</label></div>
          <ul className="clash-list">
            {shown.slice(0, 400).map((c) => { const A = nameOf(c.a), B = nameOf(c.b); return (
              <li key={c.n} className={cur === c.n ? "on" : ""}>
                <button className="clash-row" onClick={() => void show(c)}>
                  <b>{c.n}.</b> <span style={{ color: "#ef4444" }}>{A.el}</span> × <span style={{ color: "#ca8a04" }}>{B.el}</span>
                  <span className="muted small"> · {A.storey || B.storey}{c.depth > 0 ? ` · sobreposição ${fmt(c.depth * 100, 0)} cm` : ""}{c.state !== "novo" ? ` · ${c.state}` : ""}</span>
                </button>
                <button className="icon sm" title="Salvar como comentário (vai no BCF)" aria-label={`Comentar interferência ${c.n}`} onClick={() => comment([c])}>💬</button>
                <button className="icon sm" title="Ignorar" aria-label={`Ignorar interferência ${c.n}`} onClick={() => setList((l) => l?.map((x) => (x.n === c.n ? { ...x, state: "ignorado" } : x)) ?? null)}>🚫</button>
              </li>); })}
          </ul>
          {list.some((c) => c.state === "novo") && <div className="line"><button className="ghost" onClick={() => comment(list.filter((c) => c.state === "novo"))}>💬 Salvar pendentes como comentários</button>
            <button className="ghost push" onClick={() => { const t = list.map((c) => { const A = nameOf(c.a), B = nameOf(c.b); return [c.n, A.model, A.el, B.model, B.el, A.storey, fmt(c.depth, 3), c.at.map((x) => fmt(x, 3)).join(" "), c.state].join("\t"); }); void navigator.clipboard?.writeText(["Nº\tModelo A\tElemento A\tModelo B\tElemento B\tPavimento\tSobreposição (m)\tPonto\tSituação", ...t].join("\n")); say("📋 Lista de interferências copiada (cole numa planilha)."); }}>📋 Copiar lista</button></div>}
        </>)}
      </div>, stage)}
  </>);
}
