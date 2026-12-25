import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { validateDocumentation } from "../../scripts/validate-documentation.mjs";

function check(text) {
  const root = mkdtempSync(join(tmpdir(), "ide-human-docs-"));
  try {
    writeFileSync(join(root, "README.md"), text);
    return validateDocumentation(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("accepts published web references", () =>
  assert.deepEqual(check("[C4](https://c4model.com/)"), []));
test("rejects developer-filesystem document links", () =>
  assert.match(check("[notes](/home/developer/notes.md)").join(), /non-repository/));
test("rejects missing same-repository files", () =>
  assert.match(check("[notes](missing.md)").join(), /missing/));
test("rejects documentation checksum values", () =>
  assert.match(check("checksum: " + "a".repeat(64)).join(), /redundant/));
test("rejects links to individual commits", () =>
  assert.match(check("[revision](https://example.org/commit/abc1234)").join(), /commit link/));
test("validates internal heading links", () =>
  assert.deepEqual(check("# Title\n[section](#title)"), []));
test("rejects missing heading links", () =>
  assert.match(check("# Title\n[section](#other)").join(), /missing heading/));

test("requires a C4 runtime diagram in its indexed ARC42 chapter", () => {
  const root = mkdtempSync(join(tmpdir(), "ide-c4-docs-"));
  try {
    mkdirSync(join(root, "docs/adr"), { recursive: true });
    const diagrams = join(root, "docs/c4");
    mkdirSync(diagrams, { recursive: true });
    writeFileSync(join(diagrams, "runtime.md"), "# Runtime\n");
    writeFileSync(join(diagrams, "README.md"), "| [Runtime](./runtime.md) | Chapter 6 |\n");
    const doc = join(root, "ARC42.md");
    const link = "[Runtime](./docs/c4/runtime.md#runtime)";
    writeFileSync(doc, `## Section 5: Building Blocks\n\n${link}\n\n## Section 6: Runtime\n`);
    assert.match(validateDocumentation(root).join(), /runtime\.md.*chapter 6/);

    writeFileSync(doc, `## Section 5: Building Blocks\n\n## Section 6: Runtime\n\n${link}\n`);
    assert.deepEqual(validateDocumentation(root), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("validates modular AsciiDoc ADR and C4 indexes", () => {
  const root = mkdtempSync(join(tmpdir(), "ide-modular-arc42-"));
  try {
    const src = join(root, "docs/arc42/src");
    const adr = join(root, "docs/adr");
    const c4 = join(root, "docs/c4");
    mkdirSync(src, { recursive: true });
    mkdirSync(adr, { recursive: true });
    mkdirSync(c4, { recursive: true });
    writeFileSync(join(adr, "0001-example.md"), "# ADR 0001 — Example\n\n**Status:** Accepted.\n");
    writeFileSync(join(c4, "runtime.md"), "# Runtime\n");
    writeFileSync(join(c4, "README.md"), "| [Runtime](runtime.md) | Chapter 6 |\n");
    writeFileSync(
      join(src, "09_architecture_decisions.adoc"),
      "|link:../../adr/0001-example.md[0001]\n|Example\n|Accepted\n",
    );
    writeFileSync(
      join(src, "06_runtime_view.adoc"),
      "See link:../../c4/runtime.md[Runtime]\n",
    );
    assert.deepEqual(validateDocumentation(root), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
