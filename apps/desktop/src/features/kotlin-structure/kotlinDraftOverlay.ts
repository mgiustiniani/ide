import type { KotlinDraftOverlayDocument } from "@ide/contracts";

export interface KotlinDraftBuffer extends KotlinDraftOverlayDocument {
  lifetime: symbol;
  savedBase: string;
}

export const noKotlinDraftCompanions: readonly KotlinDraftBuffer[] = [];

export const kotlinBuildDraftMessage = "Save or discard the modified Maven or Gradle build files before using Kotlin project analysis.";

export function sameKotlinDraftCompanions(
  expected: readonly KotlinDraftBuffer[],
  current: readonly KotlinDraftBuffer[] | null,
): boolean {
  return current !== null && expected.length === current.length && expected.every((document, index) => {
    const candidate = current[index];
    return candidate.path === document.path && candidate.lifetime === document.lifetime &&
      candidate.version === document.version && candidate.text === document.text &&
      candidate.savedBase === document.savedBase;
  });
}

export function kotlinDraftOverlayDocuments(companions: readonly KotlinDraftBuffer[]): KotlinDraftOverlayDocument[] {
  return companions.map(({ path, text, version }) => ({ path, text, version }));
}

export async function readWhileKotlinEditorCurrent<Result>(
  subscribeEditor: (listener: () => void) => () => void,
  isCurrent: () => boolean,
  signal: AbortSignal,
  read: (signal: AbortSignal) => Promise<Result>,
): Promise<Result | null> {
  const cancellation = new AbortController();
  const abort = () => cancellation.abort();
  const checkEditor = () => { if (!isCurrent()) abort(); };
  const unsubscribe = subscribeEditor(checkEditor);
  signal.addEventListener("abort", abort, { once: true });
  try {
    if (signal.aborted || !isCurrent()) return null;
    const result = await read(cancellation.signal);
    return cancellation.signal.aborted || !isCurrent() ? null : result;
  } catch (error) {
    if (cancellation.signal.aborted || !isCurrent()) return null;
    throw error;
  } finally {
    signal.removeEventListener("abort", abort);
    unsubscribe();
  }
}
