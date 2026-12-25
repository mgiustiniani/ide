import type { RefactorKitStructuredDiff, RefactorKitStructuredDiffHunk } from "@ide/contracts";
import { UnifiedDiffView } from "./ui/UnifiedDiffView";

function renderHunk(hunk: RefactorKitStructuredDiffHunk) {
  const header = `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`;
  return [header, ...hunk.lines].join("\n");
}

/** Both representations come from the same preview. Keep each available for review. */
export function RefactorKitPatchDiff({ renderedDiff, structuredDiff }: {
  renderedDiff: string;
  structuredDiff: readonly RefactorKitStructuredDiff[];
}) {
  return (
    <>
      <UnifiedDiffView
        text={renderedDiff || "No rendered diff returned"}
        label="RefactorKit unified diff"
        className="max-h-72 rounded p-3 text-xs"
        wrap
      />
      {structuredDiff.map((diff) => (
        <div key={`${diff.change}-${diff.path}`} className="space-y-1">
          <p className="text-xs font-medium">
            {diff.change.toUpperCase()} <code>{diff.path}</code>
          </p>
          {diff.hunks.map((hunk, index) => (
            <UnifiedDiffView
              key={`${index}-${hunk.oldStart}-${hunk.newStart}`}
              label={`RefactorKit hunk ${index + 1} for ${diff.path}`}
              text={renderHunk(hunk)}
              className="max-h-48 rounded p-2 text-xs"
              wrap
            />
          ))}
        </div>
      ))}
    </>
  );
}
