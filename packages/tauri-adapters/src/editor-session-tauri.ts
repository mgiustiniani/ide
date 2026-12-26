import type { EditorSessionPort, EditorSessionSnapshot } from "@ide/web-core/ports";
import { invokeTauri } from "./errors";

function normalizeSnapshot(value: unknown): EditorSessionSnapshot {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Editor session returned an invalid payload.");
  }
  const record = value as Record<string, unknown>;
  if (
    typeof record.version !== "number" ||
    !Array.isArray(record.openFiles) ||
    !record.openFiles.every((entry) => typeof entry === "string") ||
    !(record.activeFilePath === null || typeof record.activeFilePath === "string")
  ) {
    throw new Error("Editor session returned an invalid snapshot shape.");
  }
  return {
    version: record.version,
    openFiles: record.openFiles,
    activeFilePath: record.activeFilePath,
  };
}

export class TauriEditorSessionAdapter implements EditorSessionPort {
  async readSession(): Promise<EditorSessionSnapshot> {
    const raw = await invokeTauri<unknown>("read_editor_session");
    return normalizeSnapshot(raw);
  }

  async saveSession(snapshot: EditorSessionSnapshot): Promise<EditorSessionSnapshot> {
    const raw = await invokeTauri<unknown>("save_editor_session", { snapshot });
    return normalizeSnapshot(raw);
  }
}
