import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { JavaLspRefactoringCapabilities } from "@ide/contracts";
import type { EditorViewModel, JavaLspRefactoringPort } from "@ide/web-core";
import type { JavaEditorFileActions } from "@ide/ui";
import type { JavaProjectContextController } from "../refactorkit-java-project-model/useJavaProjectContextController";
import type { WorkspaceContextSnapshot } from "../workspace/useWorkspaceController";
import {
  javaLspReviewCapability, requiresSynchronizedJavaProject,
  type JavaLspRefactoringIntent, type JavaLspReviewAuthority,
} from "./javaLspReviewRequest";

type DiscoveryScope = Parameters<JavaLspRefactoringPort["getCapabilities"]>[0];
type Project = Pick<JavaProjectContextController, "settings" | "context" | "getContextRevision">;
type Editor = Pick<EditorViewModel, "activeFilePath" | "captureEditorBuffers">;

interface Review {
  id: number;
  intent: JavaLspRefactoringIntent;
  authority: JavaLspReviewAuthority;
  verifyTarget(): void;
}

interface Dependencies {
  workspaceId: string | null;
  generation: number;
  sdkHome: string;
  isActivatingWorkspace: boolean;
  getWorkspaceContext(): WorkspaceContextSnapshot;
  projectRef: Readonly<{ current: Project }>;
  isWriting: RefObject<boolean>;
  port: JavaLspRefactoringPort;
  editor: Editor;
}

function unavailableCapabilities(error: unknown): JavaLspRefactoringCapabilities {
  return {
    available: false, serverVersion: null, changeVisibility: false,
    extractParameter: false, extractSuperclass: false,
    detail: error instanceof Error ? error.message : "RefactorKit LSP is unavailable.",
  };
}

function useJavaLspDiscovery(port: JavaLspRefactoringPort, scope: DiscoveryScope | null) {
  const [discovery, setDiscovery] = useState<{ scope: DiscoveryScope; capabilities: JavaLspRefactoringCapabilities }>();
  useEffect(() => {
    if (!scope) return;
    let active = true;
    const publish = (capabilities: JavaLspRefactoringCapabilities) => {
      if (active) setDiscovery({ scope, capabilities });
    };
    void port.getCapabilities(scope).then(publish, error => publish(unavailableCapabilities(error)));
    return () => { active = false; };
  }, [scope, port]);
  return discovery?.scope === scope ? discovery.capabilities : null;
}

export function useJavaLspReviewController({
  workspaceId, generation, sdkHome, isActivatingWorkspace, getWorkspaceContext,
  projectRef, isWriting, port, editor,
}: Dependencies) {
  const selectedSdk = sdkHome.trim();
  const scope = useMemo(() => workspaceId && selectedSdk && !isActivatingWorkspace
    ? { workspaceId, generation, sdkHome: selectedSdk } : null,
  [workspaceId, generation, selectedSdk, isActivatingWorkspace]);
  const capabilities = useJavaLspDiscovery(port, scope);
  const latest = useRef({ scope, capabilities });
  useLayoutEffect(() => {
    latest.current = { scope, capabilities };
    return () => { latest.current = { scope: null, capabilities: null }; };
  }, [scope, capabilities]);

  const sequence = useRef(0);
  const [review, setReview] = useState<Review | null>(null);
  useEffect(() => {
    setReview(current => current?.authority.workspaceId === workspaceId &&
      current.authority.generation === generation ? current : null);
  }, [workspaceId, generation]);
  const getContext = useCallback(() => {
    const workspace = getWorkspaceContext();
    const project = projectRef.current;
    return {
      workspaceId: workspace.workspaceId, generation: workspace.generation,
      isSwitching: workspace.isSwitching || workspace.isMetadataLoading,
      isWriting: isWriting.current === true,
      projectPath: project.settings.projectPath, sdkHome: project.settings.sdkHome,
      contextRevision: project.getContextRevision(), contextAvailable: project.context?.status === "available",
    };
  }, [getWorkspaceContext, projectRef, isWriting]);

  const open = useCallback<NonNullable<JavaEditorFileActions["reviewLsp"]>>((operation, document, cursor, selection) => {
    const context = getContext();
    if (!scope || scope !== latest.current.scope ||
        !latest.current.capabilities?.[javaLspReviewCapability[operation]] ||
        context.isSwitching || context.isWriting ||
        context.workspaceId !== scope.workspaceId || context.generation !== scope.generation ||
        context.sdkHome.trim() !== scope.sdkHome ||
        (requiresSynchronizedJavaProject(operation) && !context.contextAvailable) ||
        editor.activeFilePath !== document.path || !document.path.toLowerCase().endsWith(".java"))
      throw new Error("The Java editor action is stale or RefactorKit LSP is unavailable.");

    const captured = editor.captureEditorBuffers();
    const target = captured.documents.find(buffer => buffer.path === document.path);
    if (!target || target.text !== document.text)
      throw new Error("The selected Java buffer changed. Reopen this operation.");

    const id = ++sequence.current;
    setReview({
      id, intent: { operation, document, cursor, selection },
      authority: {
        workspaceId: scope.workspaceId, generation: scope.generation,
        projectPath: context.projectPath, sdkHome: context.sdkHome, contextRevision: context.contextRevision,
      },
      verifyTarget() {
        if (id !== sequence.current || scope !== latest.current.scope ||
            latest.current.capabilities?.[javaLspReviewCapability[operation]] !== true)
          throw new Error("The Java LSP review is no longer available. Reopen this operation.");
        if (!captured.isDocumentCurrent(document.path))
          throw new Error("The selected Java buffer changed. Reopen this operation.");
      },
    });
  }, [scope, editor, getContext]);

  const close = useCallback((id: number) => {
    if (sequence.current === id) sequence.current += 1;
    setReview(current => current?.id === id ? null : current);
  }, []);
  return { capabilities, review, open, close, getContext };
}
