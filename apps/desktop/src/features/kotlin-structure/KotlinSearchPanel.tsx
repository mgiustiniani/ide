import { KotlinSearchResultLink,
  type KotlinSearchEntry, type KotlinSearchLocation, type KotlinSearchResults, type KotlinUsageFilter,
} from "./KotlinSearchResultLink";
import type { KotlinToolchainRecovery } from "./KotlinToolchainRecovery";

export type KotlinNavigationRecovery = KotlinToolchainRecovery | "project-sync";

interface UsageControls {
  filters: ReadonlyArray<{ value: KotlinUsageFilter; label: string }>;
  filter: KotlinUsageFilter;
  count: number;
  returnedCount: number;
  canStep: boolean;
  current?: KotlinSearchLocation;
  currentIndex: number;
  selectFilter(value: string): void;
  select(location: KotlinSearchLocation): void;
  step(direction: -1 | 1): void;
}

interface KotlinSearchPanelProps {
  title: string;
  message: string;
  result?: KotlinSearchResults;
  recovery?: KotlinNavigationRecovery;
  usage?: UsageControls;
  open(location: KotlinSearchLocation): void;
  openCompilerSettings(): void;
  openJavaProject(): void;
}

const usageAccessLabels: Record<NonNullable<KotlinSearchEntry["accessKind"]>, string> = {
  read: "Read",
  write: "Write",
  "read-write": "Read and write",
  "callable-reference": "Callable reference",
  "copy-argument": "Copy argument",
};

export function KotlinSearchPanel({
  title, message, result, recovery, usage, open, openCompilerSettings, openJavaProject,
}: KotlinSearchPanelProps) {
  return (
    <section className="space-y-2 p-3 text-sm" aria-label={title}>
      <p role="status">{message}</p>
      {usage && usage.filters.length > 1 && (
        <label className="flex flex-wrap items-center gap-2">
          Filter usages
          <select className="ide-field px-2 py-1"
            value={usage.filter} onChange={event => usage.selectFilter(event.target.value)}>
            {usage.filters.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
      )}
      {usage && usage.filter !== "all" && (
        <p aria-live="polite">
          Showing {usage.count} of {usage.returnedCount} returned usages.
        </p>
      )}
      {usage?.canStep && (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Kotlin usage navigation">
          <button type="button" className="rounded border px-2 py-1 hover:bg-[var(--highlight-bg)]"
            aria-label="Previous Kotlin usage" aria-keyshortcuts="Shift+F4" title="Previous usage (Shift+F4)"
            onClick={() => { void usage.step(-1); }}>Previous</button>
          <button type="button" className="rounded border px-2 py-1 hover:bg-[var(--highlight-bg)]"
            aria-label="Next Kotlin usage" aria-keyshortcuts="F4" title="Next usage (F4)"
            onClick={() => { void usage.step(1); }}>Next</button>
          <span aria-live="polite">
            {usage.currentIndex >= 0 ? `${usage.currentIndex + 1} of ${usage.count}` : ""}
          </span>
        </div>
      )}
      {(recovery === "compiler" || recovery === "both") && (
        <button type="button" className="underline" onClick={openCompilerSettings}>Open Kotlin compiler settings</button>
      )}
      {(recovery === "jdk" || recovery === "both" || recovery === "project-sync") && (
        <button type="button" className="underline" onClick={openJavaProject}>Open Java Project</button>
      )}
      <KotlinSearchGroups result={result} usage={usage} open={open} />
    </section>
  );
}

function KotlinSearchGroups({ result, usage, open }: Pick<KotlinSearchPanelProps, "result" | "usage" | "open">) {
  return result?.groups.filter(group => group.locations.length > 0).map(group => (
    <div key={group.title ?? "results"} role={group.title ? "group" : undefined} aria-label={group.title}>
      {group.title && <h3 className="font-medium">{group.title}</h3>}
      <ul>{group.locations.map(location => (
        <KotlinSearchEntryRow key={locationKey(location)} location={location} current={usage?.current === location}
          open={open} select={usage && group.title !== "Declaration" ? usage.select : open} />
      ))}</ul>
    </div>
  ));
}

function locationKey({ path, range: { start } }: KotlinSearchLocation) {
  return `${path}:${start.line}:${start.character}`;
}

function KotlinSearchEntryRow({ location, current, open, select }: {
  location: KotlinSearchEntry;
  current: boolean;
  open(location: KotlinSearchLocation): void;
  select(location: KotlinSearchLocation): void;
}) {
  return <li>
    {location.accessKind && <span className="block text-xs text-muted-foreground">
      {usageAccessLabels[location.accessKind]}
    </span>}
    <KotlinSearchResultLink location={location} current={current} onOpen={select} />
    {location.callSites?.length ? <ul className="ml-3 border-l pl-2" aria-label={`Call sites for ${location.name}`}>
      {location.callSites.map(site => (
        <li key={locationKey(site)}><KotlinSearchResultLink location={site} onOpen={open} /></li>
      ))}
    </ul> : null}
  </li>;
}
