// O próprio aplicativo (pasta app/), com os arquivos já comprimidos quando existem.
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";

const TIPO = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".wasm": "application/wasm", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".pdf": "application/pdf", ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8", ".bin": "application/octet-stream" };
export async function estatico(raiz, caminho, req, res) {
  let p; try { p = decodeURIComponent(caminho); } catch { return false; }
  if (p.includes("\0")) return false;
  if (p.endsWith("/")) p += "index.html";
  const c = normalize(join(raiz, p));
  if (!c.startsWith(raiz + sep) || c.split(sep).some((x) => x.startsWith(".") && x.length > 1) || c.endsWith(".gz")) return false;
  const s = await stat(c).catch(() => null); if (!s?.isFile()) return false;
  const gz = /\bgzip\b/.test(req.headers["accept-encoding"] ?? "") ? await stat(`${c}.gz`).catch(() => null) : null;
  const etag = `"${s.size.toString(36)}-${Math.floor(s.mtimeMs).toString(36)}"`;
  const h = { "Content-Type": TIPO[extname(c)] ?? "application/octet-stream", ETag: etag, Vary: "Accept-Encoding", "Cache-Control": p.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache" };
  if (req.headers["if-none-match"] === etag) { res.writeHead(304, h); res.end(); return true; }
  res.writeHead(200, { ...h, "Content-Length": gz ? gz.size : s.size, ...(gz ? { "Content-Encoding": "gzip" } : {}) });
  if (req.method === "HEAD") { res.end(); return true; }
  createReadStream(gz ? `${c}.gz` : c).on("error", () => res.destroy()).pipe(res);
  return true;
}
