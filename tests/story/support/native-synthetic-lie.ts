import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { NativeLieServer } from "./native-lie-server.js";
import { writePiLieProfile } from "./native-lie-profile.js";

const FIXTURE = "LIE-PI-FIXTURE-CONTENT\n";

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
  private server = new NativeLieServer();

  async start(home: string, agentDir: string, workspace: string): Promise<void> {
    const environment = { HOME: home, PATH: "/usr/bin:/bin", HIP_VISIBLE_DEVICES: "-1",
      ROCR_VISIBLE_DEVICES: "-1", CUDA_VISIBLE_DEVICES: "-1" };
    const executable = await selectedFixture(environment);
    await writeFile(path.join(workspace, "lie-pi-fixture.txt"), FIXTURE, { flag: "wx" });
    const port = await this.server.start({ executable, home, environment, readinessTimeout: 10_000,
      arguments: ["--model", ":fixture:", "--context", "32768"] });
    await writePiLieProfile(agentDir, port,
      { id: "cpu-test-fixture", name: "CPU fixture NOT INFERENCE", contextWindow: 32768, maxTokens: 512 }, 30_000);
  }

  stop(): Promise<boolean> { return this.server.stop(); }
}
