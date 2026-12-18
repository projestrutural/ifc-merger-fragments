// Copies the web-ifc wasm and the Fragments worker next to the site, so the app works from any sub-path (GitHub Pages).
import { copyFileSync, mkdirSync } from "node:fs";
mkdirSync("public/wasm", { recursive: true });
for (const f of ["web-ifc.wasm", "web-ifc-mt.wasm"]) copyFileSync(`node_modules/web-ifc/${f}`, `public/wasm/${f}`);
copyFileSync("node_modules/@thatopen/fragments/dist/Worker/worker.mjs", "public/fragments-worker.mjs");
console.log("assets ok");
