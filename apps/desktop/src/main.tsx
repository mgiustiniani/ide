// ---------------------------------------------------------------------------
// apps/desktop/src/main.tsx
// Entry point for the IDE desktop app. Renders the App component inside
// React.StrictMode with ReactDOM.createRoot.
// ---------------------------------------------------------------------------

import React from "react";
import ReactDOM from "react-dom/client";
import { createTauriXcom2ProjectFoundryRendererComposition } from "@ide/tauri-adapters";

import "@ide/ui/styles/globals.css";
import { initializeAppearance } from "@ide/ui/appearance";
import { App } from "./App";
import { DetachedPiAgentApp } from "./DetachedPiAgentApp";
import { registerDesktopEditorLanguages } from "./composition/editorLanguages";

document.documentElement.dataset.ideBootstrap = "entry-loaded";
initializeAppearance();
const rootElement = document.getElementById("root");

if (!rootElement) {
  throw new Error(
    "Root element (#root) not found. Ensure your HTML contains " + '<div id="root"></div>.',
  );
}

const isDetachedPiAgent = new URLSearchParams(window.location.search).get("view") === "pi-agent";
if (!isDetachedPiAgent && !registerDesktopEditorLanguages()) {
  console.warn("The bundled UnrealScript editor language could not be registered.");
}
const application = isDetachedPiAgent ? (
  <DetachedPiAgentApp />
) : (
  <App projectFoundry={createTauriXcom2ProjectFoundryRendererComposition()} />
);

document.documentElement.dataset.ideBootstrap = "render-requested";
ReactDOM.createRoot(rootElement).render(<React.StrictMode>{application}</React.StrictMode>);
