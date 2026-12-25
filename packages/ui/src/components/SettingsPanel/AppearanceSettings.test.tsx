import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { colorScheme, initializeAppearance } from "../../appearance";
import { AppearanceSettings } from "./AppearanceSettings";

it("follows the system, honors explicit choices and reports a failed preference write", () => {
  const media = new EventTarget() as MediaQueryList & { matches: boolean };
  media.matches = true;
  vi.stubGlobal("matchMedia", () => media);
  localStorage.setItem("ide.appearance.v1", "unknown");
  initializeAppearance();
  render(<AppearanceSettings />);
  const select = screen.getByRole<HTMLSelectElement>("combobox", { name: "Color theme" });
  expect(select.value).toBe("system");
  expect(document.documentElement.dataset.colorScheme).toBe("dark");

  fireEvent.change(select, { target: { value: "light" } });
  expect(localStorage.getItem("ide.appearance.v1")).toBe("light");
  expect(colorScheme()).toBe("light");
  media.matches = false;
  media.dispatchEvent(new Event("change"));
  media.matches = true;
  media.dispatchEvent(new Event("change"));
  expect(document.documentElement.dataset.colorScheme).toBe("light");

  // Simulate the preference arriving from another same-origin window.
  localStorage.setItem("ide.appearance.v1", "dark");
  fireEvent(window, new StorageEvent("storage", { key: "ide.appearance.v1" }));
  expect(select.value).toBe("dark");
  expect(document.documentElement.dataset.colorScheme).toBe("dark");

  vi.spyOn(window.localStorage, "setItem").mockImplementationOnce(() => { throw new Error("Quota exceeded"); });
  fireEvent.change(select, { target: { value: "system" } });
  media.matches = false;
  media.dispatchEvent(new Event("change"));
  expect(document.documentElement.dataset.colorScheme).toBe("light");
  expect(localStorage.getItem("ide.appearance.v1")).toBe("dark");
  expect(screen.getByRole("alert").textContent).toContain("could not be saved");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.removeItem("ide.appearance.v1");
});
