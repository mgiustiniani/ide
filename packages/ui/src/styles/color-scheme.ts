import { useSyncExternalStore } from "react";

const query = "(prefers-color-scheme: dark)";

export function colorScheme(): "light" | "dark" {
  return typeof window !== "undefined" && window.matchMedia?.(query)?.matches ? "dark" : "light";
}

function subscribe(onChange: () => void): () => void {
  const preference = typeof window === "undefined" ? undefined : window.matchMedia?.(query);
  preference?.addEventListener?.("change", onChange);
  return () => preference?.removeEventListener?.("change", onChange);
}

export function useColorScheme(): ReturnType<typeof colorScheme> {
  return useSyncExternalStore(subscribe, colorScheme, () => "light");
}
