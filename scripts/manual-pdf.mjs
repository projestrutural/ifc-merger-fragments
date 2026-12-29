// Builds dist/manual-ifc-merger-fragments.pdf from the Ajuda page (?ajuda) of the built site, with a cover, every
// screenshot in public/manual and page numbers. Runs at the end of `npm run build`; in GitHub Actions it installs
// Chromium for Playwright first. On any failure it only warns, so the site is still published.
import { createServer } from "node:http";
import { readFile, stat, writeFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { execSync } from "node:child_process";

const DIST = new URL("../dist/", import.meta.url).pathname;
const OUT = join(DIST, "manual-ifc-merger-fragments.pdf");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".wasm": "application/wasm", ".webp": "image/webp", ".png": "image/png", ".svg": "image/svg+xml", ".json": "application/json" };

const server = createServer(async (req, res) => {
  try {
    let p = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^\/+/, "");
    if (!p || p.endsWith("/")) p += "index.html";
    const f = join(DIST, p);
    await stat(f);
    res.writeHead(200, { "content-type": TYPES[extname(f)] ?? "application/octet-stream" });
    res.end(await readFile(f));
  } catch { res.writeHead(404); res.end(); }
});

try {
  const { chromium } = await import("playwright");
  await new Promise((ok) => server.listen(4319, ok));
  // GitHub's Ubuntu runners already have Google Chrome; otherwise Playwright's own Chromium (downloaded in CI).
  const { existsSync } = await import("node:fs");
  const chrome = [process.env.CHROME_PATH, "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find((p) => p && existsSync(p));
  let browser;
  try { browser = await chromium.launch(chrome ? { executablePath: chrome } : {}); }
  catch (e) {
    if (!process.env.CI) throw e;
    execSync("npx playwright install chromium", { stdio: "inherit" });
    browser = await chromium.launch();
  }
  const page = await browser.newPage({ viewport: { width: 1100, height: 1400 }, locale: "pt-BR" });
  await page.goto("http://localhost:4319/?ajuda", { waitUntil: "networkidle" });
  await page.waitForSelector(".m-ch");
  // Load every screenshot before printing (they are lazy on screen); missing ones hide themselves.
  await page.evaluate(async () => {
    document.querySelectorAll("img").forEach((i) => { i.loading = "eager"; });
    for (let y = 0; y < document.querySelector(".manual").scrollHeight; y += 800) { document.querySelector(".manual").scrollTop = y; await new Promise((r) => setTimeout(r, 30)); }
    await Promise.all([...document.images].map((i) => (i.complete ? null : new Promise((r) => { i.onload = i.onerror = r; }))));
    // JPEG goes into the PDF as it is; WebP would be stored without compression loss, many times larger.
    for (const i of document.images) if (i.naturalWidth) { const c = document.createElement("canvas"); c.width = i.naturalWidth; c.height = i.naturalHeight; c.getContext("2d").drawImage(i, 0, 0); i.src = c.toDataURL("image/jpeg", 0.88); await i.decode().catch(() => undefined); }
  });
  await page.waitForTimeout(500);
  await page.emulateMedia({ media: "print" });
  await page.pdf({
    path: OUT, format: "A4", printBackground: true, margin: { top: "16mm", bottom: "18mm", left: "16mm", right: "16mm" },
    displayHeaderFooter: true, headerTemplate: "<span></span>",
    footerTemplate: '<div style="width:100%;font-size:8px;color:#888;padding:0 16mm;display:flex;justify-content:space-between"><span>IFC Merger Online e IFC Tour Virtual · Manual do usuário</span><span class="pageNumber"></span></div>',
  });
  await browser.close();
  console.log(`Manual em PDF: ${OUT} (${((await stat(OUT)).size / 1024).toFixed(0)} KB)`);
} catch (e) {
  // Kept in the published site (manual-pdf.log) because the Actions logs need a GitHub sign-in to read.
  await writeFile(join(DIST, "manual-pdf.log"), `${new Date().toISOString()} CI=${process.env.CI ?? ""}\n${e instanceof Error ? e.stack : e}\n`).catch(() => undefined);
  console.warn(`Aviso: o manual em PDF não foi gerado (${e instanceof Error ? e.message : e}). O site segue sem ele; o botão PDF usa a impressão do navegador.`);
} finally { server.close(); }
