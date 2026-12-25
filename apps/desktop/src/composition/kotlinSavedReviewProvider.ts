import {
  applyKotlinEdit, readKotlinChangeSignatureParameters, rollbackKotlinEdit,
  previewKotlinAddParameter, previewKotlinChangeParameterType, previewKotlinChangeReturnType,
  previewKotlinExtractMethod, previewKotlinExtractVariable, previewKotlinFormat, previewKotlinInlineMethod,
  previewKotlinInlineVariable, previewKotlinMove, previewKotlinOrganizeImports, previewKotlinRemoveParameter,
  previewKotlinRename, previewKotlinReorderParameters, previewKotlinSafeDelete,
} from "@ide/tauri-adapters";
import type { KotlinSavedReviewProvider } from "../features/kotlin/kotlinSavedReview";

export const kotlinSavedReviewProvider: KotlinSavedReviewProvider = {
  readParameters: (request, context, position, operation) => readKotlinChangeSignatureParameters(request, context, {
    line: position.line - 1, character: position.column - 1,
  }, operation),
  apply: applyKotlinEdit,
  rollback: rollbackKotlinEdit,
  preview(request, context, { target, name, acceptExternalConsumerRisk, signature }) {
    if (target.operation === "extractVariable") return previewKotlinExtractVariable(request, context, target.range, name);
    if (target.operation === "extractMethod") return previewKotlinExtractMethod(request, context, target.range, name);
    if ("position" in target) {
      const position = { line: target.position.line - 1, character: target.position.column - 1 };
      switch (target.operation) {
        case "renameSymbol": return previewKotlinRename(request, context, position, name, acceptExternalConsumerRisk);
        case "moveDeclaration": return previewKotlinMove(request, context, position, name, acceptExternalConsumerRisk);
        case "safeDelete": return previewKotlinSafeDelete(request, context, position);
        case "inlineVariable": return previewKotlinInlineVariable(request, context, position);
        case "inlineMethod": return previewKotlinInlineMethod(request, context, position);
        case "changeSignature.reorderParameters":
          if (!signature || !("order" in signature)) throw new Error("Choose a Kotlin parameter order before preview.");
          return previewKotlinReorderParameters(request, context, position, signature.order);
        case "changeSignature.addParameter":
          if (!signature || !("defaultArgument" in signature)) throw new Error("Enter an Int argument for existing calls.");
          return previewKotlinAddParameter(request, context, position, name, signature.defaultArgument);
        case "changeSignature.removeParameter": return previewKotlinRemoveParameter(request, context, position, name);
        case "changeSignature.changeReturnType":
          return previewKotlinChangeReturnType(request, context, position,
            signature && "returnType" in signature ? signature.returnType : "Long", acceptExternalConsumerRisk);
        case "changeSignature.changeParameterType": return previewKotlinChangeParameterType(request, context, position, name);
      }
    }
    return target.operation === "formatFile"
      ? previewKotlinFormat(request, context)
      : previewKotlinOrganizeImports(request, context);
  },
};
