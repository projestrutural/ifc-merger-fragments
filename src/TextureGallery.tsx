// Gallery of realistic textures from Poly Haven or AmbientCG (both CC0): source, group chips, search and thumbnails with real size.
import { useEffect, useMemo, useState } from "react";
import { phCatalog, phThumb, PH_GROUPS, type PhTex } from "./lib/polyhaven";
import { acgSearch, acgThumb, ACG_Q } from "./lib/ambientcg";
import { SRC_NAME, texPage, type TexSrc } from "./lib/tex-sources";

const fmt = (v: number) => String(v).replace(".", ",");

/** selected: "ph:slug" / "acg:id" of the texture in use. */
export default function TextureGallery({ group: g0 = "Concreto", selected, onPick, busy }: { group?: string; selected?: string | null; onPick: (t: PhTex, src: TexSrc) => void; busy?: string | null }) {
  const [src, setSrc0] = useState<TexSrc>(() => (localStorage.getItem("ifm-tex-src") === "acg" ? "acg" : "ph"));
  const setSrc = (s: TexSrc) => { setSrc0(s); try { localStorage.setItem("ifm-tex-src", s); } catch { /* private */ } };
  const [list, setList] = useState<PhTex[] | null>(null), [err, setErr] = useState<string | null>(null);
  const [group, setGroup] = useState(g0), [q, setQ] = useState(""), [lim, setLim] = useState(24), [aq, setAq] = useState("");
  useEffect(() => { const t = setTimeout(() => setAq(q), 500); return () => clearTimeout(t); }, [q]);
  useEffect(() => {
    setList(null); setErr(null);
    const fail = (e: unknown) => setErr(e instanceof Error ? e.message : String(e));
    if (src === "ph") phCatalog().then(setList, fail); else acgSearch(aq.trim() || ACG_Q[group] || "").then(setList, fail);
  }, [src, group, aq]);
  useEffect(() => { setLim(24); }, [group, q]);
  const shown = useMemo(() => {
    if (!list) return [];
    const re = PH_GROUPS.find(([l]) => l === group)?.[1], s = q.trim().toLowerCase();
    if (src === "acg") return list; // already searched on the server
    return list.filter((t) => (s ? t.text.includes(s) : !re || re.test(t.text)));
  }, [list, group, q, src]);
  return (
    <div className="tg">
      <div className="seg tg-src">{(["ph", "acg"] as TexSrc[]).map((s) => <button key={s} className={src === s ? "on" : ""} onClick={() => setSrc(s)}>{SRC_NAME[s]}</button>)}</div>
      <div className="tg-chips">{PH_GROUPS.map(([l]) => <button key={l} className={`chip${group === l && !q ? " on" : ""}`} onClick={() => { setGroup(l); setQ(""); }}>{l}</button>)}</div>
      <input className="search" placeholder="Buscar em inglês: brick, oak, granite…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar textura" />
      {err && <p className="small warn">Não consegui abrir o catálogo da {SRC_NAME[src]} ({err}). Confira a internet ou troque de site; as texturas simples continuam disponíveis.</p>}
      {!list && !err && <p className="small muted" role="status">Carregando o catálogo…</p>}
      {list && <div className="tg-grid">
        {shown.slice(0, lim).map((t) => (
          <button key={t.slug} className={`tg-item${selected === `${src}:${t.slug}` ? " on" : ""}`} onClick={() => onPick(t, src)} disabled={!!busy} title={`${t.name} · ${fmt(t.size)} m · ${SRC_NAME[src]} (CC0)`}>
            <img src={src === "ph" ? phThumb(t.slug) : acgThumb(t.slug)} alt="" loading="lazy" />
            <span>{busy === t.slug ? "Baixando…" : t.name}</span><small>{fmt(t.size)} m</small>
          </button>
        ))}
        {!shown.length && <p className="small muted">Nada encontrado.</p>}
      </div>}
      {shown.length > lim && <button className="link small" onClick={() => setLim((n) => n + 24)}>Mostrar mais ({shown.length - lim})</button>}
      <p className="small muted">Texturas de <a href={selected?.startsWith(`${src}:`) ? texPage(selected) : src === "ph" ? "https://polyhaven.com/textures" : "https://ambientcg.com/list?type=material"} target="_blank" rel="noreferrer">{SRC_NAME[src]}</a> · licença CC0 (uso livre).{src === "acg" ? " Cada textura baixa um pacote de alguns MB." : ""}</p>
    </div>
  );
}
