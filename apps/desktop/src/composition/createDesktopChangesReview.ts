import {
  TauriEditorOpenRangeAdapter,
  TauriDetachedPiDiffAdapter,
  TauriReadOnlyDiffAdapter,
  TauriWorkspaceChangesAdapter,
} from "@ide/tauri-adapters";
import { ChangesReviewService } from "@ide/web-core";

export function createDesktopChangesReview(rootPath: string | undefined): ChangesReviewService {
  return new ChangesReviewService(
    new TauriWorkspaceChangesAdapter(rootPath),
    new TauriReadOnlyDiffAdapter(rootPath),
    new TauriEditorOpenRangeAdapter(rootPath),
  );
}

export function createDetachedPiChangesReview(workspaceId: string) {
  return () => {
    const adapter = new TauriDetachedPiDiffAdapter(workspaceId);
    return { produceReview: (path: string) => adapter.produceDiff(path) };
  };
}
