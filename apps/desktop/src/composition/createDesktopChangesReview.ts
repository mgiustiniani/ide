import {
  TauriEditorOpenRangeAdapter,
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
