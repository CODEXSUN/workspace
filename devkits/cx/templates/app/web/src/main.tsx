import { ThemeProvider, Toaster } from "@codexsun/ui/web";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app.tsx";
import "./styles.css";

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      {/* ThemeProvider: light/dark, palette and density from Settings, saved on this device. */}
      <ThemeProvider>
        <App />
        <Toaster />
      </ThemeProvider>
    </StrictMode>,
  );
}
