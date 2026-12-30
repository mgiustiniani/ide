import type {
  PolyglotProjectScaffoldRequest,
  PolyglotProjectScaffoldResult,
} from "@ide/contracts";
import type { PolyglotProjectScaffoldPort } from "@ide/web-core/ports";
import { invokeTauri } from "./errors";

export class TauriPolyglotProjectScaffoldAdapter
  implements PolyglotProjectScaffoldPort
{
  async createProject(
    request: PolyglotProjectScaffoldRequest,
  ): Promise<PolyglotProjectScaffoldResult> {
    const raw = await invokeTauri<unknown>("create_polyglot_project", {
      request,
    });
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new Error("Invalid polyglot project scaffold response.");
    }
    const record = raw as Record<string, unknown>;
    if (
      record.workspaceId !== request.workspaceId ||
      record.generation !== request.generation ||
      typeof record.projectPath !== "string" ||
      typeof record.entryFile !== "string"
    ) {
      throw new Error(
        "Stale or malformed polyglot project scaffold response.",
      );
    }
    return raw as PolyglotProjectScaffoldResult;
  }
}
