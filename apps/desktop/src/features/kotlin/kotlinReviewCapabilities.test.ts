import type { RefactorKitMethodCapability } from "@ide/contracts";
import { describe, expect, it } from "vitest";
import { kotlinCheckedReturnTypeOffered, kotlinReviewOffered } from "./kotlinReviewCapabilities";

const preview: RefactorKitMethodCapability = {
  name: "refactor.preview",
  stability: "stable",
  requiresProject: true,
  writesWorkspace: false,
  features: {
    kotlinSavedOrganizeImports: true,
    kotlinSavedInlineVariableLocalInitializer: true,
  },
};

describe("Kotlin review capability gating", () => {
  it("admits file review and waits for the cursor review's saved lease capability", () => {
    expect(kotlinReviewOffered([preview], "organizeImports")).toBe(true);
    expect(kotlinReviewOffered([preview], "formatFile")).toBe(false);
    expect(kotlinReviewOffered([preview], "inlineVariable")).toBe(false);
    expect(kotlinReviewOffered([{
      ...preview,
      features: { ...preview.features, kotlinSavedInlineVariableLocalInitializerLeaseRebind: true },
    }], "inlineVariable")).toBe(true);
  });

  it.each([
    ["extractMethod", "kotlinSavedExtractMethodIntExpression"],
    ["inlineMethod", "kotlinSavedInlineMethodIntExpression"],
  ] as const)("discovers managed %s independently of proposals", (operation, feature) => {
    const features = { [feature]: true };
    expect(kotlinReviewOffered([{ ...preview, features }], operation)).toBe(false);
    expect(kotlinReviewOffered([{
      ...preview,
      features: { ...features, [`${feature}LeaseRebind`]: true },
    }], operation)).toBe(true);
  });

  it("offers return type review with its preview and lease capabilities", () => {
    const operation = "changeSignature.changeReturnType";
    const features = { kotlinSavedChangeIntToLongReturnType: true };
    expect(kotlinReviewOffered([{ ...preview, features }], operation)).toBe(false);
    expect(kotlinReviewOffered([{ ...preview, features: {
      ...features, kotlinSavedChangeIntToLongReturnTypeLeaseRebind: true,
    } }], operation)).toBe(true);
  });

  it("keeps checked return conversion behind its runtime capability", () => {
    const features = {
      kotlinSavedChangeIntToLongReturnType: true,
      kotlinSavedChangeIntToLongReturnTypeLeaseRebind: true,
    };
    expect(kotlinCheckedReturnTypeOffered([{ ...preview, features }])).toBe(false);
    expect(kotlinCheckedReturnTypeOffered([{ ...preview, features: {
      ...features, kotlinSavedChangeLongToIntReturnType: true,
    } }])).toBe(true);
  });

  it("requires an advertised read-only parameter query to offer reordering", () => {
    const reorderPreview = { ...preview, features: {
      kotlinSavedReorderIntParameters: true,
      kotlinSavedReorderIntParametersLeaseRebind: true,
    } };
    const reader = { ...preview, name: "kotlin.changeSignatureParameters", features: {
      declaredParameterOrder: true, savedCursor: true, semanticLease: true,
    } };
    expect(kotlinReviewOffered([reorderPreview], "changeSignature.reorderParameters")).toBe(false);
    expect(kotlinReviewOffered([reorderPreview, reader, reader], "changeSignature.reorderParameters")).toBe(false);
    expect(kotlinReviewOffered([reorderPreview, { ...reader, writesWorkspace: true }], "changeSignature.reorderParameters")).toBe(false);
    expect(kotlinReviewOffered([reorderPreview, reader], "changeSignature.reorderParameters")).toBe(true);
  });

  it.each([
    ["changeSignature.addParameter", "kotlinSavedAddIntParameter", "addIntParameterTargets"],
    ["changeSignature.removeParameter", "kotlinSavedRemoveIntParameter", "removeIntParameterTargets"],
    ["changeSignature.changeParameterType", "kotlinSavedChangeIntToLongParameterType", "changeIntToLongParameterTargets"],
  ] as const)("requires operation-specific parameter discovery for %s", (operation, capability, readerFeature) => {
    const signaturePreview = { ...preview, features: {
      [capability]: true,
      [`${capability}LeaseRebind`]: true,
    } };
    const reader = { ...preview, name: "kotlin.changeSignatureParameters", features: {
      declaredParameterOrder: true, savedCursor: true, semanticLease: true,
    } };
    expect(kotlinReviewOffered([signaturePreview, reader], operation)).toBe(false);
    expect(kotlinReviewOffered([
      signaturePreview, { ...reader, features: { ...reader.features, [readerFeature]: true } },
    ], operation)).toBe(true);
  });

  it("refuses ambiguous catalogs and previews that can write or lack project authority", () => {
    expect(kotlinReviewOffered(undefined, "organizeImports")).toBe(false);
    expect(kotlinReviewOffered([preview, preview], "organizeImports")).toBe(false);
    expect(kotlinReviewOffered([{ ...preview, writesWorkspace: true }], "organizeImports")).toBe(false);
    expect(kotlinReviewOffered([{ ...preview, requiresProject: false }], "organizeImports")).toBe(false);
  });
});
