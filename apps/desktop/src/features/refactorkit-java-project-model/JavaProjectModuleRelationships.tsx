import { useMemo, useState } from "react";
import type { JavaProjectModule } from "@ide/contracts";
import { Button } from "@ide/ui";
import {
  javaProjectModuleRelationships,
  type JavaProjectSourceSetChoice,
} from "./javaProjectModuleRelationships";

interface Props {
  modules: readonly JavaProjectModule[];
  selected: JavaProjectSourceSetChoice;
  effective: boolean;
  disabled: boolean;
  selectSourceSet(choice: JavaProjectSourceSetChoice): void;
}

type Relationships = ReturnType<typeof javaProjectModuleRelationships>["dependencies"];
const pageSize = 100;

function moduleLabel(module: JavaProjectModule): string {
  if (module.buildRoot !== undefined && module.projectPath !== undefined) {
    return `${module.name} [${module.buildRoot} ${module.projectPath}]`;
  }
  return `${module.name} [${module.root || "project root"}]`;
}

function RelationshipList({
  heading, rows, empty, disabled, selectSourceSet,
}: {
  heading: string;
  rows: Relationships;
  empty: string;
  disabled: boolean;
  selectSourceSet: Props["selectSourceSet"];
}) {
  const [limit, setLimit] = useState(pageSize);
  return (
    <section aria-label={heading} className="mt-3">
      <h4 className="font-medium">{heading} ({rows.length})</h4>
      {rows.length ? (
        <ul className="mt-1 space-y-2">
          {rows.slice(0, limit).map(({ moduleId, module, scope, sourceSetId, selection }, index) => {
            const label = module ? moduleLabel(module) : moduleId;
            return (
              <li key={index} className="break-all">
                <span>{label}{sourceSetId && ` · ${sourceSetId}`} · {scope}</span>
                {selection && (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    className="ml-2"
                    disabled={disabled}
                    onClick={() => selectSourceSet(selection)}
                  >
                    Inspect {label} · {selection.set.id}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      ) : <p className="text-[var(--text-muted)]">{empty}</p>}
      {limit < rows.length && (
        <Button type="button" variant="secondary" size="sm" onClick={() => setLimit(n => n + pageSize)}>
          Show more {heading.toLowerCase()}
        </Button>
      )}
    </section>
  );
}

export function JavaProjectModuleRelationships({ modules, selected, effective, disabled, selectSourceSet }: Props) {
  const [open, setOpen] = useState(false);
  const relationships = useMemo(() => {
    if (!open) return;
    if (!effective) return { dependencies: selected.set.moduleDependencies, dependents: [] };
    return javaProjectModuleRelationships(modules, selected);
  }, [open, effective, modules, selected]);
  return (
    <details className="mt-3" onToggle={event => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer font-medium">Module relationships</summary>
      {relationships && (
        <>
          {effective && (
            <p className="mt-1 text-[var(--text-muted)]">
              The resolved relationships can include transitive dependencies.
            </p>
          )}
          <RelationshipList
            key={`${selected.key}:outgoing`}
            heading="Dependencies of this source set"
            rows={relationships.dependencies}
            empty="No module dependencies recorded for this source set."
            disabled={disabled}
            selectSourceSet={selectSourceSet}
          />
          {effective && (
            <RelationshipList
              key={`${selected.key}:incoming`}
              heading="Source sets that depend on this module"
              rows={relationships.dependents}
              empty="No source sets in this provider's model record a dependency on this module."
              disabled={disabled}
              selectSourceSet={selectSourceSet}
            />
          )}
        </>
      )}
    </details>
  );
}
