import "./components/beyond/index.css";
import "./app.css";
import "./i18n";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";

import App from "./App";
import { registerIcons } from "./components/beyond/icon/iconRegistry";

registerIcons(import.meta.glob("./icons/*.svg", { query: "?url", import: "default", eager: true }) as Record<string, string>);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
