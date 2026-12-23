// Where the satellite picture comes from (Esri or Google), why, and how to change it.
import { useEffect, useState } from "react";
import { bingVintage, brDate, vintKey, googleKey, onSatStatus, satRelease, satStatus, setSatRelease, setWantedSource, waybackReleases, wantedSource, type Provider, type Release, type SatStatus } from "./lib/satellite";

export function useSatStatus(): SatStatus {
  const [s, set] = useState(satStatus());
  useEffect(() => onSatStatus(set), []);
  return s;
}
const NAME: Record<Provider, string> = { esri: "Esri World Imagery", google: "Google Maps", bing: "Microsoft Bing" };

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
export function SatDate({ onChange, at }: { onChange: () => void; at?: { lat: number; lng: number } }) {
  const s = useSatStatus(), [list, setList] = useState<Release[] | null>(null), [err, setErr] = useState(false), [cur, setCur] = useState(satRelease()?.num ?? 0);
  const [vint, setVint] = useState<{ k: string; v: string | null } | null>(null);
  useEffect(() => { if (s.using === "esri" && !list) waybackReleases().then(setList, () => setErr(true)); }, [s.using, list]);
  const vk = at ? vintKey(at.lat, at.lng) : "";
  useEffect(() => {
    if (s.using !== "bing" || !at) return;
    let alive = true;
    void bingVintage(at.lat, at.lng).then((v) => { if (alive) setVint({ k: vk, v }); }, () => { if (alive) setVint({ k: vk, v: null }); });
    return () => { alive = false; };
  }, [s.using, vk]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = vint && vint.k === vk ? vint.v : undefined;
  if (s.using === "bing") return <p className="small muted">Data da imagem do Bing neste ponto: <b>{shown === undefined ? "consultando…" : shown ?? "o Bing não informou"}</b>. O Bing não deixa escolher outra data; para imagens antigas, escolha a Esri.</p>;
  if (s.using === "google") return <p className="small muted">O Google não informa nem deixa escolher a data da imagem. Para comparar datas, escolha a Esri (histórico) ou o Bing.</p>;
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

/** The full choice: Google Maps, Esri or Bing, with what is really in use, the date and help when a source fails. */
export default function SatSource({ onChange, at, cesium }: { onChange: () => void; at?: { lat: number; lng: number }; cesium: boolean }) {
  const s = useSatStatus(), [want, setWant] = useState(wantedSource()), key = !!googleKey();
  const pick = (p: Provider) => { setWantedSource(p); setWant(p); onChange(); };
  const opt = (p: Provider, label: string, title: string) => <button role="radio" aria-checked={want === p} className={want === p ? "on" : ""} title={title} onClick={() => pick(p)}>{label}</button>;
  return (
    <div className="sat-choose">
      <div className="seg sat-3" role="radiogroup" aria-label="Fonte das imagens de satélite">
        {opt("google", "Google Maps", "Precisa da chave do Google (aba Chaves)")}
        {opt("esri", "Esri", "Grátis, sem chave; tem histórico de datas")}
        {opt("bing", "Bing", "Microsoft Bing, pelo token do Cesium ion (aba Chaves)")}
      </div>
      <SatBadge />
      <SatDate onChange={onChange} at={at} />
      {want === "google" && !key && <p className="small muted">Sem chave do Google: cole uma na aba ⚙️ Chaves. Enquanto isso, as imagens vêm da Esri.</p>}
      {want === "bing" && !cesium && <p className="small muted">O Bing vem pelo Cesium ion: cole o token na aba ⚙️ Chaves. Enquanto isso, as imagens vêm da Esri.</p>}
      {want === "bing" && cesium && s.using === "esri" && s.error && <p className="small warn">O Bing não abriu: {s.error}. A conta gratuita do Cesium ion costuma incluir a imagem do Bing (Bing Maps Aerial); confira em cesium.com/ion › Asset Depot.</p>}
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
