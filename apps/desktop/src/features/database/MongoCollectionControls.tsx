import { useId } from "react";
import { isMongoDocumentId, MAX_MONGODB_INDEXES, MAX_MONGODB_SAMPLE_DOCUMENTS, type MongoDocumentId } from "@ide/contracts";

interface Props {
  lookup: MongoDocumentId | null;
  inspectingIndexes: boolean;
  disabled: boolean;
  onChange(lookup: MongoDocumentId | null): void;
  onInspectIndexes(): void;
}

const control = "max-w-full ide-field px-2 py-1";
const formatHint = {
  objectId: "Enter 24 hexadecimal characters.",
  string: "Enter a string of up to 512 UTF-8 bytes without control characters.",
  integer: "Enter a signed 64-bit integer in decimal.",
};

export function MongoCollectionControls({ lookup, inspectingIndexes, disabled, onChange, onInspectIndexes }: Props): JSX.Element {
  const hintId = useId();
  const hint = lookup ? formatHint[lookup.kind] : undefined;
  const invalid = lookup !== null && !isMongoDocumentId(lookup);
  return <fieldset disabled={disabled} className="space-y-2">
    <legend className="sr-only">Collection read</legend>
    <label className="flex flex-wrap items-center gap-2">Collection operation
      <select className={control} value={inspectingIndexes ? "indexes" : lookup ? "lookup" : "sample"}
        onChange={event => {
          if (event.target.value === "indexes") onInspectIndexes();
          else onChange(event.target.value === "lookup" ? { kind: "objectId", value: "" } : null);
        }}>
        <option value="sample">Sample documents</option>
        <option value="lookup">Find by ID</option>
        <option value="indexes">Inspect indexes</option>
      </select>
    </label>
    {lookup ? <div className="flex flex-wrap items-center gap-2">
      <label className="flex items-center gap-2">ID type
        <select className={control} value={lookup.kind}
          onChange={event => onChange({ kind: event.target.value as MongoDocumentId["kind"], value: "" })}>
          <option value="objectId">ObjectId</option>
          <option value="string">String</option>
          <option value="integer">Integer</option>
        </select>
      </label>
      <label className="flex items-center gap-2">Document ID
        <input className={control} value={lookup.value} spellCheck={false}
          aria-invalid={lookup.value !== "" && invalid} aria-describedby={invalid ? hintId : undefined}
          onChange={event => onChange({ ...lookup, value: event.target.value })} />
      </label>
      {invalid ? <p id={hintId} className="text-[var(--text-secondary)]">{hint}</p> : null}
    </div> : inspectingIndexes
      ? <p>List up to {MAX_MONGODB_INDEXES} indexes with their ordered keys and options.</p>
      : <p>Up to {MAX_MONGODB_SAMPLE_DOCUMENTS} documents in server order, shown as MongoDB Extended JSON.</p>}
  </fieldset>;
}
