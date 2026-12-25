import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { mkdir, readFile, readdir, realpath, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);
export const historyPrompt = "Read the saved workspace conversation";
export const foreignPrompt = "Read the unrelated workspace conversation";
export const historyReply = "This reply was saved by the Codex conversation fixture.";

/** A deterministic Responses peer for seeding real Codex logs in an isolated profile. */
function writeReply(response: import("node:http").ServerResponse, text: string, id: string) {
  const content = [{ type: "output_text", text, annotations: [] }];
  const message = { id: `msg_${id}`, type: "message", role: "assistant", status: "completed", content };
  const completed = { id: `resp_${id}`, object: "response", created_at: 1, status: "completed", model: "fixture",
    output: [message], usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15,
      input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } } };
  const events = [
    { type: "response.created", response: { ...completed, status: "in_progress", output: [] } },
    { type: "response.output_item.added", output_index: 0, item: { ...message, status: "in_progress", content: [] } },
    { type: "response.output_text.delta", output_index: 0, content_index: 0, item_id: message.id, delta: text },
    { type: "response.output_item.done", output_index: 0, item: message },
    { type: "response.completed", response: completed },
  ];
  response.writeHead(200, { "content-type": "text/event-stream" });
  const frame = (event: typeof events[number]) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
  response.write(events.slice(0, 3).map(frame).join(""));
  return () => response.end(events.slice(3).map(frame).join(""));
}

async function seed(executable: string, env: NodeJS.ProcessEnv, port: number, cwd: string, prompt: string) {
  const command = exec(executable, ["exec", "--skip-git-repo-check", "-s", "read-only", "-m", "fixture",
    "-c", 'model_provider="fixture"', "-c", 'model_providers.fixture.name="Fixture"',
    "-c", `model_providers.fixture.base_url="http://127.0.0.1:${port}/v1"`,
    "-c", 'model_providers.fixture.wire_api="responses"', "-c", "model_providers.fixture.supports_websockets=false",
    "-c", "model_providers.fixture.request_max_retries=0", "-c", "model_providers.fixture.stream_max_retries=0",
    "-c", "analytics.enabled=false", prompt,
  ], { env, cwd, timeout: 20_000, maxBuffer: 64 * 1024 });
  command.child.stdin?.end();
  const { stdout } = await command;
  assert.equal(stdout.trim(), historyReply);
}

export async function savedHistoryBytes(home: string) {
  const sessions = path.join(home, "sessions");
  const files = (await readdir(sessions, { recursive: true })).filter(file => file.endsWith(".jsonl")).sort();
  return Promise.all(files.map(async file => [file, await readFile(path.join(sessions, file), "utf8")] as const));
}

export async function prepareCodexHistory(root: string, workspace: string) {
  const requested = process.env.IDE_STORY_NATIVE_AGENT_EXECUTABLE ?? (await exec("which", ["codex"])).stdout.trim();
  assert.ok(path.isAbsolute(requested));
  const executable = await realpath(requested);
  const home = path.join(root, "codex-history-home");
  const bin = path.join(root, "codex-history-bin");
  const unrelated = path.join(root, "unrelated-conversation");
  await Promise.all([mkdir(home), mkdir(bin), mkdir(unrelated)]);
  await symlink(executable, path.join(bin, "codex"));
  const env = { HOME: home, CODEX_HOME: home, PATH: "/usr/bin:/bin", LANG: "C.UTF-8" };
  const version = (await exec(executable, ["--version"], { env, timeout: 5_000 })).stdout.trim();
  let requests = 0;
  const server = createServer((request, response) => {
    if (request.method !== "POST" || request.url !== "/v1/responses") { response.writeHead(404).end(); return; }
    request.on("end", () => { requests++; writeReply(response, historyReply, "history")(); });
    request.resume();
  });
  await new Promise<void>((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    await seed(executable, env, address.port, workspace, historyPrompt);
    await seed(executable, env, address.port, unrelated, foreignPrompt);
    assert.equal(requests, 2);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
  const logs = await savedHistoryBytes(home);
  assert.equal(logs.length, 2);
  return { home, logs, version, environment: { CODEX_HOME: home, PATH: `${bin}${path.delimiter}${process.env.PATH ?? ""}` } };
}

export const followUpPrompts = ["Follow up on the saved fixture", "Stop this unfinished reply", "Continue after stopping"] as const;
export const newConversationPrompt = "Start a new read-only workspace conversation";
export const followUpReplies = ["First streamed Codex reply", "Partial reply before Stop", "Reply after the confirmed stop"] as const;

export async function openCodexFollowUpPeer(home: string) {
  const observations: { input: string; tools: string[]; disconnected: boolean; finish: () => void }[] = [];
  const server = createServer((request, response) => {
    if (request.method !== "POST" || request.url !== "/v1/responses") { response.writeHead(404).end(); return; }
    const chunks: Buffer[] = [];
    request.on("data", (part: Buffer) => chunks.push(part));
    request.on("end", () => {
      const payload = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { input?: unknown; tools?: { name?: string; type?: string }[] };
      const index = observations.length;
      const input = JSON.stringify(payload.input);
      const tools = (payload.tools ?? []).map(tool => tool.name ?? tool.type ?? "");
      if (index >= followUpReplies.length) { response.writeHead(400).end(); return; }
      const finish = writeReply(response, followUpReplies[index], `follow_up_${index}`);
      const call = { input, tools, disconnected: false, finish };
      response.on("close", () => { if (!response.writableEnded) call.disconnected = true; });
      observations.push(call);
      if (index === 2) finish();
    });
  });
  await new Promise<void>((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  await writeFile(path.join(home, "config.toml"), `model_provider = "fixture"
model = "fixture"
[model_providers.fixture]
name = "Fixture"
base_url = "http://127.0.0.1:${address.port}/v1"
wire_api = "responses"
request_max_retries = 0
stream_max_retries = 0
supports_websockets = false
`, { flag: "wx" });
  return {
    observations,
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    },
  };
}
