import { useState } from "react";
import {
  changeAppearance,
  changeMenuBarStyle,
  useAppearanceMode,
  useMenuBarStyle,
} from "../../appearance";

export function AppearanceSettings() {
  const mode = useAppearanceMode();
  const menuBarStyle = useMenuBarStyle();
  const [saved, setSaved] = useState(true);

  return (
    <div className="space-y-3">
      <label className="flex items-center gap-4 text-sm">
        <span className="min-w-28">Color theme</span>
        <select
          aria-label="Color theme"
          className="ide-field min-w-44 px-3 py-2"
          value={mode}
          onChange={({ currentTarget: { value } }) => {
            if (value === "system" || value === "light" || value === "dark") {
              setSaved(changeAppearance(value));
            }
          }}
        >
          <option value="system">System</option>
          <option value="light">Light</option>
          <option value="dark">Dark</option>
        </select>
      </label>
      <label className="flex items-center gap-4 text-sm">
        <span className="min-w-28">Menu bar</span>
        <select
          aria-label="Menu bar"
          className="ide-field min-w-44 px-3 py-2"
          value={menuBarStyle}
          onChange={({ currentTarget: { value } }) => {
            if (value === "compact" || value === "classic") {
              setSaved(changeMenuBarStyle(value));
            }
          }}
        >
          <option value="compact">New UI (Compact ☰)</option>
          <option value="classic">Classic menu bar</option>
        </select>
      </label>
      {!saved && (
        <p role="alert" className="text-sm text-[var(--danger-text)]">
          The appearance changed in this window. The preference could not be saved.
        </p>
      )}
    </div>
  );
}
