import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
// base "./" lets the same build run at https://<user>.github.io/<repo>/
// __BUILD__: build time (São Paulo), shown in the Log so a test can tell which version the site served.
const built = new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
export default defineConfig({ base: "./", define: { __BUILD__: JSON.stringify(built) }, plugins: [react()], worker: { format: "es" }, build: { target: "es2022", chunkSizeWarningLimit: 4000, rollupOptions: { input: ["index.html", "conta.html"] } } });
