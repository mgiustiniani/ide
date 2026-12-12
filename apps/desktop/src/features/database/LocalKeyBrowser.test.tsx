import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { KeyValueDatabasePort } from "@ide/web-core/ports";
import { LocalKeyBrowser } from "./LocalKeyBrowser";

afterEach(cleanup);

it("requires consent, displays binary keys, and retires the connection on workspace change", async () => {
  const port: KeyValueDatabasePort = {
    open: vi.fn(async ({ workspaceId, generation, sessionId, requestId }) => ({ workspaceId, generation, sessionId, requestId })),
    scan: vi.fn(async (scope) => ({ ...scope, keysBase64: ["aGVsbG8=", "AP94", "77u/YQ=="], done: true })),
    inspect: vi.fn(async (scope, keyBase64) => ({ ...scope, keyBase64, keyType: "string", expiry: { state: "persistent" }, valueStatus: "available", valueBase64: "AP94" })),
    close: vi.fn(async () => {}),
  };
  const view = render(<LocalKeyBrowser port={port} workspaceId="first" generation={1} workspaceSwitching={false} />);
  expect(screen.getByText(/standalone Redis or Valkey server/).textContent).toContain("does not support authentication, TLS or remote hosts");
  expect((screen.getByRole("button", { name: "Connect" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByLabelText("Trust this local read-only connection"));
  fireEvent.click(screen.getByRole("button", { name: "Connect" }));
  await waitFor(() => expect(port.open).toHaveBeenCalledOnce());
  await waitFor(() => expect((screen.getByRole("button", { name: "Browse keys" }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "Browse keys" }));
  expect(await screen.findByText("hello")).toBeTruthy();
  expect(screen.getByText("hex: 00ff78")).toBeTruthy();
  expect(screen.getByText("hex: efbbbf61")).toBeTruthy();
  expect(screen.getByText(/Keys can repeat/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "hello" }));
  expect(await screen.findByText("Type when read: string")).toBeTruthy();
  expect(screen.getByText("No expiration when expiry was read.")).toBeTruthy();
  expect(screen.getByText("Key bytes (hex): 68656c6c6f")).toBeTruthy();
  expect(screen.getByLabelText("Key details").textContent).toContain("hex: 00ff78");
  view.rerender(<LocalKeyBrowser port={port} workspaceId="second" generation={2} workspaceSwitching={false} />);
  expect(screen.queryByText("hello")).toBeNull();
  expect(screen.queryByLabelText("Key details")).toBeNull();
  expect((screen.getByRole("button", { name: "Connect" }) as HTMLButtonElement).disabled).toBe(true);
  await waitFor(() => expect(port.close).toHaveBeenCalledOnce());
});

it("keeps the active key pattern separate from edits until a scan is restarted", async () => {
  const port: KeyValueDatabasePort = {
    open: vi.fn(async ({ workspaceId, generation, sessionId, requestId }) => ({ workspaceId, generation, sessionId, requestId })),
    scan: vi.fn(async (scope, _restart, pattern) => ({ ...scope, pattern, keysBase64: ["aGVsbG8="], done: false })),
    inspect: vi.fn(),
    close: vi.fn(async () => {}),
  };
  const view = render(<LocalKeyBrowser port={port} workspaceId="first" generation={1} workspaceSwitching={false} />);
  fireEvent.click(screen.getByLabelText("Trust this local read-only connection"));
  fireEvent.click(screen.getByRole("button", { name: "Connect" }));
  const browse = await screen.findByRole("button", { name: "Browse keys" });
  await waitFor(() => expect((browse as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(browse);
  await screen.findByRole("button", { name: "hello" });
  expect(port.scan).toHaveBeenLastCalledWith(expect.anything(), false, "*");

  fireEvent.change(screen.getByLabelText("Key pattern"), { target: { value: "he*" } });
  expect(screen.getByText(/restart the scan to apply/i)).toBeTruthy();
  expect((screen.getByRole("button", { name: "Next page" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Restart scan" }));
  await waitFor(() => expect(port.scan).toHaveBeenLastCalledWith(expect.anything(), true, "he*"));
  expect((await screen.findByText(/Showing keys for pattern/)).textContent).toContain("he*");
  fireEvent.change(screen.getByLabelText("Key pattern"), { target: { value: "é".repeat(129) } });
  expect(screen.getByRole("alert").textContent).toContain("256 UTF-8 bytes");
  expect((screen.getByRole("button", { name: "Restart scan" }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByText(/Showing keys for pattern/)).textContent).toContain("he*");
  view.rerender(<LocalKeyBrowser port={port} workspaceId="second" generation={2} workspaceSwitching={false} />);
  expect((screen.getByLabelText("Key pattern") as HTMLInputElement).value).toBe("*");
  expect(screen.queryByText(/Showing keys for pattern/)).toBeNull();
  expect(screen.queryByRole("button", { name: "hello" })).toBeNull();
  await waitFor(() => expect(port.close).toHaveBeenCalledOnce());
});

it("distinguishes text, binary and empty keys with identical displayed labels", async () => {
  const literalHex = btoa("hex: 00ff78");
  const literalEmpty = btoa("(empty key)");
  const port: KeyValueDatabasePort = {
    open: vi.fn(async ({ workspaceId, generation, sessionId, requestId }) => ({ workspaceId, generation, sessionId, requestId })),
    scan: vi.fn(async (scope) => ({ ...scope, keysBase64: ["AP94", literalHex, "", literalEmpty], done: true })),
    inspect: vi.fn(async (scope, keyBase64) => ({ ...scope, keyBase64, keyType: "string", expiry: { state: "persistent" }, valueStatus: "available", valueBase64: "" })),
    close: vi.fn(async () => {}),
  };
  render(<LocalKeyBrowser port={port} workspaceId="first" generation={1} workspaceSwitching={false} />);
  fireEvent.click(screen.getByLabelText("Trust this local read-only connection"));
  fireEvent.click(screen.getByRole("button", { name: "Connect" }));
  await waitFor(() => expect((screen.getByRole("button", { name: "Browse keys" }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "Browse keys" }));
  await waitFor(() => expect(screen.getAllByRole("button", { name: "hex: 00ff78" })).toHaveLength(2));
  const binary = screen.getByRole("button", { name: "hex: 00ff78", description: "Binary key" });
  const text = screen.getByRole("button", { name: "hex: 00ff78", description: "Text key" });
  expect(screen.getByRole("button", { name: "(empty key)", description: "Empty key" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "(empty key)", description: "Text key" })).toBeTruthy();
  fireEvent.click(binary);
  await waitFor(() => expect(port.inspect).toHaveBeenLastCalledWith(expect.anything(), "AP94"));
  await waitFor(() => expect((text as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(text);
  await waitFor(() => expect(port.inspect).toHaveBeenLastCalledWith(expect.anything(), literalHex));
});
