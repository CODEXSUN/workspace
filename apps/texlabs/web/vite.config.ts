import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const root = fileURLToPath(new URL(".", import.meta.url));

// `pnpm build` writes web/dist, which the API serves on one port (5050).
// `pnpm web:dev` is optional hot reload on 5050+1 with /api proxied to the server.
export default defineConfig({
  root,
  plugins: [react(), tailwindcss()],
  build: { outDir: "dist", emptyOutDir: true },
  server: {
    host: "127.0.0.1",
    port: 5050 + 1,
    strictPort: true,
    proxy: { "/api": "http://127.0.0.1:5050" },
  },
});
