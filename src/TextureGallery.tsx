// Gallery of realistic textures (Poly Haven, CC0): group chips, search and thumbnails with their real size.
import { useEffect, useMemo, useState } from "react";
import { phCatalog, phPage, phThumb, PH_GROUPS, type PhTex } from "./lib/polyhaven";

const fmt = (v: number) => String(v).replace(".", ",");

export default function TextureGallery({ group: g0 = "Concreto", selected, onPick, busy }: { group?: string; selected?: string | null; onPick: (t: PhTex) => void; busy?: string | null }) {
  const [list, setList] = useState<PhTex[] | null>(null), [err, setErr] = useState<string | null>(null);
  const [group, setGroup] = useState(g0), [q, setQ] = useState(""), [lim, setLim] = useState(24);
  useEffect(() => { phCatalog().then(setList, (e: unknown) => setErr(e instanceof Error ? e.message : String(e))); }, []);
  useEffect(() => { setLim(24); }, [group, q]);
  const shown = useMemo(() => {
    if (!list) return [];
    const re = PH_GROUPS.find(([l]) => l === group)?.[1], s = q.trim().toLowerCase();
    return list.filter((t) => (s ? t.text.includes(s) : !re || re.test(t.text)));
  }, [list, group, q]);
  return (
    <div className="tg">
      <div className="tg-chips">{PH_GROUPS.map(([l]) => <button key={l} className={`chip${group === l && !q ? " on" : ""}`} onClick={() => { setGroup(l); setQ(""); }}>{l}</button>)}</div>
      <input className="search" placeholder="Buscar em inglês: brick, oak, granite…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar textura" />
      {err && <p className="small warn">Não consegui abrir o catálogo da Poly Haven ({err}). Confira a internet; as texturas simples continuam disponíveis.</p>}
      {!list && !err && <p className="small muted" role="status">Carregando o catálogo…</p>}
      {list && <div className="tg-grid">
        {shown.slice(0, lim).map((t) => (
          <button key={t.slug} className={`tg-item${selected === t.slug ? " on" : ""}`} onClick={() => onPick(t)} disabled={!!busy} title={`${t.name} · ${fmt(t.size)} m · Poly Haven (CC0)`}>
            <img src={phThumb(t.slug)} alt="" loading="lazy" />
            <span>{busy === t.slug ? "Baixando…" : t.name}</span><small>{fmt(t.size)} m</small>
          </button>
        ))}
        {!shown.length && <p className="small muted">Nada encontrado.</p>}
      </div>}
      {shown.length > lim && <button className="link small" onClick={() => setLim((n) => n + 24)}>Mostrar mais ({shown.length - lim})</button>}
      <p className="small muted">Texturas de <a href={selected ? phPage(selected) : "https://polyhaven.com/textures"} target="_blank" rel="noreferrer">Poly Haven</a> · licença CC0 (uso livre).</p>
    </div>
  );
}
