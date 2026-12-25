import type { LanguageRange } from "@ide/contracts";
import type { PanelLayoutActivityContribution } from "@ide/ui";
import type { ReactNode } from "react";
import type { WorkspaceContextSnapshot } from "../workspace/useWorkspaceController";

export interface StructureWorkspace {
  active: boolean;
  workspaceId: string | null;
  generation: number;
  isCurrent(): boolean;
  reveal(path: string, range: LanguageRange, isCurrent: () => boolean): boolean | Promise<boolean>;
}

export interface StructureView {
  readonly languageId: string;
  render(scope: StructureWorkspace): ReactNode;
}

type ActivityScope = Omit<StructureWorkspace, "isCurrent"> & {
  languageId: string;
  getWorkspaceContext(): WorkspaceContextSnapshot;
};

/** Project the active language through its existing declaration provider. */
export function structureActivity(scope: ActivityScope, contributions: readonly StructureView[]) {
  const views = contributions.filter(({ languageId }) => languageId === scope.languageId);
  const isCurrent = () => {
    const current = scope.getWorkspaceContext();
    return current.workspaceId === scope.workspaceId && current.generation === scope.generation &&
      !current.isSwitching && !current.isMetadataLoading;
  };
  return {
    id: "structure",
    label: "Structure",
    title: "Declarations in the active file",
    content: views.length === 1 ? views[0]!.render({ ...scope, isCurrent }) : (
      <section aria-label="File structure" className="p-3 text-sm">
        <p>Structure is unavailable for the active file.</p>
      </section>
    ),
  } satisfies PanelLayoutActivityContribution;
}
