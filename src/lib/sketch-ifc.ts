// Copied from IFC Merger Online (src/lib/sketch-ifc.ts).
import { KIND_LABEL, sketchPath, type Sketch } from "./sketch";
import { toIfcAxes } from "./bcf";

/** IFC4 file holding only the sketches as IfcAnnotation (3D polylines, text literals, comment property), in metres and the same world origin as the generated model. */
const B64 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$";
export function ifcGuid(seed: string): string {
  let h = 2166136261, s = "";
  for (let k = 0; k < 22; k++) { for (const ch of seed + "|" + k) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); s += B64[(h >>> 0) % (k === 0 ? 4 : 64)]; }
  return s;
}
const str = (t: string) => `'${t.replace(/\\/g, "\\\\").replace(/'/g, "''").replace(/[^\x20-\x7e]/g, (c) => `\\X2\\${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}\\X0\\`)}'`;
const num = (x: number) => { const s = x.toFixed(6); return s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, ".") : s + "."; };
const rgb = (hex: string) => { const n = parseInt(hex.replace("#", "").padEnd(6, "f").slice(0, 6), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => num(c / 255)); };

export function buildAnnotationIfc(sketches: Sketch[], fileName: string, date = new Date()): string {
  const L: string[] = []; let n = 0;
  const add = (e: string) => { n++; L.push(`#${n}=${e};`); return `#${n}`; };
  const owner = "$"; // OwnerHistory is optional in IFC4
  const units = add(`IFCUNITASSIGNMENT((${add("IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)")},${add("IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)")}))`);
  const origin = add("IFCCARTESIANPOINT((0.,0.,0.))");
  const axis = add(`IFCAXIS2PLACEMENT3D(${origin},$,$)`);
  const ctx = add(`IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,${axis},$)`);
  const sub = add(`IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Annotation','Model',*,*,*,*,${ctx},$,.MODEL_VIEW.,$)`);
  const proj = add(`IFCPROJECT(${str(ifcGuid(fileName + "proj"))},${owner},${str("Rascunhos")},$,$,$,$,(${ctx}),${units})`);
  const sitePl = add(`IFCLOCALPLACEMENT($,${axis})`);
  const site = add(`IFCSITE(${str(ifcGuid(fileName + "site"))},${owner},${str("Rascunhos")},$,$,${sitePl},$,$,.ELEMENT.,$,$,$,$,$)`);
  add(`IFCRELAGGREGATES(${str(ifcGuid(fileName + "agg"))},${owner},$,$,${proj},(${site}))`);
  const anns: string[] = [];
  for (const sk of sketches) {
    if (sk.kind === "view") continue; // a saved view has no drawing
    const colour = add(`IFCCOLOURRGB($,${rgb(sk.color).join(",")})`);
    const items: string[] = [];
    if (sk.kind === "text") {
      const p = toIfcAxes(sk.points[0]!);
      const pl = add(`IFCAXIS2PLACEMENT3D(${add(`IFCCARTESIANPOINT((${p.map(num).join(",")}))`)},$,$)`);
      items.push(add(`IFCTEXTLITERAL(${str(sk.text ?? "")},${pl},.LEFT.)`));
    } else {
      const pts = sketchPath(sk).map(toIfcAxes).map((p) => add(`IFCCARTESIANPOINT((${p.map(num).join(",")}))`));
      if (pts.length >= 2) items.push(add(`IFCPOLYLINE((${pts.join(",")}))`));
    }
    if (!items.length) continue;
    const style = add(`IFCCURVESTYLE(${str(KIND_LABEL[sk.kind])},$,$,${colour},$)`);
    for (const it of items) add(`IFCSTYLEDITEM(${it},(${style}),$)`);
    const rep = add(`IFCSHAPEREPRESENTATION(${sub},'Annotation','${sk.kind === "text" ? "Annotation2D" : "Curve3D"}',(${items.join(",")}))`);
    const shape = add(`IFCPRODUCTDEFINITIONSHAPE($,$,(${rep}))`);
    const pl = add(`IFCLOCALPLACEMENT(${sitePl},${axis})`);
    const comment = (sk.comment ?? sk.text ?? "").trim();
    const ann = add(`IFCANNOTATION(${str(ifcGuid(sk.id))},${owner},${str(KIND_LABEL[sk.kind])},${comment ? str(comment) : "$"},$,${pl},${shape})`);
    anns.push(ann);
    const props = [add(`IFCPROPERTYSINGLEVALUE('Tipo',$,IFCLABEL(${str(KIND_LABEL[sk.kind])}),$)`), add(`IFCPROPERTYSINGLEVALUE(${str("Comentário")},$,IFCTEXT(${str(comment)}),$)`), add(`IFCPROPERTYSINGLEVALUE('Cor',$,IFCLABEL(${str(sk.color)}),$)`)];
    const fu: [string, string, string | undefined][] = [["Situação", "IFCLABEL", sk.status], ["Prioridade", "IFCLABEL", sk.priority], ["Data limite", "IFCDATE", sk.due], ["Registrado em", "IFCDATETIME", sk.created?.slice(0, 19)], ["Responsável", "IFCLABEL", sk.owner], ["E-mail do responsável", "IFCLABEL", sk.ownerEmail], ["Disciplinas", "IFCTEXT", sk.disciplines?.join(", ")]];
    for (const [n, t, v] of fu) if (v) props.push(add(`IFCPROPERTYSINGLEVALUE(${str(n)},$,${t}(${str(v)}),$)`));
    const pset = add(`IFCPROPERTYSET(${str(ifcGuid(sk.id + "pset"))},${owner},'IFCMerger_Rascunho',$,(${props.join(",")}))`);
    add(`IFCRELDEFINESBYPROPERTIES(${str(ifcGuid(sk.id + "rel"))},${owner},$,$,(${ann}),${pset})`);
  }
  if (anns.length) add(`IFCRELCONTAINEDINSPATIALSTRUCTURE(${str(ifcGuid(fileName + "cont"))},${owner},$,$,(${anns.join(",")}),${site})`);
  const ts = date.toISOString().slice(0, 19);
  return `ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('ViewDefinition [ReferenceView]'),'2;1');\nFILE_NAME(${str(fileName)},'${ts}',(''),(''),'IFC Merger Online','IFC Merger Online','');\nFILE_SCHEMA(('IFC4'));\nENDSEC;\nDATA;\n${L.join("\n")}\nENDSEC;\nEND-ISO-10303-21;\n`;
}
