import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { SavedCRenameMutation, SavedCRenameRequest, SavedCRenameReview } from "@ide/contracts";
import { useSavedCRename } from "./useSavedCRename";

function setup() {
  const request = { reviewId: "", approvalId: "approved", newName: "square_local",
    source: { path: "first.c", position: { line: 0, character: 11 }, text: "static int square(int x) { return x; }\n" } };
  const makeReview = (id: string, applyEligible: boolean): SavedCRenameReview => ({
    reviewId: id, renderedDiff: "-square\n+square_local", affectedFiles: ["first.c"],
    warnings: [], diagnostics: [], applyEligible,
  });
  const preview = vi.fn(async (value: SavedCRenameRequest) => makeReview(value.reviewId, true));
  const apply = vi.fn(async (_id: string): Promise<SavedCRenameMutation> => ({ kind: "applied", transactionId: "tx", path: "first.c" }));
  const rollback = vi.fn(async (_id: string): Promise<SavedCRenameMutation> => ({ kind: "rolledBack", path: "first.c" }));
  const discard = vi.fn(async (_id: string) => {});
  const release = vi.fn();
  const reconcile = vi.fn(async () => { expect(release).not.toHaveBeenCalled(); return undefined; });
  const workspace = { workspaceId: "c-project", generation: 1, isSwitching: false, isMetadataLoading: false };
  const editorCurrent = vi.fn(() => true);
  const hook = renderHook(useSavedCRename, {
    initialProps: {
      port: { previewSavedCRename: preview, applySavedCRename: apply, rollbackSavedCRename: rollback, discardSavedCRename: discard },
      workspaceId: workspace.workspaceId, workspaceGeneration: workspace.generation, getWorkspaceContext: () => workspace,
      captureApproval: () => ({ id: request.approvalId, isCurrent: () => true }),
      beginWorkspaceWrite: () => release,
      reconcile,
    },
  });
  act(() => { hook.result.current.open({
    source: request.source, origin: { isCurrent: editorCurrent, subscribe: () => () => {} },
  }); });
  act(() => { hook.result.current.changeName(request.newName); });
  return { ...hook, preview, apply, rollback, discard, release, reconcile, editorCurrent, makeReview };
}

it("keeps a legacy preview out of Apply", async () => {
  const review = setup();
  review.preview.mockImplementationOnce(async ({ reviewId }) => review.makeReview(reviewId, false));
  await act(async () => { await review.result.current.preview(); });
  await act(async () => { await review.result.current.apply(); });
  expect(review.result.current.dialog?.phase).toBe("review");
  expect(review.apply).not.toHaveBeenCalled();
});

it("applies the exact displayed review under the write guard", async () => {
  const review = setup();
  await act(async () => { await review.result.current.preview(); });
  const selected = review.result.current.dialog?.review?.reviewId;
  await act(async () => { await review.result.current.apply(); });
  expect(review.apply).toHaveBeenCalledExactlyOnceWith(selected);
  expect(review.reconcile).toHaveBeenCalledTimes(1);
  expect(review.release).toHaveBeenCalledTimes(1);
  expect(review.result.current.dialog?.transactionId).toBe("tx");
});

it("does not turn a late preview into Apply authority after the cursor changes", async () => {
  const review = setup();
  let resolve!: (value: SavedCRenameReview) => void;
  review.preview.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  let pending!: Promise<void>;
  act(() => { pending = review.result.current.preview(); });
  const selected = review.preview.mock.calls[0]![0].reviewId;
  review.editorCurrent.mockReturnValue(false);
  await act(async () => { resolve(review.makeReview(selected, true)); await pending; });
  expect(review.result.current.dialog?.review).toBeUndefined();
  expect(review.discard).toHaveBeenCalledWith(selected);
  expect(review.apply).not.toHaveBeenCalled();
});

it("reopens the last applied rename and preserves its Undo after an external conflict", async () => {
  const review = setup();
  review.reconcile.mockResolvedValue(undefined);
  await act(async () => { await review.result.current.preview(); });
  await act(async () => { await review.result.current.apply(); });
  act(() => review.result.current.close());
  expect(review.result.current.canOpenUndo).toBe(true);
  act(() => review.result.current.openUndo());
  review.rollback.mockResolvedValueOnce({ kind: "refused", message: "The renamed source has changed on disk." });
  await act(async () => { await review.result.current.undo(); });
  expect(review.result.current.dialog?.phase).toBe("applied");
  expect(review.result.current.dialog?.transactionId).toBe("tx");
  await act(async () => { await review.result.current.undo(); });
  expect(review.rollback.mock.calls).toEqual([["tx"], ["tx"]]);
  expect(review.result.current.dialog?.phase).toBe("rolledBack");
});
