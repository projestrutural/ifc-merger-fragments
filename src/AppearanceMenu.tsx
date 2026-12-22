// Aparência menu: theme, 3D background, floor (pattern or picture), floor transparency, ground level and grid.
// Translated from IFC Merger Online's AppearanceMenu; the ground level and floor transparency are additions.
import { useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { Background, Floor, FloorImage, GroundInfo } from "./viewer";
import { prepareImage } from "./lib/sketch-image";

export interface FloorState { kind: Floor; show: boolean; img: FloorImage | null; opacity: number }
interface Props {
  dark: boolean; setDark: (v: boolean) => void; bg: Background; setBg: (v: Background) => void; grid: boolean; setGrid: (v: boolean) => void;
  floor: FloorState; setFloor: Dispatch<SetStateAction<FloorState>>;
  groundLevel: number | null; setGroundLevel: (v: number | null) => void; groundAuto: GroundInfo | null;
  say: (text: string, kind?: "ok" | "warn" | "err") => void; modelsCenter: () => [number, number];
}

export default function AppearanceMenu({ dark, setDark, bg, setBg, grid, setGrid, floor, setFloor, groundLevel, setGroundLevel, groundAuto, say, modelsCenter }: Props) {
  const floorFile = useRef<HTMLInputElement>(null);
  const [floorBusy, setFloorBusy] = useState(false);
  const loadFloorImage = async (f: Blob | null | undefined) => {
    if (!f) return;
    setFloorBusy(true);
    try {
      const img = await prepareImage(f);
      if (img.note) say(`Imagem do chão reduzida: ${img.note}`);
      // A first picture is centred under the models (in IFC Merger Online it starts at 0,0, often far from them).
      const [cx, cy] = modelsCenter();
      setFloor((fl) => ({ ...fl, kind: "image", show: true, img: { data: img.data, aspect: img.aspect, width: fl.img?.width ?? 100, rot: fl.img?.rot ?? 0, dx: fl.img?.dx ?? cx, dy: fl.img?.dy ?? cy } }));
    } catch { say("Não foi possível ler essa imagem.", "warn"); }
    finally { setFloorBusy(false); }
  };
  const setFloorImg = (p: Partial<FloorImage>) => setFloor((fl) => (fl.img ? { ...fl, img: { ...fl.img, ...p } } : fl));
  return (
              <div className="card pop" onPaste={(e) => { const it = [...e.clipboardData.items].find((i) => i.type.startsWith("image/")); if (it) { e.preventDefault(); void loadFloorImage(it.getAsFile()); } }}>
                <b>Aparência</b>
                <div className="muted small">Tema</div>
                <div className="seg"><button className={!dark ? "on" : ""} onClick={() => setDark(false)}>Claro</button><button className={dark ? "on" : ""} onClick={() => setDark(true)}>Escuro</button></div>
                <div className="muted small">Fundo do 3D</div>
                <div className="swatches">
                  {(["theme", "sky", "grey", "white", "black"] as Background[]).map((b) => <button key={b} className={`sw sw-${b} ${bg === b ? "on" : ""}`} onClick={() => setBg(b)} title={{ theme: "Tema", sky: "Céu", grey: "Cinza", white: "Branco", black: "Preto" }[b]} />)}
                </div>
                <div className="muted small">Chão</div>
                <div className="floors" role="group" aria-label="Chão">
                  {([["plain", "Liso", "Cinza liso"], ["concrete", "Concreto", "Concreto"], ["grass", "Grama", "Grama"], ["checker", "Xadrez", "Xadrez claro"], ["image", "Imagem", "Imagem…"]] as [Floor, string, string][]).map(([k, short, name]) => (
                    <button key={k} className={floor.kind === k ? "on" : ""} aria-pressed={floor.kind === k} aria-label={name} title={name}
                      onClick={() => { if (k === "image" && !floor.img) floorFile.current?.click(); else setFloor((f) => ({ ...f, kind: k, show: true })); }}>
                      <span className={`fl fl-${k}`}>{k === "image" && (floor.img ? <img src={floor.img.data} alt="" /> : "＋")}</span>
                      <small>{short}</small>
                    </button>
                  ))}
                </div>
                <input ref={floorFile} type="file" accept="image/png,image/jpeg,image/bmp,.bmp" hidden onChange={(e) => { void loadFloorImage(e.target.files?.[0]); e.target.value = ""; }} />
                {floor.kind === "image" && floor.img && (
                  <div className="floor-img">
                    <div className="row"><img src={floor.img.data} alt="Imagem do chão" /><button className="ghost-btn" disabled={floorBusy} onClick={() => floorFile.current?.click()}>{floorBusy ? "Lendo…" : "Trocar imagem"}</button></div>
                    <div className="muted small">Também dá para colar uma imagem (Ctrl+V) com este menu aberto.</div>
                    <div className="grid2">
                      {([["width", "Largura (m)", 1], ["rot", "Rotação (°)", 1], ["dx", "Centro X (m)", 0.5], ["dy", "Centro Y (m)", 0.5]] as [keyof FloorImage, string, number][]).map(([k, label, step]) => (
                        <label key={k}><span className="muted small">{label}</span>
                          <input type="number" step={step} value={floor.img![k] as number} onChange={(e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v)) setFloorImg({ [k]: k === "width" ? Math.max(1, v) : v }); }} /></label>
                      ))}
                    </div>
                    <div className="muted small">Altura: {(floor.img.width / floor.img.aspect).toFixed(1)} m (proporção da imagem). Fica só neste navegador.</div>
                  </div>
                )}
                <label className="check"><input type="checkbox" checked={floor.show} onChange={(e) => setFloor((f) => ({ ...f, show: e.target.checked }))} /> Mostrar chão</label>
                <div className="opacity floor-op" title="Duplo clique volta para 0%" onDoubleClick={() => setFloor((f) => ({ ...f, opacity: 1 }))}>
                  <span className="muted small">Transparência do chão</span>
                  <input type="range" min={0} max={100} step={1} aria-label="Transparência do chão" value={Math.round((1 - floor.opacity) * 100)} onChange={(e) => setFloor((f) => ({ ...f, opacity: 1 - Number(e.target.value) / 100 }))} />
                  <span className="pct">{Math.round((1 - floor.opacity) * 100)}%</span>
                </div>
                <div className="ground">
                  <span className="muted small">Nível do chão e do grid (Z, m)</span>
                  <div className="row">
                    <input type="number" step={0.05} aria-label="Nível do chão (m)" value={groundLevel ?? groundAuto?.z ?? 0}
                      onChange={(e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v)) setGroundLevel(v); }} />
                    <button className="ghost-btn" disabled={groundLevel === null} onClick={() => setGroundLevel(null)}>Automático</button>
                  </div>
                  <span className="muted small">{groundLevel === null
                    ? ({ arch: "Automático: ponto mais baixo da arquitetura, para os elementos enterrados ficarem abaixo do chão.", foundation: "Automático: topo das fundações (sem modelo de arquitetura aberto).", models: "Automático: ponto mais baixo dos modelos (sem arquitetura nem fundações)." } as const)[groundAuto?.from ?? "models"]
                    : `Ajustado à mão${groundAuto ? ` · automático seria ${groundAuto.z.toFixed(2)} m` : ""}. Fica salvo no projeto.`}</span>
                </div>
                <label className="check"><input type="checkbox" checked={grid} onChange={(e) => setGrid(e.target.checked)} /> Mostrar grid</label>
                <div className="muted small">Vale só para você e fica guardado neste navegador.</div>
              </div>
  );
}
