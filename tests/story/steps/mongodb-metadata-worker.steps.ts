import { After, Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { access } from "node:fs/promises";
import { createServer, type Server } from "node:net";
import { isAbsolute, resolve } from "node:path";
import { spawn } from "node:child_process";
import type { StoryWorld } from "../support/world.js";

interface Fixture { server: Server; port: number; connections: number; before: number; exitCodes: number[]; worker: string }
const fixtures = new WeakMap<StoryWorld, Fixture>();
const stalled = new WeakMap<StoryWorld, { worker: string; result?: Record<string, unknown> }>();

function fixture(world: StoryWorld): Fixture {
  const value = fixtures.get(world);
  if (!value) throw new Error("MongoDB worker fixture is unavailable");
  return value;
}

function runWorker(path: string, input: unknown): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(path, [], { stdio: ["pipe", "ignore", "pipe"] });
    let error = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (value: string) => { error += value.slice(0, Math.max(0, 2048 - error.length)); });
    const timer = setTimeout(() => { child.kill(); reject(new Error("MongoDB worker did not exit")); }, 10_000);
    child.once("error", (reason) => { clearTimeout(timer); reject(reason); });
    child.once("close", (code) => {
      clearTimeout(timer);
      if (code === null) reject(new Error(error));
      else resolve(code);
    });
    child.stdin.on("error", (reason) => { clearTimeout(timer); child.kill(); reject(reason); });
    child.stdin.end(JSON.stringify(input));
  });
}

Given<StoryWorld>("the MongoDB metadata worker has a monitored local endpoint", async function () {
  const path = process.env.IDE_STORY_MONGODB_WORKER_PATH;
  if (!path || !isAbsolute(path)) throw new Error("Set IDE_STORY_MONGODB_WORKER_PATH to the built worker");
  await access(path);
  const value: Fixture = { server: createServer(), port: 0, connections: 0, before: 0, exitCodes: [], worker: path };
  fixtures.set(this, value);
  value.server.on("connection", (socket) => { value.connections++; socket.destroy(); });
  await new Promise<void>((resolve, reject) => {
    value.server.once("error", reject);
    value.server.listen(0, "127.0.0.1", resolve);
  });
  const address = value.server.address();
  if (!address || typeof address === "string") throw new Error("No local endpoint");
  value.port = address.port;
});

When<StoryWorld>("the worker receives unsupported connection and mutation requests", { timeout: 30_000 }, async function () {
  const value = fixture(this);
  for (const request of [
    { action: "listDatabases", port: value.port, host: "example.com" },
    { action: "listDatabases", port: value.port, password: "fixture-secret" },
    { action: "dropDatabase", port: value.port },
  ]) value.exitCodes.push(await runWorker(value.worker, request));
  value.before = value.connections;
});

Then<StoryWorld>("it refuses them without contacting the endpoint", function () {
  const value = fixture(this);
  assert.deepEqual(value.exitCodes, [1, 1, 1]);
  assert.equal(value.before, 0);
});

Then<StoryWorld>("a valid local request reaches the endpoint", { timeout: 15_000 }, async function () {
  const value = fixture(this);
  assert.equal(await runWorker(value.worker, { action: "listDatabases", port: value.port }), 1);
  assert.ok(value.connections > value.before);
});

After<StoryWorld>({ tags: "@mongodb-worker-input" }, async function () {
  const value = fixtures.get(this);
  if (value?.server.listening) await new Promise<void>((resolve, reject) => value.server.close((error) => error ? reject(error) : resolve()));
});

Given<StoryWorld>("the MongoDB metadata worker is available for a stalled-response test", async function () {
  const worker = process.env.IDE_STORY_MONGODB_WORKER_PATH;
  if (!worker || !isAbsolute(worker)) throw new Error("Set IDE_STORY_MONGODB_WORKER_PATH to the built worker");
  await access(worker);
  stalled.set(this, { worker });
});

When<StoryWorld>("the local test server receives a metadata request and stops responding", { timeout: 35_000 }, async function () {
  const value = stalled.get(this);
  if (!value) throw new Error("MongoDB worker fixture is unavailable");
  value.result = await new Promise((accept, reject) => {
    const child = spawn("python3", [resolve("tests/story/support/mongodb-stalled-peer.py"), value.worker], { detached: true });
    let output = "";
    let error = "";
    child.stdout.setEncoding("utf8"); child.stderr.setEncoding("utf8");
    child.stdout.on("data", (text: string) => { output += text.slice(0, Math.max(0, 4096 - output.length)); });
    child.stderr.on("data", (text: string) => { error += text.slice(0, Math.max(0, 4096 - error.length)); });
    const timer = setTimeout(() => {
      if (child.pid && child.exitCode === null) { try { process.kill(-child.pid, "SIGKILL"); } catch { child.kill("SIGKILL"); } }
      reject(new Error("MongoDB stalled-response test timed out"));
    }, 30_000);
    child.once("error", (reason) => { clearTimeout(timer); reject(reason); });
    child.once("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) { reject(new Error(error || "MongoDB stalled-response test failed")); return; }
      try { accept(JSON.parse(output) as Record<string, unknown>); } catch (reason) { reject(reason); }
    });
  });
});

Then<StoryWorld>("terminating the worker closes its connection and reaps the process", function () {
  assert.deepEqual(stalled.get(this)?.result, { requestObserved: true, socketClosed: true, workerReaped: true });
});
