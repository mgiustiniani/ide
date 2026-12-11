import { captureJavaProjectOperationContext } from "@ide/contracts";
import type {
  JavaEntryPoint,
  JavaEntryPointRequest,
  JavaEntryPointResult,
  KotlinEntryPoint,
  KotlinEntryPointRequest,
  KotlinEntryPointResult,
  JavaLaunchConfiguration,
  JavaEffectiveProjectContext,
  JavaProjectContextSettings,
} from "@ide/contracts";
import type { JavaEntryPointPort } from "@ide/web-core/ports";
import { useEffect, useMemo, useRef, useState } from "react";
import { kotlinToolchainRecovery } from "../kotlin-structure/KotlinToolchainRecovery";

interface SourceLaunchRequest {
  path: string;
  isCurrent(): boolean;
  operation?: "run" | "debug";
  position?: { line: number; character: number };
}

interface KotlinSourceLaunchRequest extends SourceLaunchRequest {
  contentSha256: string;
  withSelection?(launch: (isCurrent: () => boolean) => Promise<void>): Promise<void>;
}

export interface KotlinMainLaunchSelection {
  isCurrent(): boolean;
  verifySaved(): Promise<void>;
}

function matchesKotlinSource(candidate: KotlinEntryPoint, source: KotlinSourceLaunchRequest) {
  if (candidate.source.path !== source.path || candidate.contentSha256 !== source.contentSha256) return false;
  const { position } = source;
  if (!position) return true;
  const { start, end } = candidate.source.range;
  return (position.line > start.line ||
      (position.line === start.line && position.character >= start.character)) &&
    (position.line < end.line ||
      (position.line === end.line && position.character < end.character));
}

export function useJavaEntryPointDiscovery(options: {
  port?: JavaEntryPointPort;
  discoverKotlinEntryPoints?(
    request: KotlinEntryPointRequest,
    signal: AbortSignal,
    isCurrent: () => boolean,
  ): Promise<KotlinEntryPointResult | null>;
  workspaceId: string | null;
  generation: number;
  enabled: boolean;
  trusted: boolean;
  busy: boolean;
  kotlinCompilerRevision?: number;
  kotlinEntryPointRuntime?: object;
  selectedConfigurationId: string;
  configuration: JavaLaunchConfiguration;
  projectContext?: {
    settings: JavaProjectContextSettings;
    context: JavaEffectiveProjectContext | null;
  };
  reviewSavedBuffers?(): () => void;
  verifyKotlinEntryPoint?(candidate: KotlinEntryPoint): Promise<void>;
  updateConfiguration(configuration: JavaLaunchConfiguration): void;
  runSelectedConfiguration?(
    expected: JavaLaunchConfiguration,
    operation: "run" | "debug",
    kotlinMain?: KotlinMainLaunchSelection,
  ): Promise<void>;
}) {
  const profileScope = JSON.stringify([
    options.workspaceId,
    options.generation,
    options.selectedConfigurationId,
  ]);
  const [profileChoice, setProfileChoice] = useState<{
    scope: string;
    value: NonNullable<JavaEntryPointRequest["launchProfile"]>;
  }>();
  const launchProfile =
    profileChoice?.scope === profileScope ? profileChoice.value : "classic-declared-v1";
  const [state, setState] = useState<{
    owner: object;
    key: string;
    pending: boolean;
    message: string;
    result?: JavaEntryPointResult;
    kotlinResult?: KotlinEntryPointResult;
    kotlinAuthority?: object;
    kotlinToolchainError?: Error;
    sourcePath?: string;
    sourceOperation?: "run" | "debug";
  }>();
  const active = useRef<{
    key: string;
    kotlinAuthority?: object;
    cancel(): void;
  }>();
  const selectionReview = useRef<{
    key: string;
    result: JavaEntryPointResult | KotlinEntryPointResult;
    verify: () => void;
    kotlinSource?: KotlinSourceLaunchRequest;
  }>();
  const latest = useRef(options);
  latest.current = options;
  const key = JSON.stringify([
    options.workspaceId,
    options.generation,
    options.enabled,
    options.trusted,
    options.busy,
    options.selectedConfigurationId,
    options.configuration,
    options.projectContext,
    launchProfile,
  ]);
  const lifecycle = useRef({ key, port: options.port });
  if (lifecycle.current.key !== key || lifecycle.current.port !== options.port)
    lifecycle.current = { key, port: options.port };
  const owner = lifecycle.current;
  const isCurrent = () => lifecycle.current === owner;
  const currentKey = useRef(key);
  currentKey.current = key;
  useEffect(() => {
    lifecycle.current = owner;
    setState(undefined);
    selectionReview.current = undefined;
    return () => {
      if (lifecycle.current === owner) lifecycle.current = { key, port: options.port };
      const previous = active.current;
      active.current = undefined;
      selectionReview.current = undefined;
      previous?.cancel();
    };
  }, [key, options.port, owner]);
  const supportsKotlinDiscovery = !!options.discoverKotlinEntryPoints && !!options.verifyKotlinEntryPoint;
  const kotlinAuthority = useMemo(() => ({}),
    [options.kotlinCompilerRevision, options.kotlinEntryPointRuntime, supportsKotlinDiscovery]);
  const currentKotlinAuthority = useRef(kotlinAuthority);
  currentKotlinAuthority.current = kotlinAuthority;
  const kotlinIsCurrent = () => currentKotlinAuthority.current === kotlinAuthority;
  useEffect(() => {
    const flight = active.current;
    if (!flight?.kotlinAuthority || flight.kotlinAuthority === kotlinAuthority) return;
    active.current = undefined;
    flight.cancel();
  }, [kotlinAuthority]);
  const selected = options.configuration.projectModule;
  const modules =
    options.projectContext?.context?.modules.filter(
      (m) =>
        m.id === selected?.moduleId &&
        (!selected.providerId || m.providerId === selected.providerId),
    ) ?? [];
  const module = modules.length === 1 ? modules[0] : undefined;
  const sourceSet = module?.sourceSets.filter((s) => s.id === selected?.sourceSetId);
  let capturedContext: ReturnType<typeof captureJavaProjectOperationContext>;
  try {
    capturedContext = captureJavaProjectOperationContext(options.projectContext);
  } catch {
    capturedContext = undefined;
  }
  const qualifiedScope =
    !!options.workspaceId &&
    options.enabled &&
    options.trusted &&
    !options.busy &&
    !!module &&
    sourceSet?.length === 1 &&
    !!capturedContext;
  const available = qualifiedScope && !!options.port;
  const kotlinAvailable = qualifiedScope && sourceSet?.[0]?.kind === "main" && supportsKotlinDiscovery;
  async function discover(source?: SourceLaunchRequest) {
    if (!isCurrent() || !available || active.current) return;
    const captured = latest.current;
    try {
      const context = captureJavaProjectOperationContext(captured.projectContext);
      if (!context || !captured.port || !captured.workspaceId || !module || !selected) return;
      const verifyBuffers = captured.reviewSavedBuffers?.();
      if (!verifyBuffers)
        throw new Error("Saved-source review is unavailable. Save the project and retry.");
      const verify = () => {
        if (!isCurrent())
          throw new Error("Main-class discovery belongs to a retired Java configuration.");
        verifyBuffers();
        if (!isCurrent())
          throw new Error("Main-class discovery belongs to a retired Java configuration.");
        if (source && !source.isCurrent())
          throw new Error(
            "The Java source action changed. Run discovery again from the current file.",
          );
      };
      verify();
      const request: JavaEntryPointRequest = {
        workspaceId: captured.workspaceId,
        generation: captured.generation,
        requestId: crypto.randomUUID(),
        projectContext: context,
        scope: {
          providerId: module.providerId,
          moduleId: module.id,
          sourceSetId: selected.sourceSetId,
        },
        limit: 100,
        ...(launchProfile !== "classic-declared-v1"
          ? { entryPointSchemaVersion: "java-entry-points-v2" as const, launchProfile }
          : {}),
        ...(source
          ? { path: source.path, ...(source.position ? { position: source.position } : {}) }
          : {}),
      };
      const port = captured.port;
      const flight = { key, cancel: () => { void port.cancel(request, request.requestId).catch(() => {}); } };
      active.current = flight;
      setState({
        owner,
        key,
        pending: true,
        sourcePath: source?.path,
        sourceOperation: source ? (source.operation ?? "run") : undefined,
        message: "Discovering main classes in saved sources…",
      });
      try {
        const result = await captured.port.query(request);
        if (!isCurrent() || active.current !== flight || currentKey.current !== key) return;
        verify();
        selectionReview.current = { key, result, verify };
        setState({
          owner,
          key,
          pending: false,
          message: result.message,
          result,
          sourcePath: source?.path,
          sourceOperation: source ? (source.operation ?? "run") : undefined,
        });
        if (
          source &&
          result.discovery?.candidates.length === 1 &&
          result.discovery.scopeAnalysisComplete &&
          !result.discovery.truncated &&
          result.discovery.totalEligibleCount === 1
        ) {
          await applyCandidate(result.discovery.candidates[0], verify, source.operation ?? "run");
        }
      } finally {
        if (active.current === flight) active.current = undefined;
      }
    } catch (error) {
      if (isCurrent() && currentKey.current === key)
        setState({
          owner,
          key,
          pending: false,
          message: error instanceof Error ? error.message : "Main-class discovery failed.",
        });
    }
  }
  const kotlinSourceAvailable = kotlinAvailable && !!options.runSelectedConfiguration;
  async function discoverKotlin(source?: KotlinSourceLaunchRequest) {
    if (!isCurrent() || !kotlinIsCurrent() || !kotlinAvailable || active.current || (source && !kotlinSourceAvailable)) return;
    const captured = latest.current;
    const query = captured.discoverKotlinEntryPoints;
    if (!query || !captured.workspaceId || !module || !selected || !capturedContext) return;

    const controller = new AbortController();
    const flight = { key, kotlinAuthority, cancel: () => controller.abort() };
    active.current = flight;
    selectionReview.current = undefined;
    const sourcePath = source?.path;
    const sourceOperation = source ? source.operation ?? "run" : undefined;
    setState({ owner, key, pending: true, sourcePath, sourceOperation, kotlinAuthority,
      message: "Discovering Kotlin mains in saved sources…" });
    try {
      const verifyBuffers = captured.reviewSavedBuffers?.();
      if (!verifyBuffers)
        throw new Error("Saved-source review is unavailable. Save the project and retry.");
      const verify = () => {
        verifyBuffers();
        if (!isCurrent()) throw new Error("The launch configuration changed. Discover Kotlin mains again.");
        if (!kotlinIsCurrent()) throw new Error("The Kotlin analysis runtime changed. Discover Kotlin mains again.");
        if (source && !source.isCurrent())
          throw new Error("The Kotlin source action changed. Discover mains again from the current file.");
      };
      verify();
      const request: KotlinEntryPointRequest = {
        workspaceId: captured.workspaceId,
        workspaceGeneration: captured.generation,
        requestId: crypto.randomUUID(),
        context: capturedContext,
        scope: { providerId: module.providerId, moduleId: module.id, sourceSetId: selected.sourceSetId },
        ...(source ? { sourceSelection: {
          path: source.path, contentSha256: source.contentSha256,
          ...(source.position ? { position: source.position } : {}),
        } } : {}),
      };
      const result = await query(request, controller.signal,
        () => isCurrent() && kotlinIsCurrent() && active.current === flight && (!source || source.isCurrent()));
      if (!isCurrent() || !kotlinIsCurrent() || active.current !== flight) return;
      verify();
      if (!result || result.requestId !== request.requestId)
        throw new Error("Kotlin main-class discovery did not return a result for this request.");
      const kotlinResult = source
        ? { ...result, candidates: result.candidates.filter(candidate => matchesKotlinSource(candidate, source)) }
        : result;
      selectionReview.current = { key, result: kotlinResult, verify, kotlinSource: source };
      setState({ owner, key, pending: false, message: "", sourcePath, sourceOperation, kotlinResult, kotlinAuthority });
    } catch (error) {
      if (isCurrent() && kotlinIsCurrent() && active.current === flight) {
        const sourceChanged = source && !source.isCurrent();
        setState({ owner, key, pending: false, kotlinAuthority,
          kotlinToolchainError: !sourceChanged && error instanceof Error && kotlinToolchainRecovery(error) ? error : undefined,
          message: sourceChanged ? "The Kotlin source action changed. Discover mains again from the current file."
            : error instanceof Error ? error.message : "Kotlin main-class discovery failed." });
      }
    } finally {
      if (active.current === flight) active.current = undefined;
    }
  }

  // The captured buffer review is also required when selecting a previously displayed candidate.
  const visible = state?.owner === owner && state.key === key &&
    (!state.kotlinAuthority || state.kotlinAuthority === kotlinAuthority) ? state : undefined;
  async function applyCandidate(
    candidate: Pick<JavaEntryPoint, "binaryName">,
    verify: () => void,
    operation: "run" | "debug" | undefined,
    kotlinMain?: KotlinMainLaunchSelection,
  ) {
    verify();
    const expected = { ...latest.current.configuration, mainClass: candidate.binaryName };
    latest.current.updateConfiguration(expected);
    if (operation) {
      if (!latest.current.runSelectedConfiguration)
        throw new Error("Running a discovered main is unavailable.");
      if (kotlinMain) await latest.current.runSelectedConfiguration(expected, operation, kotlinMain);
      else await latest.current.runSelectedConfiguration(expected, operation);
    }
  }
  async function select(candidate: JavaEntryPoint) {
    const review = selectionReview.current;
    if (
      !isCurrent() ||
      !available ||
      !visible?.result?.discovery?.candidates.some((item) => item === candidate) ||
      review?.result !== visible.result ||
      review.key !== key
    )
      return;
    try {
      await applyCandidate(
        candidate,
        review.verify,
        visible.sourcePath ? (visible.sourceOperation ?? "run") : undefined,
      );
    } catch (error) {
      if (isCurrent() && currentKey.current === key)
        setState({
          owner,
          key,
          pending: false,
          message:
            error instanceof Error
              ? error.message
              : "Saved sources changed. Discover main classes again.",
        });
    }
  }
  async function selectKotlin(candidate: KotlinEntryPoint) {
    const review = selectionReview.current;
    if (!isCurrent() || !kotlinIsCurrent() || !kotlinAvailable || !visible?.kotlinResult?.candidates.includes(candidate) ||
      review?.result !== visible.kotlinResult || review.key !== key) return;
    try {
      review.verify();
      const verifyCandidate = latest.current.verifyKotlinEntryPoint;
      if (!verifyCandidate) return;
      await verifyCandidate(candidate);
      if (selectionReview.current !== review || !kotlinIsCurrent()) return;
      selectionReview.current = undefined;
      const source = review.kotlinSource;
      if (!source) {
        await applyCandidate(candidate, review.verify, visible.sourceOperation);
        return;
      }
      const launch = (selectionIsCurrent: () => boolean) =>
        applyCandidate(candidate, review.verify, visible.sourceOperation, {
          isCurrent: () => kotlinIsCurrent() && selectionIsCurrent(),
          verifySaved: () => verifyCandidate(candidate),
        });
      if (source.withSelection) await source.withSelection(launch);
      else await launch(source.isCurrent);
    } catch (error) {
      if (isCurrent() && currentKey.current === key && kotlinIsCurrent())
        setState({ owner, key, pending: false, kotlinAuthority,
          message: error instanceof Error ? error.message : "Saved sources changed. Discover Kotlin mains again." });
    }
  }
  function cancel() {
    const flight = active.current;
    if (!isCurrent() || !flight || flight.key !== key) return;
    active.current = undefined;
    selectionReview.current = undefined;
    setState({ owner, key, pending: false, message: "Main-class discovery was cancelled." });
    flight.cancel();
  }
  return {
    cancel,
    launchProfile,
    setLaunchProfile: (value: NonNullable<JavaEntryPointRequest["launchProfile"]>) => {
      if (
        isCurrent() &&
        !options.busy &&
        ["classic-declared-v1", "inherited-v1", "java25-v1"].includes(value)
      )
        setProfileChoice({ scope: profileScope, value });
    },
    available,
    kotlinAvailable,
    kotlinSourceAvailable,
    kotlinResult: visible?.kotlinResult,
    kotlinToolchainError: visible?.kotlinToolchainError,
    discoverKotlin,
    selectKotlin,
    sourceAvailable: available && !!options.runSelectedConfiguration,
    sourcePath: visible?.sourcePath,
    sourceOperation: visible?.sourceOperation,
    pending: visible?.pending === true,
    message: visible?.message,
    result: visible?.result,
    discover,
    select,
  };
}
