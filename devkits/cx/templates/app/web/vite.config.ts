import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { themeInitScript } from "@codexsun/ui/theme-init";
import { startPagePlugin } from "@codexsun/ui/start-page";
import { defineConfig, loadEnv, type Plugin } from "vite";

const root = fileURLToPath(new URL(".", import.meta.url));

/** Applies the saved theme (light/dark, palette, density) in <head> before first paint: no white flash on reload. */
const themeBeforePaint = (): Plugin => ({
  name: "cx-theme-before-paint",
  transformIndexHtml: () => [{ tag: "script", children: themeInitScript, injectTo: "head-prepend" }],
});
const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };

// `pnpm build` writes dist/web (pages) and dist/api (server); the server serves both on one port ({{PORT}}).
// `pnpm web:dev` is optional hot reload on {{PORT}}+1 with /api proxied to the server.
export default defineConfig(({ mode }) => {
  const port = Number(loadEnv(mode, fileURLToPath(new URL("..", import.meta.url)), "").PORT || {{PORT}});
  return {
    root,
    plugins: [react(), tailwindcss(), themeBeforePaint(), startPagePlugin()],
    // Logos and favicon live in web/src/public/logo/ and are served at /logo/...
    publicDir: "src/public",
    // App version (from package.json) for the status bar.
    define: { __APP_VERSION__: JSON.stringify(pkg.version) },
    // Read the app root .env; only APP_NAME is exposed to the browser (never DB settings).
    envDir: "..",
    envPrefix: ["APP_NAME"],
    build: { outDir: "../dist/web", emptyOutDir: true },
    server: {
      host: "127.0.0.1",
      port: port + 1,
      strictPort: true,
      proxy: { "/api": `http://127.0.0.1:${port}` },
    },
  };
});
