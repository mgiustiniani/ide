import { describe, expect, it, vi } from "vitest";
import type { LanguageRefactoringPreviewResult } from "@ide/contracts";
import {
  applyDraftRefactoringPreviewToOpenBuffers,
  applyUtf16TextEdits,
} from "./applyDraftPreviewEdits";

function makeOverlayPreview(
  overrides: Partial<LanguageRefactoringPreviewResult> = {},
): LanguageRefactoringPreviewResult {
  return {
    planId: "overlay-plan-1",
    operation: "inlineSymbol",
    status: "PREVIEW",
    summary: "Inline TAX_RATE across 2 file(s) (unsaved editor draft overlay)",
    riskLevel: "LOW",
    evidence: "NATIVE_AST",
    affectedFiles: ["src/pricing.py", "src/checkout.py"],
    renderedDiff: "-TAX_RATE = 0.22\n",
    diffTruncated: false,
    warnings: [],
    isOverlayPreview: true,
    applyAuthority: "editor-draft",
    draftBufferApplySupported: true,
    draftFileEdits: [
      {
        file: "src/pricing.py",
        textEdits: [
          {
            startLine: 0,
            startCharacter: 0,
            endLine: 1,
            endCharacter: 0,
            newText: "",
          },
        ],
      },
      {
        file: "src/checkout.py",
        textEdits: [
          {
            startLine: 1,
            startCharacter: 11,
            endLine: 1,
            endCharacter: 19,
            newText: "(0.22)",
          },
        ],
      },
    ],
    ...overrides,
  };
}

describe("applyUtf16TextEdits", () => {
  it("applies non-overlapping edits and preserves CRLF line endings", () => {
    const crlfSource = "def calc(a, b):\r\n    return a + b\r\n";
    const updated = applyUtf16TextEdits(crlfSource, [
      {
        startLine: 0,
        startCharacter: 9,
        endLine: 0,
        endCharacter: 13,
        newText: "b, a, bonus=0",
      },
      {
        startLine: 1,
        startCharacter: 4,
        endLine: 1,
        endCharacter: 16,
        newText: "return a + b + bonus\n    # done",
      },
    ]);
    expect(updated).toBe("def calc(b, a, bonus=0):\r\n    return a + b + bonus\r\n    # done\r\n");
  });

  it("returns null for overlapping or out-of-range UTF-16 coordinates", () => {
    expect(
      applyUtf16TextEdits("x = 1\n", [
        { startLine: 5, startCharacter: 0, endLine: 5, endCharacter: 1, newText: "y" },
      ]),
    ).toBeNull();

    expect(
      applyUtf16TextEdits("abcdef\n", [
        { startLine: 0, startCharacter: 1, endLine: 0, endCharacter: 4, newText: "X" },
        { startLine: 0, startCharacter: 3, endLine: 0, endCharacter: 5, newText: "Y" },
      ]),
    ).toBeNull();
  });
});

describe("applyDraftRefactoringPreviewToOpenBuffers", () => {
  it("commits multi-file draft edits atomically to open editor tabs without disk writes", () => {
    const commit = vi.fn().mockReturnValue(true);
    const changed = applyDraftRefactoringPreviewToOpenBuffers(
      makeOverlayPreview(),
      {
        tabs: [{ filePath: "src/pricing.py" }, { filePath: "src/checkout.py" }],
        contents: {
          "src/pricing.py": "TAX_RATE = 0.22\nBASE = 100\n",
          "src/checkout.py": "from pricing import BASE\nsubtotal = TAX_RATE * BASE\n",
        },
      },
      commit,
    );

    expect(changed).toEqual(["src/pricing.py", "src/checkout.py"]);
    expect(commit).toHaveBeenCalledWith([
      {
        filePath: "src/pricing.py",
        before: "TAX_RATE = 0.22\nBASE = 100\n",
        after: "BASE = 100\n",
      },
      {
        filePath: "src/checkout.py",
        before: "from pricing import BASE\nsubtotal = TAX_RATE * BASE\n",
        after: "from pricing import BASE\nsubtotal = (0.22) * BASE\n",
      },
    ]);
  });

  it("refuses when an affected file is closed on disk", () => {
    const commit = vi.fn();
    expect(() =>
      applyDraftRefactoringPreviewToOpenBuffers(
        makeOverlayPreview(),
        {
          tabs: [{ filePath: "src/pricing.py" }],
          contents: {
            "src/pricing.py": "TAX_RATE = 0.22\nBASE = 100\n",
          },
        },
        commit,
      ),
    ).toThrow(/src\/checkout\.py' is not currently open/);
    expect(commit).not.toHaveBeenCalled();
  });

  it("refuses non-overlay previews or structural move/delete plans", () => {
    const commit = vi.fn();
    expect(() =>
      applyDraftRefactoringPreviewToOpenBuffers(
        makeOverlayPreview({ isOverlayPreview: false }),
        { tabs: [], contents: {} },
        commit,
      ),
    ).toThrow(/requires saved files on disk/);

    expect(() =>
      applyDraftRefactoringPreviewToOpenBuffers(
        makeOverlayPreview({ draftBufferApplySupported: false }),
        { tabs: [], contents: {} },
        commit,
      ),
    ).toThrow(/requires saved files on disk/);
    expect(commit).not.toHaveBeenCalled();
  });
});
