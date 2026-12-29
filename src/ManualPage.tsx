// Ajuda: the user manual with search, zoomable screenshots and a printable PDF (port of IFC Merger Online's ManualPage).
import { useEffect, useMemo, useState } from "react";
import { MANUAL, MANUAL_APP, MANUAL_DATE, MANUAL_TITLE, searchManual } from "./lib/manual";
import { MANUAL_IMAGES } from "./lib/manual/images";
import type { Block, Chapter } from "./lib/manual/types";
import "./manual.css";

const base = () => new URL(".", location.href).href;
/** Screenshot file (public/manual/<id>.webp); a missing one is simply left out. */
const imageUrl = (id: string) => new URL(`manual/${id}.webp`, base()).href;

function Rich({ text }: { text: string }) {
  return <>{text.split("**").map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : part))}</>;
}

function Shot({ id, caption, onZoom }: { id: string; caption: string; onZoom: (u: string) => void }) {
  const im = MANUAL_IMAGES[id];
  const [missing, setMissing] = useState(false);
  if (!im || missing) return null;
  const cap = im.caption ?? caption, src = imageUrl(id);
  return (
    <figure className="m-fig">
      <button type="button" className="m-shot" style={{ maxWidth: im.w, aspectRatio: `${im.w} / ${im.h}` }} onClick={() => onZoom(src)} aria-label={`Ampliar imagem: ${cap}`}>
        <img src={src} alt={cap} width={im.w} height={im.h} loading="lazy" decoding="async" onError={() => setMissing(true)} />
      </button>
      <figcaption>{cap}</figcaption>
    </figure>
  );
}

function BlockView({ b, onZoom }: { b: Block; onZoom: (u: string) => void }) {
  if (b.t === "p") return <p><Rich text={b.text} /></p>;
  if (b.t === "steps") return <ol>{b.items.map((x, i) => <li key={i}><Rich text={x} /></li>)}</ol>;
  if (b.t === "list") return <ul>{b.items.map((x, i) => <li key={i}><Rich text={x} /></li>)}</ul>;
  if (b.t === "tip" || b.t === "warn") return <div className={`m-note ${b.t}`}><b>{b.t === "tip" ? "Dica: " : "Atenção: "}</b><Rich text={b.text} /></div>;
  if (b.t === "table") return (
    <div className="m-table"><table>
      <thead><tr>{b.head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
      <tbody>{b.rows.map((r, i) => <tr key={i}>{r.map((c, k) => <td key={k}><Rich text={c} /></td>)}</tr>)}</tbody>
    </table></div>
  );
  return <Shot id={b.id} caption={b.caption} onZoom={onZoom} />;
}

function Toc({ chapters, numberOf, onPick }: { chapters: Chapter[]; numberOf: (id: string) => number; onPick?: () => void }) {
  return (
    <nav aria-label="Índice do manual"><ol className="m-toc">
      {chapters.map((c) => (
        <li key={c.id}><a href={`#${c.id}`} onClick={onPick}>{numberOf(c.id)}. {c.title}</a>
          <ol>{c.sections.map((s) => <li key={s.id}><a href={`#${c.id}-${s.id}`} onClick={onPick}>{s.title}</a></li>)}</ol>
        </li>
      ))}
    </ol></nav>
  );
}

export const PDF_NAME = "manual-ifc-merger-fragments.pdf";

export default function ManualPage({ onClose }: { onClose?: () => void }) {
  const [query, setQuery] = useState("");
  const [zoom, setZoom] = useState<string | null>(null);
  const chapters = useMemo(() => searchManual(MANUAL, query), [query]);
  const numberOf = (id: string) => MANUAL.findIndex((c) => c.id === id) + 1;
  const found = chapters.reduce((n, c) => n + c.sections.length, 0);
  useEffect(() => { if (onClose) return; document.title = `${MANUAL_TITLE} · ${MANUAL_APP}`; try { document.documentElement.dataset.theme = "light"; /* the manual is always light, as its pictures */ } catch { /* none */ } }, []);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") { if (document.querySelector(".m-zoom")) setZoom(null); else onClose?.(); } }; addEventListener("keydown", k); return () => removeEventListener("keydown", k); }, []);
  /** PDF: every screenshot is loaded first, then the browser's print dialog (Salvar como PDF). */
  /** The PDF built with the site (scripts/manual-pdf.mjs); without it, the browser's print dialog (Salvar como PDF). */
  const pdf = async (e: React.MouseEvent) => {
    e.preventDefault();
    const url = new URL(PDF_NAME, base()).href;
    const ok = await fetch(url, { method: "HEAD" }).then((r) => r.ok && !(r.headers.get("content-type") ?? "").includes("html"), () => false);
    if (ok) { const a = document.createElement("a"); a.href = url; a.download = PDF_NAME; a.click(); return; }
    setQuery(""); document.querySelectorAll<HTMLImageElement>(".m-shot img").forEach((i) => { i.loading = "eager"; }); setTimeout(() => window.print(), 1500);
  };
  return (
    <div className="manual" data-theme="light">
      <header className="m-head">
        <div className="m-brand"><div className="logo">JB</div><div><h1>{MANUAL_TITLE}</h1><p className="muted small mono">{MANUAL_APP} · {MANUAL_DATE}</p></div></div>
        <div className="m-actions">
          <a className="ghost-btn m-pdf" href={PDF_NAME} onClick={(e) => void pdf(e)} aria-label="Baixar o manual em PDF">⬇ PDF</a>
          {onClose ? <button className="primary m-back" onClick={onClose} aria-label="Voltar ao aplicativo">← Aplicativo</button> : <a className="primary m-back" href={base()} aria-label="Voltar ao aplicativo">← Aplicativo</a>}
        </div>
        <div className="m-search">
          <input type="search" aria-label="Buscar no manual" placeholder="Buscar no manual…" value={query} onChange={(e) => setQuery(e.target.value)} />
          {query.trim() && <p role="status" className="muted small">{found ? `${found} ${found === 1 ? "seção encontrada" : "seções encontradas"}` : "Nada encontrado. Tente outra palavra."}</p>}
        </div>
      </header>
      <div className="m-body">
        <aside className="m-side"><p className="muted small mono">ÍNDICE</p><Toc chapters={chapters} numberOf={numberOf} /></aside>
        <main className="m-main">
          <details className="m-toc-mobile"><summary>Índice</summary><Toc chapters={chapters} numberOf={numberOf} onPick={() => (document.querySelector(".m-toc-mobile") as HTMLDetailsElement | null)?.removeAttribute("open")} /></details>
          <div className="m-cover">
            <p className="m-cover-kind">{MANUAL_TITLE}</p>
            {([["IFC MERGER ONLINE", "capa-merger"], ["IFC TOUR VIRTUAL", "capa-tour"]] as const).map(([name, id]) => <section key={id}><h1>{name}</h1><img src={`${base()}manual/${id}.webp`} alt="" onError={(e) => { e.currentTarget.style.display = "none"; }} /></section>)}
            <p className="m-cover-by">J B Dorr Estrutural · {MANUAL_DATE}</p>
          </div>
          {chapters.map((c) => (
            <section key={c.id} id={c.id} className="m-ch">
              <h2>{numberOf(c.id)}. {c.title}</h2>
              <p className="m-intro">{c.intro}</p>
              {c.sections.map((s) => (
                <section key={s.id} id={`${c.id}-${s.id}`} className="m-sec">
                  <h3>{numberOf(c.id)}.{MANUAL[numberOf(c.id) - 1]!.sections.findIndex((x) => x.id === s.id) + 1} {s.title}</h3>
                  {s.blocks.map((b, i) => <BlockView key={i} b={b} onZoom={setZoom} />)}
                </section>
              ))}
            </section>
          ))}
          <footer className="m-foot"><a href="https://www.projestrutural.com.br/" target="_blank" rel="noopener">J B DORR Estrutural · projestrutural.com.br</a></footer>
        </main>
      </div>
      {zoom && <div className="m-zoom" role="dialog" aria-label="Imagem ampliada" onClick={() => setZoom(null)}><img src={zoom} alt="" /></div>}
    </div>
  );
}
