import type * as Monaco from "monaco-editor/esm/vs/editor/editor.api";
import type { JavaEditorLaunch } from "./Editor";
import type { CommandPaletteCommand } from "../CommandPalette";

/** The editor supplies an immutable source identity; the application/provider choose launch candidates. */
export function registerJavaLaunch(options: {
  editor: Monaco.editor.IStandaloneCodeEditor;
  model: Monaco.editor.ITextModel;
  filePath: string;
  languageId?: "java" | "kotlin";
  launch: JavaEditorLaunch;
  getCurrentLaunch(): JavaEditorLaunch | undefined;
  onStatus(message: string | null): void;
  onCommandsChange?(path: string, commands: readonly CommandPaletteCommand[]): void;
}): Monaco.IDisposable {
  const { editor, model, launch, languageId = "java" } = options;
  const language = languageId === "kotlin" ? "Kotlin" : "Java";
  let disposed = false;
  let modelRevision = 0;
  let cursorRevision = 0;
  let position = editor.getPosition();
  let pendingLaunches = 0;
  const modelChanges = editor.onDidChangeModel(() => modelRevision++);
  const cursorChanges = editor.onDidChangeCursorPosition(event => {
    if (position?.lineNumber !== event.position.lineNumber || position.column !== event.position.column) {
      position = event.position;
      cursorRevision++;
    }
  });
  const disposeObservers = () => {
    // Project preparation can replace actions while an accepted source selection is still in use.
    if (!disposed || pendingLaunches > 0) return;
    modelChanges.dispose();
    cursorChanges.dispose();
  };
  const operations = ["run", "debug"] as const;
  const launches: ({
    mode: "file" | "cursor";
    order: number;
  } & ({ test: false; operation: "run" | "debug" } |
    { test: true; operation: "run" | "debug" | "coverage" }))[] = operations.flatMap((operation, index) => [
    ...(["file", "cursor"] as const).map((mode, modeIndex) => ({
      operation, mode, test: false as const, order: 1 + index + modeIndex / 2,
    })),
    ...(languageId === "kotlin" && launch.testAtCursor &&
        (operation === "run" || launch.testAtCursor.debugAvailable)
      ? [{ operation, mode: "cursor" as const, test: true as const, order: 3 + index }]
      : []),
  ]);
  if (languageId === "kotlin" && launch.testAtCursor?.coverageAvailable)
    launches.push({ operation: "coverage", mode: "cursor", test: true, order: 5 });
  const commands: CommandPaletteCommand[] = [];
  const registrations = launches.map(({ operation, mode, test, order }) => {
    const target = test ? "test" : "main";
    const id = `ide.${languageId}.${operation}-${target}-from-${mode}`;
    const verb = operation === "debug" ? "Debug" : "Run";
    const coverage = operation === "coverage" ? " with coverage" : "";
    const location = mode === "file" ? "from this file" : "at cursor";
    const label = (subject: string) => `${verb} ${subject}${coverage} ${location}…`;
    if (languageId === "kotlin" && (test || launch.available)) {
      commands.push({
        id, category: "Kotlin", label: label(`Kotlin ${target}`),
        run: () => {
          if (disposed || model.isDisposed() || editor.getModel() !== model ||
              editor.getRawOptions().readOnly) return;
          const action = editor.getAction(id);
          if (action?.isSupported()) return action.run();
        },
      });
    }
    return editor.addAction({
      id,
      label: label(target),
      precondition: `editorLangId == ${languageId} && !editorReadonly`,
      contextMenuGroupId: "1_execution",
      contextMenuOrder: order,
      async run() {
        if (disposed) return;
        if (model.isDisposed() || editor.getModel() !== model) {
          options.onStatus(`This ${language} source launch action is unavailable or stale.`);
          return;
        }
        const version = model.getVersionId();
        const capturedModelRevision = modelRevision;
        const capturedCursorRevision = cursorRevision;
        const cursor = mode === "cursor" ? editor.getPosition() : null;
        if (mode === "cursor" && !cursor) return;
        const selectionIsCurrent = () =>
          !model.isDisposed() &&
          editor.getModel() === model &&
          modelRevision === capturedModelRevision &&
          model.getVersionId() === version &&
          (!cursor ||
            (cursorRevision === capturedCursorRevision &&
              editor.getPosition()?.lineNumber === cursor.lineNumber &&
              editor.getPosition()?.column === cursor.column));
        const registeredContextIsCurrent = (active?: JavaEditorLaunch) =>
          !!active &&
          active.context.workspaceId === launch.context.workspaceId &&
          active.context.generation === launch.context.generation;
        const current = test ? selectionIsCurrent : () => {
          const active = options.getCurrentLaunch();
          return !disposed && selectionIsCurrent() && active?.available === true &&
            registeredContextIsCurrent(active);
        };
        const active = options.getCurrentLaunch();
        if (!active || !registeredContextIsCurrent(active) || !current() || (test && (!active.testAtCursor ||
            (operation === "debug" && !active.testAtCursor.debugAvailable) ||
            (operation === "coverage" && !active.testAtCursor.coverageAvailable)))) {
          options.onStatus(`This ${language} source launch action is unavailable or stale.`);
          return;
        }
        options.onStatus(null);
        try {
          const document = {
            path: options.filePath,
            text: model.getValue(),
            version,
            ...(cursor
              ? { position: { line: cursor.lineNumber - 1, character: cursor.column - 1 } }
              : {}),
          };
          const withSelection = async (run: (isCurrent: () => boolean) => Promise<void>) => {
            pendingLaunches++;
            try {
              await run(selectionIsCurrent);
            } finally {
              pendingLaunches--;
              disposeObservers();
            }
          };
          if (test) await withSelection(async isCurrent => active.testAtCursor?.run(document, isCurrent, operation));
          else if (languageId === "kotlin") await active.run(document, current, operation, withSelection);
          else await active.run(document, current, operation);
        } catch (error) {
          if (current())
            options.onStatus(
              error instanceof Error ? error.message : `The ${language} source could not be launched.`,
            );
        }
      },
    });
  });
  options.onCommandsChange?.(options.filePath, commands);
  return {
    dispose() {
      disposed = true;
      disposeObservers();
      registrations.forEach((registration) => registration.dispose());
      options.onCommandsChange?.(options.filePath, []);
    },
  };
}
