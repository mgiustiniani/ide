import { useId, useState } from "react";
import {
  isValidPolyglotProjectName,
  type PolyglotProjectScaffoldResult,
  type PolyglotScaffoldLanguage,
  type PolyglotScaffoldTemplate,
} from "@ide/contracts";
import type { PolyglotProjectScaffoldPort } from "@ide/web-core/ports";
import { Button, ModalDialog } from "@ide/ui";

interface LanguageMeta {
  readonly label: string;
  readonly defaultName: string;
  readonly templates: ReadonlyArray<{
    readonly id: PolyglotScaffoldTemplate;
    readonly label: string;
  }>;
  readonly optionLabel?: string;
  readonly optionChoices?: ReadonlyArray<{ readonly value: string; readonly label: string }>;
  readonly optionTextPlaceholder?: string;
}

const LANGUAGE_META: Readonly<Record<PolyglotScaffoldLanguage, LanguageMeta>> = {
  rust: {
    label: "Rust (Cargo)",
    defaultName: "rust-starter",
    templates: [
      { id: "rust-binary", label: "Binary Application (src/main.rs + src/lib.rs + unit test)" },
      { id: "rust-library", label: "Library Crate (src/lib.rs + unit test)" },
    ],
    optionLabel: "Rust Edition",
    optionChoices: [
      { value: "2021", label: "Edition 2021 (recommended compatibility)" },
      { value: "2024", label: "Edition 2024" },
    ],
  },
  python: {
    label: "Python (pyproject.toml + pytest)",
    defaultName: "python-starter",
    templates: [
      { id: "python-app", label: "Application + Package (app.py + src/ + tests/)" },
      { id: "python-package", label: "Library Package (src/ + tests/)" },
    ],
  },
  go: {
    label: "Go (go.mod)",
    defaultName: "go-starter",
    templates: [
      { id: "go-app", label: "Executable Module (main.go + go.mod + unit test)" },
      { id: "go-library", label: "Library Module (go.mod + unit test)" },
    ],
    optionLabel: "Go Module Path",
    optionTextPlaceholder: "example.com/go-starter",
  },
  dotnet: {
    label: "C# / .NET (SDK Project)",
    defaultName: "dotnet-starter",
    templates: [
      { id: "dotnet-console", label: "Console Application (Program.cs + Calculator.cs)" },
      { id: "dotnet-classlib", label: "Class Library (Calculator.cs)" },
    ],
    optionLabel: "Target Framework",
    optionChoices: [
      { value: "auto", label: "Auto (match installed .NET SDK)" },
      { value: "net10.0", label: ".NET 10 (net10.0)" },
      { value: "net9.0", label: ".NET 9 (net9.0)" },
      { value: "net8.0", label: ".NET 8 LTS (net8.0)" },
    ],
  },
  cmake: {
    label: "C / C++ (CMake & CTest)",
    defaultName: "cpp-starter",
    templates: [
      { id: "cmake-cpp", label: "C++ Executable + Static Library + CTest" },
      { id: "cmake-c", label: "C Executable + Static Library + CTest" },
    ],
    optionLabel: "Language Standard",
  },
  nodejs: {
    label: "Node.js / TypeScript",
    defaultName: "node-ts-starter",
    templates: [
      {
        id: "node-ts-app",
        label: "TypeScript ESM Application (tsconfig.json + src/index.ts + node:test)",
      },
      {
        id: "node-js-app",
        label: "JavaScript ESM Application (jsconfig.json + src/index.mjs + node:test)",
      },
    ],
  },
};

export interface PolyglotProjectScaffoldDialogProps {
  language: PolyglotScaffoldLanguage;
  workspaceId: string;
  generation: number;
  workspaceName: string;
  port: PolyglotProjectScaffoldPort;
  getWorkspaceContext: () => {
    workspaceId: string | null;
    generation: number;
    isSwitching: boolean;
    isMetadataLoading: boolean;
  };
  onCreated(result: PolyglotProjectScaffoldResult): Promise<void>;
  onBack(): void;
  onClose(): void;
}

export function PolyglotProjectScaffoldDialog({
  language,
  workspaceId,
  generation,
  workspaceName,
  port,
  getWorkspaceContext,
  onCreated,
  onBack,
  onClose,
}: PolyglotProjectScaffoldDialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const meta = LANGUAGE_META[language];

  const [projectName, setProjectName] = useState(meta.defaultName);
  const [template, setTemplate] = useState<PolyglotScaffoldTemplate>(
    meta.templates[0]!.id,
  );
  const [optionValue, setOptionValue] = useState<string>(() => {
    if (language === "cmake") return "20";
    if (meta.optionChoices?.[0]) return meta.optionChoices[0].value;
    return "";
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cmakeStandards =
    template === "cmake-c"
      ? [
          { value: "17", label: "C17" },
          { value: "11", label: "C11" },
          { value: "99", label: "C99" },
          { value: "23", label: "C23" },
        ]
      : [
          { value: "20", label: "C++20" },
          { value: "17", label: "C++17" },
          { value: "23", label: "C++23" },
          { value: "14", label: "C++14" },
          { value: "11", label: "C++11" },
        ];

  const handleTemplateChange = (next: PolyglotScaffoldTemplate) => {
    setTemplate(next);
    if (language === "cmake") {
      setOptionValue(next === "cmake-c" ? "17" : "20");
    }
  };

  const handleSubmit = async () => {
    const trimmedName = projectName.trim();
    if (!isValidPolyglotProjectName(trimmedName)) {
      setError(
        "Enter a valid folder name starting with an ASCII letter (letters, digits, '-', or '_').",
      );
      return;
    }
    const ctx = getWorkspaceContext();
    if (
      ctx.isSwitching ||
      ctx.isMetadataLoading ||
      ctx.workspaceId !== workspaceId ||
      ctx.generation !== generation
    ) {
      setError("The active workspace changed. Reopen New Project and try again.");
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const result = await port.createProject({
        workspaceId,
        generation,
        language,
        template,
        projectName: trimmedName,
        languageStandardOrModule: optionValue.trim() || undefined,
      });
      await onCreated(result);
      onClose();
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message.replace(/^\[tauri:[^\]]+\]\s*/, "")
          : `Could not create ${meta.label} project.`,
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalDialog
      labelledBy={titleId}
      describedBy={descriptionId}
      initialFocusSelector="input, select, button"
      onDismiss={onClose}
    >
      <div className="flex w-[min(480px,92vw)] flex-col gap-3">
        <header className="border-b border-[var(--border-default)] pb-2.5">
          <h2
            id={titleId}
            className="text-base font-semibold text-[var(--text-primary)]"
          >
            New {meta.label} Project
          </h2>
          <p
            id={descriptionId}
            className="mt-0.5 text-xs text-[var(--text-secondary)]"
          >
            Creates a new project folder inside <strong>{workspaceName}</strong> without overwriting existing files.
          </p>
        </header>

        <div className="space-y-2.5 text-xs">
          <label className="flex flex-col gap-1">
            <span className="font-medium text-[var(--text-secondary)]">
              Project folder name
            </span>
            <input
              type="text"
              value={projectName}
              disabled={busy}
              onChange={(event) => {
                setProjectName(event.target.value);
                if (error) setError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !busy) {
                  event.preventDefault();
                  void handleSubmit();
                }
              }}
              aria-label="Project folder name"
              className="rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)]"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="font-medium text-[var(--text-secondary)]">
              Project template
            </span>
            <select
              value={template}
              disabled={busy}
              onChange={(event) =>
                handleTemplateChange(event.target.value as PolyglotScaffoldTemplate)
              }
              aria-label="Project template"
              className="rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
            >
              {meta.templates.map((tpl) => (
                <option key={tpl.id} value={tpl.id}>
                  {tpl.label}
                </option>
              ))}
            </select>
          </label>

          {language === "cmake" ? (
            <label className="flex flex-col gap-1">
              <span className="font-medium text-[var(--text-secondary)]">
                {meta.optionLabel}
              </span>
              <select
                value={optionValue}
                disabled={busy}
                onChange={(event) => setOptionValue(event.target.value)}
                aria-label={meta.optionLabel}
                className="rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
              >
                {cmakeStandards.map((std) => (
                  <option key={std.value} value={std.value}>
                    {std.label}
                  </option>
                ))}
              </select>
            </label>
          ) : meta.optionChoices && meta.optionLabel ? (
            <label className="flex flex-col gap-1">
              <span className="font-medium text-[var(--text-secondary)]">
                {meta.optionLabel}
              </span>
              <select
                value={optionValue}
                disabled={busy}
                onChange={(event) => setOptionValue(event.target.value)}
                aria-label={meta.optionLabel}
                className="rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
              >
                {meta.optionChoices.map((choice) => (
                  <option key={choice.value} value={choice.value}>
                    {choice.label}
                  </option>
                ))}
              </select>
            </label>
          ) : meta.optionTextPlaceholder && meta.optionLabel ? (
            <label className="flex flex-col gap-1">
              <span className="font-medium text-[var(--text-secondary)]">
                {meta.optionLabel}
              </span>
              <input
                type="text"
                value={optionValue}
                disabled={busy}
                placeholder={`example.com/${projectName.trim() || meta.defaultName}`}
                onChange={(event) => setOptionValue(event.target.value)}
                aria-label={meta.optionLabel}
                className="rounded border border-[var(--border-default)] bg-[var(--surface-header)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)]"
              />
            </label>
          ) : null}
        </div>

        {error ? (
          <p role="alert" className="text-xs text-red-400">
            {error}
          </p>
        ) : null}

        <footer className="flex items-center justify-between gap-2 border-t border-[var(--border-default)] pt-2.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={onBack}
          >
            Back
          </Button>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={onClose}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={busy}
              onClick={() => void handleSubmit()}
            >
              {busy ? "Creating…" : "Create Project"}
            </Button>
          </div>
        </footer>
      </div>
    </ModalDialog>
  );
}
