// IA que desenha o micro-ônibus com a marca de quem apresenta. A chave fica nos segredos e nunca vai para o navegador.
// Segredos: IA_IMAGEM_PROVEDOR (gemini, openai ou cloudflare), IA_IMAGEM_CHAVE e, se quiser, IA_IMAGEM_MODELO. Na Cloudflare, IA_IMAGEM_CONTA é o número da conta, dispensável quando a chave pode consultá-lo.
import { ajustes, conferir, desenhar, pronta } from "./onibus.mjs";
import { Erro } from "./util.mjs";

const env = (k: string) => (Deno.env.get(k) ?? "").trim();
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" } });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const acao = new URL(req.url).pathname.split("/").pop(), a = ajustes(env);
    if (req.method === "GET" && acao === "estado") return json({ pronta: pronta(a) });
    if (req.method !== "POST" || acao !== "gerar") throw new Erro(404, "Recurso não encontrado.");
    const t = await req.text(); if (t.length > 2_600_000) throw new Erro(413, "O logotipo é grande demais.");
    let corpo; try { corpo = JSON.parse(t); } catch { throw new Erro(400, "Pedido inválido."); }
    if (!pronta(a)) throw new Erro(503, "A IA de imagens ainda não foi configurada.");
    conferir(corpo); // antes de gastar a vez
    // A conta de quem pediu vai junto: o banco confere e conta o uso.
    const r = await fetch(`${env("SUPABASE_URL")}/rest/v1/rpc/vez_do_onibus`, { method: "POST", headers: { Authorization: req.headers.get("authorization") ?? "", apikey: req.headers.get("apikey") ?? "", "Content-Type": "application/json" }, body: "{}" });
    if (!r.ok) { const e = await r.json().catch(() => null); throw new Erro(r.status === 429 ? 429 : r.status < 500 ? 403 : 502, /^PT/.test(e?.code ?? "") ? e.message : "Entre com a sua conta para continuar."); }
    return json(await desenhar(a, corpo));
  } catch (e) {
    if (e instanceof Erro) return json({ erro: e.message }, e.status);
    console.error(e); return json({ erro: "O servidor encontrou um erro. Tente novamente." }, 500);
  }
});
