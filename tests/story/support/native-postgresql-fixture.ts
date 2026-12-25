import assert from "node:assert/strict";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { open, readFile, unlink, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";

async function unusedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return address.port;
}

/** The native runner gives this disposable database its own loopback network. */
export class NativePostgresqlFixture {
  readonly username = "fixture";
  readonly password = randomBytes(24).toString("hex");
  private process?: ChildProcess;
  private exited?: Promise<number | null>;

  async start(root: string, log: string): Promise<string> {
    const bin = process.env.IDE_STORY_POSTGRESQL_BIN_DIR;
    assert.ok(bin && path.isAbsolute(bin), "Set IDE_STORY_POSTGRESQL_BIN_DIR to the PostgreSQL bin directory");
    const data = path.join(root, "postgres-data");
    const env = { PATH: "/usr/bin:/bin", HOME: root, LC_ALL: "C" };
    const secret = path.join(root, "postgres-test-password");
    await writeFile(secret, this.password + "\n", { flag: "wx", mode: 0o600 });
    try {
      await promisify(execFile)(path.join(bin, "initdb"), [
        "--pgdata", data, "--username", this.username, "--auth", "scram-sha-256",
        "--pwfile", secret, "--no-locale", "--encoding", "UTF8",
      ], { cwd: root, env, timeout: 20_000 });
    } finally { await unlink(secret); }

    const port = await unusedPort();
    const output = await open(log, "wx", 0o600);
    try {
      const child = spawn(path.join(bin, "postgres"), [
        "-D", data, "-h", "127.0.0.1", "-p", String(port), "-c", "unix_socket_directories=",
      ], { cwd: root, env, stdio: ["ignore", output.fd, output.fd] });
      this.process = child;
      this.exited = new Promise(resolve => {
        child.once("error", () => resolve(null));
        child.once("exit", resolve);
      });
    } finally { await output.close(); }
    await this.waitForReadiness(data, log, port);
    return `jdbc:postgresql://127.0.0.1:${port}/postgres?sslmode=disable`;
  }

  private async waitForReadiness(data: string, log: string, port: number): Promise<void> {
    for (let attempt = 0; attempt < 160; attempt++) {
      const child = this.process;
      assert.ok(child?.pid && child.exitCode === null && child.signalCode === null, "PostgreSQL fixture exited during startup");
      if ((await readFile(log, "utf8")).includes("database system is ready to accept connections")) {
        const [pid, , , boundPort] = (await readFile(path.join(data, "postmaster.pid"), "utf8")).split("\n");
        assert.equal(Number(pid), child.pid);
        assert.equal(Number(boundPort), port);
        return;
      }
      await delay(50);
    }
    throw new Error("The owned PostgreSQL fixture did not become ready.");
  }

  async stop(): Promise<void> {
    const { process: child, exited } = this;
    if (!child || !exited) return;
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGINT");
    const result = await Promise.race([exited, delay(8_000, "timeout" as const, { ref: false })]);
    if (result === "timeout") {
      child.kill("SIGKILL");
      await exited;
    }
    assert.equal(result, 0, "PostgreSQL fixture did not shut down cleanly");
  }
}
