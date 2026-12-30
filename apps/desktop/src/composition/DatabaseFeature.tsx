import { useEffect, useMemo, useState } from "react";
import { TauriJavaDatabaseAdapter } from "@ide/tauri-adapters/java-database-tauri";
import { TauriKeyValueDatabaseAdapter } from "@ide/tauri-adapters/key-value-database-tauri";
import { TauriMongoMetadataAdapter } from "@ide/tauri-adapters/mongodb-metadata-tauri";
import type { DatabaseProviderDescriptor } from "@ide/contracts";
import { DatabaseProviderCatalog } from "@ide/web-core/database/DatabaseProviderCatalog";
import { DatabaseTransitionGuard } from "@ide/web-core/database/DatabaseTransitionGuard";
import { JavaDatabaseFeature } from "../features/java-database/JavaDatabaseFeature";
import { jdbcDatabaseProvider } from "../features/java-database/jdbcDatabaseProvider";
import { DatabaseWorkbench } from "../features/database/DatabaseWorkbench";
import { LocalKeyBrowser } from "../features/database/LocalKeyBrowser";
import { LocalMongoMetadataBrowser } from "../features/database/LocalMongoMetadataBrowser";
import { localKeyValueProvider } from "../features/database/localKeyValueProvider";

const catalog = new DatabaseProviderCatalog([jdbcDatabaseProvider, localKeyValueProvider]);
const localMongo: DatabaseProviderDescriptor = {
  id: "local-mongodb", label: "MongoDB (local)", paradigms: ["document"],
  capabilities: ["connection", "metadata", "document-sample", "document-lookup", "index-inspection", "query", "cancellation"],
};
const optionalMongoCatalog = new DatabaseProviderCatalog([...catalog.providers, localMongo]);
const jdbc = new TauriJavaDatabaseAdapter();
const keys = new TauriKeyValueDatabaseAdapter();
const mongo = new TauriMongoMetadataAdapter();

export function createDatabaseTransitionGuard(): DatabaseTransitionGuard {
  return new DatabaseTransitionGuard(catalog);
}

interface Props {
  workspaceId: string | null;
  generation: number;
  authorityRevision?: number;
  jdkHome: string;
  workspaceSwitching: boolean;
  guard: DatabaseTransitionGuard;
  visible?: boolean;
}

/** Composes the bundled database providers while keeping their sessions independent. */
export function DatabaseFeature({ workspaceId, generation, authorityRevision, jdkHome, workspaceSwitching, guard, visible = true }: Props): JSX.Element {
  const reportJdbc = useMemo(() => guard.reporter(jdbcDatabaseProvider.id), [guard]);
  const [mongoAvailable, setMongoAvailable] = useState(false);
  useEffect(() => {
    let active = true;
    void mongo.available().then((available) => { if (active) setMongoAvailable(available); });
    return () => { active = false; };
  }, []);
  return <DatabaseWorkbench catalog={mongoAvailable ? optionalMongoCatalog : catalog} views={{
    [jdbcDatabaseProvider.id]: active => <JavaDatabaseFeature port={jdbc} workspaceId={workspaceId} generation={generation}
      visible={visible && active} jdkHome={jdkHome} workspaceSwitching={workspaceSwitching} onTransitionBlockReason={reportJdbc} />,
    [localKeyValueProvider.id]: <LocalKeyBrowser port={keys} workspaceId={workspaceId} generation={generation}
      workspaceSwitching={workspaceSwitching} />,
    [localMongo.id]: <LocalMongoMetadataBrowser port={mongo} available={mongoAvailable}
      workspaceId={workspaceId} generation={generation} authorityRevision={authorityRevision}
      workspaceSwitching={workspaceSwitching} />,
  }} />;
}
