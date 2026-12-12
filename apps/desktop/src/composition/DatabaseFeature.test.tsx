import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { DatabaseFeature, createDatabaseTransitionGuard } from "./DatabaseFeature";

vi.mock("../features/java-database/JavaDatabaseFeature", () => ({
  JavaDatabaseFeature: ({ workspaceId, generation, jdkHome, workspaceSwitching, onTransitionBlockReason }: {
    workspaceId: string | null; generation: number; jdkHome: string; workspaceSwitching: boolean;
    onTransitionBlockReason: (reason: string | null) => void;
  }) => <section aria-label="JDBC contribution">
    <span>{`${workspaceId}:${generation}:${jdkHome}:${workspaceSwitching}`}</span>
    <button onClick={() => onTransitionBlockReason("Transaction pending")}>Begin transaction</button>
    <button onClick={() => onTransitionBlockReason(null)}>Finish transaction</button>
  </section>,
}));

vi.mock("../features/database/LocalKeyBrowser", () => ({
  LocalKeyBrowser: ({ workspaceId, generation, workspaceSwitching }: {
    workspaceId: string | null; generation: number; workspaceSwitching: boolean;
  }) => <section aria-label="Key contribution">{`${workspaceId}:${generation}:${workspaceSwitching}`}</section>,
}));

afterEach(cleanup);

it("keeps database contributions and the transaction guard scoped across provider and workspace changes", () => {
  const guard = createDatabaseTransitionGuard();
  const view = render(<DatabaseFeature workspaceId="first" generation={1} jdkHome="jdk" workspaceSwitching={false} guard={guard} />);
  expect(screen.getByText("first:1:jdk:false")).toBeTruthy();
  expect(screen.queryByLabelText("Key contribution")).toBeNull();
  fireEvent.click(screen.getByText("Begin transaction"));
  fireEvent.change(screen.getByLabelText("Database provider"), { target: { value: "local-key-value" } });
  expect(screen.getByText("first:1:false")).toBeTruthy();
  expect(guard.reason()).toBe("Transaction pending");
  view.rerender(<DatabaseFeature workspaceId="second" generation={2} jdkHome="next-jdk" workspaceSwitching guard={guard} />);
  expect(screen.getByText("second:2:true")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Database provider"), { target: { value: "jdbc" } });
  expect(screen.getByText("second:2:next-jdk:true")).toBeTruthy();
  fireEvent.click(screen.getByText("Finish transaction"));
  expect(guard.reason()).toBeNull();
});
