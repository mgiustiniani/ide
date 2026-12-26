#!/usr/bin/env node
/**
 * Sync or verify pinned RefactorKit JSON Schema contracts from RefactorKit's
 * official export script (`scripts/export-api-schemas.py`).
 *
 * Usage:
 *   node scripts/sync-refactorkit-schemas.mjs --from <refactorkit-root>
 *   node scripts/sync-refactorkit-schemas.mjs --from <refactorkit-root> --check
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, mkdirSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const args = process.argv.slice(2);
const checkOnly = args.includes("--check");
const fromIndex = args.indexOf("--from");
if (fromIndex === -1 || !args[fromIndex + 1]) {
  console.error("Usage: node scripts/sync-refactorkit-schemas.mjs --from <refactorkit-root> [--check]");
  process.exit(1);
}

const refactorkitRoot = resolve(args[fromIndex + 1]);
const exporter = join(refactorkitRoot, "scripts", "export-api-schemas.py");
if (!existsSync(exporter)) {
  console.error(`RefactorKit schema exporter not found: ${exporter}`);
  process.exit(1);
}

const targetDir = resolve("apps/desktop/src-tauri/src/commands/refactorkit_daemon/schemas");
const staging = mkdtempSync(join(tmpdir(), "ide-refactorkit-schemas-"));
try {
  execFileSync("python3", [exporter, "--out", staging], { stdio: "inherit" });
  const exported = readdirSync(staging).sort();

  if (checkOnly) {
    const existing = existsSync(targetDir) ? readdirSync(targetDir).sort() : [];
    const diffs = [];
    for (const file of new Set([...exported, ...existing])) {
      const src = join(staging, file);
      const dst = join(targetDir, file);
      if (!existsSync(src)) {
        diffs.push(`extra in IDE: ${file}`);
      } else if (!existsSync(dst)) {
        diffs.push(`missing in IDE: ${file}`);
      } else if (readFileSync(src, "utf8") !== readFileSync(dst, "utf8")) {
        diffs.push(`content differs: ${file}`);
      }
    }
    if (diffs.length > 0) {
      console.error("RefactorKit schema drift detected:");
      for (const line of diffs) console.error(`  - ${line}`);
      process.exit(1);
    }
    console.log(`RefactorKit schemas match (${exported.length} files).`);
  } else {
    mkdirSync(targetDir, { recursive: true });
    for (const file of exported) {
      writeFileSync(join(targetDir, file), readFileSync(join(staging, file)));
    }
    console.log(`Synced ${exported.length} files into ${targetDir}`);
  }
} finally {
  rmSync(staging, { recursive: true, force: true });
}
