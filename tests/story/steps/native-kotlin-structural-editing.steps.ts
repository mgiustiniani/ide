import assert from "node:assert/strict";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { After, Given, Then, When } from "@cucumber/cucumber";
import { matchesNativeArtifactEvidence } from "../support/native-artifact-evidence.js";
import { NativeDesktopApplication } from "../support/native-desktop-application.js";
import { NativeEditorSurface, textKeySequence } from "../support/native-editor-surface.js";
import { NativeScenarioEnvironmentLease } from "../support/native-scenario-environment.js";
import { pasteNativeText } from "../support/native-text-input.js";
import type { StoryWorld } from "../support/world.js";

const files = ["Score.kt", "Score.kts"] as const;
const loopSetup = "val numbers = listOf(20, 22)\n";
const templateFiles = { "MainTemplate.kt": "mai\n", "LoopTemplate.kts": loopSetup + "fori\n" } as const;
const literalFiles = {
  "KDoc.kt": "class Documented {\n    /** */\n    fun answer() = 42\n}\n",
  "KDocBody.kts": "/**\n * Summary\n */\nval answer = 42\n",
  "KDocText.kts": 'val text = """\n    /** */\n    * Summary\n"""\n',
  "KDocTyping.kt": "class Documented {\n    /*\n    fun answer() = 42\n}\n",
  "KDocExisting.kts": "/*  */\nval answer = 42\n",
  "KDocLiteral.kts": 'val text = """raw /*"""\n//*\n// /*\n/* note /* nested */ */\n',
  "KDocInterpolation.kt": "val text = \"value \${ run { /* 42 } }\"\n",
  "ManualPairs.kts": 'val raw = """"""\n/** */\n',
  "UnicodeIdentifiers.kt": [
    "annotation class 注釈",
    "annotation class Example",
    "@注釈 class Étiquette",
    "@Example class Other",
    "val foré = 41",
    "val val٢ = foré + 1",
    "fun 戻り値() = val٢",
    "",
  ].join("\n"),
  "NumericLiterals.kts": [
    "val count = 1__024uL",
    "val mask = 0xCA_FEUL",
    "val flags = 0b10__01u",
    "val fraction = .5F",
    "val exponent = 1.2e-2",
    "val until = 1..<4",
    "val closed = 1..4",
    "val member = 1.toString()",
    "",
  ].join("\n"),
  "Shebang.kts": "#!/usr/bin/env -S kotlin\nval text = \n",
  "CommentTemplate.kt": "/**\n/* nested Kotlin comment */\nmai\n*/\n",
  "RawTemplate.kts": 'val text = """\nfori\nprefix $ suffix\n"""\n',
  "RawClosingTemplate.kt": 'val folder = """C:\\work\\"""\nval text = \n',
  "RawOpeningTemplate.kts": "val text = \n",
  "RawClosingOnly.kts": 'val text = """value\n',
  "UnclosedCharacter.kt": "val text = \"value \${ '{\n    41 + 1 } suffix\"\n",
  "Interpolation.kt": 'val label = "value ${ /* } */ run { "}" }; value }"\n',
  "RawInterpolation.kts": 'val label = """value ${ value } suffix"""\n',
  "ShortInterpolation.kt": 'val label = "ordinary $éclair $`display name` \\$escaped"\n',
  "ShortInterpolation.kts": 'val label = """raw $field $π٢ \\$rawName"""\n',
  "EscapedInterpolation.kt": 'val label = "escaped \\$ suffix"\nval actual = "ordinary $ suffix"\n',
  "RawBackslashInterpolation.kts": 'val label = """raw \\$ suffix"""\n',
  "EscapedIdentifierInterpolation.kt": 'val `close} brace` = 42\nval label = "value ${`close} brace` + 1}"\n',
  "RawEscapedIdentifierInterpolation.kts": 'val `open{ brace` = 42\nval label = """value ${`open{ brace`} suffix\nfori\n"""\nval result = \n',
} as const;
const source = `fun score(value: Int): Int {
    if (value > 0) {
        return (value + 1)
    }
    return 0
}
`;
const expression = "value + 1";
const sessions = new WeakMap<StoryWorld, { app: NativeDesktopApplication; lease: NativeScenarioEnvironmentLease }>();

function session(world: StoryWorld) {
  const active = sessions.get(world);
  assert(active, "The Kotlin editing fixture was not opened");
  return active;
}

async function runEditorAction(app: NativeDesktopApplication, label: string) {
  const browser = app.browser();
  await browser.$("button=Commands").click();
  const palette = browser.$('[role="dialog"][aria-label="Command palette"]');
  await palette.waitForDisplayed();
  await palette.$('input[aria-label="Search commands"]').setValue(label);
  const command = palette.$(`[role="option"][aria-label^="${label}"]`);
  await command.waitForDisplayed();
  await command.click();
  await palette.waitForExist({ reverse: true });
}

Given<StoryWorld>("the packaged editor has a Kotlin source file and script with no configured compiler", { timeout: 45_000 }, async function () {
  assert.equal(this.targetEvidence?.artifactKind, "appimage");
  assert(matchesNativeArtifactEvidence(this.targetEvidence));
  const lease = await NativeScenarioEnvironmentLease.acquire("REQ-IDE-KOTLIN-EDITOR-NATIVE-001");
  const app = new NativeDesktopApplication();
  sessions.set(this, { app, lease });
  for (const file of files) await writeFile(path.join(lease.paths.workspace, file), source);
  for (const [file, text] of Object.entries(templateFiles)) await writeFile(path.join(lease.paths.workspace, file), text);
  for (const [file, text] of Object.entries(literalFiles)) await writeFile(path.join(lease.paths.workspace, file), text);
  await mkdir(path.join(lease.paths.workspace, "test-support"));
  await app.launch({ IDE_KOTLIN_DEFINITION_COMPILER_JAR: "", IDE_KOTLIN_DEFINITION_COMPILER_CLASSPATH: "" });
  await app.waitForFileExplorer();
});

When<StoryWorld>("the person toggles line and block comments and undoes the edits in both buffers", { timeout: 60_000 }, async function () {
  const { app, lease } = session(this);
  const browser = app.browser();
  const editor = new NativeEditorSurface(app);
  for (const file of files) {
    await editor.open(file, source);
    await editor.selectText(file, "return (value + 1)");
    await runEditorAction(app, "Toggle Kotlin Line Comment");
    await editor.assertBuffer(file, source.replace("return (value + 1)", "// return (value + 1)"));
    await editor.assertDirty(file, true);
    assert.equal(await readFile(path.join(lease.paths.workspace, file), "utf8"), source);
    await editor.focus(file);
    await browser.keys(["Control", "z"]);
    await editor.assertBuffer(file, source);
    await editor.assertDirty(file, false);

    await editor.selectText(file, "(value + 1)");
    await runEditorAction(app, "Toggle Kotlin Block Comment");
    await editor.assertBuffer(file, source.replace("(value + 1)", "/* (value + 1) */"));
    await editor.assertDirty(file, true);
    await editor.focus(file);
    await browser.keys(["Control", "z"]);
    await editor.assertBuffer(file, source);
    await editor.assertDirty(file, false);
  }
});

Then<StoryWorld>("both Kotlin buffers can expand and shrink selections, jump between brackets, and fold and unfold a block", { timeout: 60_000 }, async function () {
  const { app } = session(this);
  const browser = app.browser();
  const editor = new NativeEditorSurface(app);
  const cursor = browser.$('[data-testid="editor-cursor-position"]');
  const waitForColumn = (column: number) => browser.waitUntil(async () =>
    await cursor.getAttribute("aria-label") === `Line 3, column ${column}`);
  for (const file of files) {
    await editor.open(file, source);
    await editor.selectText(file, expression);
    await browser.keys("ArrowLeft");
    await browser.keys("ArrowRight");
    await runEditorAction(app, "Expand Kotlin Selection");
    await waitForColumn(22);
    await runEditorAction(app, "Expand Kotlin Selection");
    await waitForColumn(26);
    await runEditorAction(app, "Shrink Kotlin Selection");
    await waitForColumn(22);

    await editor.selectText(file, "(value + 1)");
    await browser.keys("ArrowLeft");
    await runEditorAction(app, "Go to Matching Kotlin Bracket");
    await waitForColumn(26);

    await editor.selectText(file, "if (value > 0) {");
    await browser.keys("ArrowLeft");
    await runEditorAction(app, "Fold Kotlin Block");
    await browser.waitUntil(async () => !(await editor.renderedText({ file })).includes(expression));
    await runEditorAction(app, "Unfold Kotlin Block");
    await editor.assertBuffer(file, source);
    await editor.assertDirty(file, false);
  }
});

Then<StoryWorld>("three opening quotes complete a raw string in both Kotlin buffers", { timeout: 60_000 }, async function () {
  const { app, lease } = session(this);
  const browser = app.browser();
  const editor = new NativeEditorSurface(app);
  const prefix = "val text = ";
  const delimiter = '"""';
  const type = async (text: string) => {
    try {
      await browser.performActions([{ type: "key", id: "kotlin-raw-string", actions: textKeySequence(text) }]);
    } finally {
      await browser.releaseActions();
    }
  };
  for (const [file, multiline] of [["RawClosingTemplate.kt", false], ["RawOpeningTemplate.kts", true]] as const) {
    const saved = literalFiles[file];
    await editor.open(file, saved);
    await editor.selectText(file, prefix.trimEnd());
    await browser.keys("ArrowRight");
    await browser.keys("End");
    await type(delimiter);
    await editor.assertBuffer(file, saved.replace(prefix, prefix + delimiter.repeat(2)));
    const body = "C:\\work\\";
    if (multiline) {
      await type("value");
      await editor.assertBuffer(file, saved.replace(prefix, prefix + delimiter + "value" + delimiter));
      await browser.keys("Escape");
      await type("\uE006"); // WebDriver Return on the main keyboard.
      await editor.assertBuffer(file, saved.replace(prefix, prefix + delimiter + "value\n" + delimiter));
    }
    await type(body);
    const value = (multiline ? "value\n" : "") + body;
    const expected = saved.replace(prefix, prefix + delimiter + value + delimiter);
    await editor.assertBuffer(file, expected);
    await type(delimiter);
    await editor.assertBuffer(file, expected);
    const line = saved.split("\n").indexOf(prefix) + (multiline ? 2 : 1);
    const column = (multiline ? 0 : prefix.length + delimiter.length) + body.length + delimiter.length + 1;
    assert.equal(await browser.$('[data-testid="editor-cursor-position"]').getAttribute("aria-label"),
      `Line ${line}, column ${column}`);
    await editor.assertDirty(file, true);
    assert.equal(await readFile(path.join(lease.paths.workspace, file), "utf8"), saved);
    await editor.discardUsingDisk(file, saved, { expectedBuffer: expected });
  }
  const file = "RawClosingOnly.kts";
  const saved = literalFiles[file];
  await editor.open(file, saved);
  await editor.selectText(file, "value");
  await browser.keys("ArrowRight");
  await type(delimiter);
  const expected = saved.replace("value", "value" + delimiter);
  await editor.assertBuffer(file, expected);
  await editor.discardUsingDisk(file, saved, { expectedBuffer: expected });

  const regularFile = "RawOpeningTemplate.kts";
  const regularSaved = literalFiles[regularFile];
  await editor.open(regularFile, regularSaved);
  await editor.selectText(regularFile, prefix.trimEnd());
  await browser.keys("ArrowRight");
  await browser.keys("End");
  await type('"');
  await type('\\"');
  const regularDraft = regularSaved.replace(prefix, prefix + '"\\""');
  await editor.assertBuffer(regularFile, regularDraft);
  await editor.discardUsingDisk(regularFile, regularSaved, { expectedBuffer: regularDraft });
});

Then<StoryWorld>("automatic pairs respect comments, Kotlin strings and interpolation", { timeout: 45_000 }, async function () {
  const { app } = session(this);
  const browser = app.browser();
  const editor = new NativeEditorSurface(app);
  for (const [file, saved, anchor, key, inserted] of [
    ["Shebang.kts", literalFiles["Shebang.kts"], "-S kotlin", "(", "("],
    ["Shebang.kts", literalFiles["Shebang.kts"], "val text =", '"', '""'],
    ["UnclosedCharacter.kt", literalFiles["UnclosedCharacter.kt"], "'{", "(", "("],
    ["UnclosedCharacter.kt", literalFiles["UnclosedCharacter.kt"], "41 +", "(", "()"],
    ["CommentTemplate.kt", literalFiles["CommentTemplate.kt"], "nested Kotlin comment", "(", "("],
    ["RawTemplate.kts", literalFiles["RawTemplate.kts"], "fori", '"', '"'],
    ["RawTemplate.kts", literalFiles["RawTemplate.kts"], "prefix $", "{", "{}"],
    ["ShortInterpolation.kt", literalFiles["ShortInterpolation.kt"], "ordinary", "{", "{"],
    ["RawInterpolation.kts", literalFiles["RawInterpolation.kts"], "suffix", "{", "{"],
    ["EscapedInterpolation.kt", literalFiles["EscapedInterpolation.kt"], "escaped \\$", "{", "{"],
    ["EscapedInterpolation.kt", literalFiles["EscapedInterpolation.kt"], "ordinary $", "{", "{}"],
    ["RawBackslashInterpolation.kts", literalFiles["RawBackslashInterpolation.kts"], "raw \\$", "{", "{}"],
    ["RawClosingTemplate.kt", literalFiles["RawClosingTemplate.kt"], "val text =", '"', '""'],
    ["Interpolation.kt", literalFiles["Interpolation.kt"], 'run { "}" };', '"', '""'],
    ["RawInterpolation.kts", literalFiles["RawInterpolation.kts"], "${", '[', '[]'],
    ["RawInterpolation.kts", literalFiles["RawInterpolation.kts"], "suffix", '(', '('],
    ["EscapedIdentifierInterpolation.kt", literalFiles["EscapedIdentifierInterpolation.kt"], "brace` +", '(', '()'],
    ["RawEscapedIdentifierInterpolation.kts", literalFiles["RawEscapedIdentifierInterpolation.kts"], "suffix", '(', '('],
    ["RawEscapedIdentifierInterpolation.kts", literalFiles["RawEscapedIdentifierInterpolation.kts"], "val result =", '"', '""'],
    ["Score.kt", source, "return 0", "(", "()"],
    ["Score.kt", source, "return 0", "{", "{}"],
  ] as const) {
    await editor.open(file, saved);
    await editor.selectText(file, anchor);
    await browser.keys("ArrowRight");
    try {
      await browser.performActions([{ type: "key", id: "kotlin-pair-typing", actions: textKeySequence(key) }]);
    } finally {
      await browser.releaseActions();
    }
    await editor.assertBuffer(file, saved.replace(anchor, anchor + inserted));
    await editor.assertDirty(file, true);
    await browser.keys("Escape");
    await browser.keys(["Control", "z"]);
    await editor.assertBuffer(file, saved);
    await editor.assertDirty(file, false);
  }
  const cursor = browser.$('[data-testid="editor-cursor-position"]');
  for (const [file, closing] of [
    ["EscapedIdentifierInterpolation.kt", '}"'],
    ["RawEscapedIdentifierInterpolation.kts", "} suffix"],
  ] as const) {
    const saved = literalFiles[file];
    const line = saved.split("\n")[1]!;
    await editor.open(file, saved);
    await editor.selectText(file, "${");
    await browser.keys("ArrowRight");
    await runEditorAction(app, "Go to Matching Kotlin Bracket");
    await browser.waitUntil(async () =>
      await cursor.getAttribute("aria-label") === `Line 2, column ${line.indexOf(closing) + 1}`,
    { timeout: 5_000, timeoutMsg: `Matching the template brace stopped inside an escaped identifier in ${file}` });
  }
});

Then<StoryWorld>("short Kotlin interpolation names are highlighted separately from string text", async function () {
  const { app } = session(this);
  const editor = new NativeEditorSurface(app);
  const browser = app.browser();
  for (const [file, literal, identifiers, escaped] of [
    ["ShortInterpolation.kt", "ordinary", ["éclair", "`display name`"], "escaped"],
    ["ShortInterpolation.kts", "raw", ["field", "π٢", "rawName"], null],
  ] as const) {
    await editor.open(file, literalFiles[file]);
    await browser.waitUntil(async () => await browser.execute(({ literal, identifiers, escaped }) => {
      const tokens = Array.from(document.querySelectorAll(".monaco-editor .view-line span"))
        .filter(token => /\bmtk\d+\b/u.test(token.className));
      const colors = new Map(tokens.map(token => [
        (token.textContent ?? "").replaceAll("\u00a0", " ").trim(), getComputedStyle(token).color,
      ]));
      const textColor = [...colors].find(([text]) => text.includes(literal))?.[1];
      if (!textColor || identifiers.some(name => !colors.get(name) || colors.get(name) === textColor)) return false;
      return escaped === null || [...colors].find(([text]) => text.includes(escaped))?.[1] === textColor;
    }, { literal, identifiers, escaped }), {
      timeout: 6_000, timeoutMsg: `Kotlin did not distinguish interpolation from literal text in ${file}`,
    });
    await editor.assertBuffer(file, literalFiles[file]);
    await editor.assertDirty(file, false);
  }
});

Then<StoryWorld>("Kotlin numeric suffixes stay highlighted with the literal", async function () {
  const { app } = session(this);
  const editor = new NativeEditorSurface(app);
  const file = "NumericLiterals.kts";
  await editor.open(file, literalFiles[file]);
  await app.browser().waitUntil(async () => await app.browser().execute(() => {
    const lines = Array.from(document.querySelectorAll(".monaco-editor .view-line"), line =>
      Array.from(line.querySelectorAll("span[class*='mtk']"), token => ({
        text: token.textContent ?? "",
        color: getComputedStyle(token).color,
      })),
    );
    const tokens = lines.flat();
    const literals = ["1__024uL", "0xCA_FEUL", "0b10__01u", ".5F", "1.2e-2"];
    if (!literals.every(literal => tokens.some(token => token.text === literal))) return false;
    const ranges = ["..<", ".."].every(separator => lines.some(line =>
      line.some((token, index) => token.text === separator && line[index - 1]?.text === "1" &&
        line[index - 1]?.color !== token.color && line[index + 1]?.text === "4"),
    ));
    return ranges && lines.some(line => line.some((token, index) =>
      line[index - 1]?.text === "1" && line[index - 1]?.color !== token.color &&
      (token.text.startsWith(".toString") || (token.text === "." && line[index + 1]?.text === "toString")),
    ));
  }), { timeout: 8_000, timeoutMsg: "Kotlin did not highlight complete literals and separate their punctuation." });
  await editor.assertBuffer(file, literalFiles[file]);
  await editor.assertDirty(file, false);
});

Then<StoryWorld>("Kotlin Unicode identifiers retain their highlighting in source code", async function () {
  const { app } = session(this);
  const editor = new NativeEditorSurface(app);
  const file = "UnicodeIdentifiers.kt";
  await editor.open(file, literalFiles[file]);
  await app.browser().waitUntil(async () => await app.browser().execute(() => {
    const tokens = Array.from(document.querySelectorAll(".monaco-editor .view-line span[class*='mtk']"), token => ({
      text: (token.textContent ?? "").trim(),
      color: getComputedStyle(token).color,
    }));
    const colorOf = (text: string) => tokens.find(token => token.text === text)?.color;
    const keyword = colorOf("val");
    const type = colorOf("Other");
    const annotation = colorOf("@Example");
    if (!keyword || !type || !annotation || colorOf("Étiquette") !== type || colorOf("@注釈") !== annotation) {
      return false;
    }
    return ["foré", "val٢", "戻り値"].every(name =>
      tokens.some(token => token.text.includes(name) && token.color !== keyword),
    );
  }), { timeout: 8_000, timeoutMsg: "Kotlin split a Unicode name or lost its annotation or type highlighting." });
  await editor.assertBuffer(file, literalFiles[file]);
  await editor.assertDirty(file, false);
});

Then<StoryWorld>("Enter continues KDoc margins only in comments", { timeout: 55_000 }, async function () {
  const { app } = session(this);
  const browser = app.browser();
  const editor = new NativeEditorSurface(app);
  for (const [file, anchor, replacement] of [
    ["KDoc.kt", "/**", "/**\n     * \n    "],
    ["KDocBody.kts", " * Summary", " * Summary\n * "],
    ["KDocText.kts", "/**", "/**\n    "],
    ["KDocText.kts", "    * Summary", "    * Summary\n    "],
  ] as const) {
    const saved = literalFiles[file];
    await editor.open(file, saved);
    await editor.selectText(file, anchor);
    await browser.keys("ArrowRight");
    await browser.keys("Escape");
    try {
      await browser.performActions([{ type: "key", id: "kotlin-kdoc-enter", actions: textKeySequence("\uE006") }]);
    } finally {
      await browser.releaseActions();
    }
    await editor.assertBuffer(file, saved.replace(anchor, replacement));
    const line = saved.slice(0, saved.indexOf(anchor)).split("\n").length + 1;
    const column = replacement.split("\n")[1]!.length + 1;
    assert.equal(await browser.$('[data-testid="editor-cursor-position"]').getAttribute("aria-label"),
      `Line ${line}, column ${column}`);
    await editor.assertDirty(file, true);
    await browser.keys(["Control", "z"]);
    await editor.assertBuffer(file, saved);
    await editor.assertDirty(file, false);
  }
});

Then<StoryWorld>("typing a KDoc opener inserts its closing delimiter only in code", { timeout: 55_000 }, async function () {
  const { app } = session(this);
  const browser = app.browser();
  const editor = new NativeEditorSurface(app);
  const type = async (text: string) => {
    try {
      await browser.performActions([{ type: "key", id: "kotlin-kdoc-pairs", actions: textKeySequence(text) }]);
    } finally {
      await browser.releaseActions();
    }
  };
  for (const [file, anchor, inserted] of [
    ["KDocTyping.kt", "/*", "* */"],
    ["KDocInterpolation.kt", "run { /*", "* */"],
    ["KDocExisting.kts", "/*", "*"],
    ["KDocLiteral.kts", "raw /*", "*"],
    ["KDocLiteral.kts", "//*", "*"],
    ["KDocLiteral.kts", "// /*", "*"],
    ["KDocLiteral.kts", "note /*", "*"],
  ] as const) {
    const saved = literalFiles[file];
    await editor.open(file, saved);
    await editor.selectText(file, anchor);
    await browser.keys("ArrowRight");
    const expected = saved.replace(anchor, anchor + inserted);
    await type("*");
    await editor.assertBuffer(file, expected);
    await editor.assertDirty(file, true);
    if (file === "KDocTyping.kt") {
      const cursor = browser.$('[data-testid="editor-cursor-position"]');
      assert.equal(await cursor.getAttribute("aria-label"), "Line 2, column 8");
      await browser.keys("Escape");
      await type("\uE006");
      await editor.assertBuffer(file, expected.replace("/** */", "/**\n     * \n     */"));
      assert.equal(await cursor.getAttribute("aria-label"), "Line 3, column 8");
      await browser.keys(["Control", "z"]);
      await editor.assertBuffer(file, expected);
    }
    await browser.keys(["Control", "z"]);
    await editor.assertBuffer(file, saved);
    await editor.assertDirty(file, false);
  }
});

Then<StoryWorld>("Backspace removes the generated Kotlin closing delimiter", { timeout: 55_000 }, async function () {
  const { app } = session(this);
  const browser = app.browser();
  const editor = new NativeEditorSurface(app);
  const type = async (text: string) => {
    try {
      await browser.performActions([{ type: "key", id: "kotlin-pair-backspace", actions: textKeySequence(text) }]);
    } finally {
      await browser.releaseActions();
    }
  };
  const backspace = "\uE003";
  const rawFile = "RawOpeningTemplate.kts";
  const rawSaved = literalFiles[rawFile];
  const prefix = "val text = ";
  await editor.open(rawFile, rawSaved);
  await editor.selectText(rawFile, prefix.trimEnd());
  await browser.keys("ArrowRight");
  await browser.keys("End");
  await type('"""');
  const rawPair = rawSaved.replace(prefix, prefix + '""""""');
  await editor.assertBuffer(rawFile, rawPair);
  await type("x");
  await editor.assertBuffer(rawFile, rawSaved.replace(prefix, prefix + '"""x"""'));
  await type(backspace);
  await editor.assertBuffer(rawFile, rawPair);
  await type(backspace);
  await editor.assertBuffer(rawFile, rawSaved.replace(prefix, prefix + '""'));
  await browser.keys(["Control", "z"]);
  await editor.assertBuffer(rawFile, rawPair);
  await editor.discardUsingDisk(rawFile, rawSaved, { expectedBuffer: rawPair });

  const kdocFile = "KDocTyping.kt";
  const kdocSaved = literalFiles[kdocFile];
  await editor.open(kdocFile, kdocSaved);
  await editor.selectText(kdocFile, "/*");
  await browser.keys("ArrowRight");
  await type("*");
  const kdocPair = kdocSaved.replace("/*", "/** */");
  await editor.assertBuffer(kdocFile, kdocPair);
  await type(backspace);
  await editor.assertBuffer(kdocFile, kdocSaved);
  await editor.assertDirty(kdocFile, false);
  await browser.keys(["Control", "z"]);
  await editor.assertBuffer(kdocFile, kdocPair);
  await editor.discardUsingDisk(kdocFile, kdocSaved, { expectedBuffer: kdocPair });

  const manualFile = "ManualPairs.kts";
  const manualSaved = literalFiles[manualFile];
  for (const [before, after] of [['val raw = """', 'val raw = ""'], ["/**", "/*"]] as const) {
    await editor.open(manualFile, manualSaved);
    await editor.selectText(manualFile, before);
    await browser.keys("ArrowRight");
    await type(backspace);
    await editor.assertBuffer(manualFile, manualSaved.replace(before, after));
    await browser.keys(["Control", "z"]);
    await editor.assertBuffer(manualFile, manualSaved);
    await editor.assertDirty(manualFile, false);
  }
});

Then<StoryWorld>("template completion leaves nested comments and raw strings alone", { timeout: 55_000 }, async function () {
  const { app } = session(this);
  const browser = app.browser();
  const editor = new NativeEditorSurface(app);
  for (const [file, prefix, template] of [
    ["CommentTemplate.kt", "mai", "main"],
    ["RawTemplate.kts", "fori", "forin"],
    ["RawEscapedIdentifierInterpolation.kts", "fori", "forin"],
  ] as const) {
    const saved = literalFiles[file];
    await editor.open(file, saved);
    await editor.selectText(file, prefix);
    await browser.keys("ArrowRight");
    await browser.keys(["Control", "Space"]);
    const widget = browser.$(".suggest-widget.visible");
    const message = widget.$(".message");
    const suggestion = widget.$(`.monaco-list-row[aria-label^="${template}"]`);
    const result = await browser.waitUntil(async () => {
      if (await suggestion.isDisplayed()) return "template offered";
      if (await message.isDisplayed() && (await message.getText()).includes("No suggestions"))
        return "no suggestions";
      return false;
    }, { timeout: 6000, timeoutMsg: `Completion did not settle in ${file}` });
    assert.equal(result, "no suggestions", `Unexpected template inside ${file}`);
    await browser.keys("Escape");
    await editor.assertBuffer(file, saved);
    await editor.assertDirty(file, false);

    const draft = prefix;
    await editor.focus(file);
    await browser.keys(["Control", "a"]);
    try {
      await browser.performActions([{ type: "key", id: "kotlin-template-context", actions: textKeySequence(draft) }]);
    } finally {
      await browser.releaseActions();
    }
    await editor.assertBuffer(file, draft);
    await browser.keys("Escape");
    await browser.keys(["Control", "Space"]);
    await suggestion.waitForDisplayed({ timeout: 6000 });
    await browser.keys("Escape");
    await editor.discardUsingDisk(file, saved, { expectedBuffer: draft });
  }
});

Then<StoryWorld>("the person expands a Kotlin main and a script loop without saving either buffer", { timeout: 90_000 }, async function () {
  const { app, lease } = session(this);
  const browser = app.browser();
  const editor = new NativeEditorSurface(app);
  const expand = async (file: keyof typeof templateFiles, label: string) => {
    await editor.open(file, templateFiles[file]);
    await editor.focus(file);
    await browser.keys(["Control", "End"]);
    await browser.keys("ArrowUp");
    await browser.keys("End");
    await browser.keys(["Control", "Space"]);
    const row = browser.$(`//div[contains(@class,'suggest-widget') and contains(@class,'visible')]//div[contains(@class,'monaco-list-row') and @role='option'][.//a[contains(@class,'label-name') and normalize-space(.)='${label}']]`);
    await row.waitForClickable();
    await row.click();
  };
  const type = async (value: string) => {
    try {
      await browser.performActions([{ type: "key", id: "kotlin-template-typing", actions: textKeySequence(value) }]);
    } finally {
      await browser.releaseActions();
    }
  };
  const nextPlaceholder = async () => {
    const suggestions = browser.$(".suggest-widget.visible");
    if (await suggestions.isDisplayed()) {
      await browser.keys("Escape");
      await suggestions.waitForDisplayed({ reverse: true });
    }
    const cursor = browser.$('[data-testid="editor-cursor-position"]');
    const before = await cursor.getText();
    await type("\uE004"); // WebDriver Tab, on the same input source as template typing.
    await browser.waitUntil(async () => await cursor.getText() !== before,
      { timeout: 5000, timeoutMsg: "Tab did not advance to the next Kotlin template placeholder." });
  };

  await expand("MainTemplate.kt", "main");
  await type("println(42)");
  await editor.assertBuffer("MainTemplate.kt", "fun main() {\n  println(42)\n}\n");
  await editor.assertDirty("MainTemplate.kt", true);
  assert.equal(await readFile(path.join(lease.paths.workspace, "MainTemplate.kt"), "utf8"), templateFiles["MainTemplate.kt"]);
  await editor.discardUsingDisk("MainTemplate.kt", templateFiles["MainTemplate.kt"]);

  await expand("LoopTemplate.kts", "forin");
  await type("element");
  await editor.assertBuffer("LoopTemplate.kts", loopSetup + "for (element in items) {\n  \n}\n");
  await nextPlaceholder();
  await type("numbers.asIterable()");
  await editor.assertBuffer("LoopTemplate.kts", loopSetup + "for (element in numbers.asIterable()) {\n  \n}\n");
  await nextPlaceholder();
  await type("println(element)");
  await editor.assertBuffer("LoopTemplate.kts", loopSetup + "for (element in numbers.asIterable()) {\n  println(element)\n}\n");
  await editor.assertDirty("LoopTemplate.kts", true);
  assert.equal(await readFile(path.join(lease.paths.workspace, "LoopTemplate.kts"), "utf8"), templateFiles["LoopTemplate.kts"]);
  await editor.discardUsingDisk("LoopTemplate.kts", templateFiles["LoopTemplate.kts"]);
});

Then<StoryWorld>("the person creates a Kotlin file with a backtick-quoted package and saves it", { timeout: 45_000 }, async function () {
  const { app, lease } = session(this);
  const browser = app.browser();
  const editor = new NativeEditorSurface(app);
  const file = "test-support/Example.kt";
  const savedPath = path.join(lease.paths.workspace, file);
  const folder = browser.$('[role="treeitem"][data-path="test-support"]');
  await folder.waitForDisplayed();
  await folder.click({ button: "right" });
  await browser.$('[role="menu"]').$('//button[normalize-space(.)="New Kotlin File…"]').click();
  const dialog = browser.$('[role="dialog"][aria-labelledby="file-tree-create-title"]');
  await dialog.waitForDisplayed();
  await pasteNativeText(app, dialog.$('[aria-label="File name"]'), "Example");
  const packageField = dialog.$("#file-tree-create-kotlin-package");
  assert.equal(await packageField.getValue(), "");
  await pasteNativeText(app, packageField, "example.when");
  await dialog.$("button=Create").click();
  await dialog.$('[role="alert"]').waitForDisplayed();
  await assert.rejects(access(savedPath), { code: "ENOENT" });
  await pasteNativeText(app, packageField, "example.`when`.`test-support`");
  await dialog.$("button=Create").click();
  await dialog.waitForExist({ reverse: true });
  const draft = "package example.`when`.`test-support`\n\nclass Example {\n}\n";
  await editor.assertBuffer(file, draft);
  await editor.assertDirty(file, true);
  assert.equal(await readFile(savedPath, "utf8"), "");
  await editor.save(file);
  await editor.assertDirty(file, false);
  assert.equal(await readFile(savedPath, "utf8"), draft);
});

Then<StoryWorld>("the original Kotlin files remain saved and the editor closes cleanly", { timeout: 30_000 }, async function () {
  const { app, lease } = session(this);
  for (const file of files) assert.equal(await readFile(path.join(lease.paths.workspace, file), "utf8"), source);
  for (const [file, text] of Object.entries(templateFiles)) assert.equal(await readFile(path.join(lease.paths.workspace, file), "utf8"), text);
  for (const [file, text] of Object.entries(literalFiles)) assert.equal(await readFile(path.join(lease.paths.workspace, file), "utf8"), text);
  await app.closeNativeWindow();
});

After<StoryWorld>({ tags: "@native-kotlin-structural-editing or @native-kotlin-automatic-pairs", timeout: 45_000 }, async function () {
  const active = sessions.get(this);
  if (!active) return;
  try { await active.app.dispose(); }
  finally { await active.lease.dispose(); sessions.delete(this); }
});
