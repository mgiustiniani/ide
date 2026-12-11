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
  const matches = await Promise.all(documents.map(({ path, savedBase }) =>
    savedBase !== undefined && matchesKotlinSavedSource(load, path, savedBase)));
  return matches.every(Boolean);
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
