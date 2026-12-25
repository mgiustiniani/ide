import { useState } from "react";
import { keymapStorageKey, readKeymap, type KeymapPreference } from "./workbenchKeymap";

function load() {
  try { return readKeymap(window.localStorage.getItem(keymapStorageKey)); }
  catch { return readKeymap(null); }
}

export function useKeymapPreference() {
  const [preference, setPreference] = useState(load);
  const [saveFailed, setSaveFailed] = useState(false);

  function apply(next: KeymapPreference) {
    setPreference(next);
    try {
      window.localStorage.setItem(keymapStorageKey, JSON.stringify({ ...next, version: 1 }));
      setSaveFailed(false);
    } catch {
      setSaveFailed(true);
    }
  }

  return { preference, apply, saveFailed };
}
