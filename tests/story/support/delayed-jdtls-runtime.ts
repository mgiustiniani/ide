import assert from "node:assert/strict";
import { mkdir, realpath, symlink, writeFile } from "node:fs/promises";
import path from "node:path";

export async function delayedJdtlsRuntime(runtime: string, root: string, evidence: string, trace: string) {
  assert.ok(path.isAbsolute(runtime), "Select a real JDT LS runtime JDK.");
  const java = await realpath(path.join(runtime, "bin/java"));
  const javac = await realpath(path.join(runtime, "bin/javac"));
  const home = path.join(root, "delayed-jdtls-jdk");
  await mkdir(path.join(home, "bin"), { recursive: true });
  const quote = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;
  const proxy = path.resolve("tests/story/support/delayed-jdtls-transport.py");
  const stderr = path.join(evidence, `${trace}-proxy.stderr`);
  await writeFile(
    path.join(home, "bin/java"),
    `#!/bin/sh\ncase "$1" in\n  -Declipse.application=org.eclipse.jdt.ls.core.id1) exec /usr/bin/env -u PYTHONHOME -u PYTHONPATH /usr/bin/python3 ${quote(proxy)} ${quote(java)} ${quote(evidence)} "$@" 2>>${quote(stderr)};;\n  *) exec ${quote(java)} "$@";;\nesac\n`,
    { flag: "wx", mode: 0o700 },
  );
  await symlink(javac, path.join(home, "bin/javac"));
  return home;
}
