// Where the satellite picture comes from (Esri or Google), why, and how to change it.
import { useEffect, useState } from "react";
import { brDate, googleKey, onSatStatus, satRelease, satStatus, setSatRelease, setWantedSource, waybackReleases, wantedSource, type Provider, type Release, type SatStatus } from "./lib/satellite";

export function useSatStatus(): SatStatus {
  const [s, set] = useState(satStatus());
  useEffect(() => onSatStatus(set), []);
  return s;
}
const NAME: Record<Provider, string> = { esri: "Esri World Imagery", google: "Google Maps" };

/** One line: "Imagens: Esri (sem chave do Google)". */
export function SatBadge({ onGo }: { onGo?: () => void }) {
  const s = useSatStatus();
  return (
    <p className={`sat-src small${s.error ? " warn" : ""}`}>
      🛰️ Imagens: <b>{NAME[s.using]}</b> <span className="muted">({s.why})</span>
      {onGo && <> · <button className="link inline" onClick={onGo}>trocar</button></>}
    </p>
  );
}

/** Date of the picture: Esri keeps its past releases (World Imagery Wayback); Google has no choice of date. */
export function SatDate({ onChange }: { onChange: () => void }) {
  const s = useSatStatus(), [list, setList] = useState<Release[] | null>(null), [err, setErr] = useState(false), [cur, setCur] = useState(satRelease()?.num ?? 0);
  useEffect(() => { if (s.using === "esri" && !list) waybackReleases().then(setList, () => setErr(true)); }, [s.using, list]);
  if (s.using === "google") return <p className="small muted">O Google não deixa escolher a data da imagem. Para ver imagens antigas, escolha a Esri em Mapa › Chaves.</p>;
  return (
    <label className="f sat-date">Data da imagem
      <select value={cur} disabled={!list} onChange={(e) => { const n = Number(e.target.value), r = list?.find((x) => x.num === n) ?? null; setSatRelease(r); setCur(n); onChange(); }}>
        <option value={0}>Mais recente (atual)</option>
        {(list ?? []).map((r) => <option key={r.num} value={r.num}>{brDate(r.date)}</option>)}
      </select>
      <small className="muted">{err ? "Não consegui ler o histórico de imagens da Esri." : list ? `${list.length} versões (Esri Wayback). Uma versão só traz imagem nova onde o lugar foi refotografado; nas outras repete a anterior.` : "Lendo o histórico de imagens…"}</small>
    </label>
  );
}

/** The full choice, for the Chaves tab. */
export default function SatSource({ onChange }: { onChange: () => void }) {
  const s = useSatStatus(), [want, setWant] = useState(wantedSource()), key = !!googleKey();
  const pick = (p: Provider) => { setWantedSource(p); setWant(p); onChange(); };
  return (
    <div className="sat-choose">
      <div className="seg" role="radiogroup" aria-label="Fonte das imagens de satélite">
        <button role="radio" aria-checked={want === "esri"} className={want === "esri" ? "on" : ""} onClick={() => pick("esri")}>Esri (grátis, sem chave)</button>
        <button role="radio" aria-checked={want === "google"} className={want === "google" ? "on" : ""} onClick={() => pick("google")}>Google Maps</button>
      </div>
      <SatBadge />
      <SatDate onChange={onChange} />
      {want === "google" && !key && <p className="small muted">Cole abaixo uma chave do Google Maps e clique em Salvar. Enquanto não houver chave, as imagens vêm da Esri.</p>}
      {want === "google" && key && s.using === "esri" && (
        <div className="sat-fix small">
          <b>O Google não aceitou a chave.</b>{s.error && <span className="muted"> {s.error}</span>}
          <ol>
            <li>No Google Cloud Console, em <i>APIs e serviços › Biblioteca</i>, ative a <b>Map Tiles API</b> (satélite) e a <b>Places API (New)</b> (busca de endereço).</li>
            <li>O projeto da chave precisa ter <b>faturamento</b> ativo (o Google exige, mesmo dentro da cota gratuita).</li>
            <li>Em <i>Credenciais › a sua chave</i>: se houver restrição por site, inclua <span className="mono">https://projestrutural.github.io/*</span>; se houver restrição de APIs, inclua as duas acima.</li>
          </ol>
          <button className="ghost-btn" onClick={onChange}>Tentar o Google de novo</button>
        </div>
      )}
    </div>
  );
}
