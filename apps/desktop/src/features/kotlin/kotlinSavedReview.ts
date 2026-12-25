import type {
  CursorPosition, JavaProjectOperationContext, KotlinChangeSignatureOperation,
  KotlinChangeSignatureParameters, KotlinEditMutation, KotlinEditPreview, KotlinStructureRequest, LanguageRange,
} from "@ide/contracts";

export type KotlinEditTarget =
  | { operation: "renameSymbol" | "moveDeclaration" | "safeDelete" | "inlineVariable" | "inlineMethod" |
      KotlinChangeSignatureOperation | "changeSignature.changeReturnType"; position: CursorPosition }
  | { operation: "extractVariable" | "extractMethod"; range: LanguageRange }
  | { operation: "organizeImports" | "formatFile" };

export type KotlinSignatureChange = { order: string[] } | { defaultArgument: number } | { returnType: "Int" | "Long" };

export interface KotlinPreviewInput {
  target: KotlinEditTarget;
  name: string;
  acceptExternalConsumerRisk: boolean;
  signature?: KotlinSignatureChange;
}

export interface KotlinSavedReviewProvider {
  readParameters(request: KotlinStructureRequest, context: JavaProjectOperationContext,
    position: CursorPosition, operation: KotlinChangeSignatureOperation): Promise<KotlinChangeSignatureParameters>;
  preview(request: KotlinStructureRequest, context: JavaProjectOperationContext, input: KotlinPreviewInput): Promise<KotlinEditPreview>;
  apply(request: KotlinStructureRequest, context: JavaProjectOperationContext, planId: string): Promise<KotlinEditMutation>;
  rollback(request: KotlinStructureRequest, context: JavaProjectOperationContext, transactionId: string): Promise<KotlinEditMutation>;
}

export function previewMatchesKotlinEdit(
  result: KotlinEditPreview,
  { requestId, path }: KotlinStructureRequest,
  { target, name, signature }: KotlinPreviewInput,
): boolean {
  if (result.requestId !== requestId || result.path !== path || result.operation !== target.operation) return false;
  switch (result.operation) {
    case "renameSymbol":
    case "extractVariable":
    case "extractMethod":
      return result.newName === name;
    case "moveDeclaration":
      return result.targetPackage === name;
    case "changeSignature.reorderParameters":
      return signature !== undefined && "order" in signature &&
        result.order.length === signature.order.length &&
        result.order.every((parameter, index) => parameter === signature.order[index]);
    case "changeSignature.removeParameter":
    case "changeSignature.changeParameterType":
      return result.parameterName === name;
    case "changeSignature.addParameter":
      return signature !== undefined && "defaultArgument" in signature &&
        result.parameterName === name && result.defaultArgument === signature.defaultArgument;
    default:
      return true;
  }
}
