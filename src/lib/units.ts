// Copied from IFC Merger Online (src/lib/units.ts).
// Report units for the revision-comparison Excel: sizes in cm, sections in cm², slab plan areas in m², volumes in m³.
export const cm = (m: number) => Math.round(m * 100);
export const m3 = (v: number) => Math.round(v * 1000) / 1000;
export const m2 = (v: number) => Math.round(v * 100) / 100;

const PLAN_TYPES = new Set(["IFCSLAB", "IFCSLABSTANDARDCASE", "IFCSLABELEMENTEDCASE", "IFCCOVERING", "IFCPLATE"]);
/** Slabs/floors are measured by plan area (m²); everything else by cross-section (cm²). */
export const isPlanType = (type: string) => PLAN_TYPES.has(type.toUpperCase());

/** "C × L × A" in cm (plan sizes sorted large→small, then height). dims are IFC axes x,y,z in m. */
export function dimsCm(d?: number[]): string {
  if (!d || d.length < 3) return "";
  const [a, b] = [d[0]!, d[1]!].sort((x, y) => y - x);
  return `${cm(a!)} × ${cm(b!)} × ${cm(d[2]!)}`;
}

/** Cross-section in cm²: product of the two smallest sizes. */
export function sectionCm2(d?: number[]): number | null {
  if (!d || d.length < 3) return null;
  const s = [...d].sort((x, y) => x - y);
  return Math.round(s[0]! * s[1]! * 1e4);
}

/** Plan area in m² from the x,y footprint. */
export function planM2(d?: number[]): number | null {
  return d && d.length >= 2 ? m2(d[0]! * d[1]!) : null;
}
