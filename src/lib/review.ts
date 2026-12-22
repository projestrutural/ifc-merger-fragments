// Copied from IFC Merger Online (src/lib/review.ts).
// Verdicts given to revision differences ("Aprovada", "Revisar", "Reprovada"); saved with the scene and exported to BCF/Excel.
import type { DiffRow } from "./model-diff";

export type Verdict = "approved" | "review" | "rejected";
export const VERDICTS: Verdict[] = ["approved", "review", "rejected"];
export const VERDICT_LABEL: Record<Verdict, string> = { approved: "Aprovada", review: "Revisar", rejected: "Reprovada" };
export const VERDICT_COLOR: Record<Verdict, string> = { approved: "#16a34a", review: "#f59e0b", rejected: "#dc2626" };

export interface ReviewEntry {
  /** Element GUID, or "old-new" STEP ids when it has none. */
  key: string;
  verdict: Verdict;
  note?: string;
  /** ISO date of the last change. */
  date: string;
  oldName: string;
  newName: string;
  status: "changed" | "added" | "removed";
  type: string;
  name: string;
  storey: string;
  /** STEP id in the new file, else in the old one (side tells which). */
  ref: number;
  side: "new" | "old";
}

/** Two file names label one comparison. */
export const samePair = (e: { oldName: string; newName: string }, oldName: string, newName: string) => e.oldName === oldName && e.newName === newName;
export const pairLabel = (oldName: string, newName: string) => `Revisão ${oldName.replace(/\.ifc$/i, "")} → ${newName.replace(/\.ifc$/i, "")}`;

export function reviewKey(r: DiffRow, guid: string | undefined): string {
  return guid || `${r.oldId ?? ""}-${r.newId ?? ""}`;
}

/** Sets (or clears, with null) the verdict of one element of one comparison; note-only edits keep the verdict. */
export function setVerdict(list: ReviewEntry[], e: Omit<ReviewEntry, "verdict" | "date"> & { verdict: Verdict | null }, date = new Date()): ReviewEntry[] {
  const rest = list.filter((x) => !(x.key === e.key && samePair(x, e.oldName, e.newName)));
  if (!e.verdict) return rest;
  const { verdict, ...base } = e;
  return [...rest, { ...base, verdict, date: date.toISOString() }];
}

export function countVerdicts(list: ReviewEntry[], total: number): Record<Verdict | "none", number> {
  const c = { approved: 0, review: 0, rejected: 0, none: 0 };
  for (const x of list) c[x.verdict]++;
  c.none = Math.max(0, total - list.length);
  return c;
}

/** Old links and projects may carry anything: keep only well-formed entries. */
export function parseReviews(v: unknown): ReviewEntry[] {
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is ReviewEntry => !!x && typeof x === "object" && typeof (x as ReviewEntry).key === "string" && VERDICTS.includes((x as ReviewEntry).verdict) && typeof (x as ReviewEntry).oldName === "string" && typeof (x as ReviewEntry).newName === "string");
}

/** BCF topic fields of a verdict (the camera and GUID come from the app). */
export function reviewTopicFields(e: ReviewEntry, typeLabel: (t: string) => string) {
  return {
    status: VERDICT_LABEL[e.verdict], type: "Revisão", labels: [pairLabel(e.oldName, e.newName), VERDICT_LABEL[e.verdict]],
    title: `${VERDICT_LABEL[e.verdict]} — ${typeLabel(e.type)}${e.name ? ` · ${e.name}` : ""} (${e.storey})`,
    comment: [`${e.status === "added" ? "Novo" : e.status === "removed" ? "Removido" : "Alterado"} em ${pairLabel(e.oldName, e.newName)}.`, e.note?.trim()].filter(Boolean).join(" "),
  };
}
