// Short videos of the request (same file in both apps: ifc-merger-fragments src/server/flyover.tsx, ifc-visita-3d src/lib/visit/flyover.tsx; change both together).
// They are only calculated when asked for here. What was chosen goes after the scene, in a second gzip block: "IFCVIDEO" + JSON, read by imagens/trabalhador.py (filmes_de).
export interface Film { /** place of the picture in the request, from 1 */ vista: number; tipos: ("sol" | "destaque")[]; /** width of the 16:9 picture, in pixels */ largura: number }
export interface FilmAsk { sol: boolean; destaque: boolean; w: number; /** the picture it starts from; the first that serves when absent */ id?: number }
export const NO_FILM: FilmAsk = { sol: false, destaque: false, w: 1280 };
export interface FilmShot { id: number; thumb: string; /** seen from above, without cut or X-ray */ fits: boolean }
const SIZES = [["480p, a mais rápida", 854], ["720p", 1280], ["1080p, FULL HD", 1920], ["1440p, a mais demorada", 2560]] as const;
const start = (x: FilmAsk, l: FilmShot[]) => l.find((s) => s.fits && s.id === x.id) ?? l.find((s) => s.fits);
/** What goes in the request; null = no video. */
export function filmOf(x: FilmAsk, l: FilmShot[]): Film | null { const s = start(x, l), tipos = (["sol", "destaque"] as const).filter((k) => x[k]); return s && tipos.length ? { vista: l.indexOf(s) + 1, tipos, largura: x.w } : null; }
export async function withFilm(cena: Blob, f: Film | null): Promise<Blob> {
  if (!f) return cena; const more = await new Response(new Blob(["IFCVIDEO", JSON.stringify(f)]).stream().pipeThrough(new CompressionStream("gzip"))).blob(); return new Blob([cena, more], { type: cena.type });
}
/** The box in the last step before sending. Nothing comes marked. */
export function FilmPick({ list, value, set, max }: { list: FilmShot[]; value: FilmAsk; set: (x: FilmAsk) => void; /** width of the account */ max?: number }) {
  const from = start(value, list), some = !!from && (value.sol || value.destaque), sizes = SIZES.filter(([, w]) => w <= Math.max(1280, max ?? 1920));
  return <fieldset className="extras films"><legend>Vídeos (opcional)</legend>
    <label><input type="checkbox" disabled={!from} checked={!!from && value.sol} onChange={(e) => set({ ...value, sol: e.target.checked })} />Sobrevoo com o sol, do amanhecer ao fim da tarde</label>
    <label><input type="checkbox" disabled={!from} checked={!!from && value.destaque} onChange={(e) => set({ ...value, destaque: e.target.checked })} />Destaque do edifício: a vizinhança se apaga durante o sobrevoo</label>
    {!from && <small>Para pedir vídeos, inclua no envio uma vista do alto, sem corte nem raio X.</small>}
    {some && <>
      <span className="film-size">Resolução dos vídeos: <select aria-label="Resolução dos vídeos" value={value.w} onChange={(e) => set({ ...value, w: Number(e.target.value) })}>{sizes.map(([t, w]) => <option key={w} value={w}>{t}</option>)}</select></span>
      {list.filter((s) => s.fits).length > 1 && <><span>Começar de qual vista?</span><ul>{list.map((s, i) => s.fits && <li key={s.id}><button type="button" className={s === from ? "on" : ""} aria-pressed={s === from} aria-label={`Vídeo a partir da imagem ${i + 1}`} onClick={() => set({ ...value, id: s.id })}><img src={s.thumb} alt="" /></button></li>)}</ul></>}
      <small>Cada vídeo tem 10 segundos e é calculado quadro a quadro, depois das imagens. Pode levar horas, e chega em um e-mail separado.</small></>}
  </fieldset>;
}
