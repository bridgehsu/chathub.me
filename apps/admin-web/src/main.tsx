import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@hx/ui/ui.css";
import "./app.css";
import { App } from "./app/App";
import { applyAdminTheme, getAdminTheme } from "./theme/adminThemePreference";

applyAdminTheme(getAdminTheme());

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <App />
  </StrictMode>
);
