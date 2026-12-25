import { useState } from "react";
import { changeAppearance, useAppearanceMode } from "../../appearance";

export function AppearanceSettings() {
  const mode = useAppearanceMode();
  const [saved, setSaved] = useState(true);

  return (
    <div className="space-y-3">
      <label className="flex items-center gap-4 text-sm">
        <span>Color theme</span>
        <select
          aria-label="Color theme"
          className="ide-field min-w-32 px-3 py-2"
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
      {!saved && (
        <p role="alert" className="text-sm text-[var(--danger-text)]">
          The theme changed in this window. The preference could not be saved.
        </p>
      )}
    </div>
  );
}
