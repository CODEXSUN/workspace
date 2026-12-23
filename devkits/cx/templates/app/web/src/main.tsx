import { GlobalLoaderProvider, ThemeProvider, Toaster } from "@codexsun/ui/web";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app.tsx";
import { brand } from "./brand.ts";
import "./styles.css";

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      {/* ThemeProvider: light/dark, palette and density from Settings, saved on this device. */}
      <ThemeProvider>
        {/* One loader for the whole app: the logo with a small spinner (replaces the index.html one). */}
        <GlobalLoaderProvider brand={{ name: brand.name, logoSrc: brand.logoSrc, logoDarkSrc: brand.logoDarkSrc }}>
          <App />
          <Toaster />
        </GlobalLoaderProvider>
      </ThemeProvider>
    </StrictMode>,
  );
}
