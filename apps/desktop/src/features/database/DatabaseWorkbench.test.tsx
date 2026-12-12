import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DatabaseProviderCatalog } from "@ide/web-core/database/DatabaseProviderCatalog";
import { DatabaseTransitionGuard } from "@ide/web-core/database/DatabaseTransitionGuard";
import { DatabaseWorkbench } from "./DatabaseWorkbench";
import { localKeyValueProvider } from "./localKeyValueProvider";

afterEach(cleanup);

describe("database workbench contributions", () => {
  it("discovers key-pattern filtering without advertising database edits", () => {
    const catalog = new DatabaseProviderCatalog([localKeyValueProvider]);
    expect(catalog.supporting("key-value", "key-pattern-filter")).toEqual([expect.objectContaining({ id: "local-key-value" })]);
    expect(catalog.providers[0].label).toContain("Redis");
    expect(catalog.providers[0].label).toContain("Valkey");
    expect(catalog.supporting("key-value", "data-editing")).toEqual([]);
  });

  it("keeps a relational session mounted when a key-value view is selected", () => {
    const closed = vi.fn();
    const keyValueOpened = vi.fn();
    function RelationalView() {
      const [draft, setDraft] = useState("");
      useEffect(() => () => { closed(); }, []);
      return <label>SQL draft<input value={draft} onChange={(event) => setDraft(event.target.value)} /></label>;
    }
    function KeyValueView() {
      useEffect(() => { keyValueOpened(); }, []);
      return <label>Key prefix<input /></label>;
    }
    const catalog = new DatabaseProviderCatalog([
      { id: "jdbc", label: "JDBC", paradigms: ["relational"], capabilities: ["connection", "query"] },
      { id: "fixture-kv", label: "Key-value fixture", paradigms: ["key-value"], capabilities: ["key-expiry"] },
    ]);
    const view = render(<DatabaseWorkbench catalog={catalog} views={{
      jdbc: <RelationalView />, "fixture-kv": <KeyValueView />,
    }} />);
    expect(keyValueOpened).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("SQL draft"), { target: { value: "SELECT 1" } });
    fireEvent.change(screen.getByLabelText("Database provider"), { target: { value: "fixture-kv" } });
    expect(screen.getByLabelText("Key prefix")).toBeTruthy();
    expect(keyValueOpened).toHaveBeenCalledOnce();
    expect(screen.getByLabelText("SQL draft").closest("[hidden]")).not.toBeNull();
    expect(closed).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Database provider"), { target: { value: "jdbc" } });
    expect((screen.getByLabelText("SQL draft") as HTMLInputElement).value).toBe("SELECT 1");
    expect(screen.getByLabelText("SQL draft").closest("[hidden]")).toBeNull();
    expect(closed).not.toHaveBeenCalled();
    view.unmount();
    expect(closed).toHaveBeenCalledOnce();
  });

  it("does not present an unregistered provider and reports an unavailable registered view", () => {
    const catalog = new DatabaseProviderCatalog([
      { id: "jdbc", label: "JDBC", paradigms: ["relational"], capabilities: ["connection"] },
    ]);
    render(<DatabaseWorkbench catalog={catalog} views={{}} />);
    expect(screen.queryByLabelText("Database provider")).toBeNull();
    expect(screen.getByRole("alert").textContent).toBe("JDBC is unavailable.");
  });

  it("preserves pending-work guards from both mounted providers while switching views", () => {
    const catalog = new DatabaseProviderCatalog([
      { id: "jdbc", label: "JDBC", paradigms: ["relational"], capabilities: ["transactions"] },
      { id: "keys", label: "Keys", paradigms: ["key-value"], capabilities: ["connection"] },
    ]);
    const guard = new DatabaseTransitionGuard(catalog);
    const jdbc = guard.reporter("jdbc");
    const keys = guard.reporter("keys");
    render(<DatabaseWorkbench catalog={catalog} views={{
      jdbc: <button onClick={() => jdbc("SQL transaction pending")}>Begin SQL</button>,
      keys: <><button onClick={() => keys("Key operation pending")}>Begin key operation</button>
        <button onClick={() => keys(null)}>Finish key operation</button></>,
    }} />);
    fireEvent.click(screen.getByText("Begin SQL"));
    fireEvent.change(screen.getByLabelText("Database provider"), { target: { value: "keys" } });
    fireEvent.click(screen.getByText("Begin key operation"));
    fireEvent.click(screen.getByText("Finish key operation"));
    expect(guard.reason()).toBe("SQL transaction pending");
  });
});
