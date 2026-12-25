#!/usr/bin/env node
import { readFileSync, readdirSync, existsSync, realpathSync } from "node:fs";
import { dirname, relative, resolve, extname } from "node:path";
import { pathToFileURL } from "node:url";

const MODULAR_CHAPTERS = {
  3: "03_context_and_scope.adoc",
  5: "05_building_block_view.adoc",
  6: "06_runtime_view.adoc",
  7: "07_deployment_view.adoc",
  9: "09_architecture_decisions.adoc",
};

function documents(root) {
  const top = readdirSync(root)
    .filter((name) => /\.(md|adoc)$/.test(name))
    .map((name) => resolve(root, name));
  function walk(directory) {
    if (!existsSync(directory)) return [];
    return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
      const path = resolve(directory, entry.name);
      return entry.isDirectory() ? walk(path) : /\.(md|adoc)$/.test(entry.name) ? [path] : [];
    });
  }
  return [...top, ...walk(resolve(root, "docs"))];
}

function anchors(text) {
  return new Set(
    text
      .split("\n")
      .filter((line) => /^#{1,6} /.test(line))
      .map((line) =>
        line
          .replace(/^#+ /, "")
          .toLowerCase()
          .replace(/[^\p{L}\p{N}\s_-]/gu, "")
          .replace(/\s/g, "-"),
      ),
  );
}

function markdownLinks(text) {
  return [...text.matchAll(/\[[^\]\n]*\]\(([^)\s]+)(?:\s+[^)]*)?\)/g)].map((match) => match[1]);
}

function asciidocLinks(text) {
  return [...text.matchAll(/\blink:([^\s[]+)\[/g)].map((match) => match[1]);
}

function documentLinks(text) {
  return [...markdownLinks(text), ...asciidocLinks(text)];
}

function readChapter(root, number) {
  const modular = resolve(root, "docs/arc42/src", MODULAR_CHAPTERS[number] ?? "");
  if (MODULAR_CHAPTERS[number] && existsSync(modular)) {
    return { text: readFileSync(modular, "utf8"), baseDir: dirname(modular), label: relative(root, modular) };
  }
  const arc = resolve(root, "ARC42.md");
  if (existsSync(arc)) {
    const section =
      readFileSync(arc, "utf8")
        .split(/^## /m)
        .find((part) => part.startsWith(`Section ${number}:`)) ?? "";
    return { text: section, baseDir: root, label: "ARC42.md" };
  }
  return null;
}

function validateDecisionIndex(root) {
  const chapter = readChapter(root, 9);
  if (!chapter) return [];

  const directory = resolve(root, "docs/adr");
  if (!existsSync(directory)) return ["docs/adr: missing architecture decision records"];

  const mdEntries = [...chapter.text.matchAll(/^\|\s*\[(\d{4})\]\(([^)]+)\)/gm)].map((m) => ({
    id: m[1],
    target: resolve(chapter.baseDir, m[2].split("#", 1)[0]),
  }));
  const adocEntries = [...chapter.text.matchAll(/^\|\s*link:([^\s[]+)\[(\d{4})\]/gm)].map((m) => ({
    id: m[2],
    target: resolve(chapter.baseDir, m[1].split("#", 1)[0]),
  }));
  const index = [...mdEntries, ...adocEntries];

  const failures = [];
  const records = new Map();
  for (const filename of readdirSync(directory).filter((name) => name.endsWith(".md") || name.endsWith(".adoc"))) {
    const path = resolve(directory, filename);
    const rel = relative(root, path);
    const document = readFileSync(path, "utf8");
    const id = document.match(/^(?:#|=) ADR (\d{4}) — /)?.[1];
    if (!id || !filename.startsWith(`${id}-`)) {
      failures.push(`${rel}: the filename and ADR heading must identify the same decision`);
      continue;
    }
    if (records.has(id)) failures.push(`${rel}: duplicate ADR ${id}`);
    records.set(id, path);
    if (index.filter((entry) => entry.id === id && entry.target === path).length !== 1) {
      failures.push(`${rel}: chapter 9 must link exactly once to ADR ${id}`);
    }
  }
  for (const entry of index) {
    if (records.get(entry.id) !== entry.target) {
      failures.push(`${chapter.label}: ADR ${entry.id} does not match ${relative(root, entry.target)}`);
    }
  }
  return failures;
}

function validateDiagramIndex(root) {
  const directory = resolve(root, "docs/c4");
  if (!existsSync(directory)) return [];
  const index = resolve(directory, "README.md");
  if (!existsSync(index)) return ["docs/c4/README.md: missing C4 diagram index"];

  const rows = [
    ...readFileSync(index, "utf8").matchAll(/^\|\s*\[[^\]\n]+\]\(([^)]+\.md)\)\s*\|\s*Chapter ([3567])\s*\|/gm),
  ];
  const failures = [];
  for (const filename of readdirSync(directory)) {
    if (filename === "README.md" || !filename.endsWith(".md")) continue;
    const path = resolve(directory, filename);
    const name = relative(root, path);
    const entries = rows.filter(([, file]) => resolve(directory, file) === path);
    if (entries.length !== 1) {
      failures.push(`${name}: list this diagram once in the C4 index under chapter 3, 5, 6 or 7`);
      continue;
    }
    const chapterNum = Number(entries[0][2]);
    const chapter = readChapter(root, chapterNum);
    if (!chapter) continue;
    const links = documentLinks(chapter.text);
    if (!links.some((link) => resolve(chapter.baseDir, link.split("#", 1)[0]) === path)) {
      failures.push(`${name}: add a link from ARC42 chapter ${chapterNum} (${chapter.label})`);
    }
  }
  return failures;
}

export function validateDocumentation(root) {
  root = realpathSync(root);
  const failures = [];
  for (const file of documents(root)) {
    const text = readFileSync(file, "utf8");
    const name = relative(root, file);
    if (/\b[a-fA-F0-9]{40,64}\b/.test(text))
      failures.push(`${name}: redundant commit/checksum value in human documentation`);
    const links = documentLinks(text);
    for (const link of links) {
      if (/^https?:\/\//i.test(link)) {
        if (/\/commit\/[a-f0-9]+/i.test(link))
          failures.push(`${name}: individual commit link ${link}`);
        continue;
      }
      if (/^(?:[a-z]+:|\/|[A-Za-z]:\\)/i.test(link)) {
        failures.push(`${name}: non-repository document link ${link}`);
        continue;
      }
      const [path, fragment] = link.split("#");
      const target = path ? resolve(dirname(file), decodeURIComponent(path)) : file;
      const location = relative(root, target);
      if (location.startsWith("..") || !existsSync(target)) {
        failures.push(`${name}: missing or outside-repository link ${link}`);
        continue;
      }
      if (relative(root, realpathSync(target)).startsWith("..")) {
        failures.push(`${name}: link resolves outside repository ${link}`);
        continue;
      }
      if (
        fragment &&
        extname(target) === ".md" &&
        !anchors(readFileSync(target, "utf8")).has(fragment)
      )
        failures.push(`${name}: missing heading ${link}`);
    }
  }
  failures.push(...validateDecisionIndex(root), ...validateDiagramIndex(root));
  return failures;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const failures = validateDocumentation(resolve(process.argv[2] ?? "."));
  for (const failure of failures) console.error(failure);
  console.log(`Documentation policy: ${failures.length ? "FAIL" : "PASS"}`);
  process.exitCode = failures.length ? 1 : 0;
}
