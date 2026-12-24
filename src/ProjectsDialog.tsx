// Projects window, translated from IFC Merger Online (ProjectsDialog.tsx): list, open, rename, duplicate, delete, new, space used.
import { useEffect, useState } from "react";
import { deleteProject, duplicateProject, projectSummaries, renameProject, storageInfo, type ProjectSummary } from "./lib/store";

const when = (t: number) => new Date(t).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
const mb = (b: number) => `${(b / 1024 / 1024).toFixed(b > 1e9 ? 0 : 1)} MB`;

export default function ProjectsDialog({ onSaveCopy, current, busy, onOpen, onNew, onRenamed, onDeleted, onClose }: {
  /** In a shared view: keeps a copy in this browser. */ onSaveCopy?: () => Promise<void>;
  current: string; busy: boolean;
  onOpen: (id: string) => void; onNew: () => void; onRenamed: (id: string, title: string) => void; onDeleted: (id: string) => void; onClose: () => void;
}) {
  const [list, setList] = useState<ProjectSummary[] | null>(null);
  const [use, setUse] = useState<{ used: number; quota: number } | null>(null);
  const reload = () => {
    void projectSummaries().then(setList).catch(() => setList([]));
    void storageInfo().then((s) => setUse({ used: s.usedMB * 1e6, quota: s.quotaMB * 1e6 })).catch(() => setUse(null));
  };
  useEffect(reload, []);
  const [copy, setCopy] = useState<"" | "busy" | "ok">(""), [err, setErr] = useState("");
  const saveCopy = async () => { setCopy("busy"); setErr(""); try { await onSaveCopy!(); setCopy("ok"); reload(); } catch (e) { setCopy(""); setErr(`Não foi possível salvar a cópia: ${e instanceof Error ? e.message : e}`); } };
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  const rename = async (p: ProjectSummary) => {
    const t = window.prompt("Novo título do projeto", p.title)?.trim();
    if (!t || t === p.title) return;
    await renameProject(p.id, t); onRenamed(p.id, t); reload();
  };
  const dup = async (p: ProjectSummary) => { await duplicateProject(p.id); reload(); };
  const del = async (p: ProjectSummary) => {
    if (!window.confirm(`Apagar o projeto "${p.title}" deste navegador?`)) return;
    await deleteProject(p.id); onDeleted(p.id); reload();
  };
  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label="Projetos" onClick={onClose}>
      <div className="card modal-box projects" onClick={(e) => e.stopPropagation()}>
        <div className="line">
          <h3>📂 Projetos neste navegador</h3>
          <div className="row">
            {onSaveCopy ? <button className="primary sm" onClick={() => void saveCopy()} disabled={busy || copy !== ""}>{copy === "busy" ? "Recebendo os IFC e salvando…" : copy === "ok" ? "✓ Cópia salva" : "💾 Salvar cópia nos meus projetos"}</button> : <button className="ghost-btn" onClick={onNew} disabled={busy}>+ Novo projeto</button>}
            <button className="icon" aria-label="Fechar" onClick={onClose}>✕</button>
          </div>
        </div>
        <p className="muted small">Salvos automaticamente enquanto você trabalha, com os arquivos IFC guardados só neste navegador. Limpar os dados do navegador apaga os projetos, e eles não aparecem em outro computador.</p>
        {err && <p role="alert" className="err-text small">{err}</p>}
        <div className="plist">
          {list === null ? <p className="muted">Carregando…</p> : !list.length ? <p className="muted">Nenhum projeto ainda. Adicione um arquivo IFC e ele será salvo aqui.</p> : (
            <ul>
              {list.map((p) => (
                <li key={p.id} className={p.id === current ? "on" : ""}>
                  <div className="info">
                    <div className="ptitle" title={p.title}>{p.title}{p.id === current && <span className="tag">aberto</span>}</div>
                    <div className="muted small">Criado {when(p.created)} · editado {when(p.updated)}</div>
                    <div className="muted small">{p.models} modelo(s) · {mb(p.bytes)}</div>
                  </div>
                  <div className="row">
                    <button className="primary sm" onClick={() => onOpen(p.id)} disabled={p.id === current || busy}>Abrir</button>
                    <button className="icon" title="Renomear" aria-label="Renomear" onClick={() => void rename(p)}>✎</button>
                    <button className="icon" title="Duplicar" aria-label="Duplicar" onClick={() => void dup(p)}>⧉</button>
                    <button className="icon" title="Apagar" aria-label="Apagar" disabled={p.id === current} onClick={() => void del(p)}>🗑</button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
        {busy && <p className="muted small">Aguarde a conversão dos modelos abertos terminar para trocar de projeto.</p>}
        {use && <p className="muted small">Espaço usado: {mb(use.used)} de {mb(use.quota)} disponíveis.</p>}
      </div>
    </div>
  );
}
