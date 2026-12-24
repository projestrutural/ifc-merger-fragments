// Ajuda da IA no Supabase: a chave do provedor fica nos segredos da função e nunca vai para o navegador.
// ia.mjs é o mesmo arquivo do servidor local (servidor/src/ia.mjs); mude os dois juntos.
// Segredos: IA_PROVEDOR (claude, openai, gemini ou compativel), IA_CHAVE e, se quiser, IA_MODELO e IA_URL.
import { IA } from "./ia.mjs";
import { Erro } from "./util.mjs";

const env = (k: string) => (Deno.env.get(k) ?? "").trim();
const ia = new IA({ ia: { provedor: env("IA_PROVEDOR").toLowerCase(), chave: env("IA_CHAVE"), modelo: env("IA_MODELO"), url: env("IA_URL").replace(/\/+$/, ""), prazo: 130_000, dica: "Confira os segredos IA_PROVEDOR, IA_CHAVE e IA_MODELO da função “ia” no Supabase." } });
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" } });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const acao = new URL(req.url).pathname.split("/").pop();
    if (req.method !== "POST" || (acao !== "filtros" && acao !== "classificar")) throw new Erro(404, "Recurso não encontrado.");
    const t = await req.text(); if (t.length > 1024 * 1024) throw new Erro(413, "O pedido é grande demais.");
    let corpo; try { corpo = JSON.parse(t); } catch { /* abaixo */ } if (!corpo || typeof corpo !== "object") throw new Erro(400, "Pedido inválido.");
    if (!ia.pronta) throw new Erro(503, `A IA ainda não foi configurada. ${ia.dica}`);
    // A conta de quem pediu vai junto: o banco confere se é da equipe e conta o uso.
    const r = await fetch(`${env("SUPABASE_URL")}/rest/v1/rpc/vez_da_ia`, { method: "POST", headers: { Authorization: req.headers.get("authorization") ?? "", apikey: req.headers.get("apikey") ?? "", "Content-Type": "application/json" }, body: "{}" });
    if (!r.ok) { const e = await r.json().catch(() => null); throw new Erro(r.status === 429 ? 429 : r.status < 500 ? 403 : 502, /^PT/.test(e?.code ?? "") ? e.message : "Entre com a conta da equipe para continuar."); }
    return json(await (acao === "filtros" ? ia.filtros(corpo) : ia.classificar(corpo)));
  } catch (e) {
    if (e instanceof Erro) return json({ erro: e.message }, e.status);
    console.error(e); return json({ erro: "O servidor encontrou um erro. Tente novamente." }, 500);
  }
});
