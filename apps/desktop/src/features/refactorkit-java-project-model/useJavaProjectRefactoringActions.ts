import type { EditorPoint, EditorTab, RefactorKitCapabilities } from "@ide/contracts";
import { useCallback, useEffect, useMemo, useRef, type Dispatch, type SetStateAction } from "react";
import type { JavaRefactoringController } from "../refactorkit-java/useJavaRefactoringController";
import type { WorkspaceContextSnapshot } from "../workspace/useWorkspaceController";
import type { JavaProjectModelLocation } from "./JavaProjectModelPanel";
import type { JavaProjectContextController } from "./useJavaProjectContextController";
import type { JavaProjectModel } from "./useJavaProjectModelController";
import {
  normalizeJavaProjectPath,
  resolveJavaProjectReviewTarget,
  type JavaProjectRefactoringRequest,
  type JavaProjectReviewTarget,
} from "./javaProjectRefactoringTarget";

interface Dependencies {
  workspaceId: string | null;
  generation: number;
  getWorkspaceContext(): WorkspaceContextSnapshot;
  project: Pick<JavaProjectContextController, "settings" | "context" | "getContextRevision" | "getProjectSyncRequirement">;
  capabilities: RefactorKitCapabilities | null;
  model: JavaProjectModel | null;
  refactoring: Pick<JavaRefactoringController, "dialog" | "open">;
  isWriting(): boolean;
  getTabs(): readonly EditorTab[];
  navigate(path: string, point: EditorPoint, isCurrent: () => boolean): Promise<boolean>;
  setStatus: Dispatch<SetStateAction<string | null>>;
}

function workspaceIsCurrent(expected: Dependencies, current: Dependencies): boolean {
  const workspace = current.getWorkspaceContext();
  return !!expected.workspaceId && expected.workspaceId === current.workspaceId &&
    expected.generation === current.generation && workspace.workspaceId === expected.workspaceId &&
    workspace.generation === expected.generation && !workspace.isSwitching && !workspace.isMetadataLoading;
}

function resolve(request: JavaProjectRefactoringRequest, deps: Dependencies) {
  if (deps.project.getProjectSyncRequirement()) return;
  return resolveJavaProjectReviewTarget(request, deps.project, deps.capabilities, deps.model);
}

function reviewBlocker(deps: Dependencies, review: JavaProjectReviewTarget): string | undefined {
  if (deps.isWriting()) return "Wait for the current Java write to finish before reviewing another operation.";
  const projectPath = normalizeJavaProjectPath(deps.project.settings.projectPath);
  const dirty = deps.getTabs().find((tab) => tab.isDirty && tab.filePath.endsWith(".java") &&
    (!projectPath || normalizeJavaProjectPath(tab.filePath).startsWith(`${projectPath}/`)));
  if (dirty) return `Save ${dirty.filePath} before reviewing ${review.description} from the saved project model.`;
}

export function useJavaProjectRefactoringActions(deps: Dependencies) {
  const latest = useRef(deps);
  latest.current = deps;
  const request = useRef(0);
  useEffect(() => () => { request.current++; }, []);

  const openLocation = useCallback(async (
    location: JavaProjectModelLocation,
    isCurrent: () => boolean,
    blocker: () => string | undefined = () => undefined,
  ): Promise<boolean> => {
    const operation = request.current;
    const state = latest.current;
    const opening = `Opening ${location.path}:${location.line}…`;
    const unavailable = `Could not open Java source at ${location.path}:${location.line}.`;
    state.setStatus(opening);
    let opened = false;
    try {
      opened = await state.navigate(location.path, {
        lineNumber: location.line, column: location.column ?? 1,
      }, () => isCurrent() && !blocker());
    } catch {
      // Use the same error presentation for a failed read and a rejected open.
    }
    if (operation !== request.current) return false;
    if (!isCurrent()) {
      state.setStatus((message) => message === opening ? null : message);
      return false;
    }
    const reason = blocker();
    state.setStatus((message) => message === opening ? reason ?? (opened ? null : unavailable) : message);
    return opened && !reason;
  }, []);

  const navigate = useCallback((location: JavaProjectModelLocation): void => {
    const state = latest.current;
    if (!workspaceIsCurrent(state, state)) return;
    const operation = ++request.current;
    const isCurrent = () => operation === request.current && workspaceIsCurrent(state, latest.current);
    void openLocation(location, isCurrent);
  }, [openLocation]);

  const review = useCallback(async (selection: JavaProjectRefactoringRequest): Promise<void> => {
    const state = latest.current;
    if (!workspaceIsCurrent(state, state) || state.isWriting()) return;
    const target = resolve(selection, state);
    if (!target) return;
    const operation = ++request.current;
    const blocker = () => reviewBlocker(latest.current, target);
    const reason = blocker();
    if (reason) {
      state.setStatus(reason);
      return;
    }
    const revision = state.project.getContextRevision();
    const isCurrent = () => {
      const current = latest.current;
      return operation === request.current && workspaceIsCurrent(state, current) &&
        state.project.context === current.project.context &&
        current.project.getContextRevision() === revision &&
        current.refactoring.dialog === state.refactoring.dialog && !!resolve(selection, current);
    };
    if (target.location && !await openLocation(target.location, isCurrent, blocker)) return;
    if (!isCurrent() || blocker()) return;
    latest.current.refactoring.open(target.operation, target.target, undefined, target.changeIntent);
    if (!target.location) state.setStatus(null);
  }, [openLocation]);

  return useMemo(() => ({
    canReview: (selection: JavaProjectRefactoringRequest) => Boolean(resolve(selection, latest.current)),
    navigate,
    review,
  }), [navigate, review]);
}
