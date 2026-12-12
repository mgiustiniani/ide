export type KotlinSavedSourceLoader = (path: string) => Promise<{ filePath: string; content: string }>;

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
) {
  // Leave native file workers available for other editor operations.
  const concurrentReads = 2;
  for (let index = 0; index < documents.length; index += concurrentReads) {
    const matches = await Promise.all(documents.slice(index, index + concurrentReads).map(({ path, savedBase }) =>
      savedBase !== undefined && matchesKotlinSavedSource(load, path, savedBase)));
    if (!matches.every(Boolean)) return false;
  }
  return true;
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
