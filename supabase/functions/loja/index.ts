// Loja: cria a cobrança no Mercado Pago, confere o pagamento e recebe os avisos dele.
// Segredos: MP_ACCESS_TOKEN (credencial do aplicativo) e MP_WEBHOOK_SECRET (assinatura secreta dos Webhooks). Se a página mudar de endereço, LOJA_URL.
import { ajustes, aviso, cancelar, comprar, conferir, pronta } from "./loja.mjs";
import { Erro } from "./util.mjs";

const env = (k: string) => (Deno.env.get(k) ?? "").trim();
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" } });

async function rpc(nome: string, corpo: unknown, cabecalhos: Record<string, string>) {
  const r = await fetch(`${env("SUPABASE_URL")}/rest/v1/rpc/${nome}`, { method: "POST", headers: { ...cabecalhos, "Content-Type": "application/json" }, body: JSON.stringify(corpo) }), t = await r.text();
  if (r.ok) return t ? JSON.parse(t) : null;
  let e; try { e = JSON.parse(t); } catch { /* sem detalhe */ }
  if (/^PT4\d\d$/.test(e?.code ?? "")) throw new Erro(Number(e.code.slice(2)), e.message);
  if (r.status === 401) throw new Erro(401, "Entre com a sua conta para continuar.");
  console.error(nome, r.status, e?.code, e?.message); throw new Erro(502, "O banco de dados não respondeu. Tente de novo.");
}
function chave() { const k = env("SUPABASE_SERVICE_ROLE_KEY"); if (k) return k; try { return Object.values(JSON.parse(env("SUPABASE_SECRET_KEYS")))[0] as string; } catch { return ""; } }

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const url = new URL(req.url), acao = url.pathname.split("/").pop(), a = ajustes(env), k = chave();
    if (req.method === "GET" && acao === "estado") return json({ pronta: pronta(a) });
    if (req.method !== "POST") throw new Erro(404, "Recurso não encontrado.");
    if (!pronta(a)) throw new Erro(503, "O pagamento ainda não foi configurado.");
    const banco = { conta: (n: string, c: unknown) => rpc(n, c, { Authorization: req.headers.get("authorization") ?? "", apikey: req.headers.get("apikey") ?? "" }), servico: (n: string, c: unknown) => rpc(n, c, { apikey: k, ...(k.startsWith("eyJ") ? { Authorization: `Bearer ${k}` } : {}) }) };
    if (acao === "aviso") return json(await aviso(a, banco, url, req.headers));
    const t = await req.text(); if (t.length > 2000) throw new Erro(413, "Pedido grande demais.");
    let corpo; try { corpo = JSON.parse(t); } catch { /* abaixo */ } if (!corpo || typeof corpo !== "object") throw new Erro(400, "Pedido inválido.");
    if (acao === "comprar") return json(await comprar(a, banco, corpo));
    if (acao === "conferir") return json(await conferir(a, banco, corpo));
    if (acao === "cancelar") return json(await cancelar(a, banco, corpo));
    throw new Erro(404, "Recurso não encontrado.");
  } catch (e) {
    if (e instanceof Erro) return json({ erro: e.message }, e.status);
    console.error(e); return json({ erro: "O servidor encontrou um erro. Tente novamente." }, 500);
  }
});
