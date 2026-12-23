import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const root = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  root,
  plugins: [react(), tailwindcss()],
  build: { outDir: "dist", emptyOutDir: true },
  // web:dev only; the real app is served by the API on one port (3400).
  server: { host: "127.0.0.1", port: 3401, strictPort: true, proxy: { "/api": "http://127.0.0.1:3400" } },
});
