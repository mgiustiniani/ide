export interface EditorSessionSnapshot {
  version: number;
  openFiles: string[];
  activeFilePath: string | null;
}

export interface EditorSessionPort {
  readSession(): Promise<EditorSessionSnapshot>;
  saveSession(snapshot: EditorSessionSnapshot): Promise<EditorSessionSnapshot>;
}
