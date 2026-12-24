import { randomBytes, createHash, timingSafeEqual } from "node:crypto";
import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { dirname } from "node:path";

export class Erro extends Error { constructor(status, msg, extra) { super(msg); this.status = status; this.extra = extra; } }
export const codigo = (n) => randomBytes(n).toString("base64url");
export const sha256 = (s) => createHash("sha256").update(s).digest("hex");
export const igual = (a, b) => { const x = Buffer.from(sha256(String(a))), y = Buffer.from(sha256(String(b))); return timingSafeEqual(x, y); };
export const ehSha = (s) => typeof s === "string" && /^[0-9a-f]{64}$/.test(s);
export const ehCodigo = (s) => typeof s === "string" && /^[A-Za-z0-9_-]{10,64}$/.test(s);
export const texto = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");

/** Grava inteiro ou não grava: uma queda de energia no meio não estraga o arquivo anterior. */
export async function gravarJson(caminho, dado) {
  await mkdir(dirname(caminho), { recursive: true });
  const tmp = `${caminho}.${codigo(6)}.tmp`;
  const f = await open(tmp, "w", 0o600);
  try { await f.writeFile(JSON.stringify(dado)); await f.sync(); } finally { await f.close(); }
  try { await rename(tmp, caminho); } catch (e) { await rm(tmp, { force: true }); throw e; }
}
export async function lerJson(caminho) {
  try { return JSON.parse(await readFile(caminho, "utf8")); } catch (e) { if (e.code !== "ENOENT") console.error(`Arquivo ilegível: ${caminho} (${e.message})`); return null; }
}
/** Executa uma tarefa de cada vez por chave (evita duas gravações simultâneas do mesmo registro). */
export function filas() {
  const m = new Map();
  return (chave, f) => {
    const p = (m.get(chave) ?? Promise.resolve()).then(f, f);
    const fim = p.catch(() => {}).then(() => { if (m.get(chave) === fim) m.delete(chave); });
    m.set(chave, fim);
    return p;
  };
}
