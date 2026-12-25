import type { EditorContent, KotlinEditMutation, RefactorKitAffectedFile } from "@ide/contracts";
import type { createEditorStore } from "@ide/web-core/state";
import { useCallback, type RefObject } from "react";
import type { createKotlinReadQueue } from "../kotlin-structure/kotlinReadQueue";

export interface KotlinSavedMutationServices {
  editorStore: Pick<ReturnType<typeof createEditorStore>, "getState">;
  readSavedSource(path: string): Promise<Readonly<EditorContent>>;
  kotlinReads: Pick<ReturnType<typeof createKotlinReadQueue>, "runMutation">;
  javaWritesInProgressRef: RefObject<boolean>;
  beginJavaProjectWrite(): () => void;
  retireJavaProjectContext(): void;
  reconcileJavaProjectChanges(changes: readonly RefactorKitAffectedFile[], isCurrent: () => boolean): Promise<string | undefined>;
}

export function useKotlinSavedMutation({
  editorStore, readSavedSource, kotlinReads, javaWritesInProgressRef, beginJavaProjectWrite,
  retireJavaProjectContext, reconcileJavaProjectChanges,
}: KotlinSavedMutationServices) {
  const writeKotlinEdit = useCallback((
    path: string,
    before: string,
    isCurrent: () => boolean,
    validate: () => void,
    write: () => Promise<KotlinEditMutation>,
    destination?: string,
    affectedPaths?: readonly string[],
  ) => kotlinReads.runMutation(async () => {
    if (javaWritesInProgressRef.current || !isCurrent())
      throw new Error("Finish the active source operation before changing saved Kotlin.");
    validate();
    const finish = beginJavaProjectWrite();
    try {
      const beforeWrite = new Map([[path, before]]);
      if (affectedPaths) {
        const contents = editorStore.getState().contents;
        for (const affected of affectedPaths) {
          if (affected !== path && contents[affected] !== undefined)
            beforeWrite.set(affected, contents[affected]);
        }
      }
      let result;
      try {
        result = await write();
      } catch (error) {
        if (isCurrent()) {
          const changed = (await Promise.all([...beforeWrite].map(async ([filePath, text]) => {
            const saved = await readSavedSource(filePath).catch(() => undefined);
            return saved?.content === text ? undefined : {
              path: filePath, change: "edit" as const, primary: filePath === path,
            };
          }))).filter(change => change !== undefined);
          if (isCurrent() && changed.length > 0) {
            retireJavaProjectContext();
            if (!destination)
              await reconcileJavaProjectChanges(changed, isCurrent);
          }
        }
        throw error;
      }
      if (!isCurrent()) throw new Error("The workspace changed while RefactorKit was writing.");
      if (result.path !== (destination ?? path) || (destination && !result.changedFiles?.some(change =>
        change.change === "move" && change.previousPath === path && change.path === destination))) {
        retireJavaProjectContext();
        throw new Error("RefactorKit returned an unrelated Kotlin transaction. Check the saved source before retrying.");
      }
      retireJavaProjectContext();
      const warning = await reconcileJavaProjectChanges(result.changedFiles ?? [{ path, change: "edit", primary: true }], isCurrent);
      return { result, warning, messages: result.warnings.join(" ") };
    } finally {
      finish();
    }
  }, isCurrent), [beginJavaProjectWrite, editorStore, javaWritesInProgressRef, kotlinReads, readSavedSource, reconcileJavaProjectChanges, retireJavaProjectContext]);
  return writeKotlinEdit;
}
