import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { createConnection, createServer } from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const binaryKey = Buffer.from([0, 255, 120]);
const bomKey = Buffer.from([0xef, 0xbb, 0xbf, 0x61]);

/** A server owned by one native scenario, with persistence and remote access disabled. */
export class NativeKeyValueFixture {
  private child?: ChildProcess;
  private readonly collectionImages = new Map<string, Buffer>();
  port = 0;
  version = "";

  constructor(private readonly kind: "Valkey" | "Redis") {}

  async start(directory: string): Promise<void> {
    const variable = this.kind === "Valkey" ? "IDE_STORY_VALKEY_SERVER_PATH" : "IDE_STORY_REDIS_SERVER_PATH";
    const executable = process.env[variable];
    assert.ok(executable && path.isAbsolute(executable), `Set ${variable} to a ${this.kind} server executable`);
    this.port = await freePort();
    this.child = spawn(executable, ["--bind", "127.0.0.1", "--port", String(this.port),
      "--save", "", "--appendonly", "no", "--protected-mode", "yes"], { cwd: directory, stdio: "ignore" });
    let launchError: Error | undefined;
    this.child.on("error", (error) => { launchError = error; });
    let started = false;
    for (let count = 0; count < 100; count++) {
      if (launchError) throw launchError;
      if (this.child.exitCode !== null) throw new Error(`${this.kind} fixture exited during startup`);
      try { started = (await this.command([Buffer.from("PING")])).equals(Buffer.from("+PONG\r\n")); }
      catch { /* Wait for the owned server to listen. */ }
      if (started) break;
      await delay(50);
    }
    assert.ok(started, `${this.kind} fixture did not start`);
    assert.ok(this.child.pid, `${this.kind} fixture has no process identity`);
    const info = await this.command([Buffer.from("INFO"), Buffer.from("server")]);
    assert.ok(info.toString().includes(`\r\nprocess_id:${this.child.pid}\r\n`),
      `The local port is not owned by the scenario's ${this.kind} process`);
    const server = info.toString();
    const versionField = this.kind === "Valkey" ? "valkey_version" : "redis_version";
    const version = server.match(new RegExp(`\\r\\n${versionField}:([^\\r\\n]+)\\r\\n`, "u"));
    assert.ok(version, `The fixture did not identify itself as ${this.kind}`);
    if (this.kind === "Redis") assert.ok(!server.includes("\r\nvalkey_version:"), "The fixture is Valkey, not Redis");
    this.version = version[1];
    assert.equal(this.child.exitCode, null, `${this.kind} fixture exited before initialization`);
    assert.equal((await this.command([Buffer.from("SET"), Buffer.from("hello"), Buffer.from("value")])).toString(), "+OK\r\n");
    assert.equal((await this.command([Buffer.from("SET"), Buffer.from("literal?name"), Buffer.from("literal-value")])).toString(), "+OK\r\n");
    assert.equal((await this.command([Buffer.from("SET"), binaryKey, binaryKey])).toString(), "+OK\r\n");
    assert.equal((await this.command([Buffer.from("SET"), Buffer.from("hex: 00ff78"), Buffer.from("text-label-value")])).toString(), "+OK\r\n");
    assert.equal((await this.command([Buffer.from("SET"), bomKey, Buffer.from("bom-value")])).toString(), "+OK\r\n");
    assert.equal((await this.command([Buffer.from("SET"), Buffer.alloc(0), Buffer.from("empty-key-value")])).toString(), "+OK\r\n");
    assert.equal((await this.command([Buffer.from("SET"), Buffer.from("(empty key)"), Buffer.from("named")])).toString(), "+OK\r\n");
    assert.equal((await this.command([Buffer.from("SET"), Buffer.from("expiring"), Buffer.from("temporary"), Buffer.from("PX"), Buffer.from("60000")])).toString(), "+OK\r\n");
    assert.equal((await this.command([Buffer.from("SET"), Buffer.from("gone"), Buffer.from("temporary")])).toString(), "+OK\r\n");
    await this.seedCollections();
  }

  private async seedCollections() {
    const empty = Buffer.alloc(0);
    const tail = Array.from({ length: 15 }, (_, index) => `item-${index + 1}`);
    const insertions = [
      ["list", ":18\r\n", ["RPUSH", "list", "element", binaryKey, empty, ...tail]],
      ["hash", ":2\r\n", ["HSET", "hash", "field", binaryKey, binaryKey, "binary-field-value"]],
      ["set", ":3\r\n", ["SADD", "set", "member", binaryKey, empty]],
      ["ranking", ":3\r\n", ["ZADD", "ranking", "-1.25", "low", "3", "high", "+inf", "infinity"]],
      ["events", "$3\r\n1-0\r\n", ["XADD", "events", "1-0", "message", "event"]],
    ] as const;
    for (const [key, expected, arguments_] of insertions) {
      const request = arguments_.map((argument) => typeof argument === "string" ? Buffer.from(argument) : argument);
      assert.equal((await this.command(request)).toString(), expected);
      const image = await this.command([Buffer.from("DUMP"), Buffer.from(key)]);
      assert.equal(image[0], 36, `${key} has no serialized value`);
      this.collectionImages.set(key, image);
    }
  }

  async removeGone(): Promise<void> {
    assert.equal((await this.command([Buffer.from("DEL"), Buffer.from("gone")])).toString(), ":1\r\n");
  }

  async waitForClientCount(expected: number): Promise<void> {
    for (let attempt = 0; attempt < 100; attempt++) {
      const reply = await this.command([Buffer.from("CLIENT"), Buffer.from("LIST")]);
      const body = reply.subarray(reply.indexOf("\r\n") + 2, reply.length - 2).toString();
      if (body.split("\n").filter(Boolean).length === expected) return;
      await delay(20);
    }
    throw new Error(`The isolated ${this.kind} server did not reach ${expected} clients`);
  }

  async assertUnchanged(): Promise<void> {
    assert.deepEqual(await this.command([Buffer.from("GET"), binaryKey]), Buffer.from([36, 51, 13, 10, 0, 255, 120, 13, 10]));
    assert.equal((await this.command([Buffer.from("GET"), Buffer.from("hex: 00ff78")])).toString(), "$16\r\ntext-label-value\r\n");
    assert.equal((await this.command([Buffer.from("GET"), bomKey])).toString(), "$9\r\nbom-value\r\n");
    assert.equal((await this.command([Buffer.from("GET"), Buffer.alloc(0)])).toString(), "$15\r\nempty-key-value\r\n");
    assert.equal((await this.command([Buffer.from("GET"), Buffer.from("(empty key)")])).toString(), "$5\r\nnamed\r\n");
    assert.equal((await this.command([Buffer.from("GET"), Buffer.from("hello")])).toString(), "$5\r\nvalue\r\n");
    assert.equal((await this.command([Buffer.from("GET"), Buffer.from("literal?name")])).toString(), "$13\r\nliteral-value\r\n");
    assert.equal((await this.command([Buffer.from("GET"), Buffer.from("expiring")])).toString(), "$9\r\ntemporary\r\n");
    for (const [key, expected] of this.collectionImages) {
      assert.deepEqual(await this.command([Buffer.from("DUMP"), Buffer.from(key)]), expected, `${key} changed during inspection`);
    }
  }

  async stop(): Promise<void> {
    const child = this.child;
    if (!child || child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
    child.kill("SIGTERM");
    const exited = await Promise.race([new Promise<boolean>((resolve) => child.once("exit", () => resolve(true))), delay(3_000).then(() => false)]);
    if (!exited) {
      child.kill("SIGKILL");
      await Promise.race([new Promise<void>((resolve) => child.once("exit", () => resolve())), delay(3_000)]);
      throw new Error(`${this.kind} fixture did not stop normally`);
    }
  }

  private command(parts: Buffer[]): Promise<Buffer> {
    const payload = Buffer.concat([Buffer.from(`*${parts.length}\r\n`), ...parts.flatMap((part) =>
      [Buffer.from(`$${part.length}\r\n`), part, Buffer.from("\r\n")])]);
    return new Promise((resolve, reject) => {
      const socket = createConnection({ host: "127.0.0.1", port: this.port });
      const chunks: Buffer[] = [];
      socket.setTimeout(1_000, () => socket.destroy(new Error(`${this.kind} fixture timed out`)));
      socket.on("error", reject);
      socket.on("connect", () => socket.write(payload));
      socket.on("data", (chunk) => {
        chunks.push(chunk);
        const reply = Buffer.concat(chunks);
        const end = reply.indexOf("\r\n");
        if (end < 0) return;
        const length = reply[0] === 36 ? Number(reply.subarray(1, end).toString()) : -1;
        if (length >= 0 && reply.length < end + 2 + length + 2) return;
        socket.destroy(); resolve(reply);
      });
    });
  }
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") { server.close(); reject(new Error("No local port")); return; }
      server.close((error) => error ? reject(error) : resolve(address.port));
    });
  });
}

/** Supplies a local endpoint that rejects its protocol handshake. */
export async function withRejectedKeyValueConnection(action: (port: number) => Promise<void>): Promise<void> {
  const server = createServer((socket) => socket.destroy());
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("No local port");
    await action(address.port);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}
