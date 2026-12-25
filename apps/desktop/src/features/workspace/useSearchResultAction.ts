import { useLayoutEffect, useRef, useState } from "react";

export function useSearchResultAction(
  active: boolean, generation: number, authority: unknown, onClose: () => void,
) {
  const execution = useRef<AbortController>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const retire = () => {
    execution.current?.abort();
    execution.current = undefined;
  };
  useLayoutEffect(() => {
    setPending(false);
    setError(null);
    return retire;
  }, [active, generation, authority]);

  function close() {
    retire();
    setPending(false);
    onClose();
  }

  async function run(action: (signal: AbortSignal) => void | Promise<void>, isCurrent = () => true) {
    if (!active || execution.current || !isCurrent()) return;
    const controller = new AbortController();
    execution.current = controller;
    setPending(true);
    setError(null);
    const { signal } = controller;
    try {
      await action(signal);
      if (!signal.aborted && isCurrent()) close();
    } catch (failure) {
      if (!signal.aborted && isCurrent()) {
        setError(failure instanceof Error ? failure.message : "The search result could not be opened.");
      }
    } finally {
      if (execution.current === controller) {
        execution.current = undefined;
        setPending(false);
      }
    }
  }

  return { pending, error, clearError: () => setError(null), close, run };
}
