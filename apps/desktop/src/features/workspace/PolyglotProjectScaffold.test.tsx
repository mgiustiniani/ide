import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { JavaProjectScaffoldPort, PolyglotProjectScaffoldPort } from "@ide/web-core";
import { WorkspaceProjectCreation } from "./WorkspaceProjectCreation";

beforeAll(() => {
  if (typeof HTMLDialogElement !== "undefined") {
    HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) {
      this.setAttribute("open", "");
    };
    HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) {
      this.removeAttribute("open");
    };
  }
});

describe("WorkspaceProjectCreation polyglot starters", () => {
  it("lists Maven, Gradle, and all 5 polyglot starters and creates a C++ CMake starter project", async () => {
    const javaScaffold = { createProject: vi.fn() } as unknown as JavaProjectScaffoldPort;
    const createProject = vi.fn().mockResolvedValue({
      workspaceId: "ws-1",
      generation: 2,
      projectPath: "engine-core",
      entryFile: "engine-core/src/main.cpp",
      toolchain: "cmake",
      createdFiles: ["engine-core/CMakeLists.txt", "engine-core/src/main.cpp"],
    });
    const polyglotScaffold: PolyglotProjectScaffoldPort = { createProject };
    const adoptPolyglotProject = vi.fn().mockResolvedValue(undefined);
    const close = vi.fn();

    render(
      <WorkspaceProjectCreation
        workspaceId="ws-1"
        generation={2}
        workspaceName="DemoWorkspace"
        javaScaffold={javaScaffold}
        polyglotScaffold={polyglotScaffold}
        getWorkspaceContext={() => ({
          workspaceId: "ws-1",
          generation: 2,
          isSwitching: false,
          isMetadataLoading: false,
        })}
        adoptJavaProject={vi.fn()}
        adoptPolyglotProject={adoptPolyglotProject}
        canStartJava
        close={close}
      />,
    );

    expect(screen.getByRole("button", { name: "Maven" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Gradle" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Rust (Cargo)" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Python (pytest)" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Go (go.mod)" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "C# (.NET)" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "C / C++ (CMake)" }));

    const nameInput = screen.getByLabelText("Project folder name");
    fireEvent.change(nameInput, { target: { value: "../invalid" } });
    fireEvent.click(screen.getByRole("button", { name: "Create Project" }));
    expect(screen.getByRole("alert").textContent).toContain("Enter a valid folder name");
    expect(createProject).not.toHaveBeenCalled();

    fireEvent.change(nameInput, { target: { value: "engine-core" } });
    fireEvent.change(screen.getByLabelText("Language Standard"), {
      target: { value: "23" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create Project" }));

    await waitFor(() => {
      expect(createProject).toHaveBeenCalledWith({
        workspaceId: "ws-1",
        generation: 2,
        language: "cmake",
        template: "cmake-cpp",
        projectName: "engine-core",
        languageStandardOrModule: "23",
      });
    });
    expect(adoptPolyglotProject).toHaveBeenCalledWith(
      expect.objectContaining({
        projectPath: "engine-core",
        entryFile: "engine-core/src/main.cpp",
        toolchain: "cmake",
      }),
    );
    expect(close).toHaveBeenCalledTimes(1);
  });
});
