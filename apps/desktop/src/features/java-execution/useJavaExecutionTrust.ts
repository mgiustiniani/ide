import { useCallback, useRef, useState } from "react";

/** A new grant authorizes new requests. It never revives an earlier launch. */
export function useJavaExecutionTrust() {
  const [trusted, setTrustedState] = useState(false);
  const grant = useRef<object | null>(null);

  const setTrusted = useCallback((value: boolean) => {
    if (value === Boolean(grant.current)) return;
    grant.current = value ? {} : null;
    setTrustedState(value);
  }, []);

  const hasTrust = useCallback(() => grant.current !== null, []);
  const captureTrust = useCallback((confirmMessage: string) => {
    const captured = grant.current;
    if (!captured) throw new Error(confirmMessage);
    return () => {
      if (grant.current !== captured) {
        throw new Error("Workspace trust was withdrawn. Confirm trust and start the operation again.");
      }
    };
  }, []);

  return { trusted, setTrusted, hasTrust, captureTrust };
}
