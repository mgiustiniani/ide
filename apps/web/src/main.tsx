// ---------------------------------------------------------------------------
// apps/web/src/main.tsx
// Entry point for the IDE webapp. Renders the App component inside
// React.StrictMode with ReactDOM.createRoot.
// ---------------------------------------------------------------------------

import React from "react";
import ReactDOM from "react-dom/client";

import "@ide/ui/styles/globals.css";
import { initializeAppearance } from "@ide/ui/appearance";
import { App } from "./App";

initializeAppearance();

const rootElement = document.getElementById("root");

if (!rootElement) {
  throw new Error(
    "Root element (#root) not found. Ensure your HTML contains " + '<div id="root"></div>.',
  );
}

ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
