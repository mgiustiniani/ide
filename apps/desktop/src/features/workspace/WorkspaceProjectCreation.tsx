import { useId, useState } from "react";
import type { JavaProjectBuildSystem, JavaProjectContextAuthority, JavaProjectLayout } from "@ide/contracts";
import type { JavaProjectScaffoldPort } from "@ide/web-core";
import { Button, ModalDialog } from "@ide/ui";
import { JavaProjectScaffoldDialog } from "../refactorkit-java-project-model/JavaProjectScaffoldDialog";

type Props = JavaProjectContextAuthority & {
  workspaceName: string;
  javaScaffold: JavaProjectScaffoldPort;
  getWorkspaceContext: React.ComponentProps<typeof JavaProjectScaffoldDialog>["getWorkspaceContext"];
  adoptJavaProject(path: string, authority: JavaProjectContextAuthority): Promise<void>;
  canStartJava: boolean;
  openXcom?: () => void;
  close(): void;
};

export function WorkspaceProjectCreation(props: Props) {
  const [tool, selectTool] = useState<JavaProjectBuildSystem>();
  const [layout, setLayout] = useState<JavaProjectLayout>("single-module");
  const title = useId();
  const description = useId();
  if (tool) {
    return <JavaProjectScaffoldDialog open buildSystem={tool} layout={layout} onLayoutChange={setLayout}
      workspaceId={props.workspaceId} generation={props.generation} port={props.javaScaffold}
      getWorkspaceContext={props.getWorkspaceContext} onCreated={props.adoptJavaProject} onClose={props.close} />;
  }
  const openXcom = props.openXcom;
  return (
    <ModalDialog labelledBy={title} describedBy={description} initialFocusSelector="button:enabled" onDismiss={props.close}>
      <h2 id={title} className="text-lg font-semibold">New Project</h2>
      <p id={description} className="mt-1 text-sm text-[var(--text-secondary)]">
        Java and Kotlin starters are created inside {props.workspaceName}.
      </p>
      <div className="my-4 flex flex-wrap gap-2">
        <Button variant="secondary" disabled={!props.canStartJava} onClick={() => selectTool("maven")}>Maven</Button>
        <Button variant="secondary" disabled={!props.canStartJava} onClick={() => selectTool("gradle")}>Gradle</Button>
        {openXcom && <Button variant="secondary" onClick={() => { props.close(); openXcom(); }}>XCOM 2</Button>}
      </div>
      {!props.canStartJava && <p role="status" className="text-sm">Wait for the current Java Project operation to finish.</p>}
      <div className="flex justify-end"><Button variant="secondary" onClick={props.close}>Cancel</Button></div>
    </ModalDialog>
  );
}
