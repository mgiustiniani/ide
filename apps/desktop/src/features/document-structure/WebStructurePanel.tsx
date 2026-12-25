import { useLayoutEffect, useRef, useState } from "react";
import type {
  RefactorKitDocumentSymbol, RefactorKitDocumentSymbolsRequest, RefactorKitDocumentSymbolsResult,
  SavedSnapshotSemanticSessionStartResult,
} from "@ide/contracts";
import { matchesSavedSource, sourceContentSha256, type SavedSourceLoader } from "../editor/savedSource";
import type { StructureWorkspace } from "./structureActivity";
import { sameWebStructureDocument, type WebStructureDocument } from "./webStructureDocument";

type Session = Readonly<SavedSnapshotSemanticSessionStartResult>;

interface Props {
  scope: StructureWorkspace;
  document: WebStructureDocument;
  supported: boolean;
  session: Session | null;
  sessionBusy: boolean;
  canStartSession: boolean;
  sessionMessage: string | null;
  startSession(): Promise<void>;
  retireSession(session: Session): void;
  configure(): void;
  getDocument(): WebStructureDocument | null;
  loadSaved: SavedSourceLoader;
  read(request: RefactorKitDocumentSymbolsRequest): Promise<RefactorKitDocumentSymbolsResult>;
}

interface OutlineRead {
  document: WebStructureDocument;
  session: Session;
  current(): boolean;
  result?: RefactorKitDocumentSymbolsResult;
  error?: string;
}

const sourceChanged = "The saved file changed. Compare with disk before reading declarations again.";
const endedCodes = new Set(["REFACTORKIT_SEMANTIC_SNAPSHOT_STALE", "REFACTORKIT_SEMANTIC_SESSION_ENDED",
  "REFACTORKIT_SEMANTIC_SESSION_INACTIVE"]);

function failureMessage(error: unknown) {
  const code = error instanceof Error ? error.message : "";
  if (code === "REFACTORKIT_DOCUMENT_SYMBOLS_TOO_LARGE") return "This draft exceeds the size limit for an outline request.";
  if (endedCodes.has(code)) return "The semantic session is stale. Start a new session to read declarations.";
  if (code === "REFACTORKIT_DOCUMENT_SYMBOLS_UNAVAILABLE") return "RefactorKit did not provide declarations for this file.";
  return "Could not read the file's declarations.";
}

export function WebStructurePanel(props: Props) {
  const latest = useRef(props);
  latest.current = props;
  const request = useRef<symbol | null>(null);
  const [outline, setOutline] = useState<OutlineRead>();
  const visible = outline?.current() ? outline : undefined;
  const pending = visible && !visible.result && !visible.error;
  const { scope, document, session } = props;
  const language = document.languageId === "typescript" ? "TypeScript" : "JavaScript";
  useLayoutEffect(() => () => { request.current = null; }, []);

  const readDeclarations = async () => {
    if (!scope.active || !props.supported || !session || document.otherDrafts || props.sessionBusy) return;
    const token = Symbol();
    request.current = token;
    const current = () => {
      const owner = latest.current;
      return request.current === token && owner.scope.active && owner.supported &&
        owner.scope.workspaceId === session.workspaceId && owner.scope.generation === session.workspaceGeneration &&
        owner.scope.isCurrent() && session.sessionId === owner.session?.sessionId &&
        session.semanticLease === owner.session.semanticLease && sameWebStructureDocument(document, owner.getDocument());
    };
    const reading = { document, session, current };
    setOutline(reading);
    try {
      const savedSha256 = await sourceContentSha256(document.savedBase);
      if (!current()) return;
      const result = await props.read({
        workspaceId: session.workspaceId, workspaceGeneration: session.workspaceGeneration,
        sessionId: session.sessionId, semanticLease: session.semanticLease, languageId: document.languageId,
        requestId: crypto.randomUUID(), path: document.path, savedSha256,
        ...(document.dirty ? { overlay: { version: document.version, text: document.text } } : {}),
      });
      if (current()) setOutline({ ...reading, result });
    } catch (error) {
      if (!current()) return;
      setOutline({ ...reading, error: failureMessage(error) });
      if (error instanceof Error && endedCodes.has(error.message)) props.retireSession(session);
    }
  };

  const reveal = async (item: RefactorKitDocumentSymbol, read: OutlineRead) => {
    if (!read.current()) return;
    const saved = await matchesSavedSource(props.loadSaved, read.document.path, read.document.savedBase);
    if (!read.current()) return;
    if (!saved) {
      setOutline({ ...read, result: undefined, error: sourceChanged });
      return;
    }
    await props.scope.reveal(read.document.path, item.range, read.current);
  };

  return (
    <section aria-label={`${language} Structure`} className="space-y-2 p-3 text-sm">
      {!props.supported ? <p role="status">RefactorKit document symbols are unavailable for this file.</p>
        : document.otherDrafts ? <p role="status">Save or discard the other TypeScript and JavaScript drafts before reading declarations.</p>
        : session ? (
          <button type="button" className="rounded border px-2 py-1"
            disabled={!scope.active || props.sessionBusy || Boolean(pending)} onClick={() => void readDeclarations()}>
            Read {language} declarations
          </button>
        ) : props.canStartSession || props.sessionBusy ? (
          <button type="button" className="rounded border px-2 py-1"
            disabled={!scope.active || props.sessionBusy} onClick={() => void props.startSession()}>
            Start {language} semantic session
          </button>
        ) : (
          <button type="button" className="underline" onClick={props.configure}>
            Configure {language} tools in Search
          </button>
        )}
      {props.sessionBusy ? <p role="status">Waiting for the semantic session…</p> : null}
      {!session && props.sessionMessage ? <p role="status">{props.sessionMessage}</p> : null}
      {pending ? <p role="status">Reading declarations…</p> : null}
      {visible?.error ? <p role="alert">{visible.error}</p> : null}
      {visible?.result?.truncated ? <p role="status">The outline is limited to the first returned declarations.</p> : null}
      {visible?.result?.symbols.length === 0 ? <p role="status">No declarations found in this file.</p> : null}
      {visible?.result?.symbols.length ? (
        <ul aria-label="File declarations" className="space-y-1">
          {visible.result.symbols.map(item => (
            <li key={item.id}>
              <button type="button" className="max-w-full truncate text-left underline"
                aria-label={`Open ${item.kind} ${item.name}`} onClick={() => void reveal(item, visible)}>
                {item.name}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
