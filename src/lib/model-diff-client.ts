// Copied from IFC Merger Online (src/lib/model-diff-client.ts); the worker reading moved to meta.worker ("diff" mode).
// Browser helpers for the revision comparison: reading GUIDs/properties in a worker and the Excel export.
import { downloadBlob } from "./download";
import type { DiffInfo, DiffResult, DiffRow, DiffStatus } from "./model-diff";
import { typeLabel } from "./ifc-categories";
import { cm, dimsCm, isPlanType, m2, m3, planM2, sectionCm2 } from "./units";

export const STATUS_LABEL: Record<DiffStatus, string> = { same: "Igual", changed: "Alterado", added: "Novo", removed: "Removido" };

export async function downloadDiffXlsx(r: DiffResult, oldName: string, newName: string, ignored: string[], reviewOf: (row: DiffRow) => { verdict: string; note?: string | undefined; date: string } | undefined = () => undefined) {
  const { default: ExcelJS } = await import("exceljs");
  const wb = new ExcelJS.Workbook();
  const s = wb.addWorksheet("Resumo");
  s.addRow(["Revisão anterior", oldName]); s.addRow(["Nova revisão", newName]);
  (["changed", "added", "removed", "same"] as const).forEach((k) => s.addRow([STATUS_LABEL[k], r.counts[k]]));
  if (ignored.length) s.addRow(["Propriedades ignoradas", ignored.join(", ")]);
  s.getColumn(1).width = 26; s.getColumn(2).width = 60;
  const d = wb.addWorksheet("Diferenças");
  d.addRow(["Situação", "Categoria", "Tipo IFC", "Nome", "Pavimento", "O que mudou", "Dimensões antes (cm)", "Dimensões depois (cm)", "Seção antes (cm²)", "Seção depois (cm²)", "Área em planta antes (m²)", "Área em planta depois (m²)", "Volume antes (m³)", "Volume depois (m³)", "Deslocamento (cm)", "Propriedades alteradas", "Parecer", "Observação", "Data do parecer"]).font = { bold: true };
  const area = (t: string, dd?: number[]) => (isPlanType(t) ? [null, planM2(dd)] : [sectionCm2(dd), null]);
  const vol = (v?: number) => (v == null ? null : m3(v));
  for (const x of r.rows) {
    if (x.status === "same") continue;
    const [sa, pa] = area(x.type, x.oldDims), [sb, pb] = area(x.type, x.newDims);
    d.addRow([STATUS_LABEL[x.status], typeLabel(x.type), x.type, x.name, x.storey, x.aspects.join(", "), dimsCm(x.oldDims), dimsCm(x.newDims), sa, sb, pa, pb, vol(x.oldVolume), vol(x.newVolume), x.move != null && x.aspects.includes("posição") ? cm(x.move) : null, x.props.join(", "), ...(() => { const v = reviewOf(x); return [v?.verdict ?? "", v?.note ?? "", v ? new Date(v.date).toLocaleString("pt-BR") : ""]; })()]);
  }
  d.columns.forEach((c) => { c.width = 18; });
  // Per-storey slab area and volume, before and after.
  const per = new Map<string, number[]>();
  for (const x of r.rows) {
    const t = per.get(x.storey) ?? [0, 0, 0, 0]; per.set(x.storey, t);
    const plan = isPlanType(x.type);
    if (x.status !== "added") { if (plan) t[0]! += planM2(x.oldDims) ?? 0; t[2]! += x.oldVolume ?? 0; }
    if (x.status !== "removed") { if (plan) t[1]! += planM2(x.newDims) ?? 0; t[3]! += x.newVolume ?? 0; }
  }
  s.addRow([]);
  s.addRow(["Pavimento", "Área de lajes antes (m²)", "Área de lajes depois (m²)", "Diferença (m²)", "Volume antes (m³)", "Volume depois (m³)", "Diferença (m³)"]).font = { bold: true };
  for (const [st, t] of per) s.addRow([st, m2(t[0]!), m2(t[1]!), m2(t[1]! - t[0]!), m3(t[2]!), m3(t[3]!), m3(t[3]! - t[2]!)]);
  for (let i = 3; i <= 7; i++) s.getColumn(i).width = 20;
  const buf = await wb.xlsx.writeBuffer();
  downloadBlob(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `comparacao_${newName.replace(/\.ifc$/i, "")}.xlsx`);
}
