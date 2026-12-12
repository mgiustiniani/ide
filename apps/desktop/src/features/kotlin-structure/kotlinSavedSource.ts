export type KotlinSavedSourceLoader = (path: string) => Promise<{ filePath: string; content: string }>;

const savedBaseReadLimit = 2;
const maxWaitingBaseReads = 64;
let activeBaseReads = 0;
const waitingBaseReads: Array<() => void> = [];

async function checkSavedBase(
  load: KotlinSavedSourceLoader, path: string, text: string, isCurrent: () => boolean,
) {
  if (!isCurrent()) return false;
  if (activeBaseReads < savedBaseReadLimit) activeBaseReads += 1;
  else {
    if (waitingBaseReads.length >= maxWaitingBaseReads) return false;
    await new Promise<void>((resume) => waitingBaseReads.push(resume));
  }
  try {
    return isCurrent() && await matchesKotlinSavedSource(load, path, text);
  } finally {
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
) {
  for (let index = 0; index < documents.length; index += savedBaseReadLimit) {
    const matches = await Promise.all(documents.slice(index, index + savedBaseReadLimit).map(({ path, savedBase }) =>
      savedBase !== undefined && checkSavedBase(load, path, savedBase, isCurrent)));
    if (!matches.every(Boolean)) return false;
  }
  return isCurrent();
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
