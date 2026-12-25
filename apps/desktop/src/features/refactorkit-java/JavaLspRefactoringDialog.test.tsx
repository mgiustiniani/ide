import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { JavaLspRefactoringPreview } from "@ide/contracts";
import type { JavaLspRefactoringPort } from "@ide/web-core";
import { JavaLspRefactoringDialog } from "./JavaLspRefactoringDialog";

describe("JavaLspRefactoringDialog", () => {
  it("sends saved Java overlays and excludes non-Java and new-file drafts", async () => {
    const documents = [
      { path: "src/Main.java", text: "class Main {}", version: 3, isDirty: true },
      { path: "src/Other.java", text: "class Other {}", version: 2, isDirty: false },
      { path: "docs/notes.md", text: "notes", version: 1, isDirty: true },
      {
        path: "src/Generated.java",
        text: "class Generated {}",
        version: 1,
        isDirty: true,
        isNew: true as const,
      },
    ];
    const port = {
      getCapabilities: vi.fn(),
      preview: vi.fn().mockResolvedValue({
        operation: "changeVisibility",
        summary: "Change visibility",
        providerVersion: "0.7.0",
        workspaceEdit: {
          documentChanges: [
            {
              kind: "edit",
              path: "src/Main.java",
              version: 3,
              edits: [
                {
                  range: {
                    start: { line: 0, character: 0 },
                    end: { line: 0, character: 0 },
                  },
                  newText: "public ",
                },
              ],
            },
          ],
        },
      }),
    } as unknown as JavaLspRefactoringPort;
    const capture = { documents, verify: vi.fn() };
    const editor = { captureEditorBuffers: vi.fn(() => capture) };
    const onApplied = vi.fn();
    const renderDialog = (sdkHome: string) => (
      <JavaLspRefactoringDialog
        verifyTarget={vi.fn()}
        intent={{
          operation: "lsp-change-visibility",
          document: { path: "src/Main.java", text: "class Main {}" },
          cursor: { line: 1, column: 7 },
        }}
        authority={{
          workspaceId: "workspace-one", generation: 1, projectPath: "", sdkHome: "/jdk",
          contextRevision: 7,
        }}
        port={port}
        editor={editor as never}
        getContext={() => ({
          workspaceId: "workspace-one",
          generation: 1,
          isSwitching: false,
          projectPath: "",
          sdkHome,
          contextRevision: 7,
          contextAvailable: true,
        })}
        onCancel={vi.fn()}
        onApplied={onApplied}
      />
    );

    const view = render(renderDialog("/jdk"));

    fireEvent.click(screen.getByRole("button", { name: "Preview changes" }));

    await waitFor(() => expect(port.preview).toHaveBeenCalledOnce());
    expect(port.preview).toHaveBeenCalledWith(
      expect.objectContaining({
        visibility: "public",
        documents: [
          { path: "src/Main.java", text: "class Main {}", version: 3 },
          { path: "src/Other.java", text: "class Other {}", version: 2 },
        ],
      }),
    );
    expect(capture.verify).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Apply to editor buffers" }).textContent).toBe(
      "Apply to editor buffers",
    );

    view.rerender(renderDialog("/jdk-next"));
    fireEvent.click(screen.getByRole("button", { name: "Apply to editor buffers" }));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain("project JDK changed"),
    );
    expect(onApplied).not.toHaveBeenCalled();
  });

  it("refuses Apply when the synchronized project root changes after preview", async () => {
    const projectPath = "maven";
    const documents = [{ path: "maven/src/Main.java", text: "class Main {}", version: 3 }];
    const port = {
      preview: vi.fn().mockResolvedValue({
        operation: "changeVisibility",
        summary: "Change visibility",
        providerVersion: "0.7.0",
        workspaceEdit: {
          documentChanges: [
            {
              kind: "edit",
              path: "maven/src/Main.java",
              version: 3,
              edits: [
                {
                  range: {
                    start: { line: 0, character: 0 },
                    end: { line: 0, character: 0 },
                  },
                  newText: "public ",
                },
              ],
            },
          ],
        },
      }),
    } as unknown as JavaLspRefactoringPort;
    const editor = {
      captureEditorBuffers: vi.fn(() => ({ documents, verify: vi.fn() })),
      beginEditorTransaction: vi.fn(),
    };
    const renderDialog = (selectedProjectPath: string) => (
      <JavaLspRefactoringDialog
        verifyTarget={vi.fn()}
        intent={{
          operation: "lsp-change-visibility",
          document: { path: "maven/src/Main.java", text: "class Main {}" },
          cursor: { line: 1, column: 7 },
        }}
        authority={{
          workspaceId: "workspace-one",
          generation: 1,
          projectPath,
          sdkHome: "/jdk",
          contextRevision: 7,
        }}
        port={port}
        editor={editor as never}
        getContext={() => ({
          workspaceId: "workspace-one",
          generation: 1,
          isSwitching: false,
          projectPath: selectedProjectPath,
          sdkHome: "/jdk",
          contextRevision: 7,
          contextAvailable: true,
        })}
        onCancel={vi.fn()}
        onApplied={vi.fn()}
      />
    );
    const view = render(renderDialog(projectPath));

    fireEvent.click(screen.getByRole("button", { name: "Preview changes" }));
    await waitFor(() => expect(port.preview).toHaveBeenCalledOnce());
    expect(port.preview).toHaveBeenCalledWith(expect.objectContaining({ projectPath: "maven" }));

    view.rerender(renderDialog("other"));
    fireEvent.click(screen.getByRole("button", { name: "Apply to editor buffers" }));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain("changed after review"),
    );
    expect(editor.beginEditorTransaction).not.toHaveBeenCalled();
  });

  it.each(["editor transaction has a newer reader", "captured reader lifetime changed"] as const)(
    "does not partially apply encapsulation when the %s", async change => {
      const source = { path: "src/Counter.java", text: "class Counter {}", version: 3, isDirty: true };
      const reader = { path: "src/Reader.java", text: "class Reader {}", version: 7, isDirty: true };
      const authority = {
        workspaceId: "workspace", generation: 1, projectPath: "", sdkHome: "/jdk", contextRevision: 7,
      };
      const edit = (document: typeof source) => ({
        kind: "edit",
        path: document.path,
        version: document.version,
        edits: [{
          range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
          newText: "public ",
        }],
      });
      const port: JavaLspRefactoringPort = {
        getCapabilities: vi.fn(),
        preview: vi.fn().mockResolvedValue({
          operation: "encapsulateField",
          summary: "Review field",
          providerVersion: "0.8.0",
          workspaceEdit: { documentChanges: [edit(reader), edit(source)] },
        }),
      };
      const verify = vi.fn();
      if (change === "captured reader lifetime changed") {
        verify.mockImplementationOnce(() => undefined).mockImplementationOnce(() => {
          throw new Error("Editor buffers changed after review; repeat the operation.");
        });
      }
      const transaction = {
        documents: change === "editor transaction has a newer reader"
          ? [source, { ...reader, version: 8, text: reader.text + " // new draft" }]
          : [source, reader],
        stage: vi.fn(),
        commit: vi.fn(),
        release: vi.fn(),
      };
      const onApplied = vi.fn();
      render(
        <JavaLspRefactoringDialog
          verifyTarget={vi.fn()}
          intent={{ operation: "lsp-encapsulate-field", document: source, cursor: { line: 1, column: 7 } }}
          authority={authority}
          port={port}
          editor={{
            captureEditorBuffers: vi.fn(() => ({ documents: [source, reader], verify })),
            beginEditorTransaction: vi.fn(() => transaction),
          } as never}
          getContext={() => ({ ...authority, isSwitching: false, contextAvailable: true })}
          onCancel={vi.fn()}
          onApplied={onApplied}
        />,
      );
      fireEvent.click(screen.getByRole("button", { name: "Preview changes" }));
      await screen.findByText("src/Reader.java");
      fireEvent.click(screen.getByRole("button", { name: "Apply to editor buffers" }));
      expect((await screen.findByRole("alert")).textContent).toContain("Editor buffers changed after review");
      expect(transaction.stage).not.toHaveBeenCalled();
      expect(transaction.commit).not.toHaveBeenCalled();
      expect(verify).toHaveBeenCalledTimes(2);
      expect(transaction.release).toHaveBeenCalledTimes(change === "editor transaction has a newer reader" ? 1 : 0);
      expect(onApplied).not.toHaveBeenCalled();
    },
  );

  it("dismisses a pending preview on native cancel and ignores its late response", async () => {
    const source = { path: "src/Counter.java", text: "class Counter {}", version: 3, isDirty: true };
    const authority = {
      workspaceId: "workspace", generation: 1, projectPath: "", sdkHome: "/jdk", contextRevision: 7,
    };
    let resolvePreview!: (value: JavaLspRefactoringPreview) => void;
    const port: JavaLspRefactoringPort = {
      getCapabilities: vi.fn(),
      preview: vi.fn(() => new Promise<JavaLspRefactoringPreview>(resolve => { resolvePreview = resolve; })),
    };
    const verify = vi.fn();
    const beginEditorTransaction = vi.fn();
    const close = vi.fn();
    const view = render(
      <JavaLspRefactoringDialog
        verifyTarget={vi.fn()}
        intent={{
          operation: "lsp-change-field-type", document: source, cursor: { line: 1, column: 7 },
        }}
        authority={authority}
        port={port}
        editor={{ captureEditorBuffers: () => ({ documents: [source], verify }), beginEditorTransaction } as never}
        getContext={() => ({ ...authority, isSwitching: false, contextAvailable: true })}
        onCancel={close}
        onApplied={vi.fn()}
      />,
    );
    const dialog = screen.getByRole("dialog") as HTMLDialogElement;
    expect(dialog.open).toBe(true);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Preview changes" }));
    expect(port.preview).toHaveBeenCalledOnce();
    fireEvent(dialog, new Event("cancel", { cancelable: true }));
    expect(close).toHaveBeenCalledOnce();
    expect(dialog.open).toBe(false);
    await act(async () => resolvePreview({
      operation: "changeType",
      summary: "Change field",
      providerVersion: "0.8.0",
      workspaceEdit: { documentChanges: [] },
    }));
    expect(view.container.textContent).not.toContain("Apply to editor buffers");
    expect(view.container.textContent).not.toContain("no editor changes");
    expect(verify).not.toHaveBeenCalled();
    expect(beginEditorTransaction).not.toHaveBeenCalled();
  });
});
