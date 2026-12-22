// Ajuda: the user manual with search, zoomable screenshots and a printable PDF (port of IFC Merger Online's ManualPage).
import { useEffect, useMemo, useState } from "react";
import { MANUAL, MANUAL_APP, MANUAL_DATE, MANUAL_TITLE, searchManual } from "./lib/manual";
import { MANUAL_IMAGES } from "./lib/manual/images";
import type { Block, Chapter } from "./lib/manual/types";
import "./manual.css";

const base = () => new URL(".", location.href).href;
const cache = new Map<string, Promise<string>>();
/** Screenshot as a data URL (stored as base64 text). */
const imageUrl = (id: string) => {
  let p = cache.get(id);
  if (!p) { p = fetch(new URL(`manual/${id}.txt`, base())).then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status))))).then((t) => `data:image/webp;base64,${t.trim()}`); cache.set(id, p); }
  return p;
};

function Rich({ text }: { text: string }) {
  return <>{text.split("**").map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : part))}</>;
}

function Shot({ id, caption, onZoom }: { id: string; caption: string; onZoom: (u: string) => void }) {
  const im = MANUAL_IMAGES[id];
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => { let ok = true; if (im) imageUrl(id).then((u) => { if (ok) setSrc(u); }, () => undefined); return () => { ok = false; }; }, [id, im]);
  if (!im) return null;
  const cap = im.caption ?? caption;
  return (
    <figure className="m-fig">
      <button type="button" className="m-shot" style={{ maxWidth: im.w, aspectRatio: `${im.w} / ${im.h}` }} onClick={() => src && onZoom(src)} aria-label={`Ampliar imagem: ${cap}`}>
        {src && <img src={src} alt={cap} width={im.w} height={im.h} />}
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

export default function ManualPage() {
  const [query, setQuery] = useState("");
  const [zoom, setZoom] = useState<string | null>(null);
  const chapters = useMemo(() => searchManual(MANUAL, query), [query]);
  const numberOf = (id: string) => MANUAL.findIndex((c) => c.id === id) + 1;
  const found = chapters.reduce((n, c) => n + c.sections.length, 0);
  useEffect(() => { document.title = `${MANUAL_TITLE} · ${MANUAL_APP}`; try { document.documentElement.dataset.theme = localStorage.getItem("ifm-theme") === "dark" ? "dark" : "light"; } catch { /* none */ } }, []);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") setZoom(null); }; addEventListener("keydown", k); return () => removeEventListener("keydown", k); }, []);
  /** PDF: every screenshot is loaded first, then the browser's print dialog (Salvar como PDF). */
  const print = async () => { setQuery(""); await Promise.all(Object.keys(MANUAL_IMAGES).map((id) => imageUrl(id).catch(() => ""))); setTimeout(() => window.print(), 600); };
  return (
    <div className="manual">
      <header className="m-head">
        <div className="m-brand"><div className="logo">JB</div><div><h1>{MANUAL_TITLE}</h1><p className="muted small mono">{MANUAL_APP} · {MANUAL_DATE}</p></div></div>
        <div className="m-actions">
          <button className="ghost-btn" onClick={() => void print()} aria-label="Imprimir ou salvar o manual em PDF">⬇ PDF</button>
          <a className="primary m-back" href={base()} aria-label="Voltar ao aplicativo">← Aplicativo</a>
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
          <div className="m-cover"><h1>{MANUAL_TITLE}</h1><p>{MANUAL_APP} · {MANUAL_DATE}</p><p>J B DORR Estrutural</p></div>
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
