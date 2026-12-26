// ---------------------------------------------------------------------------
// @ide/ui – DocumentPreviewPanel Component Tests
// ---------------------------------------------------------------------------

import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DocumentPreviewPanel } from "../DocumentPreviewPanel/DocumentPreviewPanel";

describe("DocumentPreviewPanel", () => {
  it("renders a Markdown preview with safe React nodes and a secure external link", () => {
    render(
      React.createElement(DocumentPreviewPanel, {
        filePath: "/workspace/docs/README.md",
        kind: "markdown",
        content: [
          "# Project **Docs**",
          "",
          "Read the [guide](https://example.com/docs) with `inline code` and *emphasis*.",
          "",
          "- First item",
          "- Second item",
          "",
          "```ts",
          "const value = 42;",
          "```",
        ].join("\n"),
      }),
    );

    expect(screen.getByRole("region", { name: "Document preview" })).toBeDefined();
    expect(screen.getByText("README.md")).toBeDefined();
    expect(screen.getByText("Markdown")).toBeDefined();
    expect(screen.getByRole("heading", { level: 1, name: "Project Docs" })).toBeDefined();
    expect(screen.getByText("inline code").tagName).toBe("CODE");
    expect(screen.getByText("emphasis").tagName).toBe("EM");
    expect(screen.getByRole("list")).toBeDefined();
    expect(screen.getByText("First item")).toBeDefined();
    expect(screen.getByText("const value = 42;")).toBeDefined();

    const link = screen.getByRole("link", { name: "guide" });
    expect(link.getAttribute("href")).toBe("https://example.com/docs");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
    expect(link.getAttribute("rel")).toContain("noreferrer");
  });

  it("renders unsafe Markdown links as non-clickable text", () => {
    render(
      React.createElement(DocumentPreviewPanel, {
        filePath: "unsafe.md",
        kind: "markdown",
        content: "Do not run [bad link](javascript:alert(1)).",
      }),
    );

    expect(screen.getByText("bad link")).toBeDefined();
    expect(screen.queryByRole("link", { name: "bad link" })).toBeNull();
  });

  it("renders basic AsciiDoc headings, lists, source blocks, monospace, and bold text", () => {
    render(
      React.createElement(DocumentPreviewPanel, {
        filePath: "/workspace/docs/guide.adoc",
        kind: "asciidoc",
        content: [
          "= Guide *Title*",
          "",
          "Use `monospace` and *bold text*.",
          "",
          "* Alpha",
          "* Beta",
          "",
          "[source,ts]",
          "----",
          "export const ok = true;",
          "----",
        ].join("\n"),
      }),
    );

    expect(screen.getByText("guide.adoc")).toBeDefined();
    expect(screen.getByText("AsciiDoc")).toBeDefined();
    expect(screen.getByRole("heading", { level: 1, name: "Guide Title" })).toBeDefined();
    expect(screen.getByText("monospace").tagName).toBe("CODE");
    expect(screen.getByText("bold text").tagName).toBe("STRONG");

    const list = screen.getByRole("list");
    expect(within(list).getByText("Alpha")).toBeDefined();
    expect(within(list).getByText("Beta")).toBeDefined();
    expect(screen.getByText("export const ok = true;")).toBeDefined();
    expect(screen.getByText("ts")).toBeDefined();
  });

  it("renders rich arc42 AsciiDoc tables, admonitions, attributes, directives, and links", () => {
    render(
      React.createElement(DocumentPreviewPanel, {
        filePath: "/workspace/docs/arc42/src/01_introduction_and_goals.adoc",
        kind: "asciidoc",
        content: [
          ":toc: left",
          ":imagesdir: images",
          "// Internal comment",
          "",
          "= Architecture *Goals*",
          "",
          "See https://arc42.org[arc42 overview] and _italic_ text.",
          "",
          ".Quality Goals",
          "[cols=\"1,2\",options=\"header\"]",
          "|===",
          "| Goal | Description",
          "",
          "| Speed | Fast startup",
          "|===",
          "",
          "NOTE: Important architectural constraint.",
          "",
          "include::02_constraints.adoc[]",
        ].join("\n"),
      }),
    );

    expect(screen.queryByText(/:toc:/)).toBeNull();
    expect(screen.queryByText(/Internal comment/)).toBeNull();
    expect(screen.getByRole("heading", { level: 1, name: "Architecture Goals" })).toBeDefined();
    expect(screen.getByRole("link", { name: "arc42 overview" }).getAttribute("href")).toBe(
      "https://arc42.org",
    );
    expect(screen.getByText("italic").tagName).toBe("EM");
    expect(screen.getByText("Quality Goals")).toBeDefined();
    expect(screen.getByRole("table")).toBeDefined();
    expect(screen.getByRole("columnheader", { name: "Goal" })).toBeDefined();
    expect(screen.getByRole("cell", { name: "Fast startup" })).toBeDefined();
    expect(screen.getByText("Important architectural constraint.")).toBeDefined();
    expect(screen.getByText("02_constraints.adoc")).toBeDefined();
  });

  it("renders AsciiDoc heading anchors and internal xref links", () => {
    render(
      React.createElement(DocumentPreviewPanel, {
        filePath: "docs/arc42/01_intro.adoc",
        kind: "asciidoc",
        content: [
          "[[section-goals]]",
          "== Quality Goals",
          "",
          "See <<section-goals,the goals>> and xref:section-goals[Goals link].",
        ].join("\n"),
      }),
    );

    const heading = screen.getByRole("heading", { level: 2, name: "Quality Goals" });
    expect(heading.getAttribute("id")).toBe("section-goals");
    expect(screen.getByRole("link", { name: "the goals" }).getAttribute("href")).toBe("#section-goals");
    expect(screen.getByRole("link", { name: "Goals link" }).getAttribute("href")).toBe("#section-goals");
  });

  it("resolves safe relative AsciiDoc raster images honoring :imagesdir:", async () => {
    const sampleDataUrl = "data:image/png;base64,iVBORw0KGgo=";
    const resolveImage = vi.fn(async (path: string) =>
      path === "docs/arc42/images/context.png" ? sampleDataUrl : null,
    );

    render(
      React.createElement(DocumentPreviewPanel, {
        filePath: "docs/arc42/03_context.adoc",
        kind: "asciidoc",
        resolveImage,
        content: [
          ":imagesdir: images",
          "",
          "image::context.png[System Context]",
          "image::../../../outside.png[Blocked]",
        ].join("\n"),
      }),
    );

    const img = await screen.findByRole("img", { name: "System Context" });
    expect(img.getAttribute("src")).toBe(sampleDataUrl);
    expect(resolveImage).toHaveBeenCalledTimes(1);
    expect(resolveImage).toHaveBeenCalledWith("docs/arc42/images/context.png");
    expect(screen.queryByRole("img", { name: "Blocked" })).toBeNull();
  });

  it("expands safe relative AsciiDoc includes while refusing escapes and cycles", async () => {
    const files: Record<string, string> = {
      "docs/arc42/config.adoc": ":toc: left",
      "docs/arc42/src/01_intro.adoc": "== Introduction\n\nLoaded from include.\n\ninclude::01_intro.adoc[]",
    };
    const resolveInclude = vi.fn(async (path: string) => files[path] ?? null);

    render(
      React.createElement(DocumentPreviewPanel, {
        filePath: "docs/arc42/arc42-template.adoc",
        kind: "asciidoc",
        resolveInclude,
        content: [
          "include::config.adoc[]",
          "= Main Title",
          "***",
          "<<<<",
          "include::src/01_intro.adoc[]",
          "include::../../../outside.adoc[]",
        ].join("\n"),
      }),
    );

    expect(await screen.findByRole("heading", { level: 2, name: "Introduction" })).toBeDefined();
    expect(screen.getByText("Loaded from include.")).toBeDefined();
    expect(resolveInclude).toHaveBeenCalledWith("docs/arc42/config.adoc");
    expect(resolveInclude).toHaveBeenCalledWith("docs/arc42/src/01_intro.adoc");
    expect(resolveInclude).not.toHaveBeenCalledWith("outside.adoc");
    expect(screen.getByText("../../../outside.adoc")).toBeDefined();
  });

  it("renders reStructuredText headings and emphasis from underline syntax", () => {
    render(
      React.createElement(DocumentPreviewPanel, {
        filePath: "/workspace/docs/guide.rst",
        kind: "rst",
        content: [
          "Title",
          "=====",
          "",
          "A paragraph with *emphasis*.",
          "",
          "Section",
          "-------",
        ].join("\n"),
      }),
    );

    expect(screen.getByText("guide.rst")).toBeDefined();
    expect(screen.getByText("reStructuredText")).toBeDefined();
    expect(screen.getByRole("heading", { level: 1, name: "Title" })).toBeDefined();
    expect(screen.getByRole("heading", { level: 2, name: "Section" })).toBeDefined();
    // parseRst renders single-star emphasis in asciidoc inline mode as <strong>.
    expect(
      screen.getByText((_content, node) => node?.textContent === "A paragraph with emphasis."),
    ).toBeDefined();
    expect(screen.getByText("emphasis").tagName).toBe("STRONG");
  });

  it("renders unknown documents as plain text and calls the optional close handler", () => {
    const onClose = vi.fn();

    render(
      React.createElement(DocumentPreviewPanel, {
        filePath: "notes.txt",
        kind: "unknown",
        content: "plain <b>text</b>",
        onClose,
      }),
    );

    expect(screen.getByText("Plain text")).toBeDefined();
    expect(screen.getByText("plain <b>text</b>")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Close document preview" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
