// Confere a repetição das perguntas à IA, sem rede: node scripts/teste-ia.mjs
import assert from "node:assert/strict";
import { IA } from "../supabase/functions/ia/ia.mjs";
console.error = () => {};
const R = (s, v, h) => () => new Response(typeof v === "string" ? v : JSON.stringify(v), { status: s, headers: h });
const bom = R(200, { choices: [{ message: { content: '{"resumo":"ok","tipos":[{"n":0,"motivo":"x"}],"pavimentos":[],"familias":[]}' } }] });
const caiu = () => { throw new TypeError("fetch failed"); }, demorou = () => { throw Object.assign(new Error(), { name: "TimeoutError" }); };
const caso = async (nome, seq, { certo, chamadas, erro, espera, prazo = 130_000 }) => {
  let n = 0; const esperas = [], ia = new IA({ ia: { provedor: "gemini", chave: "k", modelo: "m", prazo } }, async () => seq[Math.min(n++, seq.length - 1)](), async (ms) => { esperas.push(ms); });
  const r = await ia.filtros({ objetivo: "teste", resumo: { tipos: [{ chave: "IFCWALL", nome: "Paredes", qtd: 1 }] } }).then((v) => ({ v }), (e) => ({ e }));
  assert.equal(!!r.v, !!certo, `${nome}: ${r.e?.message}`); assert.equal(n, chamadas, `${nome}: ${n} chamadas`); if (erro) assert.match(r.e.message, erro, nome); if (espera) assert.ok(esperas[0] >= espera, nome); assert.equal(ia.ativos, 0); console.log("ok ", nome);
};
await caso("responde de primeira", [bom], { certo: 1, chamadas: 1 });
await caso("sobrecarregada (503) duas vezes e depois responde", [R(503, "overloaded"), R(503, "x"), bom], { certo: 1, chamadas: 3 });
await caso("rede caiu, resposta cortada e demora também repetem", [caiu, R(200, { choices: [{ message: { content: '{"resumo":' } }] }), demorou, bom], { certo: 1, chamadas: 4 });
await caso("sempre fora do ar: para na 4ª e explica", [R(503, "x")], { chamadas: 4, erro: /depois de 4 tentativas/ });
await caso("limite por minuto do Gemini espera o tempo pedido", [R(429, 'check your plan and billing details "retryDelay": "23s"'), bom], { certo: 1, chamadas: 2, espera: 23_000 });
await caso("limite diário não repete", [R(429, 'billing "quotaId": "GenerateRequestsPerDayPerProject" "retryDelay": "23s"')], { chamadas: 1, erro: /limite diário/ });
await caso("sem créditos não repete", [R(429, "insufficient_quota")], { chamadas: 1, erro: /Sem créditos/ });
await caso("chave recusada não repete", [R(403, "no")], { chamadas: 1, erro: /chave da IA foi recusada/ });
await caso("modelo inexistente não repete", [R(404, "no")], { chamadas: 1, erro: /não foi encontrado/ });
await caso("formato recusado refaz sem o esquema", [R(400, "bad schema"), bom], { certo: 1, chamadas: 2 });
await caso("sem tempo para repetir, mostra o erro na hora", [R(503, "x")], { chamadas: 1, prazo: 8000, erro: /não conseguiu responder/ });
