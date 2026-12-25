import { useLayoutEffect, useMemo, useState } from "react";
import type { SearchSourceResult, WorkbenchSearchSource } from "./workbenchSearchSources";

interface SearchRequest {
  query: string;
  generation: number;
  sources: readonly WorkbenchSearchSource[];
}

interface SourceResponse {
  source: WorkbenchSearchSource;
  result: SearchSourceResult;
}

export function useAutomaticSearchResults(
  query: string, generation: number, enabled: boolean, sources: readonly WorkbenchSearchSource[],
) {
  const request = useMemo(() => enabled && query.trim() ? { query: query.trim(), generation, sources } : null,
    [enabled, query, generation, sources]);
  const [results, setResults] = useState<{ request: SearchRequest; responses: SourceResponse[] }>();
  useLayoutEffect(() => {
    if (!request) return;
    const cancellation = new AbortController();
    const { signal } = cancellation;
    const publish = (source: WorkbenchSearchSource, result: SearchSourceResult) => {
      if (signal.aborted) return;
      setResults(current => ({
        request,
        responses: [...(current?.request === request ? current.responses : []), { source, result }],
      }));
    };
    const timer = window.setTimeout(() => {
      for (const source of request.sources) {
        void Promise.resolve().then(() => signal.aborted ? undefined :
          source.search(request.query, request.generation, signal)).then(result => {
          if (result) publish(source, result);
        }, (failure: unknown) => publish(source, {
          entries: [], error: failure instanceof Error ? failure.message : "Search failed.",
        }));
      }
    }, 120);
    return () => {
      cancellation.abort();
      window.clearTimeout(timer);
    };
  }, [request]);

  const responses = results?.request === request ? results.responses : [];
  return {
    responses: sources.flatMap(source => responses.filter(response => response.source === source)),
    loading: request !== null && responses.length < sources.length,
  };
}
