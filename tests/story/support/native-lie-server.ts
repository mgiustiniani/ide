import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { ownsLieListeners } from "./native-lie-listeners.js";

async function unusedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return address.port;
}

interface ServerOptions {
  executable: string;
  home: string;
  environment: NodeJS.ProcessEnv;
  arguments: string[];
  readinessTimeout: number;
  log?: number;
}

/** Owns a dedicated server and attests both listeners before the GUI sends input. */
export class NativeLieServer {
  private child?: ChildProcess;
  private exited?: Promise<number | null>;
  private ports?: readonly [number, number];
  private processError?: Error;

  async start(options: ServerOptions): Promise<number> {
    const api = await unusedPort();
    let management = await unusedPort();
    while (management === api) management = await unusedPort();
    this.ports = [api, management];
    this.child = spawn(options.executable, [
      "--host", "127.0.0.1", "--port", String(api),
      "--management-host", "127.0.0.1", "--management-port", String(management),
      ...options.arguments,
    ], { cwd: options.home, env: options.environment, stdio: ["ignore", options.log ?? "ignore", options.log ?? "ignore"] });
    const child = this.child;
    this.exited = new Promise((resolve) => {
      child.once("error", (error) => { this.processError = error; resolve(null); });
      child.once("exit", resolve);
    });
    await this.waitForReadiness(management, options.readinessTimeout);
    return api;
  }

  async ownsListeners(): Promise<boolean> {
    return Boolean(this.child?.pid && this.ports && await ownsLieListeners(this.child.pid, this.ports));
  }

  private async waitForReadiness(management: number, timeout: number): Promise<void> {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      if (this.processError) throw this.processError;
      if (this.child?.exitCode !== null || this.child.signalCode !== null)
        throw new Error("Synapse-LIE exited before readiness.");
      if (await this.ownsListeners()) {
        const response = await fetch(`http://127.0.0.1:${management}/actuator/health/readiness`,
          { signal: AbortSignal.timeout(1_000), redirect: "error" }).catch(() => undefined);
        await response?.body?.cancel();
        if (response?.ok && await this.ownsListeners()) return;
      }
      await delay(50);
    }
    throw new Error("The owned Synapse-LIE server did not become ready.");
  }

  async stop(): Promise<boolean> {
    const { child, exited } = this;
    if (!child || !exited) return true;
    if (this.processError) return false;
    if (child.exitCode !== null || child.signalCode !== null) return child.exitCode === 0;
    child.kill("SIGTERM");
    const result = await Promise.race([exited, delay(8_000, undefined, { ref: false }).then(() => "timeout" as const)]);
    if (result !== "timeout") return result === 0;
    child.kill("SIGKILL");
    await exited;
    return false;
  }
}
