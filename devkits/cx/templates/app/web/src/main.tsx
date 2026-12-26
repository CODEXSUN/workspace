import { GlobalLoaderProvider, ThemeProvider, Toaster, UnsavedChangesGuard } from "@codexsun/ui/web";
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
          {/* Every form asks before unsaved input is lost: menu, links, Back, closing the tab. */}
          <UnsavedChangesGuard>
            <App />
          </UnsavedChangesGuard>
          <Toaster />
        </GlobalLoaderProvider>
      </ThemeProvider>
    </StrictMode>,
  );
}
