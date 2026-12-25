import type { LocalModelPresetScope } from "@ide/contracts";
import { invokeTauri } from "./errors";

export class TauriLocalModelPresetPersistence {
  async read(scope: LocalModelPresetScope): Promise<string | null> {
    const response = await invokeTauri<unknown>("read_local_model_presets", { scope });
    if (response !== null && typeof response !== "string") throw new Error("Invalid saved local model profiles.");
    return response;
  }

  async write(scope: LocalModelPresetScope, expected: string | null, content: string): Promise<void> {
    await invokeTauri("write_local_model_presets", { scope, expected, content });
  }
}
