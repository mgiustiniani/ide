import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { KotlinDraftOverlayDocument, KotlinStructureRequest, KotlinStructureResult, LanguageRange } from "@ide/contracts";
import { KotlinCompilerSettingsRequiredError, KotlinProjectJdkRequiredError, KotlinScriptToolchainRequiredError } from "@ide/contracts";
import { kotlinDraftOverlayDocuments, noKotlinDraftCompanions, sameKotlinDraftCompanions, type KotlinDraftBuffer } from "./kotlinDraftOverlay";
import { matchesJvmDraftBases, type KotlinSavedSourceLoader } from "./kotlinSavedSource";

export interface KotlinStructureDocument {
  path: string;
  text: string;
  savedBase?: string;
  lifetime: symbol;
  dirty: boolean;
  bufferDirty: boolean;
  version?: number;
  canCheckDraft?: boolean;
  companions?: readonly KotlinDraftBuffer[] | null;
  buildInputBlock?: string;
  buildInputsRevision?: number;
}

interface Props {
  active: boolean;
  searchRequested?: boolean;
  searchStatus?: "waiting" | "unsupported";
  onSearchReady?(): void;
  workspaceId: string | null;
  workspaceGeneration: number;
  runtimeRevision: string;
  settings: Omit<KotlinStructureRequest, "workspaceId" | "workspaceGeneration" | "path" | "text" | "requestId">;
  document: KotlinStructureDocument | null;
  getCurrentDocument(): KotlinStructureDocument | null;
  getProjectContextRevision?(): number;
  isWorkspaceCurrent(): boolean;
  loadSaved: KotlinSavedSourceLoader;
  openCompilerSettings?(): void;
  openJavaProject?(): void;
  read(request: KotlinStructureRequest, isCurrent: () => boolean, signal: AbortSignal): Promise<KotlinStructureResult | null>;
  savedScriptAvailable?: boolean;
  readScriptDraft?(request: KotlinStructureRequest, version: number, isCurrent: () => boolean,
    signal: AbortSignal, savedText: string): Promise<(KotlinStructureResult & { version: number }) | null>;
  readProjectDraft?(request: KotlinStructureRequest, version: number, companions: readonly KotlinDraftOverlayDocument[],
    isCurrent: () => boolean, signal: AbortSignal, savedText: string): Promise<(KotlinStructureResult & { version: number }) | null>;
  beginReveal(): AbortSignal;
  reveal(path: string, range: LanguageRange, isCurrent: () => boolean): Promise<boolean> | boolean;
}

interface VerifiedOutline {
  outline: KotlinStructureResult;
  savedText: string;
  isCurrent(): boolean;
}

let nextRequest = 0;
const savedSourceChanged = "The saved Kotlin source changed on disk or could not be read. Review the file before reading declarations again.";

export function KotlinStructurePanel(props: Props) {
  const source = props.document;
  const savedBase = source?.bufferDirty ? source.savedBase : source?.text;
  const script = source?.path.endsWith(".kts") === true;
  const projectRevision = script ? undefined : props.getProjectContextRevision?.();
  const standaloneScript = script && !/\.(gradle|main)\.kts$/.test(source.path);
  const sourceSupported = source?.path.endsWith(".kt") === true ||
    (standaloneScript && Boolean(props.savedScriptAvailable || props.readScriptDraft));
  const canCaptureDraft = Boolean(source?.dirty && source.canCheckDraft && source.version !== undefined);
  const scriptDraft = script && canCaptureDraft && Boolean(props.readScriptDraft);
  const projectDraft = !script && canCaptureDraft && Boolean(source?.companions && props.readProjectDraft);
  const draft = scriptDraft || projectDraft;
  const companionsRef = useRef(noKotlinDraftCompanions);
  const captured = projectDraft ? source?.companions ?? noKotlinDraftCompanions : noKotlinDraftCompanions;
  if (!sameKotlinDraftCompanions(companionsRef.current, captured)) companionsRef.current = captured;
  const companions = companionsRef.current;
  const canRead = !props.searchStatus && sourceSupported && !source?.buildInputBlock &&
    (draft || (!source?.dirty && (!script || props.savedScriptAvailable === true)));
  const settingsKey = JSON.stringify(props.settings);
  const scope = useMemo(() => ({
    path: source?.path,
    lifetime: source?.lifetime,
    text: source?.text,
    savedBase,
    dirty: source?.dirty,
    bufferDirty: source?.bufferDirty,
    version: source?.version,
    buildInputsRevision: source?.buildInputsRevision,
    projectRevision,
    canRead,
    draft,
    projectDraft,
    companions,
    active: props.active,
    workspaceId: props.workspaceId,
    generation: props.workspaceGeneration,
    runtimeRevision: props.runtimeRevision,
    settingsKey,
  }), [source?.path, source?.lifetime, source?.text, savedBase, source?.dirty, source?.bufferDirty, source?.version, source?.buildInputsRevision,
    projectRevision, canRead, draft, projectDraft, companions, props.active, props.workspaceId, props.workspaceGeneration,
    props.runtimeRevision, settingsKey]);
  const current = useRef(scope);
  current.current = scope;
  const latestRead = useRef<AbortController>();
  useLayoutEffect(() => () => {
    latestRead.current?.abort();
  }, [scope]);
  const latest = useRef(props);
  latest.current = props;
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  const [state, setState] = useState<{
    scope: typeof scope;
    busy?: boolean;
    result?: VerifiedOutline;
    error?: string;
    needsCompilerSettings?: boolean;
    needsProjectJdk?: boolean;
  }>();
  const visible = state?.scope === scope ? state : undefined;
  const currentScope = () => {
    const document = latest.current.getCurrentDocument();
    return alive.current && current.current === scope && scope.active && latest.current.isWorkspaceCurrent()
      && (script || latest.current.getProjectContextRevision?.() === projectRevision)
      && document?.path === scope.path && document?.lifetime === scope.lifetime
      && scope.canRead && !document?.buildInputBlock && document?.text === scope.text && document?.dirty === scope.dirty
      && document?.bufferDirty === scope.bufferDirty
      && (!scope.bufferDirty || document?.savedBase === scope.savedBase)
      && document?.version === scope.version && document?.buildInputsRevision === scope.buildInputsRevision
      && (!scope.draft || document?.canCheckDraft === true)
      && (!scope.projectDraft || sameKotlinDraftCompanions(scope.companions, document?.companions ?? null));
  };
  const eligible = Boolean(canRead && props.workspaceId &&
    props.settings.sdkHome && props.active);
  const read = async () => {
    if (!eligible || !source || !props.workspaceId || !currentScope()) return;
    latestRead.current?.abort();
    const cancellation = new AbortController();
    latestRead.current = cancellation;
    const currentRead = () => !cancellation.signal.aborted && currentScope();
    const requestId = `kotlin-structure-${++nextRequest}`;
    setState({ scope, busy: true });
    try {
      const request = {
        ...props.settings, workspaceId: props.workspaceId, workspaceGeneration: props.workspaceGeneration,
        requestId, path: source.path, text: source.text,
      };
      let savedText = source.text;
      if (draft) {
        const [saved, companionsMatch] = await Promise.all([
          latest.current.loadSaved(source.path),
          matchesJvmDraftBases(latest.current.loadSaved, companions, currentRead, cancellation.signal),
        ]);
        if (!currentRead()) return;
        if (saved.filePath !== source.path || saved.content !== savedBase || !companionsMatch)
          throw new Error(savedSourceChanged);
        savedText = saved.content;
      }
      let result: KotlinStructureResult | null;
      if (scriptDraft && source.version !== undefined && props.readScriptDraft) {
        result = await props.readScriptDraft(request, source.version, currentRead, cancellation.signal, savedText);
      } else if (projectDraft && source.version !== undefined && props.readProjectDraft) {
        result = await props.readProjectDraft(
          request, source.version, kotlinDraftOverlayDocuments(companions), currentRead, cancellation.signal, savedText,
        );
      } else {
        result = await props.read(request, currentRead, cancellation.signal);
      }
      if (!currentRead()) return;
      if (!result) throw new Error("Kotlin structure is unavailable.");
      if (draft && (!("version" in result) || result.version !== source.version))
        throw new Error("RefactorKit returned Kotlin declarations for a different buffer version.");
      if (result.requestId !== requestId || result.path !== source.path)
        throw new Error("RefactorKit returned Kotlin declarations for a different request.");
      const matches = await matchesJvmDraftBases(latest.current.loadSaved, [{ path: source.path, savedBase: savedText }, ...companions], currentRead, cancellation.signal);
      if (!currentRead()) return;
      if (!matches) throw new Error(savedSourceChanged);
      setState({ scope, result: { outline: result, savedText, isCurrent: currentRead } });
    } catch (error) {
      if (currentRead())
        setState({
          scope, error: error instanceof Error ? error.message : "Kotlin structure is unavailable.",
          needsCompilerSettings: error instanceof KotlinCompilerSettingsRequiredError || error instanceof KotlinScriptToolchainRequiredError,
          needsProjectJdk: error instanceof KotlinProjectJdkRequiredError || error instanceof KotlinScriptToolchainRequiredError,
        });
    }
  };
  const openDeclaration = async (result: VerifiedOutline, range: LanguageRange) => {
    if (!result.isCurrent()) return;
    const signal = props.beginReveal();
    const canReveal = () => !signal.aborted && result.isCurrent();
    const path = result.outline.path;
    const matches = await matchesJvmDraftBases(latest.current.loadSaved, [{ path, savedBase: result.savedText }, ...companions], canReveal, signal);
    if (!canReveal()) return;
    if (!matches) {
      latestRead.current?.abort();
      setState({ scope, error: savedSourceChanged });
      return;
    }
    await latest.current.reveal(path, range, canReveal);
  };
  const result = visible?.result;
  const [filter, setFilter] = useState<{ lifetime: symbol; text: string }>();
  const query = filter && filter.lifetime === source?.lifetime ? filter.text : "";
  const input = useRef<HTMLInputElement>(null);
  const declarations = useRef<HTMLUListElement>(null);
  const queryText = query.trim().toLowerCase();
  const symbols = result?.outline.symbols.filter(symbol =>
    symbol.name.toLowerCase().includes(queryText) || symbol.qualifiedName?.toLowerCase().includes(queryText)) ?? [];
  const searchRead = useRef<() => void>();
  searchRead.current = () => {
    if (!result?.isCurrent() && !visible?.busy) void read();
  };
  useEffect(() => {
    if (!props.active || !props.searchRequested || !input.current) return;
    input.current.focus();
    input.current.select();
    latest.current.onSearchReady?.();
    searchRead.current?.();
  }, [props.active, props.searchRequested]);

  return (
    <section className="space-y-2 p-3 text-sm" aria-label="Kotlin Structure">
      <button type="button" className="rounded border px-2 py-1 disabled:opacity-50"
        disabled={!eligible || visible?.busy} onClick={() => { void read(); }}>
        Read Kotlin declarations
      </button>
      {props.searchStatus === "waiting" ? <p role="status">Waiting for RefactorKit capability discovery…</p>
        : props.searchStatus === "unsupported" ? <p role="alert">RefactorKit does not support declaration search for this Kotlin buffer.</p>
        : !sourceSupported ? <p>Open a supported Kotlin file.</p>
        : source?.buildInputBlock ? <p>{source.buildInputBlock}</p>
        : source?.dirty && !draft ? <p>{script ? "Save the Kotlin script before reading declarations."
          : "Save the modified Java and Kotlin files in this project before reading declarations."}</p>
        : script && !source?.dirty && !props.savedScriptAvailable ? <p>This runtime provides Kotlin script declarations for drafts only.</p>
        : !props.settings.sdkHome ? <p>Select a project JDK in Java Project.</p> : null}
      {!props.searchStatus && sourceSupported && source && (
        <input ref={input} type="search" aria-label="Filter Kotlin declarations" aria-controls={result ? "kotlin-structure-declarations" : undefined}
          placeholder="Filter Kotlin declarations" value={query} spellCheck={false}
          className="w-full rounded border border-[var(--border-default)] bg-[var(--surface-editor)] px-2 py-1"
          onChange={event => setFilter({ lifetime: source.lifetime, text: event.target.value })}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || !result || !symbols.length) return;
            if (event.key === "ArrowDown") {
              event.preventDefault();
              declarations.current?.querySelector("button")?.focus();
            } else if (event.key === "Enter") {
              event.preventDefault();
              void openDeclaration(result, symbols[0].range).catch(() => undefined);
            }
          }} />
      )}
      {visible?.busy && <p role="status">Reading Kotlin declarations…</p>}
      {visible?.error && <p role="alert">{visible.error}</p>}
      {visible?.needsCompilerSettings && props.openCompilerSettings && (
        <button type="button" className="underline" onClick={props.openCompilerSettings}>Open Kotlin compiler settings</button>
      )}
      {visible?.needsProjectJdk && props.openJavaProject && (
        <button type="button" className="underline" onClick={props.openJavaProject}>Open Java Project</button>
      )}
      {result && <>
        {result.outline.truncated && <p role="status">The provider limited the declaration list.</p>}
        {result.outline.symbols.length === 0 && <p>No declarations in this file.</p>}
        {result.outline.symbols.length > 0 && !symbols.length && <p role="status">No declarations match the filter.</p>}
        <ul ref={declarations} id="kotlin-structure-declarations" aria-label="Kotlin declarations" className="space-y-1"
          onKeyDown={event => {
            if (event.key !== "ArrowDown" && event.key !== "ArrowUp" && event.key !== "Escape") return;
            const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
            const index = buttons.findIndex(button => button === event.target);
            if (index < 0) return;
            event.preventDefault();
            if (event.key === "Escape" || (event.key === "ArrowUp" && index === 0)) input.current?.focus();
            else buttons[index + (event.key === "ArrowDown" ? 1 : -1)]?.focus();
          }}>
          {symbols.map(({ name, qualifiedName, kind, range }, index) => {
            const label = kind === "type_alias" ? "type alias" : kind;
            return <li key={`${range.start.line}:${range.start.character}:${index}`}>
              <button type="button" aria-label={`Open ${label} ${qualifiedName ?? name}`} className="w-full rounded px-1 text-left hover:bg-[var(--highlight-bg)]"
                onClick={() => {
                  void openDeclaration(result, range).catch(() => undefined);
                }}>
                <span className="mr-2 text-xs text-[var(--text-secondary)]">{label}</span>{qualifiedName ?? name}
              </button>
            </li>;
          })}
        </ul>
      </>}
    </section>
  );
}
