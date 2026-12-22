// Copied from IFC Merger Online (src/lib/steel-profile.ts).
// Cross-section areas of steel profiles from their IFC parameters (any length unit; the caller scales).
export type Dims = Record<string, number | undefined>;
/** Parametric profile entities that are steel shapes by themselves, with the short label shown to the user. */
export const STEEL_SHAPES: Record<string, string> = {
  IFCCSHAPEPROFILEDEF: "C", IFCUSHAPEPROFILEDEF: "U", IFCISHAPEPROFILEDEF: "I", IFCLSHAPEPROFILEDEF: "L", IFCTSHAPEPROFILEDEF: "T",
  IFCZSHAPEPROFILEDEF: "Z", IFCRECTANGLEHOLLOWPROFILEDEF: "Tubo retangular", IFCCIRCLEHOLLOWPROFILEDEF: "Tubo circular",
};
export const STEEL_DENSITY = 7850; // kg/m³
export const isSteelMaterial = (s: string | undefined) => !!s && /a[çc]o|steel|stahl|acero|metal|astm|\ba-?36\b|\ba-?572\b|\bs[234]\d\d\b|\bcf-?\d\d\b/i.test(s) && !/concret/i.test(s);

const K = 1 - Math.PI / 4; // square corner minus quarter circle, per r²
const n = (d: Dims, k: string) => { const v = d[k]; return typeof v === "number" && Number.isFinite(v) ? v : 0; };
/** Material removed when a bent corner (inner radius r, thickness t) replaces a sharp one. */
const bend = (r: number, t: number) => K * (2 * r * t + t * t);

/** Area of a parametric profile; null when the entity is not supported or the numbers make no section. */
export function sectionArea(kind: string, d: Dims): number | null {
  let a = 0;
  switch (kind.toUpperCase()) {
    case "IFCCSHAPEPROFILEDEF": { // cold-formed lipped channel: 4 bends
      const t = n(d, "WallThickness"), r = n(d, "InternalFilletRadius");
      a = t * (n(d, "Depth") + 2 * n(d, "Width") + 2 * n(d, "Girth") - 4 * t) - (r > 0 ? 4 * bend(r, t) : 0);
      break;
    }
    case "IFCUSHAPEPROFILEDEF": {
      const tw = n(d, "WebThickness"), tf = n(d, "FlangeThickness"), r = n(d, "FilletRadius"), e = n(d, "EdgeRadius");
      a = n(d, "Depth") * tw + 2 * (n(d, "FlangeWidth") - tw) * tf;
      // equal thicknesses with a radius = cold-formed sheet (two bends); otherwise rolled (root fillets add, toe radii remove)
      a += r > 0 && Math.abs(tw - tf) < 1e-9 ? -2 * bend(r, tw) : 2 * K * (r * r - e * e);
      break;
    }
    case "IFCISHAPEPROFILEDEF": {
      const tw = n(d, "WebThickness"), tf = n(d, "FlangeThickness"), r = n(d, "FilletRadius");
      a = 2 * n(d, "OverallWidth") * tf + (n(d, "OverallDepth") - 2 * tf) * tw + 4 * K * r * r;
      break;
    }
    case "IFCLSHAPEPROFILEDEF": {
      const t = n(d, "Thickness"), r = n(d, "FilletRadius"), e = n(d, "EdgeRadius");
      a = t * (n(d, "Depth") + (n(d, "Width") || n(d, "Depth")) - t) + K * (r * r - 2 * e * e);
      break;
    }
    case "IFCTSHAPEPROFILEDEF": {
      const tw = n(d, "WebThickness"), tf = n(d, "FlangeThickness"), r = n(d, "FilletRadius");
      a = n(d, "FlangeWidth") * tf + (n(d, "Depth") - tf) * tw + 2 * K * r * r;
      break;
    }
    case "IFCZSHAPEPROFILEDEF": {
      const tw = n(d, "WebThickness"), tf = n(d, "FlangeThickness"), r = n(d, "FilletRadius"), e = n(d, "EdgeRadius");
      a = n(d, "Depth") * tw + 2 * (n(d, "FlangeWidth") - tw) * tf + 2 * K * (r * r - e * e);
      break;
    }
    case "IFCRECTANGLEHOLLOWPROFILEDEF": {
      const x = n(d, "XDim"), y = n(d, "YDim"), t = n(d, "WallThickness"), ri = n(d, "InnerFilletRadius"), ro = n(d, "OuterFilletRadius");
      a = x * y - (x - 2 * t) * (y - 2 * t) - 4 * K * (ro * ro - ri * ri);
      break;
    }
    case "IFCCIRCLEHOLLOWPROFILEDEF": { const R = n(d, "Radius"), t = n(d, "WallThickness"); a = Math.PI * (R * R - (R - t) * (R - t)); break; }
    case "IFCCIRCLEPROFILEDEF": { const R = n(d, "Radius"); a = Math.PI * R * R; break; }
    case "IFCRECTANGLEPROFILEDEF": a = n(d, "XDim") * n(d, "YDim"); break;
    default: return null;
  }
  return Number.isFinite(a) && a > 0 ? a : null;
}

/** Shoelace area of a closed polygon. */
export function polygonArea(pts: [number, number][]): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) { const p = pts[i]!, q = pts[(i + 1) % pts.length]!; s += p[0] * q[1] - q[0] * p[1]; }
  return Math.abs(s) / 2;
}
