// Address box with suggestions (Google Maps with a key, else OpenStreetMap); picking one fills latitude and longitude.
import { useEffect, useRef, useState } from "react";
import { placeOf, suggestAddress, type AddrHit } from "./lib/address";
import { googleKey } from "./lib/satellite";

export default function AddressSearch({ near, onPick }: { near?: { lat: number; lng: number }; onPick: (p: { lat: number; lng: number; address: string }) => void }) {
  const [q, setQ] = useState(""), [hits, setHits] = useState<AddrHit[]>([]), [err, setErr] = useState<string | null>(null), [act, setAct] = useState(0), [open, setOpen] = useState(false);
  const typed = useRef(false);
  useEffect(() => {
    if (!typed.current) return;
    const ac = new AbortController();
    const t = setTimeout(() => { suggestAddress(q, near, ac.signal).then((h) => { setHits(h); setErr(null); setAct(0); setOpen(true); }, (e: unknown) => { if (!ac.signal.aborted) setErr(e instanceof Error ? e.message : String(e)); }); }, 300);
    return () => { clearTimeout(t); ac.abort(); };
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (h: AddrHit) => { setOpen(false); typed.current = false; setQ([h.text, h.sub].filter(Boolean).join(", ")); placeOf(h).then(onPick, (e: unknown) => setErr(e instanceof Error ? e.message : String(e))); };
  const g = !!googleKey().trim();
  return (
    <div className="addr">
      <label className="f">Buscar endereço
        <input type="search" role="combobox" aria-expanded={open && hits.length > 0} aria-autocomplete="list" placeholder="Rua, número, cidade…" value={q}
          onChange={(e) => { typed.current = true; setQ(e.target.value); }} onFocus={() => hits.length && setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => {
            if (!open || !hits.length) return;
            if (e.key === "ArrowDown") { e.preventDefault(); setAct((a) => (a + 1) % hits.length); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setAct((a) => (a - 1 + hits.length) % hits.length); }
            else if (e.key === "Enter") { e.preventDefault(); pick(hits[act]!); } else if (e.key === "Escape") setOpen(false);
          }} />
      </label>
      {open && hits.length > 0 && (
        <ul className="addr-list" role="listbox">
          {hits.map((h, i) => <li key={h.id} role="option" aria-selected={i === act} className={i === act ? "on" : ""} onMouseDown={(e) => { e.preventDefault(); pick(h); }}>
            <b>{h.text}</b>{h.sub && <small className="muted"> {h.sub}</small>}</li>)}
          <li className="addr-src muted small">{g ? "Sugestões do Google Maps" : "Sugestões do OpenStreetMap · com a chave do Google (aba ⚙️ Chaves) vêm do Google Maps"}</li>
        </ul>
      )}
      {err && <p className="err-text small">Busca de endereço: {err}.</p>}
    </div>
  );
}
