import { useLayoutEffect, useRef, useState } from "react";
import type { ClonedWorkspace, WorkspaceCloneParent, WorkspaceClonePort, WorkspaceFolderPort } from "@ide/web-core/ports";

type Operation = "choose" | "clone" | "open";

export function useRepositoryClone(
  port: WorkspaceClonePort,
  disposeSelection: WorkspaceFolderPort["discard"],
  activate: (selection: string) => Promise<void>,
  close: () => void,
) {
  const [parent, setParent] = useState<WorkspaceCloneParent>();
  const [checkout, setCheckout] = useState<ClonedWorkspace>();
  const [operation, setOperation] = useState<Operation>();
  const [error, setError] = useState<string>();
  const custody = useRef<{ mounted: boolean; operation?: Operation; parent?: string; checkout?: string }>({ mounted: false });

  useLayoutEffect(() => {
    const state = custody.current;
    state.mounted = true;
    return () => {
      state.mounted = false;
      if (state.parent) {
        const dispose = state.operation === "clone" ? port.cancel : disposeSelection;
        void dispose(state.parent).catch(() => undefined);
      }
      if (state.checkout && state.operation !== "open") void disposeSelection(state.checkout).catch(() => undefined);
    };
  }, [port, disposeSelection]);

  async function run(kind: Operation, perform: () => Promise<void>) {
    const state = custody.current;
    if (state.operation || !state.mounted) return;
    state.operation = kind;
    setError(undefined);
    setOperation(kind);
    try {
      await perform();
    } catch (reason) {
      if (state.mounted) setError(reason instanceof Error ? reason.message :
        typeof reason === "string" ? reason : "The operation could not be completed.");
    } finally {
      state.operation = undefined;
      if (state.mounted) setOperation(undefined);
    }
  }

  const choose = () => run("choose", async () => {
    const state = custody.current;
    const previous = state.parent;
    state.parent = undefined;
    setParent(undefined);
    if (previous) await disposeSelection(previous);
    const selected = await port.chooseParent();
    if (!state.mounted) {
      if (selected) await disposeSelection(selected.selectionId);
      return;
    }
    state.parent = selected?.selectionId;
    setParent(selected ?? undefined);
  });

  const clone = (source: string, directoryName: string) => run("clone", async () => {
    const state = custody.current;
    const selected = state.parent;
    if (!parent || !selected || selected !== parent.selectionId) return;
    try {
      const completed = await port.clone(selected, source.trim(), directoryName.trim());
      if (!state.mounted) {
        await disposeSelection(completed.selectionId);
        return;
      }
      state.checkout = completed.selectionId;
      setCheckout(completed);
    } finally {
      await disposeSelection(selected).catch(() => undefined);
      state.parent = undefined;
      if (state.mounted) setParent(undefined);
    }
  });

  const cancel = async () => {
    const state = custody.current;
    if (state.operation !== "clone" || !state.parent) return;
    try {
      await port.cancel(state.parent);
    } catch {
      if (state.mounted) setError("Cancellation could not be requested.");
    }
  };

  const open = () => run("open", async () => {
    const id = custody.current.checkout;
    if (!id) return;
    try {
      await activate(id);
      if (custody.current.mounted) close();
    } finally {
      if (!custody.current.mounted) await disposeSelection(id).catch(() => undefined);
    }
  });

  return { parent, checkout, operation, error, choose, clone, cancel, open };
}
