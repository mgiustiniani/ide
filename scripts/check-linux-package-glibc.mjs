#!/usr/bin/env node
import { execFile } from "node:child_process";
import { open, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const VERSION = /^\d+\.\d+(?:\.\d+)?$/u;
const ELF = Buffer.from([0x7f, 0x45, 0x4c, 0x46]);
const readElf = promisify(execFile);

export function glibcRequirements(readelfOutput) {
  const sections = readelfOutput.split(/^Version (?:symbols|definition|needs) section /mu);
  const needs = sections.find((section) => section.startsWith("'.gnu.version_r'")) ?? "";
  return [...needs.matchAll(/\bName: GLIBC_(\d+\.\d+(?:\.\d+)?)\s/gu)].map((match) => match[1]);
}

export function compareVersions(left, right) {
  const a = left.split(".").map(Number);
  const b = right.split(".").map(Number);
  for (let index = 0; index < 3; index++) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference) return difference;
  }
  return 0;
}

async function isElf(file) {
  const descriptor = await open(file, "r");
  try {
    const header = Buffer.alloc(ELF.length);
    const { bytesRead } = await descriptor.read(header, 0, header.length, 0);
    return bytesRead === ELF.length && header.equals(ELF);
  } finally {
    await descriptor.close();
  }
}

async function* elfFiles(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) yield* elfFiles(file);
    else if (entry.isFile() && await isElf(file)) yield file;
  }
}

async function checkPackage(directory, maximum) {
  const violations = [];
  let count = 0;
  let highest = null;
  for await (const file of elfFiles(directory)) {
    count++;
    const { stdout } = await readElf("readelf", ["--wide", "--version-info", "--", file], {
      encoding: "utf8", env: { ...process.env, LC_ALL: "C" }, maxBuffer: 8 * 1024 * 1024,
    });
    const requirement = glibcRequirements(stdout).sort(compareVersions).at(-1);
    if (!requirement) continue;
    if (highest === null || compareVersions(requirement, highest) > 0) highest = requirement;
    if (compareVersions(requirement, maximum) > 0) {
      violations.push({ file: path.relative(directory, file), requirement });
    }
  }
  if (!count) throw new Error("No ELF files found in the package directory.");
  return { count, highest, violations };
}

async function main(args) {
  const [directory, maximum] = args;
  if (args.length !== 2 || !VERSION.test(maximum)) {
    throw new Error("Usage: node scripts/check-linux-package-glibc.mjs PACKAGE_DIRECTORY MAXIMUM_GLIBC_VERSION");
  }
  const { count, highest, violations } = await checkPackage(path.resolve(directory), maximum);
  console.log(`Checked ${count} ELF files. Highest numeric glibc requirement: ${highest ?? "none"}.`);
  for (const { file, requirement } of violations.sort((a, b) => a.file.localeCompare(b.file))) {
    console.error(`${file} requires GLIBC_${requirement}, above the declared target ${maximum}.`);
  }
  return violations.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
