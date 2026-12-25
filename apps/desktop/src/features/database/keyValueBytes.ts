export function hexBytes(encoded: string): string {
  return hex(atob(encoded)) || "(empty)";
}

export function displayBytes(encoded: string, empty: string): { text: string; kind: "empty" | "text" | "binary" } {
  const raw = atob(encoded);
  if (!raw) return { text: empty, kind: "empty" };
  const bytes = Uint8Array.from(raw, (character) => character.charCodeAt(0));
  try {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    if (!/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(text)) return { text, kind: "text" };
  } catch { /* Binary data is shown as hexadecimal. */ }
  return { text: `hex: ${hex(raw)}`, kind: "binary" };
}

function hex(raw: string): string {
  return [...raw].map((byte) => byte.charCodeAt(0).toString(16).padStart(2, "0")).join("");
}
