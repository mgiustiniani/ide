import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";

/** A dumb HTTP Git server. The first request stays pending until Git cancels it. */
export async function nativeCloneGitServer(repository: string) {
  let release: () => void = () => undefined;
  let releaseDisconnect: () => void = () => undefined;
  const firstRequest = new Promise<void>(resolve => { release = resolve; });
  const firstDisconnect = new Promise<void>(resolve => { releaseDisconnect = resolve; });
  let requests = 0;
  const server = createServer((request, response) => {
    requests += 1;
    if (requests === 1) {
      response.once("close", releaseDisconnect);
      release();
      return;
    }
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const filename = url.pathname.match(/^\/fixture\.git\/([A-Za-z0-9._/-]+)$/u)?.[1];
    if (!filename || filename.split("/").includes("..")) {
      response.writeHead(404).end();
      return;
    }
    void readFile(path.join(repository, filename)).then(bytes => {
      response.writeHead(200, { "Content-Type": "application/octet-stream" }).end(bytes);
    }).catch(() => response.writeHead(404).end());
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return {
    firstRequest,
    firstDisconnect,
    url: "http://127.0.0.1:" + address.port + "/fixture.git",
    requestCount: () => requests,
    close: () => new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
      server.closeAllConnections();
    }),
  };
}
