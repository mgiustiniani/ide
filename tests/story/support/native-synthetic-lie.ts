import assert from "node:assert/strict";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { constants } from "node:fs";
import { access, realpath, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { ownsLieListeners } from "./native-lie-listeners.js";

const FIXTURE = "LIE-PI-FIXTURE-CONTENT\n";

async function unusedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return address.port;
}

async function selectedFixture(env: NodeJS.ProcessEnv): Promise<string> {
  const selected = process.env.IDE_LIE_SYNTHETIC_EXECUTABLE;
  assert.ok(selected && path.isAbsolute(selected), "Select an absolute IDE_LIE_SYNTHETIC_EXECUTABLE.");
  const executable = await realpath(selected);
  assert.equal(path.basename(executable), "test-synthetic-server");
  await access(executable, constants.X_OK);
  const info = await promisify(execFile)(executable, ["--build-info"], { env, timeout: 5_000 });
  const identity: unknown = JSON.parse(info.stdout);
  assert.ok(identity && typeof identity === "object" && "engine" in identity &&
    identity.engine === "cpu-test-fixture-NOT-INFERENCE" && "hardware_qualified" in identity &&
    identity.hardware_qualified === false, "Selected LIE executable is not the synthetic CPU fixture.");
  return executable;
}

/** An explicitly selected CPU fixture; never a model, GPU run or production LIE instance. */
export class NativeSyntheticLie {
  private process?: ChildProcess;
  private processError?: Error;

  async start(home: string, agentDir: string, workspace: string): Promise<void> {
    const env = { HOME: home, PATH: "/usr/bin:/bin", HIP_VISIBLE_DEVICES: "-1",
      ROCR_VISIBLE_DEVICES: "-1", CUDA_VISIBLE_DEVICES: "-1" };
    const executable = await selectedFixture(env);
    const api = await unusedPort();
    let management = await unusedPort();
    while (management === api) management = await unusedPort();
    await this.writeProfile(agentDir, api);
    await writeFile(path.join(workspace, "lie-pi-fixture.txt"), FIXTURE, { flag: "wx" });
    this.process = spawn(executable, ["--model", ":fixture:", "--context", "32768", "--host", "127.0.0.1",
      "--port", String(api), "--management-host", "127.0.0.1", "--management-port", String(management)],
    { cwd: home, env, stdio: "ignore" });
    this.process.once("error", (error) => { this.processError = error; });
    await this.waitForReadiness(api, management);
  }

  private async waitForReadiness(api: number, management: number): Promise<void> {
    const child = this.process;
    assert.ok(child && child.pid);
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      if (this.processError) throw this.processError;
      if (child.exitCode !== null || child.signalCode !== null) throw new Error("Synthetic LIE exited before readiness.");
      try {
        if (await ownsLieListeners(child.pid, [api, management])) {
          const response = await fetch(`http://127.0.0.1:${management}/actuator/health/readiness`,
            { signal: AbortSignal.timeout(1_000) });
          if (response.ok && await ownsLieListeners(child.pid, [api, management])) return;
        }
      } catch { /* The owned server may still be starting. */ }
      await delay(50);
    }
    throw new Error("Synthetic LIE did not become ready.");
  }

  private async writeProfile(agentDir: string, port: number): Promise<void> {
    const models = { providers: { "synapse-lie": { baseUrl: `http://127.0.0.1:${port}/v1`,
      api: "openai-completions", apiKey: "local-loopback-not-a-secret", models: [{ id: "cpu-test-fixture",
        name: "CPU fixture NOT INFERENCE", reasoning: false, input: ["text"], contextWindow: 32768,
        maxTokens: 512, inputLimits: { maxRequestBytes: 1048576 },
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        compat: { maxTokensField: "max_tokens", supportsReasoningEffort: false, supportsStrictMode: false } }] } } };
    const settings = { defaultProvider: "synapse-lie", defaultModel: "cpu-test-fixture",
      defaultThinkingLevel: "off", enabledModels: ["synapse-lie/cpu-test-fixture"], packages: [],
      compaction: { enabled: false }, retry: { enabled: false, provider: { maxRetries: 0, timeoutMs: 30000 } } };
    await writeFile(path.join(agentDir, "models.json"), JSON.stringify(models), { flag: "wx", mode: 0o600 });
    await writeFile(path.join(agentDir, "settings.json"), JSON.stringify(settings), { flag: "wx", mode: 0o600 });
  }

  async stop(): Promise<boolean> {
    const child = this.process;
    if (!child) return true;
    if (this.processError) return false;
    if (child.exitCode !== null || child.signalCode !== null) return child.exitCode === 0;
    const exited = new Promise<boolean>((resolve) => child.once("exit", (code) => resolve(code === 0)));
    child.kill("SIGTERM");
    const result = await Promise.race([exited, delay(5_000, undefined, { ref: false }).then(() => null)]);
    if (result !== null) return result;
    child.kill("SIGKILL");
    await exited;
    return false;
  }
}
