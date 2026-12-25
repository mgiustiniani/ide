import { JDBC_SAVEPOINT_LIMIT, type JavaDatabaseSessionState, type JavaDatabaseTransactionAction } from "@ide/contracts";
import { useState } from "react";

type SavepointChange = "rollback-to" | "release";

interface Props {
  session: JavaDatabaseSessionState;
  disabled: boolean;
  onTransaction(action: JavaDatabaseTransactionAction, savepointId?: number): Promise<void>;
  buttonClass: string;
}

export function SqlSavepoints({ session, disabled, onTransaction, buttonClass }: Props) {
  const [selected, setSelected] = useState<number>();
  const [confirmation, setConfirmation] = useState<{
    session: JavaDatabaseSessionState;
    action: SavepointChange;
    id: number;
  }>();
  const ids = session.savepoints;
  if (session.autoCommit || !ids) return null;
  const target = selected !== undefined && ids.includes(selected) ? selected : ids.at(-1);
  const pending = confirmation?.session === session && ids.includes(confirmation.id) ? confirmation : undefined;

  function confirm() {
    if (!pending || disabled) return;
    setConfirmation(undefined);
    void onTransaction(pending.action, pending.id);
  }

  return (
    <fieldset className="space-y-2 border-t border-[var(--border-default)] pt-2" disabled={disabled}>
      <legend className="font-semibold">Savepoints</legend>
      <div className="flex flex-wrap items-end gap-2">
        <button type="button" className={buttonClass} disabled={ids.length >= JDBC_SAVEPOINT_LIMIT || !!pending}
          onClick={() => void onTransaction("savepoint")}>Create savepoint</button>
        {target !== undefined && <>
          <label className="flex flex-col gap-1">
            <span>Savepoint</span>
            <select className="ide-field px-2 py-1" value={target} disabled={!!pending}
              onChange={event => setSelected(Number(event.currentTarget.value))}>
              {ids.map(id => <option key={id} value={id}>Savepoint {id}</option>)}
            </select>
          </label>
          <button type="button" className={buttonClass} disabled={!!pending}
            onClick={() => setConfirmation({ session, action: "rollback-to", id: target })}>Roll back to savepoint</button>
          <button type="button" className={buttonClass} disabled={!!pending}
            onClick={() => setConfirmation({ session, action: "release", id: target })}>Release savepoint</button>
        </>}
      </div>
      {ids.length >= JDBC_SAVEPOINT_LIMIT && <p>Release a savepoint before creating another.</p>}
      {pending && <div role="group" aria-label="Confirm savepoint action" className="space-y-2">
        <p>{pending.action === "rollback-to"
          ? `Roll back changes made after Savepoint ${pending.id}?`
          : `Release Savepoint ${pending.id} and its later savepoints?`}</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={buttonClass} onClick={confirm}>
            {pending.action === "rollback-to" ? "Confirm rollback to savepoint" : "Confirm release of savepoint"}
          </button>
          <button type="button" className={buttonClass} onClick={() => setConfirmation(undefined)}>Cancel</button>
        </div>
      </div>}
    </fieldset>
  );
}
