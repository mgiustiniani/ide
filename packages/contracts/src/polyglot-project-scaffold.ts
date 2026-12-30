// ---------------------------------------------------------------------------
// @ide/contracts – Polyglot Workspace Project Scaffolding Contracts
// ---------------------------------------------------------------------------

import type { PolyglotToolchainId } from "./polyglot-execution";

export type PolyglotScaffoldLanguage =
  | "rust"
  | "python"
  | "go"
  | "dotnet"
  | "cmake"
  | "nodejs";

export type PolyglotScaffoldTemplate =
  | "rust-binary"
  | "rust-library"
  | "python-app"
  | "python-package"
  | "go-app"
  | "go-library"
  | "dotnet-console"
  | "dotnet-classlib"
  | "cmake-cpp"
  | "cmake-c"
  | "node-ts-app"
  | "node-js-app";

export interface PolyglotProjectScaffoldRequest {
  readonly workspaceId: string;
  readonly generation: number;
  readonly language: PolyglotScaffoldLanguage;
  readonly template: PolyglotScaffoldTemplate;
  /** Safe single-folder name inside the workspace root (e.g. "my-service"). */
  readonly projectName: string;
  /** Optional Go module path (e.g. "example.com/my-service"), Rust edition ("2021" | "2024"), .NET TFM ("net8.0" | "net9.0" | "net10.0"), or C/C++ standard ("17" | "20" | "23" | "11" | "99"). */
  readonly languageStandardOrModule?: string;
}

export interface PolyglotProjectScaffoldResult {
  readonly workspaceId: string;
  readonly generation: number;
  readonly projectPath: string;
  readonly entryFile: string;
  readonly toolchain: PolyglotToolchainId;
  readonly createdFiles: readonly string[];
}

const PROJECT_NAME_RE = /^[A-Za-z][A-Za-z0-9_-]{0,62}$/;

export function isValidPolyglotProjectName(name: string): boolean {
  return PROJECT_NAME_RE.test(name.trim());
}
