import type {
  JavaEffectiveProjectContext, JavaProjectContextSettings, KotlinChangeSignatureParameters, KotlinEditPreview,
  RefactorKitCapabilities,
} from "@ide/contracts";
import type { createEditorStore } from "@ide/web-core/state";
import type { EditorViewModel } from "@ide/web-core/view-models";
import { useCallback, useLayoutEffect, useRef, useState, type MutableRefObject } from "react";
import { captureKotlinStyleInputs, kotlinStyleDraftMessage } from "../kotlin-structure/kotlinStyleInputs";
import type { createKotlinReadQueue } from "../kotlin-structure/kotlinReadQueue";
import type { WorkspaceContextSnapshot } from "../workspace/useWorkspaceController";
import { kotlinReviewOffered } from "./kotlinReviewCapabilities";
import { previewMatchesKotlinEdit, type KotlinEditTarget, type KotlinSavedReviewProvider, type KotlinSignatureChange } from "./kotlinSavedReview";
import { kotlinReviewLabels } from "./kotlinReviewLabels";
import { useKotlinSavedMutation, type KotlinSavedMutationServices } from "./useKotlinSavedMutation";

interface SavedReviewDocument {
  path: string;
  text: string;
  dirty: boolean;
  lifetime: symbol;
  version: number;
  buildInputBlock?: string;
  buildInputsRevision?: number;
}

interface KotlinSavedReviewServices extends KotlinSavedMutationServices {
  editorStore: Pick<ReturnType<typeof createEditorStore>, "getState" | "subscribe">;
  editorViewModel: Pick<EditorViewModel, "bufferLifetime" | "reviewSavedBuffers">;
  kotlinReviewRuntime: string | null;
  currentKotlinReviewRuntime: MutableRefObject<{ identity: string | null; capabilities: RefactorKitCapabilities | null }>;
  kotlinDefinitionSettings: MutableRefObject<JavaProjectContextSettings>;
  currentKotlinProjectContext: MutableRefObject<JavaEffectiveProjectContext | null>;
  kotlinStyleInputRevisions: MutableRefObject<Map<string, number>>;
  runKotlinQuery: ReturnType<typeof createKotlinReadQueue>["run"];
  getWorkspaceContext(): WorkspaceContextSnapshot;
  getKotlinProjectContextRevision(): number;
  readKotlinStructureDocument(): SavedReviewDocument | null;
  provider: KotlinSavedReviewProvider;
}

export function useKotlinSavedReviewController(services: KotlinSavedReviewServices) {
  const {
    editorStore, editorViewModel, readSavedSource, javaWritesInProgressRef, kotlinReviewRuntime,
    currentKotlinReviewRuntime, kotlinDefinitionSettings, currentKotlinProjectContext, kotlinStyleInputRevisions,
    runKotlinQuery, getWorkspaceContext, getKotlinProjectContextRevision, readKotlinStructureDocument, provider,
  } = services;
  const kotlinEditSequence = useRef(0);
  const [kotlinEditReview, setKotlinEditReview] = useState<{
    id: number;
    path: string;
    title: string;
    operation: KotlinEditPreview["operation"];
    isCurrent(): boolean;
    reportStaleBuffers(): void;
    loadParameters?(): Promise<KotlinChangeSignatureParameters>;
    preview(name: string, acceptExternalConsumerRisk: boolean, signature?: KotlinSignatureChange): Promise<KotlinEditPreview>;
    apply(preview: KotlinEditPreview): Promise<void>;
  }>();
  useLayoutEffect(() => {
    if (!kotlinEditReview) return;
    const retireObsoleteReview = () => {
      if (kotlinEditSequence.current !== kotlinEditReview.id || kotlinEditReview.isCurrent()) return;
      kotlinEditSequence.current += 1;
      setKotlinEditReview(current => current === kotlinEditReview ? undefined : current);
      kotlinEditReview.reportStaleBuffers();
    };
    retireObsoleteReview();
    return editorStore.subscribe(retireObsoleteReview);
  }, [kotlinEditReview, kotlinReviewRuntime, editorStore]);
  const [kotlinEditUndo, setKotlinEditUndo] = useState<{
    label: string;
    isCurrent(): boolean;
    undo(): Promise<void>;
  }>();
  const [kotlinEditNotice, setKotlinEditNotice] = useState<{
    isCurrent(): boolean;
    message: string;
    error?: boolean;
    pending?: true;
  }>();
  const writeKotlinEdit = useKotlinSavedMutation(services);
  const reviewKotlinEdit = useCallback((path: string, target: KotlinEditTarget) => {
    const source = readKotlinStructureDocument();
    const { workspaceId, generation, isSwitching, isMetadataLoading } = getWorkspaceContext();
    const { identity: runtime, capabilities } = currentKotlinReviewRuntime.current;
    if (!workspaceId || isSwitching || isMetadataLoading || javaWritesInProgressRef.current || source?.path !== path ||
        !path.endsWith(".kt") || source.buildInputBlock || !runtime ||
        !kotlinReviewOffered(capabilities?.methods, target.operation, capabilities?.languageKernel?.schema)) return;
    const id = ++kotlinEditSequence.current;
    const projectRevision = getKotlinProjectContextRevision();
    const settings = kotlinDefinitionSettings.current;
    const context = currentKotlinProjectContext.current;
    const inWorkspace = () => {
      const workspace = getWorkspaceContext();
      return workspace.workspaceId === workspaceId && workspace.generation === generation &&
        !workspace.isSwitching && !workspace.isMetadataLoading;
    };
    const sameBuffer = () => inWorkspace() && editorStore.getState().activeFilePath === path &&
      editorViewModel.bufferLifetime(path) === source.lifetime;
    const isCurrent = () => {
      const document = readKotlinStructureDocument();
      return kotlinEditSequence.current === id && sameBuffer() &&
        currentKotlinReviewRuntime.current.identity === runtime &&
        getKotlinProjectContextRevision() === projectRevision &&
        kotlinDefinitionSettings.current === settings && currentKotlinProjectContext.current === context &&
        document?.path === path && document.version === source.version && document.text === source.text &&
        !document.buildInputBlock && document.buildInputsRevision === source.buildInputsRevision;
    };
    const requestId = `kotlin-edit-${id}`;
    const labels = kotlinReviewLabels[target.operation];
    const request = {
      workspaceId, workspaceGeneration: generation, requestId, path, text: source.text,
      projectPath: settings.projectPath, sdkHome: settings.sdkHome, mavenRepository: settings.mavenRepository,
      activeMavenProfiles: settings.activeMavenProfiles, inactiveMavenProfiles: settings.inactiveMavenProfiles,
    };
    const operationContext = context?.status === "available" ? {
      ...settings,
      snapshotHash: context.snapshotHash,
      contextHash: context.contextHash,
      contextSchemaVersion: context.schemaVersion,
      platformIdentities: context.sdk.map(sdk => sdk.identitySha256),
    } : undefined;
    let approval: { preview: KotlinEditPreview; verifySaved(): void } | undefined;
    let verifyParameterBuffers: (() => void) | undefined;
    let verifyReviewBuffers: (() => void) | undefined;
    const savedBuffersAreCurrent = () => {
      try {
        verifyReviewBuffers?.();
        return true;
      } catch {
        return false;
      }
    };

    const { operation } = target;
    const readsParameters = operation === "changeSignature.reorderParameters" ||
      operation === "changeSignature.addParameter" || operation === "changeSignature.removeParameter" ||
      operation === "changeSignature.changeParameterType";
    setKotlinEditReview({
      id, path, title: labels.title, operation: target.operation,
      isCurrent: () => isCurrent() && savedBuffersAreCurrent(),
      reportStaleBuffers() {
        if (savedBuffersAreCurrent() || !sameBuffer()) return;
        const retiredRevision = kotlinEditSequence.current;
        setKotlinEditNotice({ isCurrent: () => kotlinEditSequence.current === retiredRevision && sameBuffer(),
          message: "Editor buffers changed after the review started. Reopen the Kotlin review.", error: true });
      },
      loadParameters: readsParameters ? async () => {
        if (!operationContext || source.dirty || !isCurrent())
          throw new Error("Synchronize the saved Kotlin project before reading parameters.");
        const verifySaved = editorViewModel.reviewSavedBuffers();
        verifySaved();
        verifyReviewBuffers = verifySaved;
        const result = await runKotlinQuery(() => {
          verifySaved();
          return provider.readParameters(request, operationContext, target.position, operation);
        }, isCurrent);
        verifySaved();
        if (!isCurrent() || result.requestId !== requestId || result.path !== path)
          throw new Error("The saved Kotlin parameter list is no longer current.");
        verifyParameterBuffers = verifySaved;
        return result;
      } : undefined,
      async preview(name, acceptExternalConsumerRisk, signature) {
        approval = undefined;
        const style = operation === "formatFile" || operation === "organizeImports"
          ? captureKotlinStyleInputs(path, settings.projectPath, kotlinStyleInputRevisions.current, editorStore.getState)
          : undefined;
        const verifyStyle = () => {
          const dirtyStyle = style?.dirtyPath();
          if (dirtyStyle) throw new Error(kotlinStyleDraftMessage(dirtyStyle));
          if (style && !style.isCurrent()) throw new Error("The Kotlin project style changed. Preview the edit again.");
        };
        verifyStyle();
        if (source.dirty) throw new Error("Save the modified project files and reopen the Kotlin review.");
        if (!operationContext)
          throw new Error("Synchronize the project in Java Project and reopen the Kotlin review.");
        const verifyBuffers = readsParameters ? verifyParameterBuffers : editorViewModel.reviewSavedBuffers();
        if (!verifyBuffers) throw new Error("Reopen the Kotlin review to read the current parameters.");
        const verifySaved = () => {
          verifyStyle();
          verifyBuffers();
        };
        const verifyCurrent = () => {
          if (!isCurrent()) throw new Error("The saved source is no longer current. Reopen the Kotlin review.");
          verifySaved();
        };
        verifyCurrent();
        verifyReviewBuffers = verifySaved;
        const input = { target, name, acceptExternalConsumerRisk, signature };
        const result = await runKotlinQuery(() => {
          verifyCurrent();
          return provider.preview(request, operationContext, input);
        }, isCurrent);
        verifyCurrent();
        if (!previewMatchesKotlinEdit(result, request, input))
          throw new Error("RefactorKit returned a preview for a different Kotlin edit.");
        approval = { preview: result, verifySaved };
        return result;
      },
      async apply(preview) {
        if (!preview.canApply || !isCurrent() || !operationContext ||
            approval?.preview !== preview)
          throw new Error("Review the current saved Kotlin edit before applying it.");
        const { verifySaved } = approval;
        verifySaved();
        approval = undefined;
        const destination = preview.operation === "moveDeclaration" ? preview.destination : undefined;
        const affectedPaths = "affectedFiles" in preview ? preview.affectedFiles : undefined;
        const { result, warning, messages } = await writeKotlinEdit(path, source.text, inWorkspace, () => {
          if (!isCurrent()) throw new Error("The Kotlin project context changed. Reopen the review.");
          verifySaved();
          verifyReviewBuffers = undefined;
        }, () => provider.apply(request, operationContext, preview.planId), destination, affectedPaths);
        if (!inWorkspace()) return;
        const committedPath = destination ?? path;
        const activeAt = (filePath: string) => {
          const lifetime = editorViewModel.bufferLifetime(filePath);
          return () => inWorkspace() && Boolean(lifetime) && editorStore.getState().activeFilePath === filePath &&
            editorViewModel.bufferLifetime(filePath) === lifetime;
        };
        const editedPaths = !destination && affectedPaths && affectedPaths.length > 1 ? new Set(affectedPaths) : undefined;
        const committed = editedPaths ? () => {
          const active = editorStore.getState().activeFilePath;
          return inWorkspace() && active !== null && editedPaths.has(active) && Boolean(editorViewModel.bufferLifetime(active));
        } : destination ? activeAt(committedPath) : sameBuffer;
        setKotlinEditReview(undefined);
        setKotlinEditNotice({ isCurrent: committed, message: warning ?? (messages || `${labels.action} applied.`), error: Boolean(warning) });
        setKotlinEditUndo({
          label: labels.undo,
          isCurrent: committed,
          async undo() {
            try {
              if (!committed()) throw new Error("Open a file from the Kotlin edit before undoing.");
              const verifySaved = editorViewModel.reviewSavedBuffers();
              const document = editedPaths ? undefined : readKotlinStructureDocument();
              if (!editedPaths && (!document || document.dirty || document.path !== committedPath))
                throw new Error("Save modified files before undoing the Kotlin edit.");
              const saved = document ? { filePath: document.path, content: document.text }
                : await readSavedSource(committedPath);
              if (saved.filePath !== committedPath) throw new Error("Could not verify the saved Kotlin edit source.");
              const text = saved.content;
              verifySaved();
              if (!committed()) throw new Error("Open a file from the Kotlin edit before undoing.");
              const { warning, messages } = await writeKotlinEdit(committedPath, text, inWorkspace,
                () => {
                  if (!committed()) throw new Error("Open a file from the Kotlin edit before undoing.");
                  verifySaved();
                },
                () => provider.rollback({ ...request, path: committedPath, text }, operationContext, result.transactionId),
                destination ? path : undefined, affectedPaths);
              if (inWorkspace()) {
                setKotlinEditUndo(undefined);
                setKotlinEditNotice({ isCurrent: destination ? activeAt(path) : committed,
                  message: warning ?? [`${labels.action} undone.`, messages].filter(Boolean).join(" "), error: Boolean(warning) });
              }
            } catch (cause) {
              if (inWorkspace()) setKotlinEditNotice({ isCurrent: committed, error: true,
                message: cause instanceof Error ? cause.message : String(cause) });
            }
          },
        });
      },
    });
  }, [getWorkspaceContext, getKotlinProjectContextRevision, readKotlinStructureDocument, runKotlinQuery, writeKotlinEdit,
    currentKotlinReviewRuntime, kotlinDefinitionSettings, currentKotlinProjectContext,
    javaWritesInProgressRef, editorStore, editorViewModel, kotlinStyleInputRevisions, readSavedSource, provider]);

  const retireKotlinEditReview = useCallback(() => {
    kotlinEditSequence.current += 1;
    setKotlinEditReview(undefined);
  }, []);
  const getKotlinEditRevision = useCallback(() => kotlinEditSequence.current, []);
  return {
    kotlinEditReview, kotlinEditUndo, kotlinEditNotice, setKotlinEditNotice,
    reviewKotlinEdit, retireKotlinEditReview, getKotlinEditRevision,
  };
}
