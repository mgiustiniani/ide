#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { constants } from "node:fs";
import { access, mkdir, mkdtemp, open, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { convertPiSessionMessagesToAiAgentMessages, getLatestAiAgentAssistantResponse } from "../apps/desktop/src/features/ai-agent/pi-session-projection.ts";

const executable = process.env.IDE_REAL_PI_EXECUTABLE;
assert.ok(executable && path.isAbsolute(executable), "Set IDE_REAL_PI_EXECUTABLE to an absolute Pi executable path.");
await access(executable, constants.X_OK);
const root = await mkdtemp(path.join(tmpdir(), "ide-pi-rpc-presentation-"));
try {
  const home = path.join(root, "home");
  const workspace = path.join(root, "workspace");
  const agent = path.join(root, "agent");
  await Promise.all([home, workspace, agent].map((directory) => mkdir(directory)));
  const session = path.join(root, "session.jsonl");
  const timestamp = "2026-01-01T10:00:00.000Z";
  const entries = [
    { type: "session", version: 3, id: "0481ed9d-40c5-448c-ad12-951ee156fc52", timestamp, cwd: workspace },
    { type: "message", id: "a1b2c3d4", parentId: null, timestamp, message: {
      role: "user", content: "Explain this fixture", timestamp: 1767261600000,
    } },
    { type: "message", id: "b2c3d4e5", parentId: "a1b2c3d4", timestamp, message: {
      role: "assistant", content: [{ type: "text", text: "The fixture is ready." }],
      api: "openai-responses", provider: "fixture", model: "fixture", stopReason: "stop",
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      timestamp: 1767261601000,
    } },
  ];
  await writeFile(session, entries.map((entry) => JSON.stringify(entry)).join("\n") + "\n");
  const command = path.join(root, "request.jsonl");
  await writeFile(command, '{"id":"projection-1","type":"get_messages"}\n');
  const input = await open(command, "r");
  let result;
  try {
    result = spawnSync(executable, ["--offline", "--no-extensions", "--no-mcp", "--no-skills",
      "--no-context-files", "--no-approve", "--mode", "rpc", "--session", session], {
      cwd: workspace,
      env: { HOME: home, PATH: "/usr/bin:/bin", LANG: "C.UTF-8", PI_CODING_AGENT_DIR: agent, PI_OFFLINE: "1" },
      stdio: [input.fd, "pipe", "pipe"],
      encoding: "utf8", timeout: 30_000, killSignal: "SIGKILL", maxBuffer: 1024 * 1024,
    });
  } finally {
    await input.close();
  }
  assert.ifError(result.error);
  assert.equal(result.status, 0, "Pi RPC did not exit successfully.");
  const responses = result.stdout.split("\n").filter(Boolean).map((line) => JSON.parse(line));
  const response = responses.find((item) => item.id === "projection-1" && item.command === "get_messages");
  assert.equal(response?.success, true, "Pi did not confirm the requested session messages.");
  assert.ok(Array.isArray(response.data?.messages));
  const messages = convertPiSessionMessagesToAiAgentMessages(response.data.messages);
  assert.deepEqual(messages.map(({ role, content }) => ({ role, content })), [
    { role: "user", content: "Explain this fixture" },
    { role: "assistant", content: "The fixture is ready." },
  ]);
  assert.equal(getLatestAiAgentAssistantResponse(messages), "The fixture is ready.");
  process.stdout.write("Pi RPC session presentation verified.\n");
} finally {
  await rm(root, { recursive: true, force: true });
}
