import { ambiente, lerConfig } from "./config.mjs";
import { criarServidor, VERSAO } from "./servidor.mjs";
import { IA } from "./ia.mjs";

const env = ambiente(), cfg = lerConfig(env), modo = process.argv[2];
if (modo === "--modelos" || modo === "--testar-ia") {
  const ia = new IA(cfg);
  try {
    if (modo === "--modelos") for (const m of await ia.modelos()) console.log(m);
    else {
      const r = await ia.classificar({ modo: "Estrutura de concreto", itens: [{ chave: "a", tipo: "IFCBUILDINGELEMENTPROXY", familia: "P1 20x60", nome: "P1", qtd: 4, dims: "0.20×0.60×3.00", volume: 1.44 }] });
      if (!r.itens.length) throw new Error("A IA respondeu, mas sem classificar o item de teste. Experimente outro modelo.");
      console.log(`IA funcionando (${ia.modelo}): o pilar de teste foi classificado como “${r.itens[0].grupo}”.`);
    }
  } catch (e) { console.error(e.message); process.exitCode = 1; }
} else if (modo === "--texturas") {
  const { baixarTexturas } = await import("./texturas.mjs");
  await baixarTexturas(cfg.texturas, env.TEXTURAS_ORIGEM || undefined).catch((e) => { console.error(`Texturas do Tour virtual: ${e.message}`); process.exitCode = 1; });
} else {
  const s = await criarServidor(cfg, { exigirNaRede: env.EXIGIR_SENHA_NA_REDE === "1" }).catch((e) => { console.error(e.message); process.exit(1); });
  s.http.on("error", (e) => { console.error(e.code === "EADDRINUSE" ? `A porta ${cfg.porta} já está em uso por outro programa.` : e.message); process.exit(1); });
  s.http.listen(cfg.porta, () => console.log(`IFC Merger Servidor ${VERSAO} na porta ${s.http.address().port} · IA ${s.ia.pronta ? `ligada (${s.ia.modelo})` : "não configurada"} · ${cfg.enderecoPublico || "sem endereço público"}`));
  let saindo = false;
  for (const sinal of ["SIGINT", "SIGTERM"]) process.on(sinal, () => { if (saindo) return; saindo = true; setTimeout(() => process.exit(0), 5000).unref(); void s.fechar().finally(() => process.exit(0)); });
}
