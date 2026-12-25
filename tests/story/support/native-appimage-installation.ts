import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type { NativeScenarioEnvironmentPaths } from "./native-scenario-environment.js";

const run = promisify(execFile);

function artifact(pathVariable: string, digestVariable: string) {
  const file = process.env[pathVariable];
  const digest = process.env[digestVariable];
  assert.ok(file && path.isAbsolute(file), `Expected an absolute ${pathVariable}`);
  assert.ok(digest && /^[0-9a-f]{64}$/u.test(digest), `Expected an AppImage digest in ${digestVariable}`);
  return { file, digest };
}

async function digest(file: string) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

export class NativeAppImageInstallation {
  readonly #previous = artifact("IDE_STORY_PREVIOUS_APPIMAGE_PATH", "IDE_STORY_PREVIOUS_APPIMAGE_SHA256");
  readonly #replacement = artifact("IDE_STORY_NATIVE_GUI_APPLICATION_PATH", "IDE_STORY_REPLACEMENT_APPIMAGE_SHA256");
  readonly file: string;
  readonly desktopEntry: string;
  readonly #icon: string;
  #registeredEntry?: string;
  #registeredIconDigest?: string;
  #replaced = false;

  constructor(private readonly directories: NativeScenarioEnvironmentPaths) {
    const installed = path.join(directories.xdgData, "paranoid-ide-appimage");
    this.file = path.join(installed, "Paranoid IDE.AppImage");
    this.desktopEntry = path.join(directories.xdgData, "applications", "com.ide.desktop.desktop");
    this.#icon = path.join(installed, "icon.png");
  }

  async install() {
    assert.notEqual(this.#previous.digest, this.#replacement.digest);
    await this.runInstaller(this.#previous, "--install-appimage");
    this.#registeredEntry = await readFile(this.desktopEntry, "utf8");
    assert.ok(this.#registeredEntry.split("\n").includes(`Exec=/usr/bin/env -- "${this.file}"`));
    assert.ok(this.#registeredEntry.split("\n").includes(`Icon=${this.#icon}`));
    this.#registeredIconDigest = await digest(this.#icon);
    await run("desktop-file-validate", [this.desktopEntry], { timeout: 5_000 });
    await this.verify();
  }

  async replace() {
    await this.verify();
    await assert.rejects(this.runInstaller(this.#replacement, "--install-appimage"), {
      code: 1,
      stderr: /A different AppImage is installed/u,
    });
    await this.verify();
    await this.runInstaller(this.#replacement, "--replace-appimage");
    this.#replaced = true;
    await this.verify();
  }

  private async runInstaller(source: ReturnType<typeof artifact>, command: "--install-appimage" | "--replace-appimage") {
    assert.equal(await digest(source.file), source.digest);
    return run(source.file, [command], {
      cwd: this.directories.temporary,
      env: { ...process.env, XDG_DATA_HOME: this.directories.xdgData, APPIMAGE_EXTRACT_AND_RUN: "1" },
      timeout: 45_000,
    });
  }

  async verify() {
    assert.equal(await readFile(this.desktopEntry, "utf8"), this.#registeredEntry);
    assert.equal(await digest(this.#icon), this.#registeredIconDigest);
    assert.equal(await digest(this.file), (this.#replaced ? this.#replacement : this.#previous).digest);
  }

  evidence() {
    return {
      previousAppImageSha256: this.#previous.digest,
      replacementAppImageSha256: this.#replacement.digest,
      sameInstallPathReplaced: this.#replaced,
    };
  }
}
