// A model open in the app (shared by App and its helpers).
import type { LeanInfo } from "./lib/lean";
import type { Placement } from "./lib/ifc-merge";
import type { ElementFilters, ElementMeta } from "./lib/ifc-categories";
import type { UnitDoubt } from "./lib/unit-check";

export interface Model {
  id: string; name: string; size: number; ifc: Blob; frag?: Blob; placement: Placement; color: string; visible: boolean; opacity: number;
  filters: ElementFilters | null; meta?: ElementMeta[]; ghost: number[]; excluded: number[]; out: number; elements: number; status: string; pct?: number;
  /** Light loading (big files): element list read from the IFC, 3D built only of what is kept; skipTypes = classes built without 3D. */
  light?: boolean; skipTypes?: string[];
  /** Opened from a share link: the IFC is still coming from the server (the 3D is already on the screen). */
  awaitIfc?: boolean;
  /** Came by a share link, which carries only the 3D: `ifc` is empty, and this is what was read from it before sending. */
  lean?: LeanInfo;
  /** Received with the 3D while the IFC of the link is still coming: the Tour virtual does not wait for it. */
  hints?: LeanInfo["hints"];
  /** Opened far too small or too large: the length unit declared in the file is probably wrong. */
  unit?: UnitDoubt;
  /** The user decided about the unit: "kept" as it came or "fixed" here. */
  unitSet?: "kept" | "fixed";
  /** Corrected since the page opened: the corrected file is offered. */
  justFixed?: boolean;
}
export const fmtN = (n: number) => (Math.round(n * 1000) / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 3 });

/** Status of a model in light loading whose 3D waits for "Gerar 3D". */
export const WAIT3D = "Aguardando Gerar 3D";
