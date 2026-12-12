export type KotlinSavedSourceLoader = (path: string) => Promise<{ filePath: string; content: string }>;

const savedBaseReadLimit = 2;
const maxWaitingBaseReads = 64;
let activeBaseReads = 0;
const waitingBaseReads: Array<() => void> = [];

async function acquireBaseRead(signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return false;
  if (activeBaseReads < savedBaseReadLimit) {
    activeBaseReads += 1;
    return true;
  }
  if (waitingBaseReads.length >= maxWaitingBaseReads) return false;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (granted: boolean) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", cancel);
      if (!granted) {
        const index = waitingBaseReads.indexOf(resume);
        if (index >= 0) waitingBaseReads.splice(index, 1);
      }
      resolve(granted);
    };
    const resume = () => finish(true);
    const cancel = () => finish(false);
    waitingBaseReads.push(resume);
    signal?.addEventListener("abort", cancel, { once: true });
    if (signal?.aborted) cancel();
  });
}

async function checkSavedBase(
  load: KotlinSavedSourceLoader, path: string, text: string, isCurrent: () => boolean, signal?: AbortSignal,
) {
  if (!isCurrent() || !await acquireBaseRead(signal)) return false;
  try {
    return !signal?.aborted && isCurrent() && await matchesKotlinSavedSource(load, path, text);
  } finally {
    // Transfer the occupied slot directly so a new read cannot overtake the queue.
    const next = waitingBaseReads.shift();
    if (next) next();
    else activeBaseReads -= 1;
  }
}

export async function matchesKotlinSavedSource(load: KotlinSavedSourceLoader, path: string, text: string) {
  try {
    const saved = await load(path);
    return saved.filePath === path && saved.content === text;
  } catch {
    return false;
  }
}

export async function matchesJvmDraftBases(
  load: KotlinSavedSourceLoader, documents: readonly { path: string; savedBase: string | undefined }[],
  isCurrent: () => boolean = () => true,
  signal?: AbortSignal,
) {
  for (let index = 0; index < documents.length; index += savedBaseReadLimit) {
    const matches = await Promise.all(documents.slice(index, index + savedBaseReadLimit).map(({ path, savedBase }) =>
      savedBase !== undefined && checkSavedBase(load, path, savedBase, isCurrent, signal)));
    if (!matches.every(Boolean)) return false;
  }
  return !signal?.aborted && isCurrent();
}

export async function kotlinSavedContentSha256(content: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(content));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function matchesKotlinSavedDigest(
  source: { path: string; contentSha256: string },
  saved: { filePath: string; content: string },
): Promise<boolean> {
  return source.path === saved.filePath && await kotlinSavedContentSha256(saved.content) === source.contentSha256;
}
