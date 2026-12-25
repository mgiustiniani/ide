import { supportsRefactorKitDocumentSymbols, type RefactorKitCapabilities } from "@ide/contracts";
import { readRefactorKitDocumentSymbols } from "@ide/tauri-adapters";
import { WebStructurePanel } from "../features/document-structure/WebStructurePanel";
import type { StructureView } from "../features/document-structure/structureActivity";
import type { WebStructureDocument } from "../features/document-structure/webStructureDocument";
import type { SavedSourceLoader } from "../features/editor/savedSource";
import type { RefactorKitSymbolNavigationController } from "../features/refactorkit-symbol-navigation/useRefactorKitSymbolNavigationController";

type SessionControls = Pick<RefactorKitSymbolNavigationController,
  "language" | "acceptedSession" | "isBusy" | "canStartSession" | "startSession" | "retireDiagnosticsSession" |
  "error" | "refusal">;

export function webStructureView(
  document: WebStructureDocument,
  capabilities: RefactorKitCapabilities | null,
  controls: SessionControls,
  getDocument: () => WebStructureDocument | null,
  loadSaved: SavedSourceLoader,
  configure: () => void,
): StructureView {
  const { languageId, path } = document;
  const selected = controls.language === languageId;
  return {
    languageId,
    render: (scope) => (
      <WebStructurePanel
        scope={scope}
        document={document}
        supported={supportsRefactorKitDocumentSymbols(capabilities, languageId, path)}
        session={selected && controls.acceptedSession?.languageId === languageId ? controls.acceptedSession : null}
        sessionBusy={selected && controls.isBusy}
        canStartSession={selected && controls.canStartSession}
        sessionMessage={selected ? controls.error ?? controls.refusal : null}
        startSession={controls.startSession}
        retireSession={controls.retireDiagnosticsSession}
        configure={configure}
        getDocument={getDocument}
        loadSaved={loadSaved}
        read={readRefactorKitDocumentSymbols}
      />
    ),
  };
}
