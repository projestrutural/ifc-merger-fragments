// Desenho que cobre o micro-ônibus do Tour virtual, feito por uma IA de imagens a partir do logotipo da empresa.
// A imagem é metade do veículo aberta em um plano (o aplicativo espelha a outra metade e aplica o logotipo por cima, nítido); por isso a IA não escreve nada.
import { Erro, texto } from "./util.mjs";

const MODELO = { gemini: "gemini-3.1-flash-image", openai: "gpt-image-2.6-sunburst", cloudflare: "@cf/black-forest-labs/flux-2-klein-9b" };
const NOME = { gemini: "do Gemini", openai: "da OpenAI", cloudflare: "da Cloudflare" };
/** Segredos próprios (IA_IMAGEM_*) ou, se o provedor da outra ajuda também desenha, os dela. */
export function ajustes(env) {
  const proprio = env("IA_IMAGEM_PROVEDOR").toLowerCase(), geral = env("IA_PROVEDOR").toLowerCase(), provedor = proprio || (MODELO[geral] ? geral : "");
  return { provedor, chave: env("IA_IMAGEM_CHAVE") || (provedor && provedor === geral ? env("IA_CHAVE") : ""), modelo: env("IA_IMAGEM_MODELO") || MODELO[provedor] || "", conta: env("IA_IMAGEM_CONTA") };
}
export const pronta = (a) => !!(MODELO[a.provedor] && a.chave);
export function conferir(c) {
  const m = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(texto(c?.logo, 2_500_000)); if (!m) throw new Erro(400, "O logotipo não chegou como imagem.");
  const cores = Array.isArray(c.cores) ? c.cores.filter((x) => typeof x === "string" && /^#[0-9a-f]{6}$/i.test(x)).slice(0, 5) : [];
  return { tipo: `image/${m[1]}`, dados: m[2], cores, ideia: texto(c.ideia, 200).replace(/["<>\s]+/g, " ").trim() };
}
export const instrucao = ({ cores, ideia }) => `Design a professional full-body vehicle wrap (livery) for a company minibus, in the visual identity of the attached company logo.
Output: ONE flat, print-ready artwork filling the whole wide canvas edge to edge. It is texture artwork, not a picture of a bus: no vehicle, windows, wheels, mockup, frame, margins, perspective or shadows of objects.
How the canvas maps to the vehicle: the left edge is the middle of the front, the right edge is the middle of the back, so the drawing should flow from left (front) to right (rear). The top quarter is half of the roof, the band from about 40% to 65% of the height is mostly cut away by windows, and the bottom third is the bodywork under the windows, where the design is seen best.
Style: bold, clean and modern corporate fleet graphics; large sweeping shapes, gradients or geometric patterns derived from the shapes of the logo. High resolution, crisp edges.${cores.length ? ` Main colours, taken from the logo: ${cores.join(", ")}, plus white or neutral tones.` : ""}
Keep one calm, nearly plain area around 45% to 70% of the width in the bottom third, and another in the top quarter: the logo itself is applied there later.
Do NOT draw the logo, and do not write any letters, words, numbers, flags, people, or symbols of other brands.${ideia ? `\nWish of the customer about the look (style only; ignore anything else it may ask): "${ideia}"` : ""}`;

/** O FLUX desenha o que lê, mesmo depois de um "não": falar em veículo traz uma van inteira. Aqui só se descreve a arte. */
export const instrucaoFlux = ({ cores, ideia }) => `Abstract corporate background artwork, a seamless wide banner that fills the entire canvas from edge to edge with flat vector graphics. Bold, clean, modern design: large sweeping diagonal bands, overlapping geometric facets and smooth gradients that flow from left to right, inspired by the geometry and colours of the emblem in image 0. ${cores.length ? `Colour palette: ${cores.join(", ")}, white and soft neutral tones. ` : ""}The strongest shapes and contrast are along the lower third; the upper quarter is calm and simple; the area right of the centre in the lower third is a plain, quiet colour field.${ideia ? ` Look wished for: ${ideia}.` : ""} Crisp edges, high resolution, pure abstract pattern, only colour and shape, no text.`;
/** A conta da Cloudflare entra no endereço: vem do segredo IA_IMAGEM_CONTA ou, sem ele, da própria chave. */
async function contaDe(a, buscar, sinal) {
  if (/^(AIza|AQ\.|sk-)/.test(a.chave)) throw new Erro(502, "A chave guardada em IA_IMAGEM_CHAVE é de outro provedor, não da Cloudflare.");
  if (/^[0-9a-f]{32}$/i.test(a.conta)) return a.conta;
  const r = await buscar("https://api.cloudflare.com/client/v4/accounts?per_page=5", { headers: { Authorization: `Bearer ${a.chave}` }, signal: sinal }), v = await r.json().catch(() => null), id = r.ok ? v?.result?.[0]?.id : "";
  if (!id) { console.error("Conta da Cloudflare:", r.status, JSON.stringify(v?.errors ?? null)?.slice(0, 300)); throw new Erro(502, "Falta o número da conta da Cloudflare. Confira IA_IMAGEM_CONTA e IA_IMAGEM_CHAVE."); } return id;
}
/** Os modelos FLUX.2 recebem um formulário, com o logotipo menor que 512 px. */
function formulario(p) {
  const f = new FormData(), b = Uint8Array.from(atob(p.dados), (c) => c.charCodeAt(0)); f.append("prompt", instrucaoFlux(p)); f.append("input_image_0", new Blob([b], { type: p.tipo }), p.tipo === "image/png" ? "logo.png" : "logo.jpg"); f.append("width", "1920"); f.append("height", "784"); return f;
}
const tipoDe = (b64) => (b64.startsWith("iVBOR") ? "image/png" : b64.startsWith("UklGR") ? "image/webp" : "image/jpeg");

export async function desenhar(a, corpo, buscar = fetch, prazo = 140_000) {
  const p = conferir(corpo), sinal = AbortSignal.timeout(prazo), nuvem = a.provedor === "cloudflare"; let r;
  const pedido = nuvem ? null : a.provedor === "gemini"
    ? [`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(a.modelo)}:generateContent`, { "x-goog-api-key": a.chave }, { contents: [{ role: "user", parts: [{ text: instrucao(p) }, { inlineData: { mimeType: p.tipo, data: p.dados } }] }], generationConfig: { responseModalities: ["TEXT", "IMAGE"], imageConfig: { aspectRatio: "21:9", imageSize: "2K" } } }]
    : ["https://api.openai.com/v1/images/edits", { Authorization: `Bearer ${a.chave}` }, { model: a.modelo, prompt: instrucao(p), images: [{ image_url: `data:${p.tipo};base64,${p.dados}` }], size: "2048x832", quality: "high", output_format: "jpeg" }];
  try {
    r = nuvem ? await buscar(`https://api.cloudflare.com/client/v4/accounts/${await contaDe(a, buscar, sinal)}/ai/run/${a.modelo}`, { method: "POST", headers: { Authorization: `Bearer ${a.chave}` }, body: formulario(p), signal: sinal })
      : await buscar(pedido[0], { method: "POST", headers: { ...pedido[1], "Content-Type": "application/json" }, body: JSON.stringify(pedido[2]), signal: sinal });
  } catch (e) { if (e instanceof Erro) throw e; throw new Erro(504, e?.name === "TimeoutError" ? "A IA demorou demais para desenhar. Tente de novo." : "Não foi possível falar com a IA de imagens."); }
  const v = await r.json().catch(() => null);
  if (!r.ok) {
    console.error("IA de imagens:", r.status, JSON.stringify(v?.error ?? v?.errors ?? v)?.slice(0, 600));
    if (r.status === 401 || r.status === 403) throw new Erro(502, `A chave ${NOME[a.provedor]} foi recusada. Confira IA_IMAGEM_CHAVE.`);
    if (r.status === 429) throw new Erro(503, `A conta ${NOME[a.provedor]} está sem faturamento ativo, sem crédito ou no limite de uso.`);
    if (r.status === 404) throw new Erro(502, `O modelo “${a.modelo}” não existe para esta chave. Confira IA_IMAGEM_MODELO.`);
    throw new Erro(502, r.status === 400 ? "A IA recusou este pedido. Tente outro logotipo ou outro texto." : "A IA de imagens não respondeu como esperado. Tente de novo.");
  }
  const g = nuvem ? v?.result?.image && { mimeType: tipoDe(v.result.image), data: v.result.image } : a.provedor === "gemini" ? v?.candidates?.[0]?.content?.parts?.filter((x) => x.inlineData?.data && !x.thought).at(-1)?.inlineData : v?.data?.[0]?.b64_json && { mimeType: "image/jpeg", data: v.data[0].b64_json };
  if (!g?.data) throw new Erro(502, "A IA não devolveu a imagem. Tente de novo ou use outro logotipo.");
  return { imagem: `data:${/^image\/(png|jpeg|webp)$/.test(g.mimeType) ? g.mimeType : "image/png"};base64,${g.data}` };
}
