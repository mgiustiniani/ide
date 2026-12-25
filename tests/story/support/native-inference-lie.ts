import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { access, open, realpath, writeFile } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { NativeLieServer } from "./native-lie-server.js";
import { writePiLieProfile } from "./native-lie-profile.js";
import { observedPiRead, observedPiReply } from "./pi-read-round-trip.js";

const MODEL = { id: "qwen-flash-local", name: "Local Qwen Flash", contextWindow: 8192, maxTokens: 512 };
const FIXTURE = "lie-pi-fixture.txt";

function absoluteEnvironment(key: string): string {
  const value = process.env[key];
  assert.ok(value && path.isAbsolute(value), `Select an absolute ${key}.`);
  return value;
}

async function selectedWeights(): Promise<string> {
  const model = await realpath(absoluteEnvironment("IDE_LIE_INFERENCE_MODEL"));
  const file = await open(model, "r");
  try {
    const header = Buffer.alloc(4);
    assert.equal((await file.read(header, 0, header.length, 0)).bytesRead, 4);
    assert.equal(header.toString("ascii"), "GGUF");
  } finally { await file.close(); }
  return model;
}

function inferenceEnvironment(home: string): NodeJS.ProcessEnv {
  const interfaces = Object.values(networkInterfaces()).flatMap((entries) => entries ?? []);
  assert.ok(interfaces.some(({ address }) => address === "127.0.0.1") &&
    interfaces.every(({ internal }) => internal), "The inference replay needs a loopback-only network namespace.");
  const environment: NodeJS.ProcessEnv = { HOME: home, PATH: "/usr/bin:/bin" };
  for (const [source, target] of [
    ["IDE_LIE_INFERENCE_LIBRARIES", "LD_LIBRARY_PATH"],
    ["IDE_LIE_HIPBLASLT_KERNELS", "HIPBLASLT_TENSILE_LIBPATH"],
    ["IDE_LIE_ROCBLAS_KERNELS", "ROCBLAS_TENSILE_LIBPATH"],
  ]) {
    if (process.env[source]) environment[target] = absoluteEnvironment(source);
  }
  return environment;
}

/** Qualifies a selected inference runtime and Pi's own read tool in an isolated profile. */
export class NativeInferenceLie {
  readonly modelId = MODEL.id;
  readonly value = `LIE-${randomBytes(6).toString("hex")}`;
  readonly reply = "LIE-SUM-42";
  readonly replyPrompt = "Without using a tool, calculate 18 plus 24. Return only the result prefixed with LIE-SUM-.";
  readonly prompt = `Call the read tool on ${FIXTURE}. Then repeat the exact single line from that file with no other text.`;
  private readonly server = new NativeLieServer();
  private sessionDirectory = "";
  buildId = "";
  modelFile = "";

  async start(home: string, agentDir: string, workspace: string, logPath: string): Promise<void> {
    this.sessionDirectory = path.join(agentDir, "sessions");
    const port = await this.startServer(home, workspace, logPath);
    await writePiLieProfile(agentDir, port, MODEL, 75_000);
  }

  async startServer(home: string, workspace: string, logPath: string): Promise<number> {
    const environment = inferenceEnvironment(home);
    const executable = await realpath(absoluteEnvironment("IDE_LIE_INFERENCE_EXECUTABLE"));
    await access(executable, constants.X_OK);
    const result = await promisify(execFile)(executable, ["--build-info"], { env: environment, timeout: 5_000 });
    const identity = JSON.parse(result.stdout) as { engine?: string; build_id?: string; source_pin?: string };
    assert.match(identity.engine ?? "", /^gufo-embedded-/u);
    assert.match(identity.source_pin ?? "", /^[a-f0-9]{40}$/u);
    assert.match(identity.build_id ?? "", /^[a-f0-9]{40}$/u);
    this.buildId = identity.build_id!;
    const model = await selectedWeights();
    this.modelFile = path.basename(model);
    await writeFile(path.join(workspace, FIXTURE), `${this.value}\n`, { flag: "wx" });
    const log = await open(logPath, "wx", 0o600);
    let port: number;
    try {
      port = await this.server.start({ executable, home, environment, log: log.fd, readinessTimeout: 150_000,
        arguments: ["--model", model, "--model-id", MODEL.id, "--context", String(MODEL.contextWindow),
          "--max-output-tokens", String(MODEL.maxTokens), "--prefill-chunk", "1024", "--max-active", "1",
          "--thinking", "off", "--scheduler", "cold-exclusive", "--debug-completions", "--kv-live-session-cache", "off",
          "--kv-cache-ram-mb", "0", "--request-timeout-ms", "70000"] });
    } finally { await log.close(); }
    const response = await fetch(`http://127.0.0.1:${port}/v1/models`,
      { signal: AbortSignal.timeout(3_000), redirect: "error" });
    assert.ok(response.ok && await this.server.ownsListeners(), "The owned server did not advertise its models.");
    const catalog = await response.json() as { data: { id: string }[] };
    assert.deepEqual(catalog.data.map(({ id }) => id), [MODEL.id]);
    return port;
  }

  async observedRead(sessionDirectory = this.sessionDirectory, providerId = "synapse-lie") {
    assert.ok(await this.server.ownsListeners(), "The selected inference server is no longer listening.");
    return observedPiRead(sessionDirectory, MODEL.id, FIXTURE, this.value, providerId);
  }

  async observedReply() {
    assert.ok(await this.server.ownsListeners(), "The selected inference server is no longer listening.");
    return observedPiReply(this.sessionDirectory, MODEL.id, this.reply);
  }

  stop(): Promise<boolean> { return this.server.stop(); }
}
