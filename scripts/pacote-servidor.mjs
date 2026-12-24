// Monta pacote/ifc-merger-servidor.zip para instalar no Raspberry Pi: servidor, dependência, o aplicativo (dist/) e o
// Tour virtual já compilados. O Tour vem do repositório ifc-visita-3d: pasta ao lado, ou o caminho em TOUR_DIST.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { extname, join } from "node:path";
if (!existsSync("dist/index.html")) { console.error("Rode antes: npm run build"); process.exit(1); }
const out = "pacote/ifc-merger-servidor";
rmSync("pacote", { recursive: true, force: true }); mkdirSync(out, { recursive: true });
execFileSync("npm", ["ci", "--omit=dev", "--no-audit", "--no-fund"], { cwd: "servidor", stdio: "inherit" });
for (const f of ["src", "node_modules", "package.json", "package-lock.json", "instalar.sh", "ifc-merger", "ifc-merger.service", "servidor.env.exemplo", "LEIA-ME.md"]) cpSync(`servidor/${f}`, `${out}/${f}`, { recursive: true });
cpSync("dist", `${out}/app`, { recursive: true });
const tour = process.env.TOUR_DIST || "../ifc-visita-3d/dist";
// As texturas fotográficas ficam fora: o Raspberry Pi as copia do site publicado (sudo ifc-merger texturas).
if (existsSync(`${tour}/index.html`)) cpSync(tour, `${out}/tour`, { recursive: true, filter: (f) => !/[\\/]texturas([\\/]|$)/.test(f.slice(tour.length)) });
else if (process.env.TOUR_DIST) { console.error(`Tour virtual não encontrado em ${tour}`); process.exit(1); }
else console.warn("Sem o Tour virtual: compile o ifc-visita-3d na pasta ao lado para incluí-lo.");
const git = (d) => { try { return execFileSync("git", ["-C", d, "rev-parse", "--short=8", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return "local"; } };
const versao = `${JSON.parse(readFileSync("servidor/package.json", "utf8")).version}+${git(".")}${existsSync(`${out}/tour`) ? `.${git(tour)}` : ""}`;
writeFileSync(`${out}/versao.txt`, `${versao}\n`); writeFileSync("pacote/versao.txt", `${versao}\n`);
const walk = (d) => { for (const n of readdirSync(d)) { const c = join(d, n); if (statSync(c).isDirectory()) walk(c); else if ([".js", ".mjs", ".css", ".wasm", ".html", ".svg", ".json", ".txt"].includes(extname(c)) && statSync(c).size > 2048) writeFileSync(`${c}.gz`, gzipSync(readFileSync(c), { level: 9 })); } };
walk(`${out}/app`); if (existsSync(`${out}/tour`)) walk(`${out}/tour`);
execFileSync("zip", ["-qr", "ifc-merger-servidor.zip", "ifc-merger-servidor"], { cwd: "pacote" });
writeFileSync("pacote/ifc-merger-servidor.zip.sha256", `${createHash("sha256").update(readFileSync("pacote/ifc-merger-servidor.zip")).digest("hex")}  ifc-merger-servidor.zip\n`);
console.log(versao, "pacote/ifc-merger-servidor.zip", (statSync("pacote/ifc-merger-servidor.zip").size / 1e6).toFixed(1), "MB");
