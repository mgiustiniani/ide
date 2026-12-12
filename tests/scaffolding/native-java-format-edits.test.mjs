import assert from "node:assert/strict";
import test from "node:test";
import { applyFormattingEdits } from "../story/support/native-java-format-edits.ts";

test("the Java formatting oracle applies UTF-16 positions against the original draft", () => {
  const result = applyFormattingEdits("a😀 b\nsecond", [
    { range: { start: { line: 1, character: 0 }, end: { line: 1, character: 6 } }, newText: "last" },
    { range: { start: { line: 0, character: 4 }, end: { line: 0, character: 5 } }, newText: "B" },
  ]);
  assert.equal(result, "a😀 B\nlast");
});

test("the Java formatting oracle preserves CRLF and rejects overlapping or invalid ranges", () => {
  assert.equal(applyFormattingEdits("a\r\nb", [
    { range: { start: { line: 1, character: 0 }, end: { line: 1, character: 1 } }, newText: "B" },
  ]), "a\r\nB");
  assert.throws(() => applyFormattingEdits("abc", [
    { range: { start: { line: 0, character: 0 }, end: { line: 0, character: 2 } }, newText: "x" },
    { range: { start: { line: 0, character: 1 }, end: { line: 0, character: 3 } }, newText: "y" },
  ]), /overlapping/);
  assert.throws(() => applyFormattingEdits("a\r\nb", [
    { range: { start: { line: 0, character: 2 }, end: { line: 1, character: 0 } }, newText: "" },
  ]), /position/);
});
