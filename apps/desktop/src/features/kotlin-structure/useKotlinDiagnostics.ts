import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type {
  KotlinDiagnosticsResult, KotlinDraftDiagnosticsResult, KotlinDraftOverlayDocument, KotlinStructureRequest,
} from "@ide/contracts";
import { KotlinCompilerSettingsRequiredError, KotlinProjectJdkRequiredError, KotlinScriptToolchainRequiredError } from "@ide/contracts";
import { kotlinDraftOverlayDocuments, noKotlinDraftCompanions, sameKotlinDraftCompanions, type KotlinDraftBuffer } from "./kotlinDraftOverlay";
import type { KotlinStructureDocument } from "./KotlinStructurePanel";
import { matchesJvmDraftBases, matchesSavedSource, type SavedSourceLoader } from "../editor/savedSource";

interface DiagnosticDocument extends KotlinStructureDocument {
  version: number;
  canCheckDraft: boolean;
  companions: readonly KotlinDraftBuffer[] | null;
  diskChanged?: boolean;
}

interface Options {
  document: DiagnosticDocument | null;
  workspaceId: string | null;
  generation: number;
  compilerRevision: number;
  settings: Pick<KotlinStructureRequest, "projectPath" | "sdkHome" | "mavenRepository" | "activeMavenProfiles" | "inactiveMavenProfiles">;
  gradleContext?: KotlinStructureRequest["gradleContext"];
  draftAvailable: boolean;
  savedScriptAvailable?: boolean;
  draftScriptAvailable?: boolean;
  automaticDraftCheck?: boolean;
  savedCheckMode?: "overlay" | "automatic-overlay" | "saved";
  runtimes?: { project: { key: string }; script: { key: string } };
  getProjectContextRevision?(): number;
  getCurrentDocument(path?: string): DiagnosticDocument | null;
  isWorkspaceCurrent(allowMetadataRefresh?: boolean): boolean;
  loadSaved: SavedSourceLoader;
  read(request: KotlinStructureRequest, isCurrent: () => boolean, signal: AbortSignal, automatic: boolean): Promise<KotlinDiagnosticsResult | null>;
  readDraft(
    request: KotlinStructureRequest,
    draft: { text: string; version: number; companions: readonly KotlinDraftOverlayDocument[] },
    isCurrent: () => boolean,
    signal: AbortSignal,
    automatic: boolean,
  ): Promise<KotlinDraftDiagnosticsResult | null>;
}

type Result = KotlinDiagnosticsResult | KotlinDraftDiagnosticsResult;
type CheckedDocument = { result: Result; text: string; savedText: string; companions: readonly KotlinDraftBuffer[]; message: string; current(): boolean };
const savedSourceChanged = "The saved Kotlin source changed on disk or could not be read. Review the file before checking it again.";

export function useKotlinDiagnostics({
  document, workspaceId, generation, compilerRevision, settings, gradleContext: configuredGradleContext, draftAvailable,
  savedScriptAvailable, draftScriptAvailable, automaticDraftCheck, savedCheckMode, runtimes, ...options
}: Options) {
  const path = document?.path;
  const text = document?.text;
  const lifetime = document?.lifetime;
  const version = document?.version;
  const dirty = document?.dirty;
  const bufferDirty = document?.bufferDirty;
  const savedBase = bufferDirty ? document?.savedBase : text;
  const buildInputBlock = document?.buildInputBlock;
  const buildInputsRevision = document?.buildInputsRevision;
  const diskChanged = document?.diskChanged;
  const script = path?.endsWith(".kts") === true;
  const gradleSyntax = path?.endsWith(".gradle.kts") === true;
  const runtimeKind = script ? "script" : "project";
  const runtime = runtimes?.[runtimeKind];
  const gradleContext = script ? undefined : configuredGradleContext;
  const projectContextRevision = script ? undefined : options.getProjectContextRevision?.();
  const supportedScriptHost = script && !path.endsWith(".main.kts");
  const draft = dirty === true && !buildInputBlock &&
    (script ? supportedScriptHost && draftScriptAvailable === true : draftAvailable && path?.endsWith(".kt") === true)
    && document?.canCheckDraft === true;
  const automaticCheck = draft ? automaticDraftCheck === true : dirty === false && savedCheckMode !== undefined;
  const companionsRef = useRef(noKotlinDraftCompanions);
  const captured = draft ? document?.companions ?? noKotlinDraftCompanions : noKotlinDraftCompanions;
  if (!sameKotlinDraftCompanions(companionsRef.current, captured)) companionsRef.current = captured;
  const companions = companionsRef.current;
  const scope = useMemo(() => ({ path, text, savedBase, lifetime, version, dirty, bufferDirty, draft, companions, workspaceId, generation, compilerRevision,
    buildInputBlock, buildInputsRevision, diskChanged, settings, gradleContext, projectContextRevision,
    savedScriptAvailable, savedCheckMode, automaticCheck, runtime }),
    [path, text, savedBase, lifetime, version, dirty, bufferDirty, draft, companions, workspaceId, generation, compilerRevision,
      buildInputBlock, buildInputsRevision, diskChanged, settings, gradleContext, projectContextRevision,
      savedScriptAvailable, savedCheckMode, automaticCheck, runtime]);
  const latest = useRef({ scope, configuredGradleContext, runtimes, ...options });
  latest.current = { scope, configuredGradleContext, runtimes, ...options };
  const sequence = useRef(0);
  const inFlight = useRef<{
    scope: typeof scope; task: Promise<void>; cancellation: AbortController; automatic: boolean;
  }>();
  useLayoutEffect(() => () => {
    if (inFlight.current?.scope === scope) inFlight.current.cancellation.abort();
  }, [scope]);
  const attemptedAutomatic = useRef<typeof scope>();
  const [state, setState] = useState<{
    scope: typeof scope; result?: Result;
    message: string; busy?: "automatic" | "manual"; unavailable?: boolean; needsCompilerSettings?: boolean; needsProjectJdk?: boolean;
  }>();
  const visible = state?.scope === scope ? state : undefined;
  const supported = path?.endsWith(".kt") || (supportedScriptHost && (draft || savedScriptAvailable));
  const needsProjectJdk = Boolean(document && workspaceId && supported && !buildInputBlock && !settings.sdkHome.trim());
  const blocked = !document || !workspaceId ? undefined
    : script && !supportedScriptHost ? "The standalone Kotlin compiler does not support this script host."
    : diskChanged ? savedSourceChanged
    : buildInputBlock ? buildInputBlock
    : needsProjectJdk ? "Select a project JDK in Java Project before checking Kotlin."
    : !supported ? "The current runtime does not support diagnostics for this Kotlin document."
    : dirty && !draft ? (script ? "Save the Kotlin script before checking it."
      : "Save the modified Java and Kotlin files in this project before checking Kotlin.")
    : undefined;
  const canCheck = Boolean(document && workspaceId && supported && !blocked);
  const [checked, setChecked] = useState<ReadonlyMap<string, CheckedDocument>>(() => new Map());
  const checkedRef = useRef(checked);
  checkedRef.current = checked;
  const removeChecked = useCallback((path: string, result?: Result) => {
    setChecked(previous => {
      const entry = previous.get(path);
      if (!entry || (result && entry.result !== result)) return previous;
      const next = new Map(previous);
      next.delete(path);
      return next;
    });
  }, []);
  const results = [...checked.values()].filter(entry => entry.current());
  const activeCheck = results.find(entry => entry.result.path === path);
  useLayoutEffect(() => {
    if (results.length !== checked.size) {
      setChecked(previous => {
        const valid = [...previous].filter(([, entry]) => entry.current());
        return valid.length === previous.size ? previous : new Map(valid);
      });
    }
  });
  const isResultCurrent = useCallback((result: Result) => {
    const entry = checkedRef.current.get(result.path);
    return entry?.result === result && entry.current();
  }, []);
  const verifyResultText = useCallback(async (result: Result) => {
    const entry = checkedRef.current.get(result.path);
    if (!entry || !isResultCurrent(result)) return null;
    const matches = await matchesJvmDraftBases(latest.current.loadSaved, [
      { path: result.path, savedBase: entry.savedText }, ...entry.companions,
    ], () => isResultCurrent(result));
    if (!isResultCurrent(result)) return null;
    if (!matches) {
      removeChecked(result.path, result);
      setState(previous => previous?.result === result
        ? { scope: previous.scope, unavailable: true, message: savedSourceChanged } : previous);
    }
    return matches ? entry.text : null;
  }, [isResultCurrent, removeChecked]);

  const check = useCallback(async (automatic = false) => {
    if (!canCheck || !path || text === undefined || version === undefined || !workspaceId ||
        (automatic && !automaticCheck)) return;
    const cancellation = new AbortController();
    const documentCurrent = (live: DiagnosticDocument | null) =>
        live?.path === path && live.lifetime === lifetime && live.version === version && live.text === text &&
        live.bufferDirty === bufferDirty &&
        (!bufferDirty || live.savedBase === savedBase) &&
        !live.diskChanged && !live.buildInputBlock && live.buildInputsRevision === buildInputsRevision &&
        (draft ? live.canCheckDraft && sameKotlinDraftCompanions(companions, live.companions) : !live.dirty);
    const authorityCurrent = (allowMetadataRefresh = false) => {
      const live = latest.current;
      return live.isWorkspaceCurrent(allowMetadataRefresh) && live.scope.workspaceId === workspaceId && live.scope.generation === generation &&
        live.scope.settings === settings && live.scope.compilerRevision === compilerRevision &&
        live.runtimes?.[runtimeKind] === runtime &&
        (script || (live.configuredGradleContext === gradleContext && live.getProjectContextRevision?.() === projectContextRevision));
    };
    const current = () => !cancellation.signal.aborted && latest.current.scope === scope &&
      authorityCurrent() && documentCurrent(latest.current.getCurrentDocument());
    if (!current() || (automatic && (attemptedAutomatic.current === scope || checkedRef.current.get(path)?.current()))) return;
    const previous = inFlight.current;
    if (previous?.scope === scope && (automatic || !previous.automatic)) return;
    previous?.cancellation.abort();

    if (automaticCheck) attemptedAutomatic.current = scope;
    const requestId = `kotlin-diagnostics-${++sequence.current}`;
    setState({ scope, message: gradleSyntax ? "Checking Gradle script syntax…"
      : draft ? "Checking Kotlin draft…" : "Checking saved Kotlin source…",
      busy: automatic ? "automatic" : "manual" });
    const task = (async () => {
      await previous?.task;
      if (!current()) return;
      try {
        const request: KotlinStructureRequest = {
          path, text, requestId, workspaceId, workspaceGeneration: generation,
          projectPath: settings.projectPath, sdkHome: settings.sdkHome, mavenRepository: settings.mavenRepository,
          activeMavenProfiles: settings.activeMavenProfiles, inactiveMavenProfiles: settings.inactiveMavenProfiles,
          gradleContext,
        };
        let result: Result;
        let savedText = text;
        const previousCheck = checkedRef.current.get(path);
        if (draft || savedCheckMode === "overlay" || (automatic && savedCheckMode === "automatic-overlay")) {
          const [saved, companionsMatch] = await Promise.all([
            latest.current.loadSaved(path),
            matchesJvmDraftBases(latest.current.loadSaved, companions, current, cancellation.signal),
          ]);
          if (!current()) return;
          if (saved.filePath !== path || saved.content !== savedBase || !companionsMatch) throw new Error(savedSourceChanged);
          savedText = saved.content;
          if (previousCheck && previousCheck.savedText !== savedText) removeChecked(path, previousCheck.result);
          const response = await latest.current.readDraft({ ...request, text: savedText }, {
            text, version, companions: kotlinDraftOverlayDocuments(companions),
          }, current, cancellation.signal, automatic);
          if (!current() || !response) return;
          if (response.kind !== "diagnostics" || response.version !== version) {
            throw new Error("RefactorKit returned Kotlin diagnostics for a different draft version.");
          }
          result = response;
        } else {
          if (automatic || previousCheck?.current()) {
            const matches = await matchesSavedSource(latest.current.loadSaved, path, text);
            if (!current()) return;
            if (!matches) throw new Error(savedSourceChanged);
          }
          const response = await latest.current.read(request, current, cancellation.signal, automatic);
          if (!response) return;
          result = response;
        }
        if (!current()) return;
        if (result.requestId !== requestId || result.path !== path) {
          throw new Error("RefactorKit returned Kotlin diagnostics for a different request.");
        }
        if (result.analysisMode !== (gradleSyntax ? "syntax-only" : undefined)) {
          throw new Error("RefactorKit returned diagnostics for a different kind of Kotlin check.");
        }
        const matches = await matchesJvmDraftBases(latest.current.loadSaved, [{ path, savedBase: savedText }, ...companions], current, cancellation.signal);
        if (!current()) return;
        if (!matches) throw new Error(savedSourceChanged);
        const count = result.diagnostics.length;
        const withoutLocation = "truncated" in result ? Math.max(0, result.total - count) : result.otherDiagnostics;
        const subject = gradleSyntax ? (draft ? "Gradle script draft" : "saved Gradle script") : (draft ? "draft" : "saved file");
        const missing = gradleSyntax ? "No syntax diagnostics" : "No diagnostics";
        const source = gradleSyntax ? "Gradle script syntax" : "Kotlin";
        const message = count === 0 ? `${missing}${withoutLocation ? " with a source location" : ""} for this ${subject}.`
          : `${count} ${source} ${count === 1 ? "diagnostic" : "diagnostics"} in Problems.`;
        const additional = "truncated" in result && result.truncated
          ? ` Showing ${count} of ${result.total} diagnostics.`
          : (withoutLocation ? ` ${withoutLocation} outside this file or without a source location.` : "");
        const dependency = "mainDependencyDraftAnalyzed" in result && result.mainDependencyDraftAnalyzed === true
          ? " Includes drafts in a direct dependency." : "";
        const status = message + additional + dependency;
        setChecked(previous => new Map(previous).set(path, {
          result, text, savedText, companions, message: status,
          current: () => authorityCurrent(true) && documentCurrent(latest.current.getCurrentDocument(path)),
        }));
        setState({ scope, result, message: status });
      } catch (error) {
        if (current()) {
          removeChecked(path);
          setState({
            scope, unavailable: true, needsCompilerSettings: error instanceof KotlinCompilerSettingsRequiredError || error instanceof KotlinScriptToolchainRequiredError,
            needsProjectJdk: error instanceof KotlinProjectJdkRequiredError || error instanceof KotlinScriptToolchainRequiredError,
            message: error instanceof Error ? error.message : "Kotlin diagnostics are unavailable.",
          });
        }
      }
    })();
    inFlight.current = { scope, task, cancellation, automatic };
    try {
      await task;
    } finally {
      if (inFlight.current?.task === task) {
        inFlight.current = undefined;
        setState(previous => previous?.scope === scope && previous.busy ? undefined : previous);
      }
    }
  }, [canCheck, path, text, savedBase, version, workspaceId, lifetime, scope, bufferDirty, draft, script, gradleSyntax, companions,
    generation, settings, gradleContext, projectContextRevision, buildInputsRevision, compilerRevision, runtimeKind, runtime,
    automaticCheck, savedCheckMode, removeChecked]);

  useEffect(() => {
    if (!automaticCheck || !canCheck) return;
    const timeout = setTimeout(() => { void check(true); }, 700);
    return () => clearTimeout(timeout);
  }, [automaticCheck, canCheck, check]);

  return { check, canCheck, draft, needsProjectJdk: needsProjectJdk || (!blocked && visible?.needsProjectJdk === true),
    needsCompilerSettings: !blocked && visible?.needsCompilerSettings === true,
    isResultCurrent, verifyResultText, checkingManually: visible?.busy === "manual",
    message: blocked ?? (visible?.result ? undefined : visible?.message) ?? activeCheck?.message,
    unavailableReason: blocked ?? (visible?.unavailable ? visible.message : undefined),
    result: blocked ? undefined : activeCheck?.result,
    results: results.map(entry => entry.result) };
}
