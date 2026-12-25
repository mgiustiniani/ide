import { spawnSync } from "node:child_process";
import { constants, copyFileSync, lstatSync, mkdirSync, renameSync, rmSync, chmodSync } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const nativeRoot = path.join(root, "apps/desktop/src-tauri");
const workerName = "ide-mongodb-metadata-worker";

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: root, encoding: "utf8", ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} failed with status ${result.status}`);
  return result.stdout;
}

export function linuxTarget(value) {
  if (value !== "x86_64-unknown-linux-gnu") {
    throw new Error("The MongoDB AppImage candidate currently supports Linux x86-64 GNU only.");
  }
  return value;
}

export function workerBuildEnvironment(environment) {
  const workerEnvironment = { ...environment };
  delete workerEnvironment.TAURI_CONFIG;
  return workerEnvironment;
}

/** Use the executable Cargo reports for this build, not a possibly stale file. */
export function workerExecutable(report, targetDirectory, target, profile) {
  const allowed = new Set([
    path.join(targetDirectory, profile, workerName),
    path.join(targetDirectory, target, profile, workerName),
  ].map((candidate) => path.resolve(candidate)));
  let executable;
  for (const line of report.split("\n")) {
    if (!line) continue;
    const message = JSON.parse(line);
    if (message.reason === "compiler-message" && message.message?.rendered) {
      process.stderr.write(message.message.rendered);
    }
    if (message.reason === "compiler-artifact" && message.target?.name === workerName &&
        message.target?.kind?.includes("bin") && typeof message.executable === "string") {
      executable = path.resolve(message.executable);
    }
  }
  if (!executable || !allowed.has(executable)) {
    throw new Error("Cargo did not report the expected worker for the selected target.");
  }
  return executable;
}

function requireDirectory(directory) {
  const stat = lstatSync(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw new Error(`Not a regular staging directory: ${directory}`);
  }
}

/** Atomically replace only the generated sidecar after checking source and destination types. */
export function stageSidecar(source, targetDirectory, target) {
  linuxTarget(target);
  const sourceStat = lstatSync(source);
  if (!sourceStat.isFile() || sourceStat.isSymbolicLink() || !(sourceStat.mode & 0o111)) {
    throw new Error("The MongoDB worker must be a regular executable file.");
  }
  try { mkdirSync(targetDirectory); } catch (error) { if (error.code !== "EEXIST") throw error; }
  requireDirectory(targetDirectory);
  const stage = path.join(targetDirectory, "mongodb-sidecar");
  try { mkdirSync(stage); } catch (error) { if (error.code !== "EEXIST") throw error; }
  requireDirectory(stage);
  const destination = path.join(stage, `${workerName}-${target}`);
  try {
    const existing = lstatSync(destination);
    if (!existing.isFile() || existing.isSymbolicLink()) throw new Error("Invalid existing sidecar.");
  } catch (error) { if (error.code !== "ENOENT") throw error; }
  const temporary = path.join(stage, `.${workerName}-${randomUUID()}`);
  let created = false;
  try {
    copyFileSync(source, temporary, constants.COPYFILE_EXCL);
    created = true;
    chmodSync(temporary, sourceStat.mode & 0o777);
    renameSync(temporary, destination);
    created = false;
  } finally {
    if (created) rmSync(temporary, { force: true });
  }
  return destination;
}

function build() {
  if (process.env.TAURI_ENV_PLATFORM && process.env.TAURI_ENV_PLATFORM !== "linux") {
    throw new Error("The MongoDB AppImage candidate requires Linux.");
  }
  const rustcInfo = run("rustc", ["-vV"]);
  const host = /^host: (.+)$/m.exec(rustcInfo)?.[1];
  const target = linuxTarget(process.env.TAURI_ENV_TARGET_TRIPLE || host);
  const debug = process.env.TAURI_ENV_DEBUG === "true";
  run("pnpm", ["--filter", "@ide/desktop", "build"], { stdio: "inherit" });
  const manifest = path.join(nativeRoot, "Cargo.toml");
  // The worker shares this package's build script. Inheriting Tauri's merged externalBin
  // configuration would require the sidecar before the worker itself can be built.
  const workerEnvironment = workerBuildEnvironment(process.env);
  const metadata = JSON.parse(run("cargo", ["metadata", "--locked", "--no-deps", "--format-version", "1", "--manifest-path", manifest], { env: workerEnvironment }));
  const args = ["build", "--locked", "--manifest-path", manifest, "--features", "mongodb-metadata", "--bin", workerName, "--message-format=json-render-diagnostics"];
  if (!debug) args.push("--release");
  if (target !== host) args.push("--target", target);
  const report = run("cargo", args, { stdio: ["ignore", "pipe", "inherit"], maxBuffer: 32 * 1024 * 1024, env: workerEnvironment });
  const source = workerExecutable(report, metadata.target_directory, target, debug ? "debug" : "release");
  const destination = stageSidecar(source, path.join(nativeRoot, "target"), target);
  process.stdout.write(`Prepared MongoDB sidecar ${destination}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) build();
