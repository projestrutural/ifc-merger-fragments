// Texturas fotográficas do Tour virtual (Poly Haven e ambientCG, CC0). A publicação do Tour no GitHub já as deixa menores e em WebP;
// aqui elas são copiadas de lá uma vez, para que durante a visita nada dependa daquele site.
import { mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";

export const ORIGEM = "https://projestrutural.github.io/ifc-visita-3d/texturas/";
export async function baixarTexturas(pasta, origem = ORIGEM) {
  const pega = async (n) => { for (let k = 0; ; k++) { const r = await fetch(origem + n, { signal: AbortSignal.timeout(60_000) }).catch((e) => ({ ok: false, status: e.message })); if (r.ok) return Buffer.from(await r.arrayBuffer()); if (k > 1 || r.status === 404) throw new Error(`${n}: ${r.status}`); await new Promise((ok) => setTimeout(ok, 1000 * (k + 1))); } };
  const lista = JSON.parse((await pega("lista.json")).toString("utf8")).texturas;
  if (!Array.isArray(lista)) throw new Error("lista de texturas inválida");
  await mkdir(pasta, { recursive: true });
  const uma = async (t) => {
    if (!/^[\w-]{1,80}$/.test(t?.id ?? "")) return null;
    const d = `${pasta}/${t.id}`; await mkdir(d, { recursive: true });
    try { for (const f of ["cor.webp", "mini.webp", ...(t.normal ? ["normal.webp"] : [])]) { if ((await stat(`${d}/${f}`).catch(() => null))?.size) continue; await writeFile(`${d}/${f}.tmp`, await pega(`${t.id}/${f}`)); await rename(`${d}/${f}.tmp`, `${d}/${f}`); } return t; }
    catch (e) { console.warn(`fora: ${e.message}`); return null; }
  };
  const ok = []; for (let i = 0; i < lista.length; i += 6) ok.push(...(await Promise.all(lista.slice(i, i + 6).map(uma))).filter(Boolean));
  if (!ok.length) throw new Error("nenhuma textura pôde ser copiada");
  await writeFile(`${pasta}/lista.json.tmp`, JSON.stringify({ texturas: ok })); await rename(`${pasta}/lista.json.tmp`, `${pasta}/lista.json`);
  const usa = new Set(ok.map((t) => t.id)); for (const n of await readdir(pasta)) if (!n.includes(".") && !usa.has(n)) await rm(`${pasta}/${n}`, { recursive: true, force: true });
  console.log(`Texturas do Tour virtual: ${ok.length} de ${lista.length}.`);
}
