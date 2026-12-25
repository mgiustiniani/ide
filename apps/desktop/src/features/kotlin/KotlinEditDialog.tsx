import { useEffect, useId, useRef, useState } from "react";
import { UnifiedDiffView } from "@ide/ui";
import type { KotlinChangeSignatureParameters, KotlinEditPreview } from "@ide/contracts";
import { KotlinCompilerSettingsRequiredError, KotlinFormatterSettingsRequiredError, KotlinProjectJdkRequiredError } from "@ide/contracts";

import type { KotlinSignatureChange } from "./kotlinSavedReview";

function parameterLabel(parameter: KotlinChangeSignatureParameters["parameters"][number]) {
  const defaultValue = parameter.defaultExpression ?? parameter.defaultValue;
  return `${parameter.name}: ${parameter.type.slice("kotlin.".length)}${defaultValue === undefined ? "" : ` = ${defaultValue}`}`;
}

export function KotlinEditDialog({ path, title, operation, publicJvmRename, publicJvmReturnChange, publicJvmCheckedReturnChange, checkedReturnType, loadParameters, preview, apply, onClose, openCompilerSettings, openFormatterSettings, openJavaProject }: {
  path: string;
  title: string;
  operation: KotlinEditPreview["operation"];
  publicJvmRename?: boolean;
  publicJvmReturnChange?: boolean;
  publicJvmCheckedReturnChange?: boolean;
  checkedReturnType?: boolean;
  loadParameters?(): Promise<KotlinChangeSignatureParameters>;
  preview(name: string, acceptExternalConsumerRisk: boolean, signature?: KotlinSignatureChange): Promise<KotlinEditPreview>;
  apply(preview: KotlinEditPreview): Promise<void>;
  onClose(): void;
  openCompilerSettings?(): void;
  openFormatterSettings?(): void;
  openJavaProject?(): void;
}) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState("");
  const [acceptRisk, setAcceptRisk] = useState(false);
  const [pending, setPending] = useState<"preview" | "apply">();
  const [result, setResult] = useState<KotlinEditPreview>();
  const [error, setError] = useState<Error>();
  const [parameterError, setParameterError] = useState<Error>();
  const refusal = parameterError ?? error;
  const recovery = refusal instanceof KotlinCompilerSettingsRequiredError
    ? { run: openCompilerSettings, label: "Open Kotlin compiler settings" }
    : refusal instanceof KotlinFormatterSettingsRequiredError
      ? { run: openFormatterSettings, label: "Open Kotlin formatter settings" }
      : refusal instanceof KotlinProjectJdkRequiredError ? { run: openJavaProject, label: "Open Java Project" } : undefined;
  const [declaration, setDeclaration] = useState<KotlinChangeSignatureParameters>();
  const [plannedOrder, setPlannedOrder] = useState<KotlinChangeSignatureParameters["parameters"]>();
  const [argument, setArgument] = useState("0");
  const reorder = operation === "changeSignature.reorderParameters";
  const addParameter = operation === "changeSignature.addParameter";
  const removeParameter = operation === "changeSignature.removeParameter";
  const changeParameterType = operation === "changeSignature.changeParameterType";
  const changeReturnType = operation === "changeSignature.changeReturnType";
  const [returnType, setReturnType] = useState<"Int" | "Long">("Long");
  const readsParameters = reorder || addParameter || removeParameter || changeParameterType;
  const parameters = plannedOrder ?? declaration?.parameters;
  const orderChanged = parameters?.some((parameter, index) => parameter.name !== declaration?.parameters[index]?.name);
  const defaultArgument = Number(argument.trim());
  const argumentValid = /^-?[0-9]+$/.test(argument.trim()) &&
    defaultArgument >= -2147483648 && defaultArgument <= 2147483647;
  const move = operation === "moveDeclaration";
  const offersPublicRename = operation === "renameSymbol" && publicJvmRename;
  const offersPublicReturnChange = changeReturnType && publicJvmReturnChange &&
    (returnType === "Long" || publicJvmCheckedReturnChange);
  const extract = operation === "extractVariable";
  const requiresName = addParameter || move || extract || operation === "extractMethod" || operation === "renameSymbol";
  const typeChangeParameterName = parameters?.length === 1 ? parameters[0].name : name;
  const canPreview = !pending && (!requiresName || Boolean(name.trim())) && (!move || acceptRisk) &&
    (!reorder || ((parameters?.length ?? 0) >= 2 && orderChanged)) &&
    (!addParameter || (parameters !== undefined && parameters.length < 16 && argumentValid)) &&
    (!removeParameter || (parameters !== undefined && parameters.length <= 16
      && parameters.some(parameter => parameter.name === name))) &&
    (!changeParameterType || (parameters !== undefined && parameters.length <= 16
      && parameters.some(parameter => parameter.name === typeChangeParameterName && parameter.type === "kotlin.Int")));

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  useEffect(() => {
    if (!loadParameters) return;
    let current = true;
    void Promise.resolve().then(async () => {
      if (!current) return;
      try {
        const value = await loadParameters();
        if (current) {
          setDeclaration(value);
          setPlannedOrder(undefined);
        }
      } catch (cause) {
        if (current) setParameterError(cause instanceof Error ? cause : new Error(String(cause)));
      }
    });
    return () => { current = false; };
  }, [loadParameters]);

  const moveParameter = (index: number, destination: number) => {
    if (!parameters || index === destination) return;
    const order = [...parameters];
    [order[index], order[destination]] = [order[destination], order[index]];
    setPlannedOrder(order);
    setResult(undefined);
    setError(undefined);
  };

  const submit = async () => {
    if (!canPreview) return;
    setPending("preview");
    setError(undefined);
    setResult(undefined);
    try {
      const signature: KotlinSignatureChange | undefined = addParameter ? { defaultArgument }
        : reorder && parameters ? { order: parameters.map(parameter => parameter.name) }
        : changeReturnType && checkedReturnType ? { returnType } : undefined;
      const parameterName = changeParameterType ? typeChangeParameterName : name.trim();
      setResult(await preview(parameterName, acceptRisk, signature));
    } catch (cause) {
      setError(cause instanceof Error ? cause : new Error(String(cause)));
    } finally {
      setPending(undefined);
    }
  };

  const commit = async () => {
    if (pending || !result?.canApply) return;
    setPending("apply");
    setError(undefined);
    try {
      await apply(result);
    } catch (cause) {
      setResult(undefined);
      setError(cause instanceof Error ? cause : new Error(String(cause)));
    } finally {
      setPending(undefined);
    }
  };

  return (
    <dialog
      aria-labelledby={titleId}
      className="max-h-[85vh] w-[min(48rem,90vw)] overflow-auto rounded border border-[var(--border-default)] bg-[var(--surface-overlay)] p-4 text-[var(--text-primary)] shadow-2xl backdrop:bg-black/60"
      onCancel={event => { event.preventDefault(); if (pending !== "apply") onClose(); }}
      ref={dialog}
    >
      <h2 id={titleId} className="text-base font-semibold">{title}</h2>
      <p className="mt-2 break-all text-sm">{path}</p>
      <form className="mt-4" onSubmit={event => { event.preventDefault(); void submit(); }}>
        {requiresName && <label className="block text-sm">
          {addParameter ? "Parameter name" : move ? "Destination package" : extract ? "Variable name" : operation === "extractMethod" ? "Helper name" : "New name"}
          <input
            autoFocus
            className="mt-1 block w-full rounded border border-[var(--border-default)] bg-transparent px-2 py-1"
            disabled={Boolean(pending)}
            maxLength={move ? 256 : 128}
            onChange={event => {
              setName(event.target.value);
              setResult(undefined);
              setError(undefined);
            }}
            required
            value={name}
          />
        </label>}
        {(move || offersPublicRename || offersPublicReturnChange) && (
          <label className="mt-3 flex items-start gap-2 text-sm">
            <input type="checkbox" checked={acceptRisk} disabled={Boolean(pending)} onChange={event => {
              setAcceptRisk(event.target.checked);
              setResult(undefined);
              setError(undefined);
            }} />
            {offersPublicRename
              ? "Allow renaming a public Kotlin declaration. Callers outside this workspace may need to be updated separately."
              : offersPublicReturnChange
                ? "Allow changing the public JVM signature. Callers outside the owning module may need to be updated and recompiled."
                : "I understand that callers outside this workspace cannot be updated."}
          </label>
        )}
        {addParameter && <label className="mt-3 block text-sm">
          Int argument for existing calls
          <input
            className="mt-1 block w-full rounded border border-[var(--border-default)] bg-transparent px-2 py-1"
            disabled={Boolean(pending)}
            maxLength={11}
            onChange={event => {
              setArgument(event.target.value);
              setResult(undefined);
              setError(undefined);
            }}
            required
            value={argument}
          />
        </label>}
        {readsParameters && !declaration && !parameterError && <p role="status">Reading saved parameters…</p>}
        {changeReturnType && (checkedReturnType ? (
          <label className="mt-3 block text-sm">
            Return type conversion
            <select
              className="mt-1 block w-full rounded border border-[var(--border-default)] bg-transparent px-2 py-1"
              disabled={Boolean(pending)}
              onChange={event => {
                setReturnType(event.target.value === "Int" ? "Int" : "Long");
                setAcceptRisk(false);
                setResult(undefined);
                setError(undefined);
              }}
              value={returnType}
            >
              <option value="Long">Int to Long</option>
              <option value="Int">Long to Int (checked)</option>
            </select>
          </label>
        ) : <p>Change the return type from <code>Int</code> to <code>Long</code>.</p>)}
        {(removeParameter || changeParameterType && (parameters?.length ?? 0) > 1) && declaration && parameters && (
          <fieldset className="mt-3 space-y-2 text-sm">
            <legend>{declaration.functionName}</legend>
            <label className="block">
              {removeParameter ? "Parameter to remove" : "Parameter to change"}
              <select
                className="mt-1 block w-full rounded border border-[var(--border-default)] bg-[var(--surface-overlay)] px-2 py-1"
                disabled={Boolean(pending)}
                onChange={event => {
                  setName(event.target.value);
                  setResult(undefined);
                  setError(undefined);
                }}
                required
                value={name}
              >
                <option value="">Choose a parameter</option>
                {parameters.map(parameter => <option key={parameter.name} value={parameter.name}
                  disabled={changeParameterType && parameter.type !== "kotlin.Int"}>
                  {parameterLabel(parameter)}
                </option>)}
              </select>
            </label>
            {changeParameterType && <p>New parameter type <code>Long</code></p>}
          </fieldset>
        )}
        {(reorder || addParameter || changeParameterType && parameters?.length === 1) && declaration && parameters && (
          <fieldset className="mt-3 space-y-2 text-sm">
            <legend>{declaration.functionName}</legend>
            {parameters.length === 0 && <p>No existing parameters.</p>}
            {parameters.length > 0 && <ol aria-label="Parameter order" className="list-decimal pl-5">
              {parameters.map((parameter, index) => <li key={parameter.name} className="mb-1">
                <span>{parameterLabel(parameter)}</span>
                {reorder && parameters.length > 2 && <span className="ml-2 inline-flex gap-1">
                  <button type="button" className="rounded border border-[var(--border-default)] px-2 disabled:opacity-50"
                    aria-label={`Move ${parameter.name} up`} disabled={Boolean(pending) || index === 0}
                    onClick={() => moveParameter(index, index - 1)}>↑</button>
                  <button type="button" className="rounded border border-[var(--border-default)] px-2 disabled:opacity-50"
                    aria-label={`Move ${parameter.name} down`} disabled={Boolean(pending) || index === parameters.length - 1}
                    onClick={() => moveParameter(index, index + 1)}>↓</button>
                </span>}
              </li>)}
            </ol>}
            {changeParameterType && <p>New parameter type <code>Long</code></p>}
            {reorder && parameters.length === 2 && <button type="button" className="rounded border border-[var(--border-default)] px-2 py-1 disabled:opacity-50"
              disabled={Boolean(pending)} onClick={() => moveParameter(0, 1)}>Swap parameters</button>}
          </fieldset>
        )}
        {refusal && <p className="mt-3 text-sm" role="alert">{refusal.message}</p>}
        {recovery?.run && (
          <button type="button" className="mt-2 text-sm underline" disabled={Boolean(pending)} onClick={() => {
            onClose();
            recovery.run?.();
          }}>
            {recovery.label}
          </button>
        )}
        {result && (
          <section className="mt-3" aria-label="Kotlin edit preview">
            {!result.canApply && (result.operation === "inlineMethod" || result.operation === "extractMethod" ||
              result.operation === "changeSignature.changeReturnType" || readsParameters) && (
              <p className="mb-2 text-sm" role="status">Preview only. This RefactorKit runtime does not offer Apply for this operation.</p>
            )}
            {result.operation === "renameSymbol" && (
              <p className="text-sm" role="status">
                {result.occurrences} {result.occurrences === 1 ? "occurrence" : "occurrences"}
                {result.affectedFiles?.length ? ` in ${result.affectedFiles.length} saved files` : " in the saved file"}
              </p>
            )}
            {result.warnings.length > 0 && (
              <ul aria-label="Preview warnings" className="mb-2 list-disc pl-4 text-sm">
                {result.warnings.map((warning, index) => <li key={index}>{warning}</li>)}
              </ul>
            )}
            <UnifiedDiffView
              label="Kotlin unified diff"
              text={result.diff}
              className="mt-1 max-h-[45vh] rounded border border-[var(--border-default)] p-2 text-xs"
            />
          </section>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <button className="rounded border border-[var(--border-default)] px-3 py-1 disabled:opacity-50" disabled={pending === "apply"} onClick={onClose} type="button">Close</button>
          <button autoFocus={!requiresName && !reorder} className="rounded border border-[var(--border-default)] px-3 py-1 disabled:opacity-50"
            disabled={!canPreview} type="submit">
            {pending === "preview" ? "Preparing preview…" : "Preview"}
          </button>
          {result?.canApply && (
            <button className="rounded border border-[var(--border-default)] px-3 py-1 disabled:opacity-50" disabled={Boolean(pending)} onClick={() => { void commit(); }} type="button">
              {pending === "apply" ? "Applying…" : "Apply"}
            </button>
          )}
        </div>
      </form>
    </dialog>
  );
}
