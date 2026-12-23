// Built-in textures, drawn in the browser (no download): each one has a real-world tile size in metres and the
// words (IFC classes, material names) that make it a suggestion for an element.
export interface LibTex { key: string; label: string; size: number; types: string[]; words: RegExp; draw: (c: CanvasRenderingContext2D, n: number) => void }

let seed = 1;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
function noise(c: CanvasRenderingContext2D, n: number, base: [number, number, number], amp: number, dots = n * n / 6, r = 1.5) {
  c.fillStyle = `rgb(${base.join(",")})`; c.fillRect(0, 0, n, n);
  for (let i = 0; i < dots; i++) { const d = (rnd() - 0.5) * amp; c.fillStyle = `rgba(${base.map((v) => Math.max(0, Math.min(255, v + d))).join(",")},0.55)`; c.fillRect(rnd() * n, rnd() * n, r * (0.5 + rnd()), r * (0.5 + rnd())); }
}
function rows(c: CanvasRenderingContext2D, n: number, rowsN: number, cols: number, joint: string, face: () => string, gap: number, stagger = true) {
  c.fillStyle = joint; c.fillRect(0, 0, n, n);
  const h = n / rowsN, w = n / cols;
  for (let r = 0; r < rowsN; r++) for (let k = -1; k < cols; k++) {
    const x = k * w + (stagger && r % 2 ? w / 2 : 0); c.fillStyle = face(); c.fillRect(x + gap / 2, r * h + gap / 2, w - gap, h - gap);
  }
}
const shade = (b: [number, number, number], a: number) => () => { const d = (rnd() - 0.5) * a; return `rgb(${b.map((v) => Math.round(Math.max(0, Math.min(255, v + d)))).join(",")})`; };

export const TEXTURES: LibTex[] = [
  { key: "concreto", label: "Concreto", size: 2, types: ["IFCSLAB", "IFCBEAM", "IFCCOLUMN", "IFCFOOTING", "IFCPILE", "IFCWALL", "IFCWALLSTANDARDCASE", "IFCSTAIR", "IFCSTAIRFLIGHT", "IFCRAMP", "IFCRAMPFLIGHT"], words: /concret|betão|beton|\bC\d{2}\b|fck|cimento|pré-?moldad|premoldad/i,
    draw: (c, n) => { noise(c, n, [176, 176, 170], 40); noise2(c, n); } },
  { key: "concreto-aparente", label: "Concreto aparente (formas)", size: 2.4, types: ["IFCWALL", "IFCWALLSTANDARDCASE", "IFCCOLUMN", "IFCBEAM"], words: /aparente|forma|exposed/i,
    draw: (c, n) => { noise(c, n, [165, 165, 160], 34); c.strokeStyle = "rgba(90,90,90,.45)"; c.lineWidth = 2; c.strokeRect(1, 1, n - 2, n / 2 - 2); c.strokeRect(1, n / 2 + 1, n - 2, n / 2 - 2); c.fillStyle = "rgba(70,70,70,.6)"; for (const y of [n / 4, 3 * n / 4]) for (const x of [n / 6, n / 2, 5 * n / 6]) { c.beginPath(); c.arc(x, y, n / 90, 0, 7); c.fill(); } } },
  { key: "tijolo", label: "Tijolo aparente", size: 0.6, types: ["IFCWALL", "IFCWALLSTANDARDCASE"], words: /tijolo|brick|cer[aâ]mic.*macic|alvenaria aparente/i,
    draw: (c, n) => rows(c, n, 8, 2, "#d9d2c5", shade([168, 74, 46], 40), n / 64) },
  { key: "bloco", label: "Bloco de concreto", size: 0.8, types: ["IFCWALL", "IFCWALLSTANDARDCASE"], words: /bloco|block|alvenaria|masonry/i,
    draw: (c, n) => rows(c, n, 4, 2, "#9c9a94", shade([182, 180, 172], 24), n / 48) },
  { key: "reboco", label: "Reboco / pintura", size: 1, types: ["IFCWALL", "IFCWALLSTANDARDCASE", "IFCCOVERING"], words: /reboco|gesso|plaster|pintur|paint|massa|drywall|gypsum/i,
    draw: (c, n) => noise(c, n, [236, 233, 226], 14, n * n / 3, 1) },
  { key: "porcelanato", label: "Porcelanato / cerâmica", size: 1.2, types: ["IFCSLAB", "IFCCOVERING"], words: /porcelanat|cer[aâ]mic|tile|azulej|revestiment|piso/i,
    draw: (c, n) => rows(c, n, 2, 2, "#b9b4aa", shade([214, 206, 192], 16), n / 80, false) },
  { key: "madeira", label: "Madeira", size: 1, types: ["IFCDOOR", "IFCFURNITURE", "IFCFURNISHINGELEMENT", "IFCRAILING", "IFCMEMBER", "IFCSTAIR"], words: /madeira|wood|timber|pinus|eucalipto|mdf|compensad|ip[eê]|cumaru/i,
    draw: (c, n) => { c.fillStyle = "#a8743f"; c.fillRect(0, 0, n, n); for (let y = 0; y < n; y += 2) { c.strokeStyle = `rgba(${90 + rnd() * 40},${50 + rnd() * 25},20,${0.15 + rnd() * 0.25})`; c.beginPath(); c.moveTo(0, y); for (let x = 0; x <= n; x += 16) c.lineTo(x, y + Math.sin(x / 40 + y / 13) * 2.5); c.stroke(); } } },
  { key: "aco", label: "Aço pintado / galvanizado", size: 1, types: ["IFCBEAM", "IFCCOLUMN", "IFCMEMBER", "IFCPLATE", "IFCRAILING", "IFCBUILDINGELEMENTPROXY"], words: /a[cç]o|steel|metal|galvaniz|astm|a36|a572|perfil|ferro|iron|zinc/i,
    draw: (c, n) => { c.fillStyle = "#8f979e"; c.fillRect(0, 0, n, n); for (let y = 0; y < n; y++) { c.fillStyle = `rgba(255,255,255,${rnd() * 0.12})`; c.fillRect(0, y, n, 1); } } },
  { key: "corten", label: "Aço corten / ferrugem", size: 1, types: ["IFCPLATE", "IFCWALL"], words: /corten|cor-ten|ferrug|rust|weathering/i,
    draw: (c, n) => noise(c, n, [142, 72, 38], 60, n * n / 3, 2.5) },
  { key: "vidro", label: "Vidro", size: 2, types: ["IFCWINDOW", "IFCCURTAINWALL", "IFCPLATE"], words: /vidro|glass|glazing|temperad|laminad/i,
    draw: (c, n) => { const g = c.createLinearGradient(0, 0, n, n); g.addColorStop(0, "#9fc4d6"); g.addColorStop(0.5, "#d4e8f0"); g.addColorStop(1, "#86b1c6"); c.fillStyle = g; c.fillRect(0, 0, n, n); } },
  { key: "agua", label: "Água (piscina, lago)", size: 2, types: ["IFCSLAB", "IFCFLOWSTORAGEDEVICE", "IFCGEOGRAPHICELEMENT", "IFCBUILDINGELEMENTPROXY", "IFCCOVERING"], words: /[aá]gua|water|piscina|pool|lago|lake|lagoa|reservat|espelho d|tanque|fonte|rio\b|river/i,
    draw: (c, n) => {
      const g = c.createLinearGradient(0, 0, 0, n); g.addColorStop(0, "#2f7fa8"); g.addColorStop(0.5, "#3c93bd"); g.addColorStop(1, "#2a7399"); c.fillStyle = g; c.fillRect(0, 0, n, n);
      for (let i = 0; i < 70; i++) { // soft ripples, tiling across the edges
        const x = rnd() * n, y = rnd() * n, w = n * (0.08 + rnd() * 0.18), h = n * (0.015 + rnd() * 0.025);
        for (const dx of [-n, 0, n]) for (const dy of [-n, 0, n]) { c.strokeStyle = `rgba(255,255,255,${0.12 + rnd() * 0.18})`; c.lineWidth = 1 + rnd() * 1.5; c.beginPath(); c.ellipse(x + dx, y + dy, w, h, 0, Math.PI * 1.05, Math.PI * 1.95); c.stroke(); }
      }
      for (let i = 0; i < n * 3; i++) { c.fillStyle = `rgba(200,235,250,${rnd() * 0.25})`; c.fillRect(rnd() * n, rnd() * n, 1 + rnd() * 2, 1); }
    } },
  { key: "agua-azulejo", label: "Piscina com azulejo", size: 1, types: ["IFCSLAB", "IFCCOVERING"], words: /piscina|pool|azulejo/i,
    draw: (c, n) => {
      rows(c, n, 8, 8, "#e6f2f6", shade([60, 170, 205], 18), n / 128, false);
      c.fillStyle = "rgba(20,110,160,.35)"; c.fillRect(0, 0, n, n);
      for (let i = 0; i < 40; i++) { const x = rnd() * n, y = rnd() * n; c.strokeStyle = `rgba(255,255,255,${0.2 + rnd() * 0.3})`; c.lineWidth = 1.5; c.beginPath(); c.moveTo(x, y); c.bezierCurveTo(x + 20, y - 8, x + 40, y + 8, x + 60, y); c.stroke(); }
    } },
  { key: "granito", label: "Granito / pedra", size: 0.8, types: ["IFCSLAB", "IFCCOVERING", "IFCSTAIR"], words: /granit|pedra|stone|m[aá]rmore|marble|ard[oó]sia/i,
    draw: (c, n) => { noise(c, n, [120, 118, 116], 90, n * n / 2, 2); noise3(c, n); } },
  { key: "asfalto", label: "Asfalto", size: 2, types: ["IFCSLAB", "IFCPAVEMENT", "IFCCOURSE"], words: /asfalt|asphalt|cbuq|pavimenta/i,
    draw: (c, n) => noise(c, n, [62, 62, 64], 50, n * n / 2, 1.5) },
  { key: "grama", label: "Grama", size: 2, types: ["IFCGEOGRAPHICELEMENT", "IFCSITE"], words: /grama|grass|gramado|paisag|vegeta/i,
    draw: (c, n) => { noise(c, n, [78, 122, 52], 60, n * n, 1.5); } },
  { key: "terra", label: "Terra / solo", size: 2, types: ["IFCEARTHWORKSFILL", "IFCGEOGRAPHICELEMENT", "IFCSITE"], words: /terra|solo|soil|earth|aterro|argila/i,
    draw: (c, n) => noise(c, n, [128, 94, 62], 55, n * n / 2, 2.5) },
];
function noise2(c: CanvasRenderingContext2D, n: number) { for (let i = 0; i < 60; i++) { c.fillStyle = `rgba(80,80,80,${rnd() * 0.25})`; c.beginPath(); c.arc(rnd() * n, rnd() * n, 0.6 + rnd() * 1.6, 0, 7); c.fill(); } }
function noise3(c: CanvasRenderingContext2D, n: number) { for (let i = 0; i < n * 2; i++) { c.fillStyle = rnd() > 0.5 ? "rgba(235,232,228,.7)" : "rgba(30,30,32,.7)"; c.fillRect(rnd() * n, rnd() * n, 1 + rnd() * 3, 1 + rnd() * 3); } }

const cache = new Map<string, HTMLCanvasElement>();
export function texCanvas(t: LibTex, n = 256): HTMLCanvasElement {
  const k = `${t.key}:${n}`; const hit = cache.get(k); if (hit) return hit;
  const cv = document.createElement("canvas"); cv.width = cv.height = n; seed = 7 + t.key.length * 131;
  t.draw(cv.getContext("2d")!, n); cache.set(k, cv); return cv;
}
export const texBlob = (t: LibTex) => new Promise<Blob>((ok) => texCanvas(t, 512).toBlob((b) => ok(b!), "image/png"));

/** Textures ordered by fit: the material name counts most, then the IFC class. */
export function suggest(type: string, material: string): LibTex[] {
  const T = type.toUpperCase();
  const score = (t: LibTex) => (material && t.words.test(material) ? 10 : 0) + (t.types.includes(T) ? 3 - t.types.indexOf(T) * 0.01 : 0);
  return TEXTURES.map((t, i) => ({ t, s: score(t) - i * 0.001 })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).map((x) => x.t);
}
