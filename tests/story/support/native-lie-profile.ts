import { writeFile } from "node:fs/promises";
import path from "node:path";

export async function writePiLieProfile(agentDirectory: string, port: number, model: {
  id: string;
  name: string;
  contextWindow: number;
  maxTokens: number;
}, timeoutMs: number): Promise<void> {
  const models = { providers: { "synapse-lie": { baseUrl: `http://127.0.0.1:${port}/v1`,
    api: "openai-completions", apiKey: "local-loopback-not-a-secret", models: [{ ...model,
      reasoning: false, input: ["text"], inputLimits: { maxRequestBytes: 1048576 },
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      compat: { maxTokensField: "max_tokens", supportsReasoningEffort: false, supportsStrictMode: false } }] } } };
  const settings = { defaultProvider: "synapse-lie", defaultModel: model.id, defaultThinkingLevel: "off",
    enabledModels: [`synapse-lie/${model.id}`], packages: [], defaultTools: ["read"],
    compaction: { enabled: false }, retry: { enabled: false, provider: { maxRetries: 0, timeoutMs } } };
  await writeFile(path.join(agentDirectory, "models.json"), JSON.stringify(models), { flag: "wx", mode: 0o600 });
  await writeFile(path.join(agentDirectory, "settings.json"), JSON.stringify(settings), { flag: "wx", mode: 0o600 });
}
