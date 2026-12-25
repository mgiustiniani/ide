import type { KeyValueCollectionSample, KeyValueInspection } from "@ide/contracts";
import { displayBytes, hexBytes } from "./keyValueBytes";

function expiry(value: KeyValueInspection["expiry"]): string {
  if (value.state === "missing") return "Key did not exist when expiry was read.";
  if (value.state === "persistent") return "No expiration when expiry was read.";
  return `${value.milliseconds} ms remaining when expiry was read.`;
}

const sampleTitle = {
  list: "List entries", set: "Set member sample", hash: "Hash field sample", sortedSet: "Sorted set entries",
};

function SampleBytes({ encoded }: { encoded: string }) {
  const value = displayBytes(encoded, "(empty)");
  return <>
    <code className="whitespace-pre-wrap break-all">{value.text}</code>
    {value.kind !== "text" && <>{" "}<span className="ml-1 text-xs text-[var(--text-secondary)]">
      {value.kind === "empty" ? "Empty" : "Binary"}
    </span></>}
  </>;
}

function CollectionEntries({ sample }: { sample: KeyValueCollectionSample }) {
  const title = sampleTitle[sample.kind];
  if (sample.kind === "list" || sample.kind === "set") {
    const List = sample.kind === "list" ? "ol" : "ul";
    const marker = sample.kind === "list" ? "list-decimal" : "list-disc";
    return <List aria-label={title} className={`${marker} list-inside space-y-1`}>
      {sample.entries.map((entry, index) => <li key={index}><SampleBytes encoded={entry} /></li>)}
    </List>;
  }
  const hash = sample.kind === "hash";
  return <table aria-label={title} className="w-full table-fixed text-left">
    <thead className="bg-[var(--surface-header)]">
      <tr><th scope="col" className="p-1">{hash ? "Field" : "Member"}</th>
        <th scope="col" className="p-1">{hash ? "Value" : "Score"}</th></tr>
    </thead>
    <tbody>{sample.entries.map(([left, right], index) => <tr key={index} className="border-b border-[var(--border-default)]">
      <td className="p-1 align-top"><SampleBytes encoded={left} /></td>
      <td className="p-1 align-top">{hash ? <SampleBytes encoded={right} /> : <code className="break-all">{right}</code>}</td>
    </tr>)}</tbody>
  </table>;
}

function KeyValueContents({ observation }: { observation: KeyValueInspection }) {
  if (observation.valueStatus === "sampled" && observation.collectionSample) {
    const sample = observation.collectionSample;
    return <div className="my-2 space-y-1">
      <h5 className="font-medium">{sampleTitle[sample.kind]}</h5>
      {sample.entries.length ? <CollectionEntries sample={sample} /> : <p>No entries when read.</p>}
      {sample.limited && <p>Additional entries were available when read.</p>}
    </div>;
  }
  if (observation.valueStatus === "available" && observation.valueBase64 !== null)
    return <><p>String value</p><pre className="whitespace-pre-wrap break-all">{displayBytes(observation.valueBase64, "(empty value)").text}</pre></>;
  return <p>{observation.valueStatus === "missing" ? "Key was missing when read." : "Value inspection is unavailable for this key."}</p>;
}

export function KeyValueDetails({ observation }: { observation: KeyValueInspection }) {
  return <section aria-label="Key details" className="rounded border border-[var(--border-default)] p-2">
    <h4 className="font-semibold">Key details</h4>
    <p className="break-all font-mono">Key bytes (hex): {hexBytes(observation.keyBase64)}</p>
    <p>Type when read: {observation.keyType}</p>
    <p>{expiry(observation.expiry)}</p>
    <KeyValueContents observation={observation} />
    <p>Type, expiry and value are read separately and can change between requests.</p>
  </section>;
}
