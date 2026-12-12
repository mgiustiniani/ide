import type { AiAgentActivityEvent } from "@ide/ui";
import { isRecord, readStringField } from "./pi-record-fields";

type AiAgentChangedFile = NonNullable<AiAgentActivityEvent["changedFiles"]>[number];
const ACTIVITY_CHANGED_FILES_MAX = 5;

function normalizeChangedFiles(
  value: unknown,
  maxEntries?: number,
): AiAgentChangedFile[] | undefined {
  if (!Array.isArray(value)) return undefined;

  const entries: AiAgentChangedFile[] = [];
  const items = maxEntries === undefined ? value : value.slice(0, maxEntries);
  for (const item of items) {
    if (typeof item === "string" && item.trim()) {
      entries.push({ path: item.trim() });
      continue;
    }

    if (!isRecord(item)) continue;
    const path = readStringField(item, ["path", "filePath", "name"]);
    if (!path) continue;

    const status = readStringField(item, ["status", "changeType", "type"]);
    entries.push(status ? { path, status } : { path });
  }

  return entries.length > 0 ? entries : undefined;
}

function formatChangedFiles(value: unknown): string | undefined {
  if (!Array.isArray(value)) return undefined;

  const changedFiles = normalizeChangedFiles(value, ACTIVITY_CHANGED_FILES_MAX);
  if (!changedFiles) return undefined;

  const entries = changedFiles.map((changedFile) =>
    changedFile.status ? `${changedFile.path} (${changedFile.status})` : changedFile.path,
  );
  const suffix =
    value.length > ACTIVITY_CHANGED_FILES_MAX
      ? ` +${value.length - ACTIVITY_CHANGED_FILES_MAX} more`
      : "";
  return `changed files: ${entries.join(", ")}${suffix}`;
}

function appendChangedFilesFromValue(
  value: unknown,
  target: AiAgentChangedFile[],
  seen: Set<string>,
): void {
  const changedFiles = normalizeChangedFiles(value);
  if (!changedFiles) return;

  for (const changedFile of changedFiles) {
    const key = `${changedFile.path}\0${changedFile.status ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    target.push(changedFile);
  }
}

export function readActivityChangedFiles(
  event: Record<string, unknown>,
): AiAgentActivityEvent["changedFiles"] {
  const changedFiles: AiAgentChangedFile[] = [];
  const seen = new Set<string>();

  appendChangedFilesFromValue(event.changedFiles, changedFiles, seen);

  const details = event.details;
  if (isRecord(details)) {
    appendChangedFilesFromValue(details.changedFiles, changedFiles, seen);
  }

  const result = event.result;
  if (isRecord(result)) {
    const resultDetails = result.details;
    if (isRecord(resultDetails)) {
      appendChangedFilesFromValue(resultDetails.changedFiles, changedFiles, seen);
    }
    appendChangedFilesFromValue(result.changedFiles, changedFiles, seen);
  }

  return changedFiles.length > 0 ? changedFiles : undefined;
}

export function readChangedFilesDetail(value: unknown): string | undefined {
  if (!isRecord(value)) return undefined;

  const direct = formatChangedFiles(value.changedFiles);
  if (direct) return direct;

  const details = value.details;
  if (isRecord(details)) {
    return formatChangedFiles(details.changedFiles);
  }

  return undefined;
}
