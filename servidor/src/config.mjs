// Configuração lida do ambiente (no Raspberry Pi: /etc/ifc-merger/servidor.env).
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";

const aqui = fileURLToPath(new URL("..", import.meta.url));
const num = (v, d, min, max) => { const n = Number(v); return v !== undefined && v !== "" && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d; };
const semBarra = (s) => (s ?? "").trim().replace(/\/+$/, "");

/** Lê CHAVE=valor ao pé da letra (senhas podem ter aspas, barras ou cifrão). */
export function ambiente(env = process.env) {
  if (!env.ARQUIVO_ENV) return env;
  const v = {};
  for (const l of readFileSync(env.ARQUIVO_ENV, "utf8").split(/\r?\n/)) { const m = /^([A-Z_]+)=(.*)$/.exec(l); if (m) v[m[1]] = m[2]; }
  return { ...env, ...v };
}
export function lerConfig(env = process.env) {
  return {
    porta: num(env.PORTA, 8080, 0, 65535),
    dados: resolve(env.DADOS || `${aqui}/dados`),
    app: resolve(env.APP || `${aqui}/app`),
    tour: resolve(env.TOUR || `${aqui}/tour`),
    /** Pasta com as texturas fotográficas do Tour virtual, copiadas do site publicado (fica junto dos dados, para sobreviver às atualizações). */
    texturas: env.TEXTURAS ? resolve(env.TEXTURAS) : `${resolve(env.DADOS || `${aqui}/dados`)}/texturas`,
    marca: env.EXIGIR_MARCA === "1",
    enderecoPublico: semBarra(env.ENDERECO_PUBLICO),
    senhaEquipe: (env.SENHA_EQUIPE ?? "").trim(),
    diasLink: num(env.DIAS_LINK, 30, 1, 365),
    limiteArquivo: num(env.LIMITE_ARQUIVO_MB, 600, 1, 4096) * 1024 * 1024,
    reservaDisco: num(env.RESERVA_DISCO_MB, 1024, 0, 1e6) * 1024 * 1024,
    ia: { provedor: (env.IA_PROVEDOR ?? "").trim().toLowerCase(), chave: (env.IA_CHAVE ?? "").trim(), modelo: (env.IA_MODELO ?? "").trim(), url: semBarra(env.IA_URL) },
    // Só os testes encurtam estes prazos.
    esperaCondutor: num(env.TESTE_ESPERA_CONDUTOR_MS, 10_000, 0, 1e7),
    ociosa: num(env.TESTE_OCIOSA_MS, 120_000, 0, 1e7),
  };
}
