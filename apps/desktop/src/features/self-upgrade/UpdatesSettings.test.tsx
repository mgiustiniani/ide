import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { UpdateApplyResult, UpdateCheckResult } from "@ide/contracts";
import { UpdatesSettings } from "./UpdatesSettings";

function sampleResult(updateAvailable: boolean, signature: string | null): UpdateCheckResult {
  return {
    currentVersion: "0.1.0-alpha",
    channel: "preview",
    manifestSource: "/tmp/releases/channels/preview.json",
    updateAvailable,
    signaturePresent: Boolean(signature),
    manifest: {
      schemaVersion: 1,
      product: "paranoid-ide",
      platform: "linux-x86_64",
      format: "appimage",
      channel: "preview",
      version: updateAvailable ? "0.2.0-preview" : "0.1.0-alpha",
      filename: "IDE_0.2.0-preview_amd64.AppImage",
      sizeBytes: 42000,
      sha256: "a".repeat(64),
      glibcMax: "2.39",
      artifactUrl: "../releases/0.2.0-preview/IDE_0.2.0-preview_amd64.AppImage",
      signature,
      publishedAt: "2026-12-25T18:00:00Z",
    },
  };
}

function sampleApplyResult(): UpdateApplyResult {
  return {
    installedVersion: "0.2.0-preview",
    installedPath: "/home/demo/.local/share/paranoid-ide-appimage/Paranoid IDE.AppImage",
    sha256: "a".repeat(64),
    sizeBytes: 42000,
    restartRequired: true,
  };
}

beforeEach(() => {
  window.localStorage.clear();
});

it("checks a manifest explicitly and installs a verified update when requested", async () => {
  const port = {
    checkForUpdate: vi.fn(async () => sampleResult(true, "sig-abc")),
    applyUpdate: vi.fn(async () => sampleApplyResult()),
    restartApp: vi.fn(async () => undefined),
  };
  render(<UpdatesSettings port={port} />);

  expect(port.checkForUpdate).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("Manifest URL or local path"), {
    target: { value: "/tmp/releases/channels/preview.json" },
  });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Check for updates" }));
  });

  expect(port.checkForUpdate).toHaveBeenCalledWith({
    channel: "preview",
    manifestSource: "/tmp/releases/channels/preview.json",
    allowInsecureLanHttp: true,
  });
  expect(screen.getByText(/Update available: 0.2.0-preview/)).toBeDefined();
  expect(screen.getByText(/Present \(verify with your PKI hook/)).toBeDefined();
  expect(port.applyUpdate).not.toHaveBeenCalled();

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Download & install update" }));
  });
  expect(port.applyUpdate).toHaveBeenCalledWith({
    channel: "preview",
    manifestSource: "/tmp/releases/channels/preview.json",
    allowInsecureLanHttp: true,
  });
  expect(screen.getByText(/Update 0.2.0-preview installed/)).toBeDefined();
  expect(port.restartApp).not.toHaveBeenCalled();

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Restart now" }));
  });
  expect(port.restartApp).toHaveBeenCalledWith(
    "/home/demo/.local/share/paranoid-ide-appimage/Paranoid IDE.AppImage",
  );
});

it("reports up-to-date status and surfaces manifest failures honestly", async () => {
  const port = {
    checkForUpdate: vi
      .fn()
      .mockResolvedValueOnce(sampleResult(false, null))
      .mockRejectedValueOnce(new Error("Release manifest channel mismatch.")),
  };
  render(<UpdatesSettings port={port} />);

  fireEvent.change(screen.getByLabelText("Manifest URL or local path"), {
    target: { value: "/tmp/releases/channels/preview.json" },
  });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Check for updates" }));
  });
  expect(screen.getByRole("status").textContent).toContain("Up to date on preview");
  expect(screen.getByText("Unsigned manifest")).toBeDefined();

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Check for updates" }));
  });
  expect(screen.getByRole("alert").textContent).toContain("channel mismatch");
});

it("defaults to the LAN port-80 manifest URL and updates when switching channel", () => {
  const port = { checkForUpdate: vi.fn() };
  render(<UpdatesSettings port={port} />);

  const input = screen.getByLabelText("Manifest URL or local path") as HTMLInputElement;
  expect(input.value).toBe("http://192.168.5.161/channels/preview.json");

  fireEvent.change(screen.getByLabelText("Release channel"), {
    target: { value: "stable" },
  });
  expect(input.value).toBe("http://192.168.5.161/channels/stable.json");
});
