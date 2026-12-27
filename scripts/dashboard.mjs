// A dashboard da Central de imagens (public/dashboard/) usa o mesmo cliente do Supabase que o aplicativo, num arquivo só, sem depender de CDN.
import { build } from "esbuild";
await build({ stdin: { contents: 'export { createClient } from "@supabase/supabase-js";', resolveDir: process.cwd(), loader: "js" }, bundle: true, format: "esm", minify: true, platform: "browser", target: "es2020", outfile: "public/dashboard/supabase.mjs", logLevel: "warning", legalComments: "none" });
console.log("dashboard ok");
