import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, rmdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { linuxTarget, stageSidecar, workerBuildEnvironment, workerExecutable } from "../../scripts/build-mongodb-appimage.mjs";

const target = "x86_64-unknown-linux-gnu";

function fixture(run) {
  const root = mkdtempSync(path.join(os.tmpdir(), "ide-mongo-sidecar-"));
  try {
    const source = path.join(root, "worker");
    const output = path.join(root, "target");
    mkdirSync(output);
    writeFileSync(source, "worker one", { mode: 0o755 });
    run({ root, source, output });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("the opt-in bundle enables the service and names the matching sidecar", () => {
  const config = JSON.parse(readFileSync(new URL("../../apps/desktop/src-tauri/tauri.mongodb.linux.conf.json", import.meta.url)));
  assert.deepEqual(config.build.features, ["mongodb-metadata"]);
  assert.deepEqual(config.bundle.externalBin, ["target/mongodb-sidecar/ide-mongodb-metadata-worker"]);
  assert.equal(linuxTarget(target), target);
  assert.throws(() => linuxTarget("aarch64-unknown-linux-gnu"));
  assert.throws(() => linuxTarget("../../outside"));
});

test("worker build does not inherit the sidecar configuration it must create", () => {
  const environment = { TAURI_CONFIG: '{"bundle":{"externalBin":["worker"]}}', CARGO_NET_OFFLINE: "true" };
  assert.deepEqual(workerBuildEnvironment(environment), { CARGO_NET_OFFLINE: "true" });
  assert.ok(environment.TAURI_CONFIG);
});

test("uses only the worker reported by Cargo for the selected target", () => {
  const artifact = (executable) => JSON.stringify({ reason: "compiler-artifact", target: { name: "ide-mongodb-metadata-worker", kind: ["bin"] }, executable });
  assert.equal(workerExecutable(artifact("/build/debug/ide-mongodb-metadata-worker"), "/build", target, "debug"), "/build/debug/ide-mongodb-metadata-worker");
  assert.equal(workerExecutable(artifact(`/build/${target}/debug/ide-mongodb-metadata-worker`), "/build", target, "debug"), `/build/${target}/debug/ide-mongodb-metadata-worker`);
  assert.throws(() => workerExecutable(artifact("/build/aarch64-unknown-linux-gnu/debug/ide-mongodb-metadata-worker"), "/build", target, "debug"));
  assert.throws(() => workerExecutable("", "/build", target, "debug"));
});

test("stages and replaces the executable with the target suffix", () => fixture(({ source, output }) => {
  rmdirSync(output);
  const staged = stageSidecar(source, output, target);
  assert.equal(path.basename(staged), `ide-mongodb-metadata-worker-${target}`);
  assert.equal(readFileSync(staged, "utf8"), "worker one");
  assert.notEqual(statSync(staged).mode & 0o111, 0);
  writeFileSync(source, "worker two");
  assert.equal(stageSidecar(source, output, target), staged);
  assert.equal(readFileSync(staged, "utf8"), "worker two");
}));

test("refuses symlinks and non-executables without changing external files", () => fixture(({ root, source, output }) => {
  const outside = path.join(root, "outside");
  writeFileSync(outside, "preserve");
  const alias = path.join(root, "alias");
  symlinkSync(source, alias);
  assert.throws(() => stageSidecar(alias, output, target));
  chmodSync(source, 0o644);
  assert.throws(() => stageSidecar(source, output, target));
  chmodSync(source, 0o755);
  const stage = path.join(output, "mongodb-sidecar");
  mkdirSync(stage);
  symlinkSync(outside, path.join(stage, `ide-mongodb-metadata-worker-${target}`));
  assert.throws(() => stageSidecar(source, output, target));
  assert.equal(readFileSync(outside, "utf8"), "preserve");
}));

test("refuses a staging directory redirected outside the target", () => fixture(({ root, source, output }) => {
  const outside = path.join(root, "outside-directory");
  mkdirSync(outside);
  const marker = path.join(outside, "marker");
  writeFileSync(marker, "preserve");
  symlinkSync(outside, path.join(output, "mongodb-sidecar"));
  assert.throws(() => stageSidecar(source, output, target));
  assert.equal(readFileSync(marker, "utf8"), "preserve");
}));
