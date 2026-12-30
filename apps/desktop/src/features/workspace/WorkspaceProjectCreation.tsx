import { useId, useState } from "react";
import type {
  JavaProjectBuildSystem,
  JavaProjectContextAuthority,
  JavaProjectLayout,
  PolyglotProjectScaffoldResult,
  PolyglotScaffoldLanguage,
} from "@ide/contracts";
import type { JavaProjectScaffoldPort, PolyglotProjectScaffoldPort } from "@ide/web-core";
import { Button, ModalDialog } from "@ide/ui";
import { JavaProjectScaffoldDialog } from "../refactorkit-java-project-model/JavaProjectScaffoldDialog";
import { PolyglotProjectScaffoldDialog } from "./PolyglotProjectScaffoldDialog";

type Props = JavaProjectContextAuthority & {
  workspaceName: string;
  javaScaffold: JavaProjectScaffoldPort;
  polyglotScaffold?: PolyglotProjectScaffoldPort;
  getWorkspaceContext: React.ComponentProps<typeof JavaProjectScaffoldDialog>["getWorkspaceContext"];
  adoptJavaProject(path: string, authority: JavaProjectContextAuthority): Promise<void>;
  adoptPolyglotProject?(result: PolyglotProjectScaffoldResult): Promise<void>;
  canStartJava: boolean;
  openXcom?: () => void;
  close(): void;
};

const POLYGLOT_STARTERS: ReadonlyArray<{
  id: PolyglotScaffoldLanguage;
  label: string;
}> = [
  { id: "nodejs", label: "Node.js / TypeScript" },
  { id: "rust", label: "Rust (Cargo)" },
  { id: "python", label: "Python (pytest)" },
  { id: "go", label: "Go (go.mod)" },
  { id: "dotnet", label: "C# (.NET)" },
  { id: "cmake", label: "C / C++ (CMake)" },
];

export function WorkspaceProjectCreation(props: Props) {
  const [tool, selectTool] = useState<JavaProjectBuildSystem>();
  const [polyglotLang, setPolyglotLang] = useState<PolyglotScaffoldLanguage | null>(null);
  const [layout, setLayout] = useState<JavaProjectLayout>("single-module");
  const title = useId();
  const description = useId();

  if (tool) {
    return (
      <JavaProjectScaffoldDialog
        open
        buildSystem={tool}
        layout={layout}
        onLayoutChange={setLayout}
        workspaceId={props.workspaceId}
        generation={props.generation}
        port={props.javaScaffold}
        getWorkspaceContext={props.getWorkspaceContext}
        onCreated={props.adoptJavaProject}
        onClose={props.close}
      />
    );
  }

  if (polyglotLang && props.polyglotScaffold && props.adoptPolyglotProject) {
    return (
      <PolyglotProjectScaffoldDialog
        language={polyglotLang}
        workspaceId={props.workspaceId}
        generation={props.generation}
        workspaceName={props.workspaceName}
        port={props.polyglotScaffold}
        getWorkspaceContext={props.getWorkspaceContext}
        onCreated={props.adoptPolyglotProject}
        onBack={() => setPolyglotLang(null)}
        onClose={props.close}
      />
    );
  }

  const openXcom = props.openXcom;
  const hasPolyglot = Boolean(props.polyglotScaffold && props.adoptPolyglotProject);

  return (
    <ModalDialog
      labelledBy={title}
      describedBy={description}
      initialFocusSelector="button:enabled"
      onDismiss={props.close}
    >
      <div className="space-y-4">
        <div>
          <h2 id={title} className="text-lg font-semibold">
            New Project
          </h2>
          <p id={description} className="mt-1 text-sm text-[var(--text-secondary)]">
            Starter projects are created inside {props.workspaceName}.
          </p>
        </div>

        <div className="space-y-1.5">
          <p className="text-xs font-medium uppercase tracking-wide text-[var(--text-secondary)]">
            JVM & Game SDK
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              disabled={!props.canStartJava}
              onClick={() => selectTool("maven")}
            >
              Maven
            </Button>
            <Button
              variant="secondary"
              disabled={!props.canStartJava}
              onClick={() => selectTool("gradle")}
            >
              Gradle
            </Button>
            {openXcom && (
              <Button
                variant="secondary"
                onClick={() => {
                  props.close();
                  openXcom();
                }}
              >
                XCOM 2
              </Button>
            )}
          </div>
          {!props.canStartJava && (
            <p role="status" className="text-sm">
              Wait for the current Java Project operation to finish.
            </p>
          )}
        </div>

        {hasPolyglot ? (
          <div className="space-y-1.5">
            <p className="text-xs font-medium uppercase tracking-wide text-[var(--text-secondary)]">
              Polyglot Native & Scripting
            </p>
            <div className="flex flex-wrap gap-2">
              {POLYGLOT_STARTERS.map((starter) => (
                <Button
                  key={starter.id}
                  variant="secondary"
                  onClick={() => setPolyglotLang(starter.id)}
                >
                  {starter.label}
                </Button>
              ))}
            </div>
          </div>
        ) : null}

        <div className="flex justify-end border-t border-[var(--border-default)] pt-3">
          <Button variant="secondary" onClick={props.close}>
            Cancel
          </Button>
        </div>
      </div>
    </ModalDialog>
  );
}
