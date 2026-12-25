// Port of the "Caixa de corte" panel of IFC Merger Online (SectionPanel in MergerApp.tsx).
import type { SectionBox } from "./viewer";
import { moveFace } from "./viewer";
import { ANGLE_NAMES, FACE_NAMES, hasTilt, tiltFace, tiltOf } from "./lib/section-geom";
import { useDraggable } from "./lib/drag";

export interface SectionState { box: SectionBox; show: boolean; fill: boolean; hatch: boolean }

interface Props { s: SectionState; busy: boolean; storey?: string; face: number | null; onFace: (i: number | null) => void; onChange: (s: SectionState) => void; onFit: () => void; onStorey: () => void }

const fmt = (n: number) => (Math.round(n * 1000) / 1000).toString();

export default function SectionPanel({ s, busy, storey, face, onFace, onChange, onFit, onStorey }: Props) {
  const set = (box: SectionBox) => onChange({ ...s, box });
  const dg = useDraggable("section", typeof matchMedia === "undefined" || !matchMedia("(max-width: 767px)").matches);
  const ang = face === null ? null : tiltOf(s.box, face), tilt = (k: 0 | 1, deg: number) => { if (face !== null && ang && Number.isFinite(deg)) set(tiltFace(s.box, face, k === 0 ? [deg, ang[1]] : [ang[0], deg])); };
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
      <div className="sec-face">
        <div className="line wrap sec-rot">
          <span className="muted sec-ang">Girar a face</span>
          <select aria-label="Face da caixa a girar" value={face ?? ""} onChange={(e) => onFace(e.target.value === "" ? null : Number(e.target.value))}>
            <option value="">— escolha —</option>
            {FACE_NAMES.map((n, i) => <option key={n} value={i}>{n}{tiltOf(s.box, i).some((x) => x) ? " ↻" : ""}</option>)}
          </select>
          {hasTilt(s.box) && <button className="ghost sm" title="Volta todas as faces à posição reta" onClick={() => set({ ...s.box, tilt: undefined })}>Endireitar</button>}
        </div>
        {face !== null && ang && ([0, 1] as const).map((k) => (
          <div key={k} className="line wrap sec-rot">
            <span className="muted sec-ang">{ANGLE_NAMES(face)[k]}</span>
            <button className="ghost sm" aria-label="Menos 5 graus" onClick={() => tilt(k, ang[k] - 5)}>−5°</button>
            <input key={`${face}-${k}-${ang[k]}`} aria-label={`${ANGLE_NAMES(face)[k]} (graus)`} defaultValue={fmt(ang[k])} inputMode="decimal" onBlur={(e) => tilt(k, Number(e.target.value.replace(",", ".")))} onKeyDown={(e) => { if (e.key === "Enter") tilt(k, Number(e.currentTarget.value.replace(",", "."))); }} />
            <span className="muted">°</span>
            <button className="ghost sm" aria-label="Mais 5 graus" onClick={() => tilt(k, ang[k] + 5)}>+5°</button>
          </div>
        ))}
      </div>
      <div className="line wrap">
        <label className="check"><input type="checkbox" checked={s.fill} onChange={(e) => onChange({ ...s, fill: e.target.checked })} /> Preencher cortes</label>
        <label className="check"><input type="checkbox" checked={s.hatch} disabled={!s.fill} onChange={(e) => onChange({ ...s, hatch: e.target.checked })} /> Hachura</label>
        {busy && s.fill && <span className="muted small" role="status">Calculando cortes…</span>}
      </div>
      <p className="muted small">Arraste as bolinhas laranja no 3D para mover cada face. Clique numa bolinha para escolher a face e arraste o anel azul para girá-la (Shift: de 15 em 15°). Cada face gira em torno do seu centro, até 80°.</p>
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
