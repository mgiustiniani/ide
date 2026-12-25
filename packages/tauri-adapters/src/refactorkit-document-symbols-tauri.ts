import { invoke } from "@tauri-apps/api/core";
import type {
  RefactorKitDocumentSymbolsRequest, RefactorKitDocumentSymbolsResult,
} from "@ide/contracts";

const REFUSALS = new Set([
  "REFACTORKIT_SEMANTIC_SNAPSHOT_STALE",
  "REFACTORKIT_SEMANTIC_SESSION_ENDED",
  "REFACTORKIT_SEMANTIC_SESSION_INACTIVE",
  "REFACTORKIT_DOCUMENT_SYMBOLS_UNAVAILABLE",
  "REFACTORKIT_DOCUMENT_SYMBOLS_TOO_LARGE",
]);

export async function readRefactorKitDocumentSymbols(
  request: RefactorKitDocumentSymbolsRequest,
): Promise<RefactorKitDocumentSymbolsResult> {
  try {
    const result = await invoke<RefactorKitDocumentSymbolsResult>(
      "read_refactorkit_typescript_document_symbols", { request },
    );
    if (result?.requestId !== request.requestId || typeof result.truncated !== "boolean" ||
      !Array.isArray(result.symbols) || result.symbols.length > 200) {
      throw new Error("Uncorrelated document symbols response.");
    }
    return result;
  } catch (error) {
    if (error && typeof error === "object" && "stage" in error && error.stage === "document-symbols" &&
      "code" in error && typeof error.code === "string" && REFUSALS.has(error.code)) {
      throw new Error(error.code);
    }
    throw new Error("REFACTORKIT_DOCUMENT_SYMBOLS_FAILED");
  }
}
