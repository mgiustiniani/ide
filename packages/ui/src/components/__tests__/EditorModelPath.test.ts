import { describe, expect, it } from "vitest";
import { configureLocalMonaco } from "../../monaco/bootstrap";
import { getMonacoLanguage, getMonacoModelPath } from "../Editor/monacoLanguage";

describe("editor paths containing URI characters", () => {
  it("keeps filesystem names separate from URI queries and fragments", () => {
    expect(getMonacoLanguage("plaintext", "src/#draft?copy.java")).toBe("java");
    expect(getMonacoLanguage("plaintext", "file:///src/Example.java?revision=2#view")).toBe("java");
    expect(getMonacoLanguage("plaintext", "src/Example.java?copy")).toBe("plaintext");
  });

  it("keeps distinct dirty Monaco models for reserved and percent-encoded-looking names", () => {
    const monaco = configureLocalMonaco();
    const paths = ["src/Example#draft?.java", "src/Example%23draft%3F.java"];
    const uris = paths.map(path => monaco.Uri.parse(getMonacoModelPath(path)));
    expect(uris.map(uri => uri.path)).toEqual(paths.map(path => `/${path}`));
    expect(uris.map(uri => [uri.query, uri.fragment])).toEqual([["", ""], ["", ""]]);
    expect(uris[0].toString()).not.toBe(uris[1].toString());
    const models = uris.map((uri, index) => monaco.editor.createModel(`saved ${index}`, "java", uri));
    try {
      models[0].setValue("unsaved change");
      expect(models.map(model => model.getValue())).toEqual(["unsaved change", "saved 1"]);
      expect(monaco.editor.getModel(uris[0])).toBe(models[0]);
      expect(monaco.editor.getModel(uris[1])).toBe(models[1]);
    } finally {
      models.forEach(model => model.dispose());
    }
  });
});
