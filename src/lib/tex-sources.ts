// Realistic texture sources, both CC0: Poly Haven ("ph:slug") and AmbientCG ("acg:id").
import { phDiffuse, phPage } from "./polyhaven";
import { acgColor, acgPage } from "./ambientcg";

export type TexSrc = "ph" | "acg";
export const SRC_NAME: Record<TexSrc, string> = { ph: "Poly Haven", acg: "AmbientCG" };
const split = (lib: string): [TexSrc, string] => { const i = lib.indexOf(":"); const s = lib.slice(0, i); return s === "acg" ? ["acg", lib.slice(i + 1)] : s === "ph" ? ["ph", lib.slice(i + 1)] : ["ph", lib]; };
export const isOnline = (lib?: string) => !!lib && /^(ph|acg):/.test(lib);
/** Colour image of a texture from its source. */
export function texColor(lib: string): Promise<Blob> { const [s, id] = split(lib); return s === "acg" ? acgColor(id) : phDiffuse(id); }
export function texPage(lib: string): string { const [s, id] = split(lib); return s === "acg" ? acgPage(id) : phPage(id); }
export const texSrcName = (lib: string) => SRC_NAME[split(lib)[0]];
