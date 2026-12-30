// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EnterpriseWorkspaceInspectionResult } from "@ide/contracts";
import { buildEndpointHttpRequestDraft } from "./endpointHttpDraft";
import { EnterpriseJvmPanel, isValidEnterpriseConfigKey } from "./EnterpriseJvmPanel";

afterEach(() => {
  cleanup();
});

const SAMPLE_MODEL: EnterpriseWorkspaceInspectionResult = {
  available: true,
  provider: "refactorkit-enterprise-0.8.0",
  frameworks: ["spring-boot", "jakarta-ee"],
  serverPort: 8085,
  contextPath: "/api",
  beans: [
    {
      id: "bean:paymentService",
      beanName: "paymentService",
      declaredType: "PaymentService",
      packageName: "com.acme.pay",
      supertypes: ["PaymentGateway"],
      stereotype: "Service",
      qualifiers: ["fastPay"],
      profiles: ["prod"],
      isPrimary: true,
      ownerClass: "PaymentService",
      factoryMethod: null,
      dependencies: ["paymentRepository"],
      consumers: ["OrderController"],
      file: "src/main/java/com/acme/pay/PaymentService.java",
      line: 11,
      character: 13,
    },
  ],
  injections: [],
  endpoints: [
    {
      httpMethod: "POST",
      fullPath: "/orders/{orderId}",
      consumes: ["application/json"],
      produces: ["application/json"],
      parameters: [
        { name: "orderId", kind: "PATH", declaredType: "Long", required: true },
        { name: "dryRun", kind: "QUERY", declaredType: "Boolean", required: true },
        { name: "X-Trace-Id", kind: "HEADER", declaredType: "UUID", required: true },
      ],
      hasRequestBody: true,
      controllerClass: "OrderController",
      handlerMethod: "submitOrder",
      framework: "spring-boot",
      file: "src/main/java/com/acme/web/OrderController.java",
      line: 24,
      character: 16,
    },
  ],
  configProperties: [
    {
      canonicalKey: "app.payment.timeout-ms",
      displayKey: "app.payment.timeout-ms",
      declaredType: "Integer",
      ownerClass: "PaymentProperties",
      javaFile: "src/main/java/com/acme/config/PaymentProperties.java",
      javaLine: 9,
      javaCharacter: 16,
      valueAnnotationCount: 2,
      typeMismatchWarning: null,
      profileValues: [
        {
          profile: "default",
          value: "5000",
          file: "src/main/resources/application.yml",
          line: 3,
          character: 6,
        },
        {
          profile: "dev",
          value: "1500",
          file: "src/main/resources/application-dev.properties",
          line: 0,
          character: 0,
        },
      ],
    },
  ],
  inspections: [
    {
      message: "Ambiguous dependency injection for PaymentGateway: 2 matching beans",
      severity: "WARNING",
      code: "enterprise.ambiguous-bean",
      file: "src/main/java/com/acme/web/OrderController.java",
      line: 14,
      character: 18,
      endLine: 14,
      endCharacter: 32,
    },
  ],
};

describe("EnterpriseJvmPanel and endpointHttpDraft", () => {
  it("validates configuration keys and synthesizes HTTP Client drafts from discovered endpoints", () => {
    expect(isValidEnterpriseConfigKey("app.payment.timeout-ms")).toBe(true);
    expect(isValidEnterpriseConfigKey("server.servlet.context_path")).toBe(true);
    expect(isValidEnterpriseConfigKey("app..invalid")).toBe(false);
    expect(isValidEnterpriseConfigKey("trailing.")).toBe(false);
    expect(isValidEnterpriseConfigKey("")).toBe(false);

    const draft = buildEndpointHttpRequestDraft(SAMPLE_MODEL.endpoints[0]!, 8085, "/api");
    expect(draft.method).toBe("POST");
    expect(draft.url).toBe("http://localhost:8085/api/orders/1?dryRun=true");
    expect(draft.headers).toEqual([
      { name: "Accept", value: "application/json" },
      { name: "Content-Type", value: "application/json" },
      { name: "X-Trace-Id", value: "00000000-0000-0000-0000-000000000001" },
    ]);
    expect(draft.body).toBe("{\n  \n}");
  });

  it("navigates to endpoint handlers, launches HTTP Client drafts, inspects DI beans, and executes WAL cross-language config renames", async () => {
    const onInspect = vi.fn().mockResolvedValue(SAMPLE_MODEL);
    const onOpenLocation = vi.fn();
    const onTryEndpointInHttpClient = vi.fn();
    const onPreviewConfigRename = vi.fn().mockResolvedValue({
      planId: "cfg-plan-1",
      operation: "renameConfigProperty",
      status: "PREVIEW",
      summary: "Rename configuration property 'app.payment.timeout-ms' to 'app.payment.read-timeout-ms' across 3 file(s)",
      riskLevel: "LOW",
      evidence: "NATIVE_AST",
      affectedFiles: [
        "src/main/resources/application.yml",
        "src/main/resources/application-dev.properties",
        "src/main/java/com/acme/pay/PaymentService.java",
      ],
      renderedDiff: "-    timeout-ms: 5000\n+    read-timeout-ms: 5000",
      diffTruncated: false,
      warnings: [],
    });
    const onApplyPlan = vi.fn().mockResolvedValue({
      status: "applied",
      transactionId: "tx-cfg-1",
      affectedFiles: [
        "src/main/resources/application.yml",
        "src/main/resources/application-dev.properties",
        "src/main/java/com/acme/pay/PaymentService.java",
      ],
    });
    const onRollbackTransaction = vi.fn().mockResolvedValue({
      status: "rolledBack",
      transactionId: "tx-cfg-1",
    });

    render(
      <EnterpriseJvmPanel
        workspaceId="ws-spring"
        workspaceGeneration={1}
        workspaceReady={true}
        dirtyEnterpriseFiles={[]}
        onInspect={onInspect}
        onOpenLocation={onOpenLocation}
        onTryEndpointInHttpClient={onTryEndpointInHttpClient}
        onPreviewConfigRename={onPreviewConfigRename}
        onApplyPlan={onApplyPlan}
        onRollbackTransaction={onRollbackTransaction}
      />,
    );

    await screen.findByText(/Spring Boot · Jakarta EE/);
    expect(screen.getByText("/api/orders/{orderId}")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Open Handler" }));
    expect(onOpenLocation).toHaveBeenCalledWith(
      "src/main/java/com/acme/web/OrderController.java",
      24,
      16,
    );

    fireEvent.click(screen.getByRole("button", { name: "Try in HTTP Client" }));
    expect(onTryEndpointInHttpClient).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "POST",
        url: "http://localhost:8085/api/orders/1?dryRun=true",
      }),
    );

    // Switch to Beans & DI tab
    fireEvent.click(screen.getByRole("tab", { name: /Beans & DI/ }));
    expect(await screen.findByText(/enterprise\.ambiguous-bean/)).toBeTruthy();
    expect(screen.getByText("paymentService")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Jump" }));
    expect(onOpenLocation).toHaveBeenCalledWith(
      "src/main/java/com/acme/web/OrderController.java",
      14,
      18,
    );

    // Switch to Configuration tab and run WAL rename -> Apply -> Rollback
    fireEvent.click(screen.getByRole("tab", { name: /Configuration/ }));
    expect(await screen.findByText("app.payment.timeout-ms")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /\[default\] = 5000/ }));
    expect(onOpenLocation).toHaveBeenCalledWith(
      "src/main/resources/application.yml",
      3,
      6,
    );

    fireEvent.click(screen.getByRole("button", { name: "Rename Key…" }));
    fireEvent.change(screen.getByLabelText("New configuration property key"), {
      target: { value: "app.payment.read-timeout-ms" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Preview Diff" }));

    await screen.findByText(/Rename configuration property 'app\.payment\.timeout-ms'/);
    expect(onPreviewConfigRename).toHaveBeenCalledWith(
      "app.payment.timeout-ms",
      "app.payment.read-timeout-ms",
    );

    fireEvent.click(screen.getByRole("button", { name: "Apply Config Rename" }));
    await screen.findByText(/Applied cross-language configuration rename/);
    expect(onApplyPlan).toHaveBeenCalledWith("cfg-plan-1");
    await waitFor(() => expect(onInspect).toHaveBeenCalledTimes(2));

    fireEvent.click(screen.getByRole("button", { name: "Undo / Rollback" }));
    await screen.findByText(/Rolled back transaction tx-cfg-1/);
    expect(onRollbackTransaction).toHaveBeenCalledWith("tx-cfg-1");
    await waitFor(() => expect(onInspect).toHaveBeenCalledTimes(3));
  });
});
