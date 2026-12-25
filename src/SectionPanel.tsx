// Port of the "Caixa de corte" panel of IFC Merger Online (SectionPanel in MergerApp.tsx).
import type { SectionBox } from "./viewer";
import { moveFace, turnBox } from "./viewer";
import { useDraggable } from "./lib/drag";

export interface SectionState { box: SectionBox; show: boolean; fill: boolean; hatch: boolean }

interface Props { s: SectionState; busy: boolean; storey?: string; onChange: (s: SectionState) => void; onFit: () => void; onStorey: () => void }

const fmt = (n: number) => (Math.round(n * 1000) / 1000).toString();

export default function SectionPanel({ s, busy, storey, onChange, onFit, onStorey }: Props) {
  const set = (box: SectionBox) => onChange({ ...s, box });
  const dg = useDraggable("section", typeof matchMedia === "undefined" || !matchMedia("(max-width: 767px)").matches);
  const rot = s.box.rot ?? 0, turn = (deg: number) => { if (Number.isFinite(deg)) set(turnBox(s.box, deg)); };
  return (
    <aside ref={dg.ref} style={dg.style} className="card section" role="region" aria-label="Caixa de corte" onClick={(e) => e.stopPropagation()}>
      <p className="title" {...dg.handle}><b>Caixa de corte</b> <span className="muted">· só na visualização</span></p>
      <div className="sec-grid">
        <span /><span className="muted">mín. (m)</span><span className="muted">máx. (m)</span>
        {(["X", "Y", "Z"] as const).map((a, i) => (
          <SecRow key={a + fmt(s.box.min[i]!) + fmt(s.box.max[i]!)} label={a} min={s.box.min[i]!} max={s.box.max[i]!}
            onMin={(v) => set(moveFace(s.box, { axis: i as 0 | 1 | 2, side: "min" }, v))}
            onMax={(v) => set(moveFace(s.box, { axis: i as 0 | 1 | 2, side: "max" }, v))} />
        ))}
      </div>
      <div className="line wrap sec-rot">
        <span className="muted">Rotação</span>
        <button className="ghost sm" aria-label="Girar 15° no sentido horário" title="Girar 15° no sentido horário" onClick={() => turn(rot - 15)}>↻</button>
        <input key={fmt(rot)} aria-label="Rotação da caixa em graus" defaultValue={fmt(rot)} inputMode="decimal" onBlur={(e) => turn(Number(e.target.value.replace(",", ".")))} onKeyDown={(e) => { if (e.key === "Enter") turn(Number(e.currentTarget.value.replace(",", "."))); }} />
        <span className="muted">°</span>
        <button className="ghost sm" aria-label="Girar 15° no sentido anti-horário" title="Girar 15° no sentido anti-horário" onClick={() => turn(rot + 15)}>↺</button>
        {rot !== 0 && <button className="ghost sm" onClick={() => turn(0)}>0°</button>}
      </div>
      <div className="line wrap">
        <label className="check"><input type="checkbox" checked={s.fill} onChange={(e) => onChange({ ...s, fill: e.target.checked })} /> Preencher cortes</label>
        <label className="check"><input type="checkbox" checked={s.hatch} disabled={!s.fill} onChange={(e) => onChange({ ...s, hatch: e.target.checked })} /> Hachura</label>
        {busy && s.fill && <span className="muted small" role="status">Calculando cortes…</span>}
      </div>
      <p className="muted small">Arraste as bolinhas laranja no 3D para mover cada face e o anel azul para girar a caixa (Shift: de 15 em 15°).{rot ? " Com a caixa girada, X e Y acima seguem os lados da caixa." : ""}</p>
      <div className="line wrap">
        <button className="ghost" onClick={onFit}>Ajustar aos modelos</button>
        <button className="ghost" disabled={!storey} title={storey ? `Pavimento: ${storey}` : "Selecione um elemento"} onClick={onStorey}>Cortar no pavimento selecionado</button>
        <button className="ghost" onClick={() => onChange({ ...s, show: !s.show })}>{s.show ? "Ocultar caixa" : "Mostrar caixa"}</button>
      </div>
    </aside>
  );
}

function SecRow({ label, min, max, onMin, onMax }: { label: string; min: number; max: number; onMin: (v: number) => void; onMax: (v: number) => void }) {
  const num = (v: string) => Number(v.replace(",", "."));
  return (
    <>
      <span className="mono">{label}</span>
      <input aria-label={`${label} mínimo`} defaultValue={fmt(min)} inputMode="decimal" onBlur={(e) => onMin(num(e.target.value))} onKeyDown={(e) => { if (e.key === "Enter") onMin(num(e.currentTarget.value)); }} />
      <input aria-label={`${label} máximo`} defaultValue={fmt(max)} inputMode="decimal" onBlur={(e) => onMax(num(e.target.value))} onKeyDown={(e) => { if (e.key === "Enter") onMax(num(e.currentTarget.value)); }} />
    </>
  );
}
