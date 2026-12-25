import assert from "node:assert/strict";
import test from "node:test";

import { compareVersions, glibcRequirements } from "../../scripts/check-linux-package-glibc.mjs";

test("counts numeric glibc imports and excludes symbol definitions", () => {
  const report = `
Version symbols section '.gnu.version' contains 4 entries:
  0000:   0 (*local*)       2 (GLIBC_2.9)     3 (GLIBC_2.2.5)   4 (GLIBC_2.39)
Version definition section '.gnu.version_d' contains 1 entry:
  000000: Rev: 1  Flags: none  Index: 1  Cnt: 1  Name: GLIBC_2.44
Version needs section '.gnu.version_r' contains 1 entry:
  000000: Version: 1  File: libc.so.6  Cnt: 3
  0x0020:   Name: GLIBC_2.39  Flags: none  Version: 4
  0x0030:   Name: GLIBC_2.2.5  Flags: none  Version: 3
  0x0040:   Name: GLIBC_2.9  Flags: none  Version: 2
`;
  assert.deepEqual(glibcRequirements(report).sort(compareVersions), ["2.2.5", "2.9", "2.39"]);
  assert.deepEqual(glibcRequirements("No version information found in this file.\n"), []);
  assert.equal(compareVersions("2.39", "2.39.0"), 0);
});
