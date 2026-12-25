/** A page-local correlation value, not an authentication or XSS boundary. */
const property = "__ideMongoMetadataDocumentId";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

/** Install once per document before issuing native metadata requests. */
export function installMongoDocumentIdentity(
  target: Window,
  randomId: () => string = () => crypto.randomUUID(),
): () => string | null {
  if (Object.getOwnPropertyDescriptor(target, property)) throw new Error("Document identity already installed");
  const seen = new Set<string>();
  const next = (): string => {
    const value = randomId();
    if (!uuid.test(value) || seen.has(value) || seen.size >= 4096) throw new Error("Invalid document identity");
    seen.add(value);
    return value;
  };
  let current: string | null = next();
  Object.defineProperty(target, property, { configurable: false, enumerable: false, get: () => current });
  target.addEventListener("pagehide", () => { current = null; });
  target.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    try {
      const restored = next();
      current = restored;
    } catch { current = null; }
  });
  return () => current;
}
