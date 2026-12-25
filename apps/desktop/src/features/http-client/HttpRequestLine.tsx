import { useId } from "react";
import type { HttpRequestMethod } from "@ide/contracts";
import { Button } from "@ide/ui";

const METHODS: readonly HttpRequestMethod[] = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];

interface Props {
  method: HttpRequestMethod;
  url: string;
  busy: boolean;
  canSend: boolean;
  onMethodChange(method: HttpRequestMethod): void;
  onUrlChange(url: string): void;
  onSend(): void;
}

export function HttpRequestLine({ method, url, busy, canSend, onMethodChange, onUrlChange, onSend }: Props) {
  const id = useId();
  return (
    <form className="flex min-w-0 shrink-0 flex-wrap gap-2" onSubmit={(event) => {
      event.preventDefault();
      onSend();
    }}>
      <label className="sr-only" htmlFor={`${id}-method`}>HTTP method</label>
      <select id={`${id}-method`} aria-label="HTTP method" className="ide-field px-2 py-1 text-sm" value={method}
        onChange={(event) => onMethodChange(event.currentTarget.value as HttpRequestMethod)}>
        {METHODS.map((value) => <option key={value} value={value}>{value}</option>)}
      </select>
      <label className="sr-only" htmlFor={`${id}-url`}>Request URL</label>
      <input id={`${id}-url`} aria-label="Request URL" autoCapitalize="off" autoComplete="url" autoCorrect="off"
        className="ide-field min-w-48 flex-1 px-2 py-1 text-sm"
        maxLength={8192} placeholder="http://localhost:8080/api/hello" spellCheck={false}
        value={url} onChange={(event) => onUrlChange(event.currentTarget.value)} />
      <Button type="submit" disabled={!canSend}>{busy ? "Sending…" : "Send"}</Button>
    </form>
  );
}
