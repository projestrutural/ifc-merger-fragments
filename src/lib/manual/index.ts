// Manual do usuário, adapted from IFC Merger Online's (src/lib/manual) to this version.
import { PART1 } from "./part1";
import { PART2 } from "./part2";
import { PART3 } from "./part3";
import { PART4 } from "./part4";
import type { Chapter } from "./types";

export const MANUAL_TITLE = "Manual do usuário";
export const MANUAL_APP = "IFC Merger Online e IFC Tour Virtual";
/** Shown on the page and on the printed cover; update when the content changes. */
export const MANUAL_DATE = "dezembro de 2026";

export const MANUAL: Chapter[] = [...PART1, ...PART2, ...PART3, ...PART4];

const plain = (s: string) => s.replaceAll("**", "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

/** Everything searchable in a section: title, paragraphs, steps, table cells and captions. */
export function sectionText(c: Chapter, sectionId: string): string {
  const s = c.sections.find((x) => x.id === sectionId);
  if (!s) return "";
  const parts: string[] = [c.title, s.title];
  for (const b of s.blocks) {
    if (b.t === "p" || b.t === "tip" || b.t === "warn") parts.push(b.text);
    else if (b.t === "steps" || b.t === "list") parts.push(...b.items);
    else if (b.t === "img") parts.push(b.caption);
    else parts.push(...b.head, ...b.rows.flat());
  }
  return plain(parts.join(" "));
}

/** Chapters trimmed to the sections that contain every word of the query; accents and case are ignored. */
export function searchManual(chapters: Chapter[], query: string): Chapter[] {
  const words = plain(query).split(/\s+/).filter(Boolean);
  if (!words.length) return chapters;
  return chapters
    .map((c) => ({ ...c, sections: c.sections.filter((s) => { const t = sectionText(c, s.id); return words.every((w) => t.includes(w)); }) }))
    .filter((c) => c.sections.length > 0);
}
