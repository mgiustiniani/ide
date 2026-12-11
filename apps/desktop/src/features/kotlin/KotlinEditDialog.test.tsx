import { StrictMode } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { KotlinChangeSignatureParameters, KotlinRenamePreview } from "@ide/contracts";
import { KotlinCompilerSettingsRequiredError, KotlinFormatterSettingsRequiredError, KotlinProjectJdkRequiredError } from "@ide/contracts";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { KotlinEditDialog } from "./KotlinEditDialog";

const prototype = HTMLDialogElement.prototype;
const methods = Object.getOwnPropertyDescriptors(prototype);

beforeEach(() => {
  Object.defineProperties(prototype, {
    showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true; } },
    close: { configurable: true, value(this: HTMLDialogElement) { this.open = false; } },
  });
});

afterEach(() => {
  for (const method of ["showModal", "close"]) {
    if (methods[method]) Object.defineProperty(prototype, method, methods[method]);
    else Reflect.deleteProperty(prototype, method);
  }
});

it.each(["preview", "parameters"] as const)("closes the Kotlin review for toolchain recovery after a %s refusal", async phase => {
  const openingOrder: string[] = [];
  const preview = vi.fn(async () => { throw new KotlinCompilerSettingsRequiredError("Choose a supported compiler."); });
  const loadParameters = vi.fn(async () => { throw new KotlinProjectJdkRequiredError("Choose a supported JDK."); });
  const apply = vi.fn();
  const rendered = render(<KotlinEditDialog
    path="Answers.kt" title="Review Kotlin Edit"
    operation={phase === "preview" ? "renameSymbol" : "changeSignature.reorderParameters"}
    loadParameters={phase === "parameters" ? loadParameters : undefined}
    preview={preview} apply={apply}
    onClose={() => openingOrder.push("close")}
    openCompilerSettings={() => openingOrder.push("compiler")}
    openJavaProject={() => openingOrder.push("jdk")}
  />);
  try {
    if (phase === "preview") {
      fireEvent.change(screen.getByRole("textbox", { name: "New name" }), { target: { value: "updated" } });
      fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    }

    expect((await screen.findByRole("alert")).textContent).toBe(
      phase === "preview" ? "Choose a supported compiler." : "Choose a supported JDK.",
    );
    expect(screen.queryByRole("button", { name: "Apply" })).toBeNull();
    fireEvent.click(screen.getByRole("button", {
      name: phase === "preview" ? "Open Kotlin compiler settings" : "Open Java Project",
    }));
    expect(openingOrder).toEqual(["close", phase === "preview" ? "compiler" : "jdk"]);
    expect(apply).not.toHaveBeenCalled();
  } finally {
    rendered.unmount();
  }
});

it("closes a refused formatting review before opening formatter settings", async () => {
  const actions: string[] = [];
  const rendered = render(<KotlinEditDialog path="Answers.kt" title="Review Kotlin Formatting" operation="formatFile"
    preview={async () => { throw new KotlinFormatterSettingsRequiredError("Choose KtLint."); }}
    apply={vi.fn()} onClose={() => actions.push("close")} openFormatterSettings={() => actions.push("formatter")} />);
  try {
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Choose KtLint.");
    expect(screen.queryByRole("button", { name: "Apply" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open Kotlin formatter settings" }));
    expect(actions).toEqual(["close", "formatter"]);
  } finally {
    rendered.unmount();
  }
});

it("reviews a public Kotlin rename only with explicit consent and discards a withdrawn review", async () => {
  const reviewed: KotlinRenamePreview = {
    requestId: "rename", path: "Answers.kt", operation: "renameSymbol",
    newName: "display", occurrences: 3, affectedFiles: ["Answers.kt", "Use.kt", "Caller.java"],
    renameScope: "public-jvm", planId: "plan-reviewed", diff: "Three updated files",
    warnings: [], snapshotHash: "snapshot", contextHash: "context", toolchainProjectionHash: "toolchain", canApply: true,
  };
  const preview = vi.fn(async (_name: string, accepted: boolean) => {
    if (!accepted) throw new Error("Acknowledge the impact on external callers.");
    return reviewed;
  });
  const apply = vi.fn();
  const rendered = render(<KotlinEditDialog
    path="Answers.kt" title="Review Kotlin Rename" operation="renameSymbol" publicJvmRename
    preview={preview} apply={apply} onClose={vi.fn()}
  />);
  try {
    fireEvent.change(screen.getByRole("textbox", { name: "New name" }), { target: { value: "display" } });
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    await screen.findByRole("alert");
    expect(preview).toHaveBeenCalledWith("display", false, undefined);
    expect(screen.queryByRole("button", { name: "Apply" })).toBeNull();
    const consent = screen.getByRole("checkbox", { name: /Allow renaming a public Kotlin declaration/ });
    fireEvent.click(consent);
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    expect((await screen.findByRole("status")).textContent).toBe("3 occurrences in 3 saved files");
    expect(preview).toHaveBeenLastCalledWith("display", true, undefined);
    expect(screen.getByRole("button", { name: "Apply" })).toHaveProperty("disabled", false);
    fireEvent.click(consent);
    expect(screen.queryByRole("button", { name: "Apply" })).toBeNull();
    expect(apply).not.toHaveBeenCalled();
  } finally {
    rendered.unmount();
  }
});

it("reads saved parameters once under StrictMode and only previews an explicitly swapped order", async () => {
  const declared: KotlinChangeSignatureParameters = {
    requestId: "reorder", path: "Order.kt", functionName: "score",
    parameters: [{ name: "left", type: "kotlin.Int", defaultValue: -2 }, { name: "right", type: "kotlin.Int" }],
  };
  const loadParameters = vi.fn(async () => declared);
  const preview = vi.fn(async () => ({
    requestId: "reorder", path: "Order.kt", operation: "changeSignature.reorderParameters" as const,
    order: ["right", "left"] as [string, string], planId: "plan-verified", diff: "Saved Kotlin diff",
    warnings: [], snapshotHash: "snapshot", contextHash: "context", toolchainProjectionHash: "toolchain", canApply: true,
  }));
  const rendered = render(<StrictMode><KotlinEditDialog
    path="Order.kt" title="Review Kotlin Parameter Order" operation="changeSignature.reorderParameters"
    loadParameters={loadParameters} preview={preview} apply={vi.fn()} onClose={vi.fn()}
  /></StrictMode>);
  try {
    const list = await screen.findByRole("list", { name: "Parameter order" });
    const order = () => within(list).getAllByRole("listitem").map(item => item.textContent);
    const prepare = screen.getByRole("button", { name: "Preview" });
    expect(loadParameters).toHaveBeenCalledTimes(1);
    expect(order()).toEqual(["left: Int = -2", "right: Int"]);
    expect(prepare).toHaveProperty("disabled", true);
    fireEvent.click(screen.getByRole("button", { name: "Swap parameters" }));
    expect(order()).toEqual(["right: Int", "left: Int = -2"]);
    fireEvent.click(prepare);
    await waitFor(() => expect(preview).toHaveBeenCalledWith("", false, { order: ["right", "left"] }));
    expect(await screen.findByRole("button", { name: "Apply" })).toHaveProperty("disabled", false);
  } finally {
    rendered.unmount();
  }
});

it("previews adding the first parameter after reading an empty signature", async () => {
  const loadParameters = async (): Promise<KotlinChangeSignatureParameters> => ({
    requestId: "add", path: "Addition.kt", functionName: "score", parameters: [],
  });
  const preview = vi.fn(async () => { throw new Error("Preview rejected."); });
  const rendered = render(<KotlinEditDialog
    path="Addition.kt" title="Review Kotlin Add Parameter" operation="changeSignature.addParameter"
    loadParameters={loadParameters} preview={preview} apply={vi.fn()} onClose={vi.fn()}
  />);
  try {
    await screen.findByText("No existing parameters.");
    fireEvent.change(screen.getByRole("textbox", { name: "Parameter name" }), { target: { value: "extra" } });
    const prepare = screen.getByRole("button", { name: "Preview" });
    expect(prepare).toHaveProperty("disabled", false);
    fireEvent.click(prepare);
    await waitFor(() => expect(preview).toHaveBeenCalledWith("extra", false, { defaultArgument: 0 }));
  } finally {
    rendered.unmount();
  }
});

it("previews removing the sole parameter after it is selected", async () => {
  const loadParameters = async (): Promise<KotlinChangeSignatureParameters> => ({
    requestId: "remove", path: "Removal.kt", functionName: "score",
    parameters: [{ name: "ignored", type: "kotlin.Int", defaultValue: 7 }],
  });
  const preview = vi.fn(async () => { throw new Error("Preview rejected."); });
  const rendered = render(<KotlinEditDialog
    path="Removal.kt" title="Review Kotlin Remove Parameter" operation="changeSignature.removeParameter"
    loadParameters={loadParameters} preview={preview} apply={vi.fn()} onClose={vi.fn()}
  />);
  try {
    const select = await screen.findByRole("combobox", { name: "Parameter to remove" });
    const prepare = screen.getByRole("button", { name: "Preview" });
    expect(prepare).toHaveProperty("disabled", true);
    fireEvent.change(select, { target: { value: "ignored" } });
    expect(prepare).toHaveProperty("disabled", false);
    fireEvent.click(prepare);
    await waitFor(() => expect(preview).toHaveBeenCalledWith("ignored", false, undefined));
  } finally {
    rendered.unmount();
  }
});

it("keeps the parameter read error visible when Add Parameter fields are edited", async () => {
  const preview = vi.fn();
  const rendered = render(<KotlinEditDialog
    path="Addition.kt" title="Review Kotlin Add Parameter" operation="changeSignature.addParameter"
    loadParameters={async () => { throw new Error("Select an eligible saved Kotlin function."); }}
    preview={preview} apply={vi.fn()} onClose={vi.fn()}
  />);
  try {
    expect((await screen.findByRole("alert")).textContent).toBe("Select an eligible saved Kotlin function.");
    fireEvent.change(screen.getByRole("textbox", { name: "Parameter name" }), { target: { value: "extra" } });
    expect(screen.getByRole("alert").textContent).toBe("Select an eligible saved Kotlin function.");
    expect(screen.getByRole("button", { name: "Preview" })).toHaveProperty("disabled", true);
    expect(preview).not.toHaveBeenCalled();
  } finally {
    rendered.unmount();
  }
});

it("moves a third parameter to the front and disables Preview when the original order is restored", async () => {
  const declared: KotlinChangeSignatureParameters = {
    requestId: "rotate", path: "Order.kt", functionName: "score",
    parameters: [
      { name: "left", type: "kotlin.Int" },
      { name: "right", type: "kotlin.Long", defaultExpression: "effect(left + 5).toLong()" },
      { name: "offset", type: "kotlin.Int", defaultValue: 0 },
    ],
  };
  const preview = vi.fn(async () => ({
    requestId: "rotate", path: "Order.kt", operation: "changeSignature.reorderParameters" as const,
    order: ["offset", "left", "right"], planId: "plan-rotate", diff: "Saved Kotlin diff",
    warnings: [], snapshotHash: "snapshot", contextHash: "context", toolchainProjectionHash: "toolchain", canApply: true,
  }));
  const rendered = render(<KotlinEditDialog
    path="Order.kt" title="Review Kotlin Parameter Order" operation="changeSignature.reorderParameters"
    loadParameters={async () => declared} preview={preview} apply={vi.fn()} onClose={vi.fn()}
  />);
  try {
    await screen.findByRole("list", { name: "Parameter order" });
    expect(screen.getByText("right: Long = effect(left + 5).toLong()")).toBeTruthy();
    const prepare = screen.getByRole("button", { name: "Preview" });
    const move = (direction: "up" | "down") => fireEvent.click(screen.getByRole("button", { name: `Move offset ${direction}` }));
    move("up");
    move("up");
    expect(screen.getByRole("button", { name: "Move offset up" })).toHaveProperty("disabled", true);
    fireEvent.click(prepare);
    await waitFor(() => expect(preview).toHaveBeenCalledWith("", false, { order: ["offset", "left", "right"] }));
    await screen.findByRole("button", { name: "Apply" });
    move("down");
    move("down");
    expect(screen.queryByRole("button", { name: "Apply" })).toBeNull();
    expect(prepare).toHaveProperty("disabled", true);
  } finally {
    rendered.unmount();
  }
});

it("clears the previous return type preview and public consent when the conversion changes", async () => {
  const preview = vi.fn(async () => ({
    requestId: "return", path: "Answers.kt", operation: "changeSignature.changeReturnType" as const,
    planId: "plan-return", diff: "Saved Kotlin diff",
    warnings: [], snapshotHash: "snapshot", contextHash: "context", toolchainProjectionHash: "toolchain", canApply: true,
  }));
  const rendered = render(<KotlinEditDialog
    path="Answers.kt" title="Review Kotlin Return Type" operation="changeSignature.changeReturnType"
    checkedReturnType publicJvmReturnChange publicJvmCheckedReturnChange
    preview={preview} apply={vi.fn()} onClose={vi.fn()}
  />);
  try {
    const conversion = screen.getByRole("combobox", { name: "Return type conversion" });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    await screen.findByRole("button", { name: "Apply" });
    expect(preview).toHaveBeenLastCalledWith("", true, { returnType: "Long" });

    fireEvent.change(conversion, { target: { value: "Int" } });
    expect(screen.queryByRole("button", { name: "Apply" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    await screen.findByRole("button", { name: "Apply" });
    expect(preview).toHaveBeenLastCalledWith("", false, { returnType: "Int" });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    await screen.findByRole("button", { name: "Apply" });
    expect(preview).toHaveBeenLastCalledWith("", true, { returnType: "Int" });
  } finally {
    rendered.unmount();
  }
});

it("requires a saved parameter choice and invalidates the preview when that choice changes", async () => {
  const preview = vi.fn(async (parameterName: string) => ({
    requestId: "remove", path: "Removal.kt", operation: "changeSignature.removeParameter" as const,
    parameterName, planId: "plan-verified", diff: "Saved Kotlin diff", warnings: [],
    snapshotHash: "snapshot", contextHash: "context", toolchainProjectionHash: "toolchain", canApply: true,
  }));
  const declared: KotlinChangeSignatureParameters = {
    requestId: "remove", path: "Removal.kt", functionName: "score",
    parameters: [
      { name: "value", type: "kotlin.Int" },
      { name: "ignored", type: "kotlin.Int", defaultValue: 5 },
      { name: "right", type: "kotlin.Int", defaultValue: 7 },
    ],
  };
  const rendered = render(<KotlinEditDialog
    path="Removal.kt" title="Review Kotlin Remove Parameter" operation="changeSignature.removeParameter"
    loadParameters={async () => declared} preview={preview} apply={vi.fn()} onClose={vi.fn()}
  />);
  try {
    const parameter = await screen.findByRole("combobox", { name: "Parameter to remove" });
    expect(screen.getByRole("option", { name: "ignored: Int = 5" })).toHaveProperty("value", "ignored");
    const prepare = screen.getByRole("button", { name: "Preview" });
    expect(prepare).toHaveProperty("disabled", true);
    fireEvent.change(parameter, { target: { value: "ignored" } });
    fireEvent.click(prepare);
    await screen.findByRole("button", { name: "Apply" });
    expect(preview).toHaveBeenCalledWith("ignored", false, undefined);
    fireEvent.change(parameter, { target: { value: "value" } });
    expect(screen.queryByRole("button", { name: "Apply" })).toBeNull();
  } finally {
    rendered.unmount();
  }
});

it("widens only an Int parameter in a mixed signature", async () => {
  const declared: KotlinChangeSignatureParameters = {
    requestId: "widen", path: "Widening.kt", functionName: "score",
    parameters: [
      { name: "left", type: "kotlin.String", defaultExpression: '""' },
      { name: "value", type: "kotlin.Int", defaultValue: -2 },
      { name: "right", type: "kotlin.Long", defaultExpression: "0L" },
    ],
  };
  const preview = vi.fn(async (parameterName: string) => ({
    requestId: "widen", path: "Widening.kt", operation: "changeSignature.changeParameterType" as const,
    parameterName, planId: "plan-widen", diff: "Saved Kotlin diff",
    warnings: [], snapshotHash: "snapshot", contextHash: "context", toolchainProjectionHash: "toolchain", canApply: true,
  }));
  const rendered = render(<KotlinEditDialog
    path="Widening.kt" title="Review Kotlin Parameter Type" operation="changeSignature.changeParameterType"
    loadParameters={async () => declared} preview={preview} apply={vi.fn()} onClose={vi.fn()}
  />);
  try {
    const parameter = await screen.findByRole("combobox", { name: "Parameter to change" });
    const prepare = screen.getByRole("button", { name: "Preview" });
    expect(prepare).toHaveProperty("disabled", true);
    expect(screen.getByRole("option", { name: 'left: String = ""' })).toHaveProperty("disabled", true);
    expect(screen.getByRole("option", { name: "right: Long = 0L" })).toHaveProperty("disabled", true);
    fireEvent.change(parameter, { target: { value: "value" } });
    fireEvent.click(prepare);
    await screen.findByRole("button", { name: "Apply" });
    expect(preview).toHaveBeenCalledWith("value", false, undefined);
    fireEvent.change(parameter, { target: { value: "right" } });
    expect(screen.queryByRole("button", { name: "Apply" })).toBeNull();
    expect(prepare).toHaveProperty("disabled", true);
  } finally {
    rendered.unmount();
  }
});
