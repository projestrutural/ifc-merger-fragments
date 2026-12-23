// Aparência menu, in two tabs: Vista (theme, background, grid, ground level) and Chão e texturas (simple patterns,
// a picture of the user's, or a realistic Poly Haven / AmbientCG texture at its real size).
// Translated from IFC Merger Online's AppearanceMenu; the ground level and floor transparency are additions.
import { useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { Background, Floor, FloorImage, GroundInfo } from "./viewer";
import { prepareImage } from "./lib/sketch-image";
import { chooseFloorTex, floorTexInfo, type FloorTex } from "./lib/floor-tex";
import TextureGallery from "./TextureGallery";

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
  const [tab, setTab] = useState<"view" | "floor">(() => (localStorage.getItem("ifm-app-tab") === "floor" ? "floor" : "view"));
  const go = (t: "view" | "floor") => { setTab(t); try { localStorage.setItem("ifm-app-tab", t); } catch { /* private */ } };
  const [real, setReal] = useState(floorTexInfo()), [busy, setBusy] = useState<string | null>(null), [sizeTxt, setSizeTxt] = useState(real ? String(real.size).replace(".", ",") : "");
  const pickReal = async (t: FloorTex) => {
    setBusy(t.slug);
    try { await chooseFloorTex(t); setReal(t); setSizeTxt(String(t.size).replace(".", ",")); setFloor((f) => ({ ...f, kind: "texture", show: true })); say(`🧱 Chão: ${t.name} (${t.lib?.startsWith("acg:") ? "AmbientCG" : "Poly Haven"}), repetindo a cada ${String(t.size).replace(".", ",")} m.`); }
    catch (e) { say(`Não consegui baixar a textura ${t.name}: ${e instanceof Error ? e.message : e}`, "warn"); }
    finally { setBusy(null); }
  };
  const BG: [Background, string][] = [["theme", "Tema"], ["sky", "Céu"], ["grey", "Cinza"], ["white", "Branco"], ["black", "Preto"]];
  return (
    <div className="card pop app-menu" onPaste={(e) => { const it = [...e.clipboardData.items].find((i) => i.type.startsWith("image/")); if (it) { e.preventDefault(); void loadFloorImage(it.getAsFile()); go("floor"); } }}>
      <div className="pm-head"><b>Aparência</b><span className="muted small">vale só para você, neste navegador</span></div>
      <div className="seg pm-tabs" role="tablist">
        <button role="tab" aria-selected={tab === "view"} className={tab === "view" ? "on" : ""} onClick={() => go("view")}>🎨 Vista</button>
        <button role="tab" aria-selected={tab === "floor"} className={tab === "floor" ? "on" : ""} onClick={() => go("floor")}>🧱 Chão e texturas</button>
      </div>
      {tab === "view" ? (<>
        <section className="pm-sec">
          <h4>Tema</h4>
          <div className="seg"><button className={!dark ? "on" : ""} onClick={() => setDark(false)}>☀️ Claro</button><button className={dark ? "on" : ""} onClick={() => setDark(true)}>🌙 Escuro</button></div>
        </section>
        <section className="pm-sec">
          <h4>Fundo do 3D</h4>
          <div className="pm-bg">{BG.map(([b, l]) => <button key={b} className={bg === b ? "on" : ""} onClick={() => setBg(b)} aria-pressed={bg === b}><span className={`sw sw-${b}`} /><small>{l}</small></button>)}</div>
        </section>
        <section className="pm-sec">
          <h4>Grid e nível do chão</h4>
          <label className="check"><input type="checkbox" checked={grid} onChange={(e) => setGrid(e.target.checked)} /> Mostrar grid</label>
          <div className="row pm-row">
            <span className="small">Nível (Z, m)</span>
            <input type="number" step={0.05} aria-label="Nível do chão (m)" value={groundLevel ?? groundAuto?.z ?? 0}
              onChange={(e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v)) setGroundLevel(v); }} />
            <button className="ghost-btn" disabled={groundLevel === null} onClick={() => setGroundLevel(null)}>Automático</button>
          </div>
          <p className="muted small">{groundLevel === null
            ? ({ arch: "Automático: ponto mais baixo da arquitetura, para os elementos enterrados ficarem abaixo do chão.", foundation: "Automático: topo das fundações (sem modelo de arquitetura aberto).", models: "Automático: ponto mais baixo dos modelos (sem arquitetura nem fundações)." } as const)[groundAuto?.from ?? "models"]
            : `Ajustado à mão${groundAuto ? ` · automático seria ${groundAuto.z.toFixed(2)} m` : ""}. Fica salvo no projeto.`}</p>
        </section>
      </>) : (<>
        <section className="pm-sec pm-inline">
          <label className="check"><input type="checkbox" checked={floor.show} onChange={(e) => setFloor((f) => ({ ...f, show: e.target.checked }))} /> Mostrar chão</label>
          <div className="opacity floor-op" title="Duplo clique volta para 0%" onDoubleClick={() => setFloor((f) => ({ ...f, opacity: 1 }))}>
            <span className="muted small">Transparência</span>
            <input type="range" min={0} max={100} step={1} aria-label="Transparência do chão" value={Math.round((1 - floor.opacity) * 100)} onChange={(e) => setFloor((f) => ({ ...f, opacity: 1 - Number(e.target.value) / 100 }))} />
            <span className="pct">{Math.round((1 - floor.opacity) * 100)}%</span>
          </div>
        </section>
        <section className="pm-sec">
          <h4>Simples</h4>
          <div className="floors" role="group" aria-label="Chão">
            {([["plain", "Liso", "Cinza liso"], ["concrete", "Concreto", "Concreto"], ["grass", "Grama", "Grama"], ["checker", "Xadrez", "Xadrez claro"], ["water", "Água", "Água (lago, represa)"], ["image", "Imagem", "Imagem sua (planta, foto aérea…)"]] as [Floor, string, string][]).map(([k, short, name]) => (
              <button key={k} className={floor.kind === k ? "on" : ""} aria-pressed={floor.kind === k} aria-label={name} title={name}
                onClick={() => { if (k === "image" && !floor.img) floorFile.current?.click(); else setFloor((f) => ({ ...f, kind: k, show: true })); }}>
                <span className={`fl fl-${k}`}>{k === "image" && (floor.img ? <img src={floor.img.data} alt="" /> : "＋")}</span>
                <small>{short}</small>
              </button>
            ))}
          </div>
        </section>
        <input ref={floorFile} type="file" accept="image/png,image/jpeg,image/bmp,.bmp" hidden onChange={(e) => { void loadFloorImage(e.target.files?.[0]); e.target.value = ""; }} />
        {floor.kind === "image" && floor.img && (
          <section className="pm-sec floor-img">
            <h4>Imagem no chão</h4>
            <div className="row"><img src={floor.img.data} alt="Imagem do chão" /><button className="ghost-btn" disabled={floorBusy} onClick={() => floorFile.current?.click()}>{floorBusy ? "Lendo…" : "Trocar imagem"}</button></div>
            <div className="grid2">
              {([["width", "Largura (m)", 1], ["rot", "Rotação (°)", 1], ["dx", "Centro X (m)", 0.5], ["dy", "Centro Y (m)", 0.5]] as [keyof FloorImage, string, number][]).map(([k, label, step]) => (
                <label key={k}><span className="muted small">{label}</span>
                  <input type="number" step={step} value={floor.img![k] as number} onChange={(e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v)) setFloorImg({ [k]: k === "width" ? Math.max(1, v) : v }); }} /></label>
              ))}
            </div>
            <p className="muted small">Altura: {(floor.img.width / floor.img.aspect).toFixed(1)} m (proporção da imagem). Também dá para colar uma imagem (Ctrl+V) com este menu aberto.</p>
          </section>
        )}
        <section className="pm-sec">
          <h4>Realistas {floor.kind === "texture" && real && <span className="muted small">· em uso: {real.name}</span>}</h4>
          {floor.kind === "texture" && real && (
            <div className="row pm-row">
              <span className="small">Repetir a cada</span>
              <input inputMode="decimal" aria-label="Tamanho da repetição (m)" value={sizeTxt} onChange={(e) => setSizeTxt(e.target.value)}
                onBlur={() => { const v = Number(sizeTxt.replace(",", ".")); if (v > 0 && v !== real.size) void pickReal({ ...real, size: v }); }} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
              <span className="small">m</span>
            </div>
          )}
          <TextureGallery group="Concreto" selected={floor.kind === "texture" && real ? real.lib ?? `ph:${real.slug}` : null} busy={busy} onPick={(t, src) => void pickReal({ slug: t.slug, name: t.name, size: t.size, lib: `${src}:${t.slug}` })} />
        </section>
      </>)}
    </div>
  );
}
