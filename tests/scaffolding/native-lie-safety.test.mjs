import assert from "node:assert/strict";
import { access, chmod, mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { register } from "tsx/esm/api";

register();
const { ownsLieListeners } = await import("../story/support/native-lie-listeners.ts");
const { NativeSyntheticLie } = await import("../story/support/native-synthetic-lie.ts");

async function listen() {
  const server = createServer();
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return { server, port: address.port };
}

test("synthetic LIE test requires both loopback listeners to belong to the expected process", async (context) => {
  if (process.platform !== "linux") {
    context.skip("Listener ownership uses Linux /proc.");
    return;
  }
  let first;
  try { first = await listen(); } catch (error) {
    if (error.code !== "EPERM" && error.code !== "EACCES") throw error;
    context.skip("The environment does not permit loopback listeners.");
    return;
  }
  let second;
  try {
    second = await listen();
    assert.equal(await ownsLieListeners(process.pid, [first.port, second.port]), true);
    assert.equal(await ownsLieListeners(process.pid, [first.port, 0]), false);
    assert.equal(await ownsLieListeners(2_147_483_647, [first.port]), false);
  } finally {
    await Promise.all([first, second].filter(Boolean).map(({ server }) => new Promise((resolve) => server.close(resolve))));
  }
});

test("synthetic LIE test rejects a non-fixture before starting or writing a profile", async () => {
  const temporary = await mkdtemp(path.join(tmpdir(), "ide-lie-safety-"));
  const previous = process.env.IDE_LIE_SYNTHETIC_EXECUTABLE;
  try {
    const executable = path.join(temporary, "test-synthetic-server");
    const agent = path.join(temporary, "agent");
    const workspace = path.join(temporary, "workspace");
    await mkdir(agent);
    await mkdir(workspace);
    await writeFile(executable, "#!/bin/sh\nprintf '%s\\n' '{\"engine\":\"production\",\"hardware_qualified\":true}'\n");
    await chmod(executable, 0o700);
    process.env.IDE_LIE_SYNTHETIC_EXECUTABLE = executable;
    const lie = new NativeSyntheticLie();
    await assert.rejects(lie.start(temporary, agent, workspace), /not the synthetic CPU fixture/);
    await assert.rejects(access(path.join(agent, "models.json")), { code: "ENOENT" });
    await assert.rejects(access(path.join(workspace, "lie-pi-fixture.txt")), { code: "ENOENT" });
    assert.equal(await lie.stop(), true);
  } finally {
    if (previous === undefined) delete process.env.IDE_LIE_SYNTHETIC_EXECUTABLE;
    else process.env.IDE_LIE_SYNTHETIC_EXECUTABLE = previous;
    await rm(temporary, { recursive: true, force: true });
  }
});
