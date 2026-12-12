import { useMemo } from "react";
import { TauriJavaDatabaseAdapter } from "@ide/tauri-adapters/java-database-tauri";
import { TauriKeyValueDatabaseAdapter } from "@ide/tauri-adapters/key-value-database-tauri";
import { DatabaseProviderCatalog } from "@ide/web-core/database/DatabaseProviderCatalog";
import { DatabaseTransitionGuard } from "@ide/web-core/database/DatabaseTransitionGuard";
import { JavaDatabaseFeature } from "../features/java-database/JavaDatabaseFeature";
import { jdbcDatabaseProvider } from "../features/java-database/jdbcDatabaseProvider";
import { DatabaseWorkbench } from "../features/database/DatabaseWorkbench";
import { LocalKeyBrowser } from "../features/database/LocalKeyBrowser";
import { localKeyValueProvider } from "../features/database/localKeyValueProvider";

const catalog = new DatabaseProviderCatalog([jdbcDatabaseProvider, localKeyValueProvider]);
const jdbc = new TauriJavaDatabaseAdapter();
const keys = new TauriKeyValueDatabaseAdapter();

export function createDatabaseTransitionGuard(): DatabaseTransitionGuard {
  return new DatabaseTransitionGuard(catalog);
}

interface Props {
  workspaceId: string | null;
  generation: number;
  jdkHome: string;
  workspaceSwitching: boolean;
  guard: DatabaseTransitionGuard;
}

/** Composes the bundled database providers while keeping their sessions independent. */
export function DatabaseFeature({ workspaceId, generation, jdkHome, workspaceSwitching, guard }: Props): JSX.Element {
  const reportJdbc = useMemo(() => guard.reporter(jdbcDatabaseProvider.id), [guard]);
  return <DatabaseWorkbench catalog={catalog} views={{
    [jdbcDatabaseProvider.id]: <JavaDatabaseFeature port={jdbc} workspaceId={workspaceId} generation={generation}
      jdkHome={jdkHome} workspaceSwitching={workspaceSwitching} onTransitionBlockReason={reportJdbc} />,
    [localKeyValueProvider.id]: <LocalKeyBrowser port={keys} workspaceId={workspaceId} generation={generation}
      workspaceSwitching={workspaceSwitching} />,
  }} />;
}
