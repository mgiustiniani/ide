import { useCallback, useLayoutEffect, useMemo, useRef } from "react";
import type { createEditorStore } from "@ide/web-core/state";
import {
  changedSavedJvmBuildInput, hasJvmBuildDrafts, jvmBuildInputsChanged, jvmProjectBuildInputMatcher,
} from "./jvmProjectBuildInputs";

type Editors = Pick<ReturnType<typeof createEditorStore>, "getState" | "subscribe">;

/** Shares editor build-input currency between Java and Kotlin consumers. */
export function useJvmBuildInputAuthority(
  editor: Editors,
  projectPath: string,
  context: Parameters<typeof jvmProjectBuildInputMatcher>[1],
) {
  const revision = useRef(0);
  const matcher = useMemo(() => jvmProjectBuildInputMatcher(projectPath, context), [projectPath, context]);
  const currentMatcher = useRef(matcher);
  currentMatcher.current = matcher;
  const hasBuildDrafts = useCallback(
    () => hasJvmBuildDrafts(editor.getState().tabs, currentMatcher.current), [editor],
  );
  const captureProjectBuildInputs = useCallback(() => {
    const captured = revision.current;
    return () => revision.current === captured;
  }, []);

  useLayoutEffect(() => editor.subscribe((state, previous) => {
    if (jvmBuildInputsChanged(previous, state, matcher) || changedSavedJvmBuildInput(previous, state, matcher)) {
      revision.current += 1;
    }
  }), [editor, matcher]);

  return { revision, hasBuildDrafts, captureProjectBuildInputs };
}
