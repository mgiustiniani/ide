import type { MongoDocumentSample } from "@ide/contracts";
import { visibleMongoJson } from "./mongoMetadataDisplay";

export function MongoDocumentSampleView({ sample, lookup }: { sample: MongoDocumentSample; lookup?: boolean }): JSX.Element {
  if (!sample.documents.length) return <p role="status">{lookup ? "No document has that ID." : "No documents were returned."}</p>;
  return <section aria-label={lookup ? "MongoDB document lookup" : "MongoDB document sample"} className="space-y-2">
    <p role="status">{sample.hasMore ? `First ${sample.documents.length} documents shown.`
      : `${sample.documents.length} ${sample.documents.length === 1 ? "document" : "documents"} shown.`}</p>
    <ol className="space-y-2" aria-label="MongoDB documents">{sample.documents.map((document, index) =>
      <li key={index}>
        <pre className="overflow-auto rounded border border-[var(--border-default)] bg-[var(--surface-editor)] p-2 text-xs">
          {visibleMongoJson(document)}
        </pre>
      </li>)}
    </ol>
  </section>;
}
