// Models in metres, centimetres, millimetres, feet… in one IFC: every measure of the other files is rewritten in the units of the base.
// Which attributes are measures comes from the schemas themselves (IFC2x3, IFC4, IFC4.3), as "entity:kind+position".
// L = length, A = area, V = volume, P = plane angle, M = mass, U = a unit of its own (then the value stays as it is).
interface Entity { id: number; type: string; args: string }
type Kind = "L" | "A" | "V" | "P" | "M";
export type Factors = Partial<Record<Kind, number>>;
const TABLE = "ALIGNMENTCANT:L7 ALIGNMENTCANTSEGMENT:L2L3L4L5L6L7 ALIGNMENTHORIZONTALSEGMENT:P3L4L5L6L7 ALIGNMENTVERTICALSEGMENT:L2L3L4L7 ASYMMETRICISHAPEPROFILEDEF:L3L4L5L6L7L8L9L10L11P12L13P14 BLOCK:L1L2L3 BOUNDINGBOX:L1L2L3 BUILDING:L9L10 BUILDINGSTOREY:L9 CARTESIANPOINT:L0 CARTESIANPOINTLIST2D:L0 CARTESIANPOINTLIST3D:L0 CENTERLINEPROFILEDEF:L3 CHAMFEREDGEFEATURE:L8L9L10 CIRCLE:L1 CIRCLEHOLLOWPROFILEDEF:L3L4 CIRCLEPROFILEDEF:L3 CLOTHOID:L1 CONNECTIONPOINTECCENTRICITY:L2L3L4 COSINESPIRAL:L1L2 CRANERAILASHAPEPROFILEDEF:L3L4L5L6L7L8L9L10L11L12L13L14 CRANERAILFSHAPEPROFILEDEF:L3L4L5L6L7L8L9L10L11 CSHAPEPROFILEDEF:L3L4L5L6L7 CURVESTYLEFONTPATTERN:L0L1 CYLINDRICALSURFACE:L1 DERIVEDUNITELEMENT:U0 DOOR:L8L9 DOORLININGPROPERTIES:L4L5L6L7L8L9L10L11L12L13L15L16 DOORPANELPROPERTIES:L4 DOORSTANDARDCASE:L8L9 ELLIPSE:L1L2 ELLIPSEPROFILEDEF:L3L4 EXTRUDEDAREASOLID:L3 EXTRUDEDAREASOLIDTAPERED:L3 FILLAREASTYLEHATCHING:P4 GENERALPROFILEPROPERTIES:L3L4L5A6 IRREGULARTIMESERIES:U7 ISHAPEPROFILEDEF:L3L4L5L6L7L8P9 LIGHTDISTRIBUTIONDATA:P0P1 LIGHTSOURCEPOSITIONAL:L5 LIGHTSOURCESPOT:L5P11P12 LSHAPEPROFILEDEF:L3L4L5L6L7P8 MATERIALLAYER:L1 MATERIALLAYERSETUSAGE:L3L4 MATERIALLAYERWITHOFFSETS:L1L8 MATERIALPROFILESETUSAGE:L2 MATERIALPROFILESETUSAGETAPERING:L2 MATERIALPROFILEWITHOFFSETS:L6 MECHANICALCONCRETEMATERIALPROPERTIES:L7 MECHANICALFASTENER:L8L9 MECHANICALFASTENERTYPE:L10L11 OFFSETCURVE2D:L1 OFFSETCURVE3D:L1 OPENCROSSPROFILEDEF:L3P4 PERMEABLECOVERINGPROPERTIES:L6L7 PLANARBOX:L0L1 PLANAREXTENT:L0L1 POINTBYDISTANCEEXPRESSION:L1L2L3 PROPERTYBOUNDEDVALUE:U4 PROPERTYENUMERATION:U2 PROPERTYLISTVALUE:U3 PROPERTYSINGLEVALUE:U3 PROPERTYTABLEVALUE:U5U6 QUANTITYAREA:U2A3 QUANTITYCOUNT:U2 QUANTITYLENGTH:U2L3 QUANTITYNUMBER:U2 QUANTITYTIME:U2 QUANTITYVOLUME:U2V3 QUANTITYWEIGHT:U2M3 RECTANGLEHOLLOWPROFILEDEF:L3L4L5L6L7 RECTANGLEPROFILEDEF:L3L4 RECTANGULARPYRAMID:L1L2L3 REGULARTIMESERIES:U7 REINFORCEMENTBARPROPERTIES:A0L3L4 REINFORCINGBAR:L9A10L11 REINFORCINGBARTYPE:L10A11L12 REINFORCINGMESH:L9L10L11L12A13A14L15L16 REINFORCINGMESHTYPE:L10L11L12L13A14A15L16L17 RELCONNECTSSTRUCTURALMEMBER:L8 RELCONNECTSWITHECCENTRICITY:L8 REVOLVEDAREASOLID:P3 REVOLVEDAREASOLIDTAPERED:P3 RIBPLATEPROFILEPROPERTIES:L2L3L4L5 RIGHTCIRCULARCONE:L1L2 RIGHTCIRCULARCYLINDER:L1L2 ROUNDEDEDGEFEATURE:L8L9 ROUNDEDRECTANGLEPROFILEDEF:L3L4L5 SECONDORDERPOLYNOMIALSPIRAL:L1L2L3 SECTIONREINFORCEMENTPROPERTIES:L0L1L2 SEVENTHORDERPOLYNOMIALSPIRAL:L1L2L3L4L5L6L7L8 SIMPLEPROPERTYTEMPLATE:U8U9 SINESPIRAL:L1L2L3 SITE:L11 SLIPPAGECONNECTIONCONDITION:L1L2L3 SPACE:L10 SPACEPROGRAM:A6A7A9 SPHERE:L1 SPHERICALSURFACE:L1 STAIRFLIGHT:L10L11 STRUCTURALLOADCONFIGURATION:L2 STRUCTURALLOADSINGLEDISPLACEMENT:L1L2L3P4P5P6 STRUCTURALLOADSINGLEDISPLACEMENTDISTORTION:L1L2L3P4P5P6 STRUCTURALPROFILEPROPERTIES:L3L4L5A6L12L13A14A15L21L22 STRUCTURALSTEELPROFILEPROPERTIES:L3L4L5A6L12L13A14A15L21L22A23A24 STRUCTURALSURFACEMEMBER:L8 STRUCTURALSURFACEMEMBERVARYING:L8 SURFACEOFLINEAREXTRUSION:L3 SURFACEREINFORCEMENTAREA:L1L2 SWEPTDISKSOLID:L1L2 SWEPTDISKSOLIDPOLYGONAL:L1L2L5 TABLECOLUMN:U3 TENDON:L10A11L15L16 TENDONTYPE:L10A11L12 TEXTSTYLEWITHBOXCHARACTERISTICS:L0L1P2P3 THIRDORDERPOLYNOMIALSPIRAL:L1L2L3L4 TOROIDALSURFACE:L1L2 TRANSPORTELEMENT:M9 TRAPEZIUMPROFILEDEF:L3L4L5L6 TSHAPEPROFILEDEF:L3L4L5L6L7L8L9P10P11 USHAPEPROFILEDEF:L3L4L5L6L7L8P9 VECTOR:L1 VIRTUALGRIDINTERSECTION:L1 WINDOW:L8L9 WINDOWLININGPROPERTIES:L4L5L6L7L13L14L15 WINDOWPANELPROPERTIES:L6L7 WINDOWSTANDARDCASE:L8L9 ZSHAPEPROFILEDEF:L3L4L5L6L7L8";
/** Where a schema differs from the table above. */
const OTHER: Record<string, string> = { IFC2X3: "ASYMMETRICISHAPEPROFILEDEF:L3L4L5L6L7L8L9L10L11 CSHAPEPROFILEDEF:L3L4L5L6L7L8 DOORLININGPROPERTIES:L4L5L6L7L8L9L10L11L12L13 ISHAPEPROFILEDEF:L3L4L5L6L7 LSHAPEPROFILEDEF:L3L4L5L6L7P8L9L10 MATERIALLAYERSETUSAGE:L3 STRUCTURALSURFACEMEMBERVARYING:L8L9 TSHAPEPROFILEDEF:L3L4L5L6L7L8L9P10P11L12 USHAPEPROFILEDEF:L3L4L5L6L7L8P9L10 WINDOWLININGPROPERTIES:L4L5L6L7", IFC4X3: "" };
const read = (s: string, m = new Map<string, [string, number][]>()) => { for (const x of s.split(" ")) { const [n, v] = x.split(":"); if (n && v) m.set(`IFC${n}`, [...v.matchAll(/([A-Z])(\d+)/g)].map((q) => [q[1]!, Number(q[2])])); } return m; };
const PREFIX: Record<string, number> = { EXA: 1e18, PETA: 1e15, TERA: 1e12, GIGA: 1e9, MEGA: 1e6, KILO: 1e3, HECTO: 100, DECA: 10, DECI: 0.1, CENTI: 0.01, MILLI: 0.001, MICRO: 1e-6, NANO: 1e-9 };
const UNITS: Record<Kind, [string, number]> = { L: ["LENGTHUNIT", 1], A: ["AREAUNIT", 2], V: ["VOLUMEUNIT", 3], P: ["PLANEANGLEUNIT", 1], M: ["MASSUNIT", 1] };
const NUMBER = /(?<![#\w.])[-+]?\d+(?:\.\d*)?(?:[eE][-+]?\d+)?/g;

/** Units of the project of a file, each as so many metres, square metres, cubic metres, radians or grams. */
export function unitsOf(entities: Entity[], split: (a: string) => string[]): Factors {
  const by = new Map<number, Entity>(); let set: Entity | undefined, own = NaN; for (const e of entities) { if (/UNIT$/.test(e.type) || e.type === "IFCUNITASSIGNMENT") by.set(e.id, e); if (e.type === "IFCPROJECT") own = Number((split(e.args)[8] ?? "").slice(1)); }
  set = by.get(own) ?? entities.find((e) => e.type === "IFCUNITASSIGNMENT"); const out: Factors = {}; if (!set) return out;
  const size = (id: number, name: string, power: number, depth = 0): number | null => {
    const e = by.get(id); if (!e || depth > 4) return null; const a = split(e.args); if (a[1] !== `.${name}.`) return null;
    if (e.type === "IFCSIUNIT") { const p = (a[2] ?? "$").replace(/\./g, ""); return p === "$" ? 1 : (PREFIX[p] ?? 1) ** power; }
    if (!e.type.startsWith("IFCCONVERSIONBASEDUNIT")) return null; const w = by.get(Number((a[3] ?? "").slice(1))); if (!w) return null;
    const q = split(w.args), v = Number(/\(([^)]*)\)/.exec(q[0] ?? "")?.[1]), b = size(Number((q[1] ?? "").slice(1)), name, power, depth + 1); return v > 0 ? v * (b ?? 1) : null;
  };
  for (const [k, [name, power]] of Object.entries(UNITS) as [Kind, [string, number]][]) for (const r of set.args.match(/#\d+/g) ?? []) { const f = size(Number(r.slice(1)), name, power); if (f) { out[k] = f; break; } }
  return out;
}
/** How much each kind of measure changes from one file to the other; empty when both use the same units. */
export function between(from: Factors, to: Factors): Factors {
  const out: Factors = {}; for (const k of Object.keys(UNITS) as Kind[]) { const a = from[k] ?? (k === "L" || k === "P" ? 1 : undefined), b = to[k] ?? (k === "L" || k === "P" ? 1 : undefined); if (a && b && Math.abs(a / b - 1) > 1e-9) out[k] = a / b; } return out;
}
/** Rewrites the measures of the entities, in place. */
export function convertUnits(l: Entity[], by: Factors, schema: string, split: (a: string) => string[], outside: (s: string, fn: (c: string) => string) => string, fmt: (n: number) => string) {
  if (!Object.keys(by).length) return 0; const table = read(TABLE); read(OTHER[schema.slice(0, 6)] ?? "", table); let n = 0;
  const times = (s: string, k: number) => s.replace(NUMBER, (x) => fmt(Number((Number(x) * k).toPrecision(15)))), conics = new Set<number>(); if (by.P) for (const e of l) if (e.type === "IFCCIRCLE" || e.type === "IFCELLIPSE") conics.add(e.id);
  // Values that carry their type: IFCLENGTHMEASURE(2.58).
  const typed = (s: string) => outside(s, (c) => c.replace(/\bIFC(?:(?:POSITIVE|NONNEGATIVE)?(LENGTH|PLANEANGLE)|(AREA|VOLUME|MASS))MEASURE\s*\(([^()]*)\)/gi, (m, a: string | undefined, b: string | undefined, v: string) => { const f = by[((a ?? b)!.toUpperCase()[0]) as Kind]; return f ? m.slice(0, m.indexOf("(") + 1) + times(v, f) + ")" : m; }));
  for (const e of l) {
    if (e.type === "IFCMEASUREWITHUNIT" || e.type === "IFCUNITASSIGNMENT") continue; const at = table.get(e.type), was = e.args;
    if (at) { const a = split(e.args); if (at.some(([k, i]) => k === "U" && a[i]?.startsWith("#"))) continue; for (const [k, i] of at) { const f = by[k as Kind], v = a[i]; if (f && v && !/['A-Z]/i.test(v.replace(/[eE][-+]?\d/g, ""))) a[i] = times(v, f); } e.args = a.join(","); }
    if (e.args.includes("MEASURE")) e.args = typed(e.args);
    if (by.L && e.type === "IFCGEOMETRICREPRESENTATIONCONTEXT") { const a = split(e.args); if (/^[\d.]/.test(a[3] ?? "")) { a[3] = times(a[3]!, by.L); e.args = a.join(","); } }
    if (by.L && e.type === "IFCMAPCONVERSION") { const a = split(e.args); if (/^[\d.]/.test(a[7] ?? "")) { a[7] = times(a[7]!, 1 / by.L); e.args = a.join(","); } }
    if (by.P && e.type === "IFCTRIMMEDCURVE" && conics.has(Number(split(e.args)[0]!.slice(1)))) e.args = e.args.replace(/(IFCPARAMETERVALUE\s*\()([^)]*)\)/gi, (_, h: string, v: string) => `${h}${times(v, by.P!)})`);
    if (e.args !== was) n++;
  }
  return n;
}
