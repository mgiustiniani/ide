import { expect, it } from "vitest";
import { kotlinUsageHighlights, matchesKotlinUsageFilter, withKotlinSearchExcerpts } from "./KotlinSearchResultLink";

const path = "Calls.kt";
const location = (from: number, to: number) => ({
  path, range: { start: { line: 0, character: from }, end: { line: 0, character: to } },
});

it("filters callable references using provider evidence", () => {
  const plain = location(2, 8);
  const callable = { ...plain, accessKind: "callable-reference" as const };
  expect(matchesKotlinUsageFilter(plain, "all")).toBe(true);
  expect(matchesKotlinUsageFilter(plain, "callable-reference")).toBe(false);
  expect(matchesKotlinUsageFilter(callable, "callable-reference")).toBe(true);
  expect(matchesKotlinUsageFilter(callable, "read")).toBe(false);
});

it("filters generated copy arguments separately from property accesses", () => {
  const argument = { ...location(2, 8), accessKind: "copy-argument" as const };
  const read = { ...location(2, 8), accessKind: "read" as const };
  expect(matchesKotlinUsageFilter(argument, "all")).toBe(true);
  expect(matchesKotlinUsageFilter(argument, "copy-argument")).toBe(true);
  expect(matchesKotlinUsageFilter(argument, "read")).toBe(false);
  expect(matchesKotlinUsageFilter(argument, "write")).toBe(false);
  expect(matchesKotlinUsageFilter(read, "copy-argument")).toBe(false);
});

it("keeps complete supplementary characters at the edges of a clipped excerpt", () => {
  const before = "😀" + " ".repeat(47);
  const match = "choose";
  const after = " ".repeat(47) + "🧪";
  const result = withKotlinSearchExcerpts({
    groups: [{ locations: [location(before.length, before.length + match.length)] }],
    savedFiles: { [path]: before + match + after + "outside" },
  }, []);
  expect(result.groups[0].locations[0].excerpt).toEqual({ before, match, after: after + "…" });
});

it("omits an excerpt when the range or captured version cannot be verified", () => {
  const groups = [{ locations: [location(2, 8), location(1, 8)] }];
  const savedFiles = { [path]: "😀choose" };
  const stale = withKotlinSearchExcerpts({ groups, savedFiles, draftVersions: { [path]: 2 } }, [
    { path, text: "😀choice", version: 1 },
  ]);
  expect(stale.groups[0].locations.every(item => item.excerpt === undefined)).toBe(true);

  const saved = withKotlinSearchExcerpts({ groups, savedFiles }, []);
  expect(saved.groups[0].locations[0].excerpt?.match).toBe("choose");
  expect(saved.groups[0].locations[1].excerpt).toBeUndefined();
});

it("highlights usages separately from their declaration", () => {
  const text = "😀choose choose";
  const usage = location(9, 15);
  const result = withKotlinSearchExcerpts({
    groups: [{ title: "Declaration", locations: [location(2, 8)] }, { title: "Usages", locations: [usage] }],
    savedFiles: { [path]: text },
  }, []);
  expect(kotlinUsageHighlights(result, { path, text, dirty: false })).toEqual({ text, ranges: [usage.range] });
});
