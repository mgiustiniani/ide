import { sourceContentSha256 } from "../editor/savedSource";
export { sourceContentSha256 as kotlinSavedContentSha256 };

export async function matchesKotlinSavedDigest(
  source: { path: string; contentSha256: string },
  saved: { filePath: string; content: string },
): Promise<boolean> {
  return source.path === saved.filePath && await sourceContentSha256(saved.content) === source.contentSha256;
}
