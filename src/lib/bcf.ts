// Copied from IFC Merger Online (src/lib/bcf.ts).
import { strToU8, zipSync } from "fflate";
import { brDate, DISCIPLINES, KIND_LABEL, PRIORITIES, STATUSES, sketchPath, type P3, type Sketch } from "./sketch";

/** BCF 2.1 export of sketches. Sketches come in world three.js axes (metres); BCF/IFC use (x, -z, y). Built at download time, never stored. */
export const toIfcAxes = (p: P3): P3 => [p[0], -p[2], p[1]];

const norm = (v: P3): P3 => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const cross = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Camera (three axes) framing a sketch: facing its drawing plane when it has one, else a 3/4 view from above. */
export function sketchCamera(sk: Sketch): { position: P3; target: P3; up: P3 } {
  if (sk.view) { const { position: p, target: t } = sk.view.cam, f = norm([t[0] - p[0], t[1] - p[1], t[2] - p[2]]); return { position: p, target: t, up: Math.abs(f[1]) > 0.999 ? [0, 0, -1] : norm(cross(cross(f, [0, 1, 0]), f)) }; }
  const pts = sketchPath(sk);
  const c = [0, 1, 2].map((i) => pts.reduce((s, p) => s + p[i]!, 0) / (pts.length || 1)) as P3;
  let r = 0; for (const p of pts) r = Math.max(r, Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]));
  const dist = Math.max(3, r * 2.6);
  const back = sk.basis ? norm(cross(sk.basis.right, sk.basis.up)) : norm([0.6, 1, 0.8]);
  const up0: P3 = sk.basis ? sk.basis.up : [0, 1, 0];
  const d = back.map((x) => -x) as P3;
  const up = norm(cross(cross(d, up0), d));
  return { position: [c[0] + back[0] * dist, c[1] + back[1] * dist, c[2] + back[2] * dist], target: c, up };
}

const uuid = (seed: string, n: number) => {
  // Stable per sketch id: hash → hex digits.
  let h = 2166136261 ^ n; const out: string[] = [];
  for (let k = 0; k < 32; k++) { for (const ch of seed + k) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); out.push(((h >>> 0) % 16).toString(16)); }
  const s = out.join("");
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-4${s.slice(13, 16)}-a${s.slice(17, 20)}-${s.slice(20, 32)}`;
};
const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const xyz = (tag: string, p: P3) => `<${tag}><X>${p[0].toFixed(4)}</X><Y>${p[1].toFixed(4)}</Y><Z>${p[2].toFixed(4)}</Z></${tag}>`;

export function sketchTitle(sk: Sketch): string {
  const txt = (sk.view ? [sk.text, sk.comment].filter(Boolean).join(": ") : sk.comment ?? sk.text ?? "").trim().replace(/\s+/g, " ");
  return `${KIND_LABEL[sk.kind]}${txt ? ` — ${txt.slice(0, 60)}${txt.length > 60 ? "…" : ""}` : ""}`;
}

/** Straight segments (IFC axes) of a sketch, as BCF <Line>s. */
export function sketchSegments(sk: Sketch): [P3, P3][] {
  if (sk.kind === "text" || sk.kind === "view") return [];
  const pts = sketchPath(sk).map(toIfcAxes), out: [P3, P3][] = [];
  for (let i = 1; i < pts.length; i++) out.push([pts[i - 1]!, pts[i]!]);
  return out;
}

export interface BcfTopic { sketch: Sketch; /** Review topics: verdict text as TopicStatus, labels and a title of their own. */ status?: string; labels?: string[]; title?: string; type?: string; snapshot?: Uint8Array; guid?: string; image?: { name: string; bytes: Uint8Array } }

export function buildBcf(topics: BcfTopic[], ifcName: string, projectName: string, date = new Date()): Uint8Array {
  const now = date.toISOString(), author = "IFC Merger Online";
  const files: Record<string, Uint8Array> = {
    "bcf.version": strToU8(`<?xml version="1.0" encoding="UTF-8"?>\n<Version VersionId="2.1"><DetailedVersion>2.1</DetailedVersion></Version>`),
    "project.bcfp": strToU8(`<?xml version="1.0" encoding="UTF-8"?>\n<ProjectExtension><Project ProjectId="${uuid(projectName, 0)}"><Name>${esc(projectName)}</Name></Project><ExtensionSchema>extensions.xsd</ExtensionSchema></ProjectExtension>`),
    // Values offered to BCF tools for the fields above (BCF 2.1 extensions).
    "extensions.xsd": strToU8(`<?xml version="1.0" encoding="UTF-8"?>\n<schema xmlns="http://www.w3.org/2001/XMLSchema"><redefine schemaLocation="markup.xsd"><simpleType name="Priority"><restriction base="Priority">${PRIORITIES.map((p) => `<enumeration value="${p}"/>`).join("")}</restriction></simpleType><simpleType name="TopicStatus"><restriction base="TopicStatus">${STATUSES.map((p) => `<enumeration value="${p}"/>`).join("")}</restriction></simpleType><simpleType name="TopicLabel"><restriction base="TopicLabel">${DISCIPLINES.map((p) => `<enumeration value="${p}"/>`).join("")}</restriction></simpleType></redefine></schema>`),
  };
  for (const t of topics) {
    const sk = t.sketch, tg = uuid(sk.id, 1), vg = uuid(sk.id, 2), cg = uuid(sk.id, 3);
    const cam = sketchCamera(sk), pos = toIfcAxes(cam.position), tgt = toIfcAxes(cam.target), up = toIfcAxes(cam.up);
    const dir = norm([tgt[0] - pos[0], tgt[1] - pos[1], tgt[2] - pos[2]]);
    const base = (sk.comment ?? sk.text ?? "").trim();
    const who = [sk.owner?.trim(), sk.ownerEmail ? `<${sk.ownerEmail}>` : ""].filter(Boolean).join(" ");
    const extra = [!t.status && sk.status && `Situação: ${sk.status}`, sk.priority && `Prioridade: ${sk.priority}`, sk.due && `Prazo: ${brDate(sk.due)}`, sk.disciplines?.length && `Disciplinas: ${sk.disciplines.join(", ")}`, who && `Responsável: ${who}`].filter(Boolean).join(" · ");
    const text = [base, extra].filter(Boolean).join("\n");
    const created = sk.created ?? now;
    // BCF 2.1 Topic order: Title, Priority, Labels, CreationDate, CreationAuthor, ModifiedDate, ModifiedAuthor, DueDate, AssignedTo, Description.
    const follow = `${sk.due ? `<DueDate>${sk.due}T23:59:59</DueDate>` : ""}${sk.ownerEmail || sk.owner ? `<AssignedTo>${esc(sk.ownerEmail || sk.owner!)}</AssignedTo>` : ""}`;
    const doc = t.image ? `<DocumentReference Guid="${uuid(sk.id, 4)}" isExternal="false"><ReferencedDocument>${esc(t.image.name)}</ReferencedDocument><Description>Imagem do rascunho</Description></DocumentReference>` : "";
    files[`${tg}/markup.bcf`] = strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<Markup><Header><File isExternal="true"><Filename>${esc(ifcName)}</Filename><Date>${now}</Date></File></Header>
<Topic Guid="${tg}" TopicType="${esc(t.type ?? "Comment")}" TopicStatus="${esc(t.status ?? sk.status ?? "Open")}"><Title>${esc(t.title ?? sketchTitle(sk))}</Title>${sk.priority ? `<Priority>${esc(sk.priority)}</Priority>` : ""}${[...(t.labels ?? []), ...(sk.disciplines ?? [])].map((l) => `<Labels>${esc(l)}</Labels>`).join("")}<CreationDate>${created}</CreationDate><CreationAuthor>${author}</CreationAuthor><ModifiedDate>${now}</ModifiedDate><ModifiedAuthor>${author}</ModifiedAuthor>${follow}${text ? `<Description>${esc(text)}</Description>` : ""}${doc}</Topic>
${text ? `<Comment Guid="${cg}"><Date>${now}</Date><Author>${author}</Author><Comment>${esc(text)}</Comment><Viewpoint Guid="${vg}"/></Comment>` : ""}
<Viewpoints Guid="${vg}"><Viewpoint>viewpoint.bcfv</Viewpoint>${t.snapshot ? "<Snapshot>snapshot.png</Snapshot>" : ""}</Viewpoints></Markup>`);
    const segs = sketchSegments(sk);
    files[`${tg}/viewpoint.bcfv`] = strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<VisualizationInfo Guid="${vg}">${t.guid ? `<Components><Selection><Component IfcGuid="${esc(t.guid)}"/></Selection><Visibility DefaultVisibility="true"/></Components>` : ""}<PerspectiveCamera>${xyz("CameraViewPoint", pos)}${xyz("CameraDirection", dir)}${xyz("CameraUpVector", up)}<FieldOfView>${Math.round(sk.view?.cam.fov ?? 60)}</FieldOfView></PerspectiveCamera>${segs.length ? `<Lines>${segs.map(([a, b]) => `<Line>${xyz("StartPoint", a)}${xyz("EndPoint", b)}</Line>`).join("")}</Lines>` : ""}</VisualizationInfo>`);
    if (t.snapshot) files[`${tg}/snapshot.png`] = t.snapshot;
    if (t.image) files[`${tg}/${t.image.name}`] = t.image.bytes;
  }
  return zipSync(files, { level: 6 });
}

export const dataUrlBytes = (u: string): Uint8Array => { const b = atob(u.slice(u.indexOf(",") + 1)); const out = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i); return out; };

/** GlobalId of a STEP entity read straight from the file text (first quoted argument). */
export function guidOf(bytes: Uint8Array, id: number): string | undefined {
  const pat = strToU8(`#${id}=`), n = pat.length;
  outer: for (let i = 0; i + n < bytes.length; i++) {
    if (bytes[i] !== 35) continue;
    for (let k = 1; k < n; k++) if (bytes[i + k] !== pat[k]) continue outer;
    if (i > 0 && bytes[i - 1] !== 10 && bytes[i - 1] !== 13 && bytes[i - 1] !== 32) continue;
    let j = i + n; while (j < bytes.length && bytes[j] !== 39 && bytes[j] !== 59) j++;
    if (bytes[j] !== 39) return undefined;
    let e = j + 1; while (e < bytes.length && bytes[e] !== 39) e++;
    return new TextDecoder().decode(bytes.subarray(j + 1, e));
  }
  return undefined;
}
