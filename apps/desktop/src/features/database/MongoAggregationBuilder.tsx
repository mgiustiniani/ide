import { useEffect, useMemo, useState } from "react";
import {
  buildMongoAggregationPipeline,
  defaultExpressionForMongoStage,
  type MongoAggregationStage,
  type MongoAggregationStageOperator,
} from "@ide/web-core/database/tabularImportAndMongoPipeline";

const STAGE_OPERATORS: readonly MongoAggregationStageOperator[] = [
  "$match",
  "$project",
  "$lookup",
  "$unwind",
  "$group",
  "$sort",
  "$limit",
  "$skip",
];

export interface MongoAggregationBuilderProps {
  readonly selectedCollection: string | null;
}

export function MongoAggregationBuilder({
  selectedCollection,
}: MongoAggregationBuilderProps): JSX.Element {
  const [collectionName, setCollectionName] = useState(selectedCollection ?? "records");
  useEffect(() => {
    if (selectedCollection) {
      setCollectionName(selectedCollection);
    }
  }, [selectedCollection]);

  const [stages, setStages] = useState<MongoAggregationStage[]>(() => [
    {
      id: "stage-1",
      operator: "$match",
      enabled: true,
      expressionText: defaultExpressionForMongoStage("$match"),
    },
    {
      id: "stage-2",
      operator: "$limit",
      enabled: true,
      expressionText: "50",
    },
  ]);
  const [nextId, setNextId] = useState(3);
  const [copyStatus, setCopyStatus] = useState<string | null>(null);

  const compiled = useMemo(() => {
    try {
      return {
        result: buildMongoAggregationPipeline(collectionName, stages),
        error: null as string | null,
      };
    } catch (err) {
      return {
        result: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [collectionName, stages]);

  const btn =
    "rounded border border-[var(--border-default)] px-2.5 py-1 text-xs disabled:cursor-not-allowed disabled:opacity-50";
  const field = "ide-field px-2 py-1 text-xs";

  const copyText = async (label: string, text: string) => {
    try {
      await navigator.clipboard?.writeText(text);
      setCopyStatus(`Copied ${label} to clipboard.`);
    } catch {
      setCopyStatus(`Select and copy the ${label} from the preview box below.`);
    }
  };

  return (
    <section
      aria-label="MongoDB visual aggregation pipeline builder"
      className="flex flex-col gap-2.5 rounded border border-[var(--border-default)] p-3 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-sm font-semibold text-[var(--text-primary)]">
            Visual Aggregation Pipeline Builder
          </h4>
          <p className="text-[var(--text-secondary)]">
            Compose, reorder, and validate multi-stage MongoDB aggregation pipelines (read-only export; local worker remains strictly read-only).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5">
            <span>Collection:</span>
            <input
              aria-label="Aggregation target collection"
              className={`${field} w-36 font-mono`}
              value={collectionName}
              onChange={(e) => setCollectionName(e.currentTarget.value)}
            />
          </label>
          <button
            type="button"
            className={btn}
            onClick={() => {
              const id = `stage-${nextId}`;
              setNextId(nextId + 1);
              setStages((cur) => [
                ...cur,
                {
                  id,
                  operator: "$match",
                  enabled: true,
                  expressionText: defaultExpressionForMongoStage("$match"),
                },
              ]);
            }}
          >
            + Add Stage
          </button>
        </div>
      </div>

      <div className="space-y-2">
        {stages.map((stage, idx) => (
          <div
            key={stage.id}
            className="flex flex-col gap-1.5 rounded border border-[var(--border-default)] bg-[var(--surface-header)] p-2"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="font-mono text-[var(--text-secondary)]">#{idx + 1}</span>
                <label className="flex items-center gap-1">
                  <input
                    aria-label={`Enable stage ${idx + 1}`}
                    type="checkbox"
                    checked={stage.enabled}
                    onChange={(e) => {
                      const enabled = e.currentTarget.checked;
                      setStages((cur) =>
                        cur.map((s) => (s.id === stage.id ? { ...s, enabled } : s)),
                      );
                    }}
                  />
                  <span>Enabled</span>
                </label>
                <select
                  aria-label={`Stage ${idx + 1} operator`}
                  className={`${field} font-mono`}
                  value={stage.operator}
                  onChange={(e) => {
                    const op = e.currentTarget.value as MongoAggregationStageOperator;
                    setStages((cur) =>
                      cur.map((s) =>
                        s.id === stage.id
                          ? {
                              ...s,
                              operator: op,
                              expressionText: defaultExpressionForMongoStage(op),
                            }
                          : s,
                      ),
                    );
                  }}
                >
                  {STAGE_OPERATORS.map((op) => (
                    <option key={op} value={op}>
                      {op}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-label={`Move stage ${idx + 1} up`}
                  className={btn}
                  disabled={idx === 0}
                  onClick={() =>
                    setStages((cur) => {
                      if (idx === 0) return cur;
                      const copy = [...cur];
                      const prev = copy[idx - 1]!;
                      copy[idx - 1] = copy[idx]!;
                      copy[idx] = prev;
                      return copy;
                    })
                  }
                >
                  ↑
                </button>
                <button
                  type="button"
                  aria-label={`Move stage ${idx + 1} down`}
                  className={btn}
                  disabled={idx === stages.length - 1}
                  onClick={() =>
                    setStages((cur) => {
                      if (idx >= cur.length - 1) return cur;
                      const copy = [...cur];
                      const next = copy[idx + 1]!;
                      copy[idx + 1] = copy[idx]!;
                      copy[idx] = next;
                      return copy;
                    })
                  }
                >
                  ↓
                </button>
                <button
                  type="button"
                  aria-label={`Remove stage ${idx + 1}`}
                  className={btn}
                  disabled={stages.length <= 1}
                  onClick={() => setStages((cur) => cur.filter((s) => s.id !== stage.id))}
                >
                  ✕
                </button>
              </div>
            </div>

            <textarea
              aria-label={`Stage ${idx + 1} expression`}
              className={`${field} min-h-14 w-full font-mono`}
              value={stage.expressionText}
              onChange={(e) => {
                const v = e.currentTarget.value;
                setStages((cur) =>
                  cur.map((s) => (s.id === stage.id ? { ...s, expressionText: v } : s)),
                );
              }}
            />
          </div>
        ))}
      </div>

      {compiled.error ? (
        <p role="alert" className="text-[var(--danger-text)]">
          {compiled.error}
        </p>
      ) : compiled.result ? (
        <div className="flex flex-col gap-2">
          <pre
            aria-label="Generated MongoDB aggregation query"
            className="max-h-44 overflow-auto rounded border border-[var(--border-default)] bg-[var(--surface-header)] p-2 font-mono text-[11px]"
          >
            {compiled.result.mongoshQuery}
          </pre>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={btn}
              onClick={() => void copyText("pipeline JSON", compiled.result!.pipelineJson)}
            >
              Copy Pipeline JSON
            </button>
            <button
              type="button"
              className={btn}
              onClick={() => void copyText("mongosh query", compiled.result!.mongoshQuery)}
            >
              Copy mongosh Query
            </button>
          </div>
        </div>
      ) : null}

      {copyStatus ? <p role="status">{copyStatus}</p> : null}
    </section>
  );
}
