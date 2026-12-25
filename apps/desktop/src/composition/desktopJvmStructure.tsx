import type { ComponentProps } from "react";
import { readKotlinDraftOutline, readKotlinScriptDraftOutline, readKotlinStructure } from "@ide/tauri-adapters";
import type { StructureView, StructureWorkspace } from "../features/document-structure/structureActivity";
import { JavaStructurePanel } from "../features/java/JavaStructurePanel";
import { KotlinStructurePanel } from "../features/kotlin-structure/KotlinStructurePanel";
import type { createKotlinReadQueue } from "../features/kotlin-structure/kotlinReadQueue";

type JavaPanel = Omit<ComponentProps<typeof JavaStructurePanel>, keyof StructureWorkspace>;

export function javaStructureView(props: JavaPanel): StructureView {
  return { languageId: "java", render: (scope) => <JavaStructurePanel {...props} {...scope} /> };
}

type KotlinPanel = Omit<ComponentProps<typeof KotlinStructurePanel>,
  "active" | "workspaceId" | "workspaceGeneration" | "isWorkspaceCurrent" | "reveal" |
  "read" | "readProjectDraft" | "readScriptDraft">;

interface KotlinOutlineProvider {
  compilerRevision: number;
  reads: ReturnType<typeof createKotlinReadQueue>["run"];
  scriptCancellation: boolean;
  draftCancellation: boolean;
  projectDraft: boolean;
  scriptDraft: boolean;
}

export function kotlinStructureView(panel: KotlinPanel, provider: KotlinOutlineProvider): StructureView {
  return {
    languageId: "kotlin",
    render: ({ active, workspaceId, generation, isCurrent, reveal }) => (
      <KotlinStructurePanel
        {...panel}
        key={provider.compilerRevision}
        active={active}
        workspaceId={workspaceId}
        workspaceGeneration={generation}
        isWorkspaceCurrent={isCurrent}
        reveal={reveal}
        read={(request, current, signal) =>
          provider.reads(() => readKotlinStructure(request, provider.scriptCancellation ? signal : undefined), current)}
        readProjectDraft={provider.projectDraft ? (request, version, companions, current, signal, savedText) =>
          provider.reads(() => readKotlinDraftOutline({ ...request, text: savedText },
            { text: request.text, version, companions }, provider.draftCancellation ? signal : undefined), current) : undefined}
        readScriptDraft={provider.scriptDraft ? (request, version, current, signal, savedText) =>
          provider.reads(() => readKotlinScriptDraftOutline({ ...request, text: savedText },
            { text: request.text, version }, provider.scriptCancellation ? signal : undefined), current) : undefined}
      />
    ),
  };
}
