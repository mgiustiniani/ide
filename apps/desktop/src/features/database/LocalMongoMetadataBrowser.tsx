import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { LocalMongoMetadataController } from "@ide/web-core/database/LocalMongoMetadataController";
import type { MongoMetadataPort } from "@ide/web-core/ports";
import { isMongoDocumentId } from "@ide/contracts";
import { MongoAggregationBuilder } from "./MongoAggregationBuilder";
import { MongoCollectionControls } from "./MongoCollectionControls";
import { MongoDocumentSampleView } from "./MongoDocumentSampleView";
import { MongoIndexCatalogView } from "./MongoIndexCatalogView";
import { displayMongoName } from "./mongoMetadataDisplay";

interface Props {
  port: MongoMetadataPort;
  available: boolean;
  workspaceId: string | null;
  generation: number;
  authorityRevision?: number;
  workspaceSwitching: boolean;
}

const button = "rounded border border-[var(--border-default)] px-3 py-1 text-sm disabled:cursor-not-allowed disabled:opacity-50";
const input = "w-24 ide-field px-2 py-1 text-sm";

/** The provider controls authorization and worker cleanup for local metadata requests. */
export function LocalMongoMetadataBrowser(props: Props): JSX.Element {
  const controller = useMemo(() => new LocalMongoMetadataController(props.port), [props.port]);
  const view = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const latest = useRef(props); latest.current = props;
  const [port, setPort] = useState("27017");
  const [showAggregationBuilder, setShowAggregationBuilder] = useState(false);
  useLayoutEffect(() => {
    const bind = () => controller.setContext(props.available && props.workspaceId && props.authorityRevision && !props.workspaceSwitching
      ? { workspaceId: props.workspaceId, generation: props.generation, authorityRevision: props.authorityRevision } : null);
    const retire = () => controller.setContext(null);
    bind();
    window.addEventListener("pagehide", retire);
    window.addEventListener("pageshow", bind);
    return () => {
      window.removeEventListener("pagehide", retire);
      window.removeEventListener("pageshow", bind);
      retire();
    };
  }, [controller, props.available, props.workspaceId, props.generation, props.authorityRevision, props.workspaceSwitching]);
  const current = () => latest.current.available && !latest.current.workspaceSwitching && Boolean(latest.current.workspaceId) &&
    controller.getSnapshot().context?.workspaceId === latest.current.workspaceId &&
    controller.getSnapshot().context?.generation === latest.current.generation &&
    controller.getSnapshot().context?.authorityRevision === latest.current.authorityRevision;
  const active = current();
  const number = /^\d{1,5}$/u.test(port) ? Number(port) : 0;
  const database = active ? view.database : null;
  const collection = active ? view.collection : null;
  const lookup = collection !== null ? view.lookup : null;
  const inspectingIndexes = collection !== null && view.operation === "listIndexes";
  const names = database !== null ? view.collectionNames : view.hasResult ? view.names : null;
  const metadataKind = database !== null ? "collection" : "database";
  const canBrowse = active && view.trusted && view.status === "idle" && number > 0 && number <= 65535 &&
    (lookup === null || isMongoDocumentId(lookup));
  return <section aria-label="Local MongoDB browser" className="flex h-full min-h-0 flex-col gap-3 overflow-auto p-3 text-sm">
    <h3 className="font-semibold">Local MongoDB</h3>
    {!props.available ? <p role="status">MongoDB browsing is unavailable in this build.</p> : <>
      <p>Browse databases, collections, documents and indexes on 127.0.0.1 with read-only requests.</p>
      <label>Port <input aria-label="Local MongoDB port" className={input} type="text" inputMode="numeric" value={port}
        disabled={!active || view.status !== "idle"} onChange={(event) => { setPort(event.target.value); controller.resetEndpoint(); }} /></label>
      {database !== null ? <div className="flex flex-wrap items-center gap-2">
        <button className={button} type="button" disabled={view.status !== "idle"}
          onClick={() => {
            if (!current()) return;
            if (collection === null) controller.selectDatabase(null);
            else controller.selectCollection(null);
          }}>{collection === null ? "Databases" : "Collections"}</button>
        <h4 className="break-all font-semibold">{collection === null ? `Collections in ${displayMongoName(database).text}`
          : `Collection ${displayMongoName(database).text} / ${displayMongoName(collection).text}`}</h4>
      </div> : null}
      {collection !== null ? <MongoCollectionControls lookup={lookup} inspectingIndexes={inspectingIndexes}
        disabled={view.status !== "idle"}
        onChange={value => { if (current()) controller.setLookup(value); }}
        onInspectIndexes={() => { if (current()) controller.inspectIndexes(); }} /> : null}
      <label><input type="checkbox" checked={active && view.trusted} disabled={!active}
        onChange={(event) => { if (!event.target.checked || current()) controller.setTrusted(event.target.checked); }} /> Trust this local read-only request</label>
      <div className="flex flex-wrap gap-2">
        <button className={button} type="button" disabled={!canBrowse} onClick={() => { if (current()) void controller.browse(number); }}>
          {inspectingIndexes ? "List indexes" : lookup ? "Find document" : collection !== null
            ? "Load document sample" : database !== null ? "List collections" : "List databases"}
        </button>
        <button className={button} type="button" disabled={!active || (view.status !== "preparing" && view.status !== "reading")}
          onClick={() => { if (current()) controller.cancel(); }}>Cancel</button>
        <button className={button} type="button" disabled={!active}
          onClick={() => setShowAggregationBuilder((v) => !v)}>
          {showAggregationBuilder ? "Hide Aggregation Pipeline Builder" : "Aggregation Pipeline Builder"}
        </button>
      </div>
      {active && showAggregationBuilder ? <MongoAggregationBuilder selectedCollection={collection} /> : null}
      {view.status === "preparing" ? <p role="status">Preparing request…</p> : null}
      {view.status === "reading" ? <p role="status">Reading {inspectingIndexes ? "indexes"
        : collection !== null ? "documents" : `${metadataKind} names`}…</p> : null}
      {view.status === "cancelling" ? <p role="status">Waiting for the request to stop…</p> : null}
      {view.status === "cleanup" ? <p role="alert">The request has not been confirmed stopped. <button className={button} type="button" onClick={() => controller.retryCleanup()}>Check cleanup</button></p> : null}
      {active && view.error ? <p role="alert">{view.error}</p> : null}
      {collection !== null && view.sample ? <MongoDocumentSampleView sample={view.sample} lookup={lookup !== null} /> : null}
      {inspectingIndexes && view.indexCatalog ? <MongoIndexCatalogView catalog={view.indexCatalog} /> : null}
      {active && collection === null && names ? names.length
        ? <ul aria-label={database !== null ? "MongoDB collections" : "MongoDB databases"} className="space-y-1">{names.map((name) => {
          const displayed = displayMongoName(name);
          const action = database === null ? "Browse collections in" : "Sample documents in";
          return <li className="break-all font-mono" key={name}><button className={button} type="button"
            aria-label={`${action} ${displayed.text}${displayed.escaped ? " (contains non-printing characters)" : ""}`}
            onClick={() => {
              if (!current()) return;
              if (database === null) controller.selectDatabase(name);
              else controller.selectCollection(name);
            }}>{displayed.text}</button>{displayed.escaped
            ? <span className="ml-2 font-sans text-xs text-[var(--text-secondary)]">Contains non-printing characters</span> : null}</li>;
        })}</ul>
        : <p>No {metadataKind} names were returned.</p> : null}
    </>}
  </section>;
}
