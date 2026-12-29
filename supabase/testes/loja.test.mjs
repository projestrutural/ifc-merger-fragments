// Função da loja com um Mercado Pago de mentira. Uso: node --test supabase/testes/loja.test.mjs
import assert from "node:assert/strict"; import { createHmac } from "node:crypto"; import { test } from "node:test";
import { ajustes, assinado, aviso, cancelar, comprar, conferir, pronta } from "../functions/loja/loja.mjs";
const C = "ab".repeat(16), S = "cd".repeat(16), a = { token: "T", segredo: "seg", pagina: "https://x/loja/" };
const mundo = (respostas, minhas = {}) => { const feitas = [], rpc = []; globalThis.fetch = async (u, o) => { const k = `${o.method} ${u.replace("https://api.mercadopago.com", "")}`; feitas.push([k, o.body && JSON.parse(o.body)]); assert.equal(o.headers.Authorization, "Bearer T"); const r = respostas[k]; return new Response(JSON.stringify(r ?? { message: "x" }), { status: r ? 200 : 404 }); };
  return { feitas, rpc, banco: { conta: async (n, c) => (rpc.push([n, c]), minhas[n]), servico: async (n, c) => (rpc.push([n, c]), { ok: n }) } }; };
const assina = (id, req = "r1", ts = "1700000000", seg = "seg") => ({ get: (k) => ({ "x-request-id": req, "x-signature": `ts=${ts},v1=${createHmac("sha256", seg).update(`id:${id.toLowerCase()};request-id:${req};ts:${ts};`).digest("hex")}` })[k] });
const url = (tipo, id) => new URL(`https://f/loja/aviso?data.id=${id}&type=${tipo}`);

test("pacote: preço do banco, referência e página", async () => {
  const m = mundo({ "POST /checkout/preferences": { id: "pref", init_point: "https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=1" } }, { loja_pedir: { id: C, item: "envios-10", tipo: "pacote", nome: "10 envios", preco: 4900, email: "a@e.com" } });
  const r = await comprar(a, m.banco, { item: "envios-10", preco: 1 }), b = m.feitas[0][1];
  assert.equal(b.items[0].unit_price, 49); assert.equal(b.external_reference, C); assert.equal(b.back_urls.success, `https://x/loja/?compra=${C}`); assert.match(r.url, /^https:\/\/www\.mercadopago/); assert.deepEqual(m.rpc.at(-1), ["loja_ligar", { p_compra: C, p_ref: "pref" }]);
});
test("plano: mensalidade com o e-mail do Mercado Pago", async () => {
  const m = mundo({ "POST /preapproval": { id: "pre", init_point: "https://www.mercadopago.com.br/subscriptions/checkout?preapproval_id=pre" } }, { loja_pedir: { id: C, item: "p", tipo: "plano", nome: "Essencial", preco: 5990, email: "a@e.com" } });
  await comprar(a, m.banco, { item: "p", email: " mp@e.com " }); const b = m.feitas[0][1]; assert.equal(b.payer_email, "mp@e.com"); assert.equal(b.status, "pending"); assert.deepEqual(b.auto_recurring, { frequency: 1, frequency_type: "months", transaction_amount: 59.9, currency_id: "BRL" });
  await assert.rejects(comprar(a, m.banco, { item: "p", email: "torto" }), { status: 400 });
});
test("endereço de pagamento estranho é recusado", async () => { const m = mundo({ "POST /checkout/preferences": { id: "p", init_point: "https://mercadopago.com.br.golpe.com/x" } }, { loja_pedir: { id: C, tipo: "pacote", nome: "x", preco: 100 } }); await assert.rejects(comprar(a, m.banco, { item: "x" }), { status: 502 }); });
test("assinatura", async () => {
  const h = assina("ABC1"); assert.ok(await assinado("seg", h.get("x-signature"), "r1", "ABC1")); assert.ok(!await assinado("seg", h.get("x-signature"), "r2", "ABC1")); assert.ok(!await assinado("outro", h.get("x-signature"), "r1", "ABC1")); assert.ok(!await assinado("", h.get("x-signature"), "r1", "ABC1")); assert.ok(!await assinado("seg", null, "r1", "ABC1"));
  const m = mundo({}); await assert.rejects(aviso(a, m.banco, url("payment", "1"), assina("2")), { status: 401 }); assert.equal(m.feitas.length + m.rpc.length, 0);
});
test("aviso de pagamento pergunta ao Mercado Pago", async () => {
  const m = mundo({ "GET /v1/payments/77": { id: 77, status: "approved", transaction_amount: 49, currency_id: "BRL", external_reference: C } }); await aviso(a, m.banco, url("payment", "77"), assina("77"));
  assert.deepEqual(m.rpc, [["loja_pagamento", { p_compra: C, p_pagamento: "77", p_estado: "approved", p_centavos: 4900, p_moeda: "BRL" }]]);
  const n = mundo({}); assert.deepEqual(await aviso(a, n.banco, url("payment", "123456"), assina("123456")), { ok: true }); assert.equal(n.rpc.length, 0);
});
test("aviso de mensalidade e de cancelamento", async () => {
  const m = mundo({ "GET /authorized_payments/5": { id: 5, preapproval_id: "pre", payment: { id: 88 } }, "GET /preapproval/pre": { id: "pre", status: "cancelled", external_reference: S }, "GET /v1/payments/88": { id: 88, status: "approved", transaction_amount: 59.9, currency_id: "BRL" } });
  await aviso(a, m.banco, url("subscription_authorized_payment", "5"), assina("5")); assert.equal(m.rpc[0][1].p_compra, S); assert.equal(m.rpc[0][1].p_centavos, 5990);
  await aviso(a, m.banco, url("subscription_preapproval", "pre"), assina("pre")); assert.deepEqual(m.rpc[1], ["loja_cancelada", { p_compra: S }]);
});
test("conferir na volta e cancelar", async () => {
  const m = mundo({ [`GET /v1/payments/search?sort=date_created&criteria=asc&external_reference=${C}`]: { results: [{ id: 1, status: "approved", transaction_amount: 49, currency_id: "BRL", external_reference: C }, { id: 2, status: "approved", transaction_amount: 49, currency_id: "BRL", external_reference: S }] } }, { loja_minha: { id: C, tipo: "pacote" } });
  await conferir(a, m.banco, { compra: C }); assert.deepEqual(m.rpc.map((x) => x[0]), ["loja_minha", "loja_pagamento", "loja_minha"]); await assert.rejects(conferir(a, m.banco, { compra: "x" }), { status: 400 }); await assert.rejects(cancelar(a, m.banco, { compra: C }), { status: 400 });
  const n = mundo({ "PUT /preapproval/pre": { id: "pre" } }, { loja_minha: { id: C, tipo: "plano", ref: "pre", estado: "paga" } }); await cancelar(a, n.banco, { compra: C }); assert.deepEqual(n.feitas[0], ["PUT /preapproval/pre", { status: "cancelled" }]); assert.equal(n.rpc.at(-1)[0], "loja_cancelada");
});
test("sem as chaves, não está pronta", () => { assert.ok(!pronta(ajustes(() => ""))); assert.ok(!pronta(ajustes((k) => k === "MP_ACCESS_TOKEN" ? "x" : ""))); });
