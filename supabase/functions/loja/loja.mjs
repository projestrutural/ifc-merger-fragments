// Compra pelo Mercado Pago. O preço vem do banco e a liberação só acontece depois de perguntar o pagamento ao próprio Mercado Pago.
import { Erro } from "./util.mjs";

const MP = "https://api.mercadopago.com", ID = /^[0-9a-f]{32}$/;
const centavos = (v) => Math.round(Number(v) * 100);

export const ajustes = (env) => ({ token: env("MP_ACCESS_TOKEN"), segredo: env("MP_WEBHOOK_SECRET"), pagina: env("LOJA_URL") || "https://projestrutural.github.io/ifc-merger-fragments/loja/" });
export const pronta = (a) => !!(a.token && a.segredo);

/** Chamada ao Mercado Pago; null quando o que se procura não existe. */
async function mp(a, metodo, caminho, corpo, chave) {
  const r = await fetch(MP + caminho, { method: metodo, headers: { Authorization: `Bearer ${a.token}`, "Content-Type": "application/json", ...(chave ? { "X-Idempotency-Key": chave } : {}) }, body: corpo ? JSON.stringify(corpo) : undefined, signal: AbortSignal.timeout(15000) }).catch(() => null);
  if (r?.status === 404 && metodo === "GET") return null;
  const v = await r?.json().catch(() => null);
  if (!r?.ok || !v) { console.error("Mercado Pago", metodo, caminho.split("?")[0], r?.status, v?.message ?? ""); throw new Erro(502, "O Mercado Pago não respondeu como esperado. Tente de novo em alguns minutos."); }
  return v;
}

/** Cria a cobrança e devolve o endereço da página de pagamento. `banco.conta` fala como quem compra; `banco.servico`, como a própria função. */
export async function comprar(a, banco, { item, email }) {
  if (typeof item !== "string" || item.length > 60) throw new Erro(400, "Pedido inválido.");
  const e = String(email ?? "").trim(); if (e && (e.length > 200 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e))) throw new Erro(400, "Confira o e-mail da conta Mercado Pago.");
  const c = await banco.conta("loja_pedir", { p_item: item }), volta = `${a.pagina}?compra=${c.id}`, nome = `IFC Merger · ${c.nome}`.slice(0, 60);
  const r = c.tipo === "plano"
    ? await mp(a, "POST", "/preapproval", { reason: nome, external_reference: c.id, payer_email: e || c.email, back_url: volta, status: "pending", auto_recurring: { frequency: 1, frequency_type: "months", transaction_amount: c.preco / 100, currency_id: "BRL" } }, c.id)
    : await mp(a, "POST", "/checkout/preferences", { items: [{ id: c.item, title: nome, quantity: 1, unit_price: c.preco / 100, currency_id: "BRL" }], payer: { email: c.email }, external_reference: c.id, back_urls: { success: volta, pending: volta, failure: volta }, auto_return: "approved" }, c.id);
  if (!/^https:\/\/([a-z0-9-]+\.)*mercadopago\.com(\.br)?\//.test(r.init_point ?? "")) throw new Erro(502, "O Mercado Pago não devolveu a página de pagamento. Tente de novo.");
  await banco.servico("loja_ligar", { p_compra: c.id, p_ref: String(r.id) });
  return { compra: c.id, url: r.init_point };
}

const registrar = (banco, compra, p) => banco.servico("loja_pagamento", { p_compra: compra, p_pagamento: String(p.id), p_estado: String(p.status), p_centavos: centavos(p.transaction_amount), p_moeda: p.currency_id });

/** Quem volta do pagamento não espera o aviso: a função pergunta na hora. */
export async function conferir(a, banco, { compra }) {
  if (!ID.test(compra ?? "")) throw new Erro(400, "Compra inválida.");
  const c = await banco.conta("loja_minha", { p_compra: compra });
  if (c.tipo === "pacote") { const r = await mp(a, "GET", `/v1/payments/search?sort=date_created&criteria=asc&external_reference=${c.id}`); for (const p of r?.results ?? []) if (p.external_reference === c.id) await registrar(banco, c.id, p); }
  else if (c.ref) {
    const r = await mp(a, "GET", `/authorized_payments/search?preapproval_id=${encodeURIComponent(c.ref)}`);
    for (const f of r?.results ?? []) if (f.payment?.id) { const p = await mp(a, "GET", `/v1/payments/${f.payment.id}`); if (p) await registrar(banco, c.id, p); }
    if ((await mp(a, "GET", `/preapproval/${encodeURIComponent(c.ref)}`))?.status === "cancelled") await banco.servico("loja_cancelada", { p_compra: c.id });
  }
  return banco.conta("loja_minha", { p_compra: compra });
}

export async function cancelar(a, banco, { compra }) {
  if (!ID.test(compra ?? "")) throw new Erro(400, "Compra inválida.");
  const c = await banco.conta("loja_minha", { p_compra: compra }); if (c.tipo !== "plano") throw new Erro(400, "Só planos podem ser cancelados.");
  if (c.ref && c.estado !== "cancelada") await mp(a, "PUT", `/preapproval/${encodeURIComponent(c.ref)}`, { status: "cancelled" });
  return banco.servico("loja_cancelada", { p_compra: compra });
}

/** Assinatura do aviso: HMAC-SHA256 de "id:…;request-id:…;ts:…;" com o segredo do aplicativo. */
export async function assinado(segredo, cabecalho, pedido, id) {
  const p = Object.fromEntries((cabecalho ?? "").split(",").map((x) => x.split("=").map((y) => y.trim()))); if (!segredo || !/^\d+$/.test(p.ts ?? "") || !/^[0-9a-f]{64}$/.test(p.v1 ?? "")) return false;
  const m = `${id ? `id:${id.toLowerCase()};` : ""}${pedido ? `request-id:${pedido};` : ""}ts:${p.ts};`, t = new TextEncoder();
  const k = await crypto.subtle.importKey("raw", t.encode(segredo), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  return crypto.subtle.verify("HMAC", k, Uint8Array.from(p.v1.match(/../g), (x) => parseInt(x, 16)), t.encode(m));
}

export async function aviso(a, banco, url, cabecalhos) {
  const id = url.searchParams.get("data.id") ?? "", tipo = url.searchParams.get("type") ?? url.searchParams.get("topic") ?? "";
  if (!await assinado(a.segredo, cabecalhos.get("x-signature"), cabecalhos.get("x-request-id"), id)) throw new Erro(401, "Assinatura inválida.");
  if (!/^[\w-]{1,80}$/.test(id)) return { ok: true };
  if (tipo === "payment") { const p = await mp(a, "GET", `/v1/payments/${id}`); if (p && ID.test(p.external_reference ?? "")) await registrar(banco, p.external_reference, p); }
  else if (tipo === "subscription_authorized_payment") {
    const f = await mp(a, "GET", `/authorized_payments/${id}`), s = f?.payment?.id && f.preapproval_id ? await mp(a, "GET", `/preapproval/${encodeURIComponent(f.preapproval_id)}`) : null, p = ID.test(s?.external_reference ?? "") ? await mp(a, "GET", `/v1/payments/${f.payment.id}`) : null;
    if (p) await registrar(banco, s.external_reference, p);
  } else if (tipo === "subscription_preapproval") { const s = await mp(a, "GET", `/preapproval/${id}`); if (s?.status === "cancelled" && ID.test(s.external_reference ?? "")) await banco.servico("loja_cancelada", { p_compra: s.external_reference }); }
  return { ok: true };
}
