import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { UnifiedDiffView } from "./UnifiedDiffView";

describe("UnifiedDiffView", () => {
  it("preserves the full patch and colors only changed lines inside each hunk", () => {
    const text = [
      "--- a/Main.java", "+++ b/Main.java", "@@ -1,2 +1,2 @@",
      " class Main {", "--- old content", "\\ No newline at end of file",
      "+++ new content", "\\ No newline at end of file",
      "--- a/Other.java", "+++ b/Other.java", "@@ -1 +1 @@", "-old", "+new", "",
    ].join("\r\n");
    render(<UnifiedDiffView text={text} />);
    const preview = screen.getByLabelText("Unified diff");
    expect(preview.textContent).toBe(text);
    expect(preview.tabIndex).toBe(0);
    expect([...preview.querySelectorAll("[data-diff-line]")].map((line) => [
      line.getAttribute("data-diff-line"), line.textContent?.trimEnd(),
    ])).toEqual([
      ["hunk", "@@ -1,2 +1,2 @@"], ["removed", "--- old content"], ["added", "+++ new content"],
      ["hunk", "@@ -1 +1 @@"], ["removed", "-old"], ["added", "+new"],
    ]);
  });

  it("styles a Git hunk body without adding a synthetic header or interpreting HTML", () => {
    const text = "-old\n+<button>new</button>\n context\n";
    render(<UnifiedDiffView label="Git hunk" text={text} hunk={{ oldLines: 2, newLines: 2 }} />);
    const preview = screen.getByLabelText("Git hunk");
    expect(preview.textContent).toBe(text);
    expect(preview.querySelector("[data-diff-line=added]")?.textContent).toBe("+<button>new</button>");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("keeps oversized output and plain source byte-for-byte without creating styled rows", () => {
    const large = "@@ -0,0 +1,4001 @@\n" + "+line\n".repeat(4_001);
    const { rerender } = render(<UnifiedDiffView text={large} />);
    const preview = screen.getByLabelText("Unified diff");
    expect(preview.textContent).toBe(large);
    expect(preview.childElementCount).toBe(0);
    const plain = "@@ -1 +1 @@\n-old\n+new";
    rerender(<UnifiedDiffView text={plain} plain />);
    expect(preview.textContent).toBe(plain);
    expect(preview.childElementCount).toBe(0);
  });
});
