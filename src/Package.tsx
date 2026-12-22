// "Baixar ou enviar" with sketches, translated from IFC Merger Online's PackageDialog: the IFC, a .bcf with the sketch
// and verdict topics and an IFC with only the sketch drawings, in one .zip. (The online-view shortcut needs the
// original app's server and is not offered here.)
import { useState } from "react";

export interface BuiltPackage { name: string; bytes: Uint8Array; topics: number }

export default function PackageDialog({ count, onClose, build, onDownload, onSend }: {
  count: number; onClose: () => void; build: (step: (m: string) => void) => Promise<BuiltPackage | null>;
  onDownload: (p: BuiltPackage | null) => void; onSend: (p: BuiltPackage | null) => void;
}) {
  const [bcf, setBcf] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [pkg, setPkg] = useState<BuiltPackage | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const prepare = async () => {
    setErr(null); setBusy("Preparando…");
    try { const p = await build(setBusy); if (p) setPkg(p); }
    catch (e) { setErr(e instanceof Error ? e.message : "Não foi possível preparar o pacote."); }
    finally { setBusy(null); }
  };
  const ready = !bcf || pkg;
  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label="Baixar ou enviar" onClick={onClose}>
      <div className="card modal-box" onClick={(e) => e.stopPropagation()}>
        <h3>📦 Baixar ou enviar</h3>
        <p className="muted small">Há {count} rascunho(s) ou parecer(es). Eles podem ir junto com o IFC em um .zip, para abrir em Revit, Navisworks, Solibri, BIMcollab etc.</p>
        <label className="check small"><input type="checkbox" checked={bcf} disabled={!!pkg || !!busy} onChange={(e) => setBcf(e.target.checked)} />
          <span><b>Incluir rascunhos (.bcf)</b><br /><span className="muted">Comentários com vista e imagem, mais um IFC só com os desenhos dos rascunhos.</span></span></label>
        {pkg && <p className="mono small muted">{pkg.name} · {(pkg.bytes.length / 1024 / 1024).toFixed(2)} MB · {pkg.topics} tópico(s)</p>}
        {err && <p className="err-text small">{err}</p>}
        <div className="row-btns">
          {!ready ? <button className="primary sm" disabled={!!busy} onClick={() => void prepare()}>{busy ?? "Preparar pacote"}</button> : <>
            <button className="primary sm" onClick={() => onDownload(bcf ? pkg : null)}>⬇ Baixar</button>
            <button className="ghost-btn" onClick={() => onSend(bcf ? pkg : null)}>📤 Enviar…</button>
          </>}
          <button className="ghost-btn" onClick={onClose}>Fechar</button>
        </div>
      </div>
    </div>
  );
}
