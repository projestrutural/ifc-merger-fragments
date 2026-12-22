// Copied from IFC Merger Online (src/lib/bom-export.ts); files are saved with a plain download.
import { downloadBlob } from "./download";
import { byStorey, GROUPS, linearWeight, totalOf, type BomRow } from "./bom";

const HEAD = ["Grupo", "Pavimento", "Item", "Quantidade", "Volume (m³)", "Fôrma (m²)", "Aço (estimado, kg)", "Argamassa (m³)", "Material", "Comprimento (m)", "Seção (cm²)", "Peso linear (kg/m)", "Peso (kg)"];
const metal = (r: BomRow, total = false): (string | number)[] => r.weight > 0 || r.length > 0
  ? [total ? "" : r.detail ?? "", +r.length.toFixed(2), total ? "" : +(r.section * 1e4).toFixed(2), total ? "" : +linearWeight(r).toFixed(2), +r.weight.toFixed(1)] : ["", "", "", "", ""];
const cells = (r: BomRow) => [GROUPS[r.group], r.storey, r.item, r.count, +r.volume.toFixed(3), +r.form.toFixed(2), +r.steel.toFixed(1), +r.mortar.toFixed(4), ...metal(r)];

function save(blob: Blob, name: string) {
  downloadBlob(blob, name);
}

export function downloadCsv(rows: BomRow[], name: string) {
  const esc = (v: string | number) => typeof v === "number" ? String(v).replace(".", ",") : `"${v.replace(/"/g, '""')}"`;
  const txt = [HEAD.map(esc), ...rows.map((r) => cells(r).map(esc))].map((l) => l.join(";")).join("\r\n");
  save(new Blob(["\uFEFF" + txt], { type: "text/csv;charset=utf-8" }), name);
}

export async function downloadXlsx(summary: BomRow[], rows: BomRow[], notes: string[], name: string) {
  const { default: ExcelJS } = await import("exceljs");
  const wb = new ExcelJS.Workbook();
  const totalCells = (t: BomRow, label: string) => [label, "", "", t.count, +t.volume.toFixed(3), +t.form.toFixed(2), +t.steel.toFixed(1), +t.mortar.toFixed(4), ...metal(t, true)];
  const ws = wb.addWorksheet("Resumo");
  ws.addRow(HEAD).font = { bold: true };
  summary.forEach((r) => ws.addRow(cells(r)));
  ws.addRow(totalCells(totalOf(summary), "Total geral")).font = { bold: true };
  const wp = wb.addWorksheet("Por pavimento");
  wp.addRow(HEAD).font = { bold: true };
  for (const b of byStorey(rows)) {
    b.rows.forEach((r) => wp.addRow(cells(r)));
    wp.addRow(totalCells(b.total, `Subtotal ${b.storey}`)).font = { bold: true };
  }
  wp.addRow(totalCells(totalOf(rows), "Total geral")).font = { bold: true };
  [ws, wp].forEach((w) => w.columns.forEach((c) => { c.width = 18; }));
  const n = wb.addWorksheet("Critérios");
  notes.forEach((t) => n.addRow([t]));
  n.getColumn(1).width = 120;
  const buf = await wb.xlsx.writeBuffer();
  save(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), name);
}
