import { useEffect, useRef, useState } from "react";
import type { KotlinCompilerSettings } from "@ide/contracts";

interface Props {
  read(): Promise<KotlinCompilerSettings | null>;
  discover(repository?: string): Promise<KotlinCompilerSettings>;
  save(settings: KotlinCompilerSettings | null): Promise<void>;
  onChanged(): void;
  projectMavenRepository?: string;
  projectGradleUserHome?: string;
  focusCompiler?: boolean;
  focusFormatter?: boolean;
}

const fieldClass = "block w-full rounded border border-[var(--border-default)] bg-[var(--surface-editor)] px-2 py-1";

export function KotlinCompilerSettingsPanel({
  read, discover, save, onChanged, projectMavenRepository, projectGradleUserHome, focusCompiler, focusFormatter,
}: Props) {
  const [compiler, setCompiler] = useState("");
  const [classpath, setClasspath] = useState("");
  const [formatter, setFormatter] = useState("");
  const [repository, setRepository] = useState("");
  const [repositoryCompiler, setRepositoryCompiler] = useState<KotlinCompilerSettings | null>(null);
  const [saved, setSaved] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [status, setStatus] = useState<string>();
  const compilerInput = useRef<HTMLInputElement>(null);
  const formatterInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (loading) return;
    if (focusFormatter) formatterInput.current?.focus();
    else if (focusCompiler) compilerInput.current?.focus();
  }, [focusCompiler, focusFormatter, loading]);
  useEffect(() => {
    let current = true;
    void read().then(value => {
      if (!current) return;
      setCompiler(value?.compilerJar ?? "");
      setClasspath(value?.compilerClasspath.join("\n") ?? "");
      setFormatter(value?.formatterJar ?? "");
      setRepository(value?.verifiedRepository ?? "");
      setRepositoryCompiler(value?.verifiedRepository ? value : null);
      setSaved(Boolean(value));
    }).catch((reason: unknown) => {
      if (current) {
        setSaved(true);
        setError(reason instanceof Error ? reason.message : "Kotlin compiler settings could not be read.");
      }
    }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [read]);

  const jars = classpath.split("\n").map(line => line.trim()).filter(Boolean);
  const verifiedRepository = repositoryCompiler?.compilerJar === compiler.trim() &&
    repositoryCompiler.compilerClasspath.length === jars.length &&
    repositoryCompiler.compilerClasspath.every((jar, index) => jar === jars[index])
    ? repositoryCompiler.verifiedRepository : undefined;
  const verifiedSharedGradleCache = verifiedRepository ? repositoryCompiler?.verifiedSharedGradleCache : undefined;
  const loadFromRepository = async (path?: string) => {
    const selected = path?.trim();
    if (busy || loading || selected === "") return;
    setBusy(true);
    setError(undefined);
    setStatus(undefined);
    try {
      const found = await discover(selected);
      setCompiler(found.compilerJar);
      setClasspath(found.compilerClasspath.join("\n"));
      setRepository(found.verifiedRepository ?? selected ?? "");
      setRepositoryCompiler(found.verifiedRepository ? found : null);
      setStatus("Kotlin compiler found. Review the paths and save to use it.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Kotlin compiler artifacts could not be loaded.");
    } finally {
      setBusy(false);
    }
  };
  const persist = async (settings: KotlinCompilerSettings | null) => {
    if (busy || loading) return;
    setBusy(true);
    setError(undefined);
    setStatus(undefined);
    try {
      await save(settings);
      setCompiler(settings?.compilerJar ?? "");
      setClasspath(settings?.compilerClasspath.join("\n") ?? "");
      setFormatter(settings?.formatterJar ?? "");
      setRepositoryCompiler(settings?.verifiedRepository ? settings : null);
      setSaved(Boolean(settings));
      setStatus(settings ? "Kotlin compiler saved." : "Saved Kotlin compiler cleared.");
      onChanged();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Kotlin compiler settings could not be saved.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form aria-label="Kotlin compiler" className="space-y-2 rounded border border-[var(--border-default)] bg-[var(--surface-header)] p-3 text-xs"
      onSubmit={event => {
        event.preventDefault();
        if (compiler.trim() && jars.length) void persist({
          compilerJar: compiler.trim(), compilerClasspath: jars, formatterJar: formatter.trim() || undefined,
          verifiedRepository,
          ...(verifiedSharedGradleCache ? { verifiedSharedGradleCache } : {}),
        });
      }}>
      <h3 className="font-semibold">Kotlin compiler</h3>
      <p>Use JARs from a trusted Kotlin compiler installation. The JDK comes from Java Project.</p>
      <label className="block">Compiler JAR
        <input ref={compilerInput} className={fieldClass} value={compiler} onChange={event => setCompiler(event.target.value)} spellCheck={false}
          autoComplete="off" disabled={loading || busy} />
      </label>
      <label className="block">Dependency JARs, one absolute path per line
        <textarea className={fieldClass} value={classpath} onChange={event => setClasspath(event.target.value)} spellCheck={false}
          rows={3} disabled={loading || busy} />
      </label>
      <label className="block">KtLint 1.5.0 standalone JAR (optional)
        <input ref={formatterInput} name="formatterJar" className={fieldClass} value={formatter} onChange={event => setFormatter(event.target.value)}
          spellCheck={false} autoComplete="off" disabled={loading || busy} />
      </label>
      <div className="flex flex-wrap items-end gap-2">
        <label className="block min-w-48 flex-1">Maven repository, Gradle user home, or shared Gradle cache
          <input className={fieldClass} value={repository} onChange={event => setRepository(event.target.value)}
            name="compilerRepository" spellCheck={false} autoComplete="off" disabled={loading || busy} />
        </label>
        <button type="button" className="rounded border px-2 py-1 disabled:opacity-50"
          disabled={loading || busy || !repository.trim()} onClick={() => { void loadFromRepository(repository); }}>
          Load Kotlin 2.0.21
        </button>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="rounded border px-2 py-1 disabled:opacity-50"
          disabled={loading || busy} onClick={() => { void loadFromRepository(); }}>
          Find Kotlin 2.0.21 in local caches
        </button>
        {projectMavenRepository?.trim() && (
          <button type="button" className="rounded border px-2 py-1 disabled:opacity-50"
            disabled={loading || busy} onClick={() => { void loadFromRepository(projectMavenRepository); }}>
            Load from project Maven repository
          </button>
        )}
        {projectGradleUserHome?.trim() && (
          <button type="button" className="rounded border px-2 py-1 disabled:opacity-50"
            disabled={loading || busy} onClick={() => { void loadFromRepository(projectGradleUserHome); }}>
            Load from project Gradle user home
          </button>
        )}
      </div>
      {verifiedSharedGradleCache && <p>Shared Gradle cache: <span className="break-all">{verifiedSharedGradleCache}</span></p>}
      {repositoryCompiler && <p>{verifiedRepository
        ? "The repository artifacts are verified again when you save and when analysis uses the compiler."
        : "The edited paths will be saved as a manual compiler configuration."}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="rounded border px-2 py-1 disabled:opacity-50"
          disabled={loading || busy || !compiler.trim() || !jars.length}>Save Kotlin compiler</button>
        <button type="button" className="rounded border px-2 py-1 disabled:opacity-50"
          disabled={loading || busy || !saved} onClick={() => { void persist(null); }}>Clear saved compiler</button>
      </div>
      {error && <p role="alert">{error}</p>}
      {status && <p role="status">{status}</p>}
    </form>
  );
}
