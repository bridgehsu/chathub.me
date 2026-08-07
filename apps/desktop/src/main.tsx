import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@hx/ui/ui.css";
import "./app.css";
import { App } from "./app/App";
import { applyUiTheme, getUiTheme } from "./theme/themePreference";

// 首屏前应用主题，避免深色闪一下
applyUiTheme(getUiTheme());
void window.hx?.ui?.setTheme?.(getUiTheme());

function reportRendererFailure(type: "renderer_exception" | "renderer_rejection", value: unknown): void {
  const error = value instanceof Error ? value : undefined;
  // Do not send Error.message: application/user content may be embedded in it.
  void window.hx?.crash?.record({ type, error_name: error?.name || "RendererError", stack: error?.stack });
}

window.addEventListener("error", (event) => reportRendererFailure("renderer_exception", event.error));
window.addEventListener("unhandledrejection", (event) => reportRendererFailure("renderer_rejection", event.reason));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
