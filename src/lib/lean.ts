// What the app needs from an IFC when only its 3D (.frag) travels: share links and presentations do not send the IFC.
import { readSiteElevation } from "./geo";
import { parseStoreys, type Storey } from "./z-match";
import { ifcHints, type IfcHints } from "./door-hints";

export interface LeanInfo { /** how the doors open and where the site is, for the Tour virtual */ hints: IfcHints; storeys: Storey[]; elev: number | null }
interface Has { ifc: Blob; lean?: LeanInfo; hints?: IfcHints }
export const leanOf = async (m: Has): Promise<LeanInfo> => { if (m.lean) return m.lean; const hints = await ifcHints(m.ifc), b = new Uint8Array(await m.ifc.arrayBuffer()); return { hints, storeys: parseStoreys(b), elev: readSiteElevation(b) }; };
export const hintsOf = async (m: Has) => m.lean?.hints ?? m.hints ?? ifcHints(m.ifc);
export const storeysIn = async (m: Has) => m.lean?.storeys ?? parseStoreys(new Uint8Array(await m.ifc.arrayBuffer()));
export const elevationOf = async (m: Has) => (m.lean ? m.lean.elev : readSiteElevation(new Uint8Array(await m.ifc.arrayBuffer())));
/** Names of the models that came by link without their IFC. */
export const withoutIfc = (l: { name: string; lean?: LeanInfo }[]) => l.filter((m) => m.lean).map((m) => m.name).join(", ");
