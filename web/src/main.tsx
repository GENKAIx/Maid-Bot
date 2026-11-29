import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { registerSw } from "./push";
import { initTheme } from "./theme";
import { initWinFrame } from "./winframe";
import "@fontsource-variable/onest";
import "./styles.css";

initTheme();
initWinFrame();
void registerSw();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
