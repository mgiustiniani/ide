//! Cross-module behavior, protocol, lifecycle, and facade boundary tests.

use std::collections::HashSet;
use std::env;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tauri::State;

use crate::commands::workspace_registry::workspace_id_for_path;

use super::application::*;
use super::capability_policy::*;
use super::contract::*;
use super::path_policy::*;
use super::saved_snapshot_semantic::*;
use super::transport::*;

use std::fs;
use std::time::{SystemTime, UNIX_EPOCH};

fn temp_workspace(label: &str) -> PathBuf {
    let unique = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let root = env::temp_dir().join(format!("ide-rk-{label}-{unique}"));
    fs::create_dir_all(root.join("src/main/java/example")).unwrap();
    root.canonicalize().unwrap()
}

struct RegisteredTestWorkspace {
    home: PathBuf,
    previous_home: Option<std::ffi::OsString>,
}

impl RegisteredTestWorkspace {
    fn new(root: &Path) -> Self {
        let home = temp_workspace("registry-home");
        let id = workspace_id_for_path(root);
        fs::write(home.join("workspaces.json"), json!({
            "version": 1,
            "currentWorkspaceId": id,
            "workspaces": [{"id": id, "name": "Workspace", "rootPath": root}]
        }).to_string()).unwrap();
        let previous_home = env::var_os("IDE_HOME");
        env::set_var("IDE_HOME", &home);
        Self { home, previous_home }
    }
}

impl Drop for RegisteredTestWorkspace {
    fn drop(&mut self) {
        match &self.previous_home {
            Some(value) => env::set_var("IDE_HOME", value),
            None => env::remove_var("IDE_HOME"),
        }
        let _ = fs::remove_dir_all(&self.home);
    }
}

fn preview_request() -> PreviewRequest {
    PreviewRequest {
        code: "package incoming; public class Widget {}".into(),
        target_directory: "src/main/java/example".into(),
        source_kind: "clipboard".into(),
        source_url: None,
        license_policy: "warn".into(),
        workspace_id: "ws-test".into(),
        workspace_generation: 7,
        selection_generation: 9,
        request_id: "request-1".into(),
    }
}

fn rich_plan(status: &str) -> Value {
    json!({
        "planId": "plan-1",
        "status": status,
        "summary": "Create Widget.java",
        "confidence": 0.91,
        "riskLevel": "medium",
        "evidence": [
            "source-root",
            {"kind": "package", "summary": "Package rewritten", "detail": "incoming -> example"}
        ],
        "affectedFiles": [{
            "change": "create", "path": "src/main/java/example/Widget.java",
            "previousPath": null, "primary": true
        }],
        "placement": {"packageName": "example", "sourceRoot": "src/main/java", "moduleName": null},
        "packageChanges": [
            {"fromPackage": null, "toPackage": "example"},
            {"from": "incoming", "to": "example", "path": "src/main/java/example/Widget.java"}
        ],
        "renderedDiff": "--- /dev/null\n+++ b/src/main/java/example/Widget.java\n@@ -0,0 +1 @@\n+package example;",
        "structuredDiff": [{
            "path": "src/main/java/example/Widget.java", "change": "create",
            "hunks": [{"oldStart": 0, "oldLines": 0, "newStart": 1, "newLines": 1,
                "lines": ["+package example;"]}]
        }],
        "warnings": ["Review license"],
        "diagnosticsAfterPreview": [{
            "severity": "warning", "message": "Example diagnostic", "path": "pom.xml",
            "line": 1, "column": 2, "code": "RK001"
        }],
        "provenance": {"sourceKind": "clipboard", "sourceUrl": null,
            "detectedLicense": "Apache-2.0", "licensePolicy": "warn", "notices": ["Retain notice"]},
        "unresolvedDependencies": ["org.example:missing:1"],
        "conflicts": [{"kind": "existing-file", "summary": "Existing type", "path": "pom.xml"}],
        "refusalReasons": if status == "preview" { json!([]) } else { json!(["not ready"]) },
        "applyEligibility": {"eligible": status == "preview", "blockers": if status == "preview" { json!([]) } else { json!(["blocked"]) }},
        "staleness": {"stale": status == "stale", "reasons": if status == "stale" { json!(["changed"]) } else { json!([]) }},
        "provider": {"name": "refactorkit", "version": "0.5.0-SNAPSHOT"}
    })
}

fn complete_capabilities() -> Value {
    json!({
        "version": "0.5.0-SNAPSHOT", "apiVersion": "0.2",
        "protocol": "json-rpc-2.0", "transport": "stdio",
        "methods": [
            {"name": "refactor.apply"}, {"name": "refactor.discard"},
            {"name": "patch.rollback"},
            {"name": "java.importExternalClass", "stability": "experimental", "features": {
                "targetDirectory": true, "preview": true, "apply": true,
                "discard": true, "rollback": true
            }}
        ]
    })
}

fn diagnostics_v2_features() -> Value {
    json!({
        "requestCorrelation": true,
        "semanticLease": true,
        "savedDiskAuthority": true,
        "immutableEditorOverlay": true,
        "exactUtf16Ranges": true,
        "structuredReadiness": true,
        "compilerAttestation": true,
        "boundedResponse": true
    })
}

fn capabilities_with_diagnostics_v2() -> Value {
    let mut capabilities = complete_capabilities();
    capabilities["version"] = json!("0.7.0-SNAPSHOT");
    capabilities["methods"] = json!([
        {"name": "refactor.apply", "stability": "beta-contract", "requiresProject": true, "writesWorkspace": true},
        {"name": "refactor.discard", "stability": "beta-contract", "requiresProject": false, "writesWorkspace": false},
        {"name": "patch.rollback", "stability": "beta-contract", "requiresProject": true, "writesWorkspace": true},
        {"name": "java.importExternalClass", "stability": "experimental", "requiresProject": true, "writesWorkspace": false,
            "features": {"targetDirectory": true, "preview": true, "apply": true, "discard": true, "rollback": true}},
        {"name": "diagnostics.v2", "stability": "additive-api-0.2", "requiresProject": true, "writesWorkspace": false,
            "features": diagnostics_v2_features()}
    ]);
    capabilities["languageKernel"] = diagnostics_v2_language_kernel();
    capabilities
}

fn diagnostics_v2_language_kernel() -> Value {
    let runtime = json!({
        "executionMode": "external-process",
        "supportsTimeout": true,
        "supportsCancellation": true,
        "usesWorkspaceOverlay": true,
        "recordsProcessProvenance": true,
        "limits": {
            "requestTimeoutMillis": 30_000,
            "maxInputBytes": 512 * 1024 * 1024,
            "maxOutputBytes": 8 * 1024 * 1024,
            "maxProcesses": 1
        }
    });
    json!({
        "schemaVersion": 1,
        "adapters": [{
            "languageId": "typescript",
            "extensions": ["ts", "tsx"],
            "backend": "tree-sitter-jni-0.25.3+typescript-lsp-explicit-v1",
            "runtime": runtime,
            "capabilities": [{
                "operation": "diagnostics",
                "stability": "experimental",
                "evidence": "compiler",
                "mutationAuthority": "none",
                "backend": "typescript-compiler-exact-v1",
                "runtime": runtime,
                "extensions": ["ts", "tsx"],
                "diagnosticSnapshotModes": ["immutable-editor-overlay", "saved-disk"],
                "diagnosticRangeCapability": "exact-utf16-or-explicit-partial"
            }]
        }],
        "vocabulary": {
            "stability": ["stable", "experimental", "structural", "refused", "not-applicable"],
            "evidence": ["compiler", "language-server", "native-ast", "structural-parse", "lexical", "none"],
            "mutationAuthority": ["managed-stable", "proposal-only", "none"],
            "executionMode": ["in-process", "external-process"],
            "diagnosticSnapshotMode": ["saved-disk", "immutable-editor-overlay"],
            "diagnosticRangeCapability": ["exact-utf16-or-explicit-partial"]
        }
    })
}

fn materialize_operation_defaults(mut schema: Value) -> Value {
    for adapter in schema["adapters"].as_array_mut().unwrap() {
        let backend = adapter["backend"].clone();
        let runtime = adapter["runtime"].clone();
        let extensions = adapter["extensions"].clone();
        for capability in adapter["capabilities"].as_array_mut().unwrap() {
            capability["backend"] = backend.clone();
            capability["runtime"] = runtime.clone();
            capability["extensions"] = extensions.clone();
        }
    }
    schema
}

fn actual_language_kernel() -> Value {
    let in_process = |supports_timeout: bool, request_timeout: Value, max_input: Value| {
        json!({
            "executionMode": "in-process",
            "supportsTimeout": supports_timeout,
            "supportsCancellation": false,
            "usesWorkspaceOverlay": false,
            "recordsProcessProvenance": false,
            "limits": {
                "requestTimeoutMillis": request_timeout,
                "maxInputBytes": max_input,
                "maxOutputBytes": null,
                "maxProcesses": null
            }
        })
    };
    let tree_sitter = |language_id: &str, extension: &str| {
        json!({
            "languageId": language_id,
            "extensions": [extension],
            "backend": "tree-sitter-jni-0.25.3",
            "runtime": in_process(true, json!(2_000), json!(16 * 1024 * 1024)),
            "capabilities": [
                {"operation": "identifierSearch", "stability": "stable", "evidence": "native-ast", "mutationAuthority": "none"},
                {"operation": "localRename", "stability": "structural", "evidence": "lexical", "mutationAuthority": "proposal-only"},
                {"operation": "outline", "stability": "stable", "evidence": "native-ast", "mutationAuthority": "none"}
            ]
        })
    };
    materialize_operation_defaults(json!({
        "schemaVersion": 1,
        "adapters": [
            {
                "languageId": "java",
                "extensions": ["java"],
                "backend": "eclipse-jdt-3.44",
                "runtime": in_process(false, Value::Null, Value::Null),
                "capabilities": [
                    {"operation": "changeSignature.addParameter", "stability": "experimental", "evidence": "compiler", "mutationAuthority": "proposal-only"},
                    {"operation": "changeSignature.removeParameter", "stability": "experimental", "evidence": "compiler", "mutationAuthority": "proposal-only"},
                    {"operation": "changeSignature.renameParameter", "stability": "experimental", "evidence": "compiler", "mutationAuthority": "proposal-only"},
                    {"operation": "changeSignature.reorderParameters", "stability": "experimental", "evidence": "compiler", "mutationAuthority": "proposal-only"},
                    {"operation": "extractMethod", "stability": "experimental", "evidence": "compiler", "mutationAuthority": "proposal-only"},
                    {"operation": "formatFile", "stability": "stable", "evidence": "structural-parse", "mutationAuthority": "managed-stable"},
                    {"operation": "moveClass", "stability": "stable", "evidence": "compiler", "mutationAuthority": "managed-stable"},
                    {"operation": "moveSourceRoot", "stability": "stable", "evidence": "structural-parse", "mutationAuthority": "managed-stable"},
                    {"operation": "organizeImports", "stability": "stable", "evidence": "structural-parse", "mutationAuthority": "managed-stable"},
                    {"operation": "renameClass", "stability": "stable", "evidence": "compiler", "mutationAuthority": "managed-stable"},
                    {"operation": "renameMember", "stability": "stable", "evidence": "compiler", "mutationAuthority": "managed-stable"},
                    {"operation": "safeDelete", "stability": "stable", "evidence": "compiler", "mutationAuthority": "managed-stable"}
                ]
            },
            tree_sitter("javascript", "js"),
            tree_sitter("typescript", "ts")
        ],
        "vocabulary": {
            "stability": ["stable", "experimental", "structural", "refused", "not-applicable"],
            "evidence": ["compiler", "language-server", "native-ast", "structural-parse", "lexical", "none"],
            "mutationAuthority": ["managed-stable", "proposal-only", "none"],
            "executionMode": ["in-process", "external-process"]
        }
    }))
}

fn actual_capabilities() -> Value {
    let mut capabilities = complete_capabilities();
    capabilities["languageKernel"] = actual_language_kernel();
    capabilities["safety"] = json!({
        "previewBeforeApply": true,
        "snapshotValidation": true,
        "transactionRollback": true,
        "workspaceScopedWrites": true
    });
    capabilities
}

#[test]
fn read_only_provider_does_not_require_mutation_methods() {
    let mut advertised = actual_capabilities();
    advertised["methods"]
        .as_array_mut()
        .unwrap()
        .retain(|method| {
            !matches!(
                method.get("name").and_then(Value::as_str),
                Some(
                    "refactor.apply"
                        | "refactor.discard"
                        | "patch.rollback"
                        | "java.importExternalClass"
                )
            )
        });
    let capabilities = normalize_server_capabilities(&advertised).unwrap();
    assert!(capabilities.language_kernel.available);
    assert!(!capabilities.java_import_external_class.supported);
    assert!(!capabilities.general_refactoring.supported);
}

#[test]
fn missing_import_capability_does_not_disable_other_provider_operations() {
    let mut advertised = actual_capabilities();
    advertised["javaRefactor"] = json!({
        "operations": ["rename-class", "rename-member", "rename-local-variable", "move-class", "change-method-signature", "safe-delete"],
        "stability": "experimental", "preview": true, "apply": true, "rollback": true, "discard": true
    });
    advertised["javaContextRefactoring"] = json!({
        "schemaVersion": 1, "operations": ["renameClass"], "requiresExplicitContext": true,
        "sourceAuthority": "saved-snapshot", "rollbackAuthority": true
    });
    advertised["methods"].as_array_mut().unwrap().extend(
        json!([
            {"name": "java.refactor.preview"}, {"name": "java.refactor.apply"},
            {"name": "java.refactor.rollback"}, {"name": "java.refactor.discard"}
        ])
        .as_array()
        .unwrap()
        .clone(),
    );
    let baseline = serde_json::to_value(available_managed_capabilities(
        normalize_server_capabilities(&advertised).unwrap(),
    ))
    .unwrap();
    assert_eq!(baseline["generalRefactoring"]["supported"], true);
    assert_eq!(
        baseline["javaContextRefactoring"]["rollbackAuthority"],
        true
    );
    let mut without_import = advertised;
    without_import["methods"]
        .as_array_mut()
        .unwrap()
        .retain(|method| {
            method.get("name").and_then(Value::as_str) != Some("java.importExternalClass")
        });
    let normalized = serde_json::to_value(available_managed_capabilities(
        normalize_server_capabilities(&without_import).unwrap(),
    ))
    .unwrap();
    assert_eq!(normalized["javaImportExternalClass"]["supported"], false);
    assert_eq!(normalized["languageKernel"], baseline["languageKernel"]);
    assert_eq!(
        normalized["generalRefactoring"],
        baseline["generalRefactoring"]
    );
    assert_eq!(
        normalized["javaContextRefactoring"],
        baseline["javaContextRefactoring"]
    );
}

#[test]
fn import_without_comment_preservation_is_preview_only() {
    let advertised = complete_capabilities();
    let normalized =
        available_managed_capabilities(normalize_server_capabilities(&advertised).unwrap());
    assert!(normalized.java_import_external_class.preview);
    assert!(!normalized.java_import_external_class.apply);
    for invalid in [json!(false), json!("true"), Value::Null] {
        let mut candidate = advertised.clone();
        candidate["methods"][3]["features"]["preservesLeadingSourceComments"] = invalid;
        assert!(
            !normalize_server_capabilities(&candidate)
                .unwrap()
                .java_import_external_class
                .apply
        );
    }
    let mut safe = advertised;
    safe["methods"][3]["features"]["preservesLeadingSourceComments"] = json!(true);
    assert!(
        normalize_server_capabilities(&safe)
            .unwrap()
            .java_import_external_class
            .apply
    );
}

#[test]
fn capability_mapping_is_exact_for_available_and_unavailable_installations() {
    assert_eq!(
        validate_capabilities(&complete_capabilities()).unwrap(),
        "0.5.0-SNAPSHOT"
    );
    let available =
        serde_json::to_value(available_capabilities(Some("0.5.0-SNAPSHOT".into()))).unwrap();
    assert_eq!(
        available.pointer("/javaImportExternalClass/supported"),
        Some(&Value::Bool(true))
    );
    for flag in ["targetDirectory", "preview", "apply", "rollback"] {
        assert_eq!(
            available.pointer(&format!("/javaImportExternalClass/{flag}")),
            Some(&Value::Bool(true))
        );
    }
    let unavailable = serde_json::to_value(unavailable_capabilities()).unwrap();
    for flag in [
        "supported",
        "targetDirectory",
        "preview",
        "apply",
        "rollback",
    ] {
        assert_eq!(
            unavailable.pointer(&format!("/javaImportExternalClass/{flag}")),
            Some(&Value::Bool(false))
        );
    }
    assert!(unavailable
        .pointer("/javaImportExternalClass/updateGuidance")
        .is_some());
}

#[test]
fn modern_method_capabilities_are_strictly_retained_while_legacy_methods_stay_absent() {
    let advertised = capabilities_with_diagnostics_v2();
    let normalized = serde_json::to_value(available_managed_capabilities(
        normalize_server_capabilities(&advertised).unwrap(),
    ))
    .unwrap();
    assert_eq!(normalized.get("methods"), advertised.get("methods"));
    assert_eq!(
        normalized
            .pointer("/languageKernel/schema/adapters/0/capabilities/0/diagnosticSnapshotModes"),
        Some(&json!(["immutable-editor-overlay", "saved-disk"]))
    );
    assert_eq!(
        normalized
            .pointer("/languageKernel/schema/adapters/0/capabilities/0/diagnosticRangeCapability"),
        Some(&json!("exact-utf16-or-explicit-partial"))
    );
    assert_eq!(
        normalized.pointer("/languageKernel/schema/vocabulary/diagnosticSnapshotMode"),
        Some(&json!(["saved-disk", "immutable-editor-overlay"]))
    );
    assert_eq!(
        normalized.pointer("/languageKernel/schema/vocabulary/diagnosticRangeCapability"),
        Some(&json!(["exact-utf16-or-explicit-partial"]))
    );

    let legacy = serde_json::to_value(available_managed_capabilities(
        normalize_server_capabilities(&complete_capabilities()).unwrap(),
    ))
    .unwrap();
    assert!(legacy.get("methods").is_none());
    assert!(serde_json::to_value(unavailable_capabilities())
        .unwrap()
        .get("methods")
        .is_none());
}

#[test]
fn complete_c_method_catalog_does_not_require_typescript_diagnostics() {
    let advertised = json!({
        "version": "0.8.0",
        "apiVersion": "0.2",
        "protocol": "json-rpc-2.0",
        "transport": "stdio",
        "methods": [
            {"name": "project.open", "stability": "beta-contract", "requiresProject": false, "writesWorkspace": false},
            {"name": "symbol.search", "stability": "beta-contract", "requiresProject": true, "writesWorkspace": false,
                "features": {"cSavedCompilerSnapshotV1": true, "cUtf16Columns": true, "cCapturedDeclarations": true}}
        ]
    });
    let metadata = normalize_server_capabilities(&advertised).unwrap();
    assert!(!diagnostics_v2_is_authorized(&metadata));
    let serialized = serde_json::to_value(available_managed_capabilities(metadata)).unwrap();
    assert_eq!(serialized.get("methods"), advertised.get("methods"));

    let mut incomplete = advertised.clone();
    incomplete["methods"][1].as_object_mut().unwrap().remove("writesWorkspace");
    assert!(normalize_server_capabilities(&incomplete).unwrap().methods.is_none());

    let mut malformed = advertised;
    malformed["methods"][1]["writesWorkspace"] = json!("false");
    assert_eq!(
        normalize_server_capabilities(&malformed).err().as_deref(),
        Some(PROTOCOL_FAILED)
    );
}

#[test]
fn diagnostics_authorization_rechecks_retained_saved_disk_and_read_only_metadata() {
    let mut metadata = normalize_server_capabilities(&capabilities_with_diagnostics_v2()).unwrap();
    assert!(diagnostics_v2_is_authorized(&metadata));

    {
        let diagnostics = metadata
            .methods
            .as_mut()
            .unwrap()
            .iter_mut()
            .find(|method| method.name == "diagnostics.v2")
            .unwrap();
        diagnostics
            .features
            .as_mut()
            .unwrap()
            .insert("savedDiskAuthority".into(), false);
    }
    assert!(!diagnostics_v2_is_authorized(&metadata));

    {
        let diagnostics = metadata
            .methods
            .as_mut()
            .unwrap()
            .iter_mut()
            .find(|method| method.name == "diagnostics.v2")
            .unwrap();
        diagnostics
            .features
            .as_mut()
            .unwrap()
            .insert("savedDiskAuthority".into(), true);
        diagnostics.writes_workspace = true;
    }
    assert!(!diagnostics_v2_is_authorized(&metadata));

    let mut metadata = normalize_server_capabilities(&capabilities_with_diagnostics_v2()).unwrap();
    metadata.language_kernel.schema.as_mut().unwrap().adapters[0].capabilities[0]
        .diagnostic_snapshot_modes = Some(vec!["saved-disk".into()]);
    assert!(!diagnostics_v2_is_authorized(&metadata));

    let mut metadata = normalize_server_capabilities(&capabilities_with_diagnostics_v2()).unwrap();
    metadata.language_kernel.schema = None;
    assert!(!diagnostics_v2_is_authorized(&metadata));

    let mut metadata = normalize_server_capabilities(&capabilities_with_diagnostics_v2()).unwrap();
    metadata.language_kernel.available = false;
    assert!(!diagnostics_v2_is_authorized(&metadata));
}

#[test]
fn malformed_or_unsafe_diagnostics_v2_method_metadata_fails_closed() {
    let mut cases = Vec::new();

    let mut duplicate = capabilities_with_diagnostics_v2();
    let duplicate_method = duplicate["methods"][4].clone();
    duplicate["methods"]
        .as_array_mut()
        .unwrap()
        .push(duplicate_method);
    cases.push(("duplicate method", duplicate));

    let mut extra_method_field = capabilities_with_diagnostics_v2();
    extra_method_field["methods"][4]["fallbackOutput"] = json!(false);
    cases.push(("extra method field", extra_method_field));

    for (name, pointer, replacement) in [
        (
            "wrong stability",
            "/methods/4/stability",
            json!("experimental"),
        ),
        (
            "project not required",
            "/methods/4/requiresProject",
            json!(false),
        ),
        ("workspace write", "/methods/4/writesWorkspace", json!(true)),
        (
            "false feature",
            "/methods/4/features/structuredReadiness",
            json!(false),
        ),
        (
            "malformed feature",
            "/methods/4/features/compilerAttestation",
            json!("true"),
        ),
    ] {
        let mut value = capabilities_with_diagnostics_v2();
        *value.pointer_mut(pointer).unwrap() = replacement;
        cases.push((name, value));
    }

    let mut missing_feature = capabilities_with_diagnostics_v2();
    missing_feature["methods"][4]["features"]
        .as_object_mut()
        .unwrap()
        .remove("savedDiskAuthority");
    cases.push(("missing saved-disk authority", missing_feature));

    let mut extra_feature = capabilities_with_diagnostics_v2();
    extra_feature["methods"][4]["features"]["fallbackOutput"] = json!(true);
    cases.push(("extra feature", extra_feature));

    for (name, candidate) in cases {
        assert!(
            normalize_server_capabilities(&candidate).is_err(),
            "unsafe diagnostics.v2 metadata was accepted: {name}"
        );
    }
}

#[test]
fn malformed_or_contradictory_diagnostics_language_metadata_fails_closed() {
    let mut cases = Vec::new();
    let operation = "/languageKernel/adapters/0/capabilities/0";

    for (name, pointer, replacement) in [
        (
            "snapshot mode order",
            format!("{operation}/diagnosticSnapshotModes"),
            json!(["saved-disk", "immutable-editor-overlay"]),
        ),
        (
            "duplicate snapshot mode",
            format!("{operation}/diagnosticSnapshotModes"),
            json!(["immutable-editor-overlay", "immutable-editor-overlay"]),
        ),
        (
            "unsupported snapshot mode",
            format!("{operation}/diagnosticSnapshotModes"),
            json!(["immutable-editor-overlay", "live-workspace"]),
        ),
        (
            "wrong range capability",
            format!("{operation}/diagnosticRangeCapability"),
            json!("approximate-codepoints"),
        ),
        (
            "snapshot vocabulary order",
            "/languageKernel/vocabulary/diagnosticSnapshotMode".into(),
            json!(["immutable-editor-overlay", "saved-disk"]),
        ),
        (
            "duplicate range vocabulary",
            "/languageKernel/vocabulary/diagnosticRangeCapability".into(),
            json!([
                "exact-utf16-or-explicit-partial",
                "exact-utf16-or-explicit-partial"
            ]),
        ),
    ] {
        let mut value = capabilities_with_diagnostics_v2();
        *value.pointer_mut(&pointer).unwrap() = replacement;
        cases.push((name, value));
    }

    for (name, pointer) in [
        (
            "missing snapshot modes",
            format!("{operation}/diagnosticSnapshotModes"),
        ),
        (
            "missing range capability",
            format!("{operation}/diagnosticRangeCapability"),
        ),
        (
            "missing snapshot vocabulary",
            "/languageKernel/vocabulary/diagnosticSnapshotMode".into(),
        ),
        (
            "missing range vocabulary",
            "/languageKernel/vocabulary/diagnosticRangeCapability".into(),
        ),
    ] {
        let mut value = capabilities_with_diagnostics_v2();
        let (parent, field) = pointer.rsplit_once('/').unwrap();
        value
            .pointer_mut(parent)
            .unwrap()
            .as_object_mut()
            .unwrap()
            .remove(field);
        cases.push((name, value));
    }

    let mut extra = capabilities_with_diagnostics_v2();
    extra.pointer_mut(operation).unwrap()["diagnosticFallbackMode"] = json!("saved-disk");
    cases.push(("extra diagnostic operation field", extra));

    let mut extra = capabilities_with_diagnostics_v2();
    extra["languageKernel"]["vocabulary"]["diagnosticFallbackMode"] = json!(["saved-disk"]);
    cases.push(("extra diagnostic vocabulary field", extra));

    let mut missing_kernel = capabilities_with_diagnostics_v2();
    missing_kernel
        .as_object_mut()
        .unwrap()
        .remove("languageKernel");
    cases.push(("missing diagnostics language kernel", missing_kernel));

    for (name, value) in cases {
        assert!(
            matches!(normalize_server_capabilities(&value), Err(ref error) if error == PROTOCOL_FAILED),
            "malformed diagnostics language metadata was accepted: {name}"
        );
    }
}

#[test]
fn provider_version_is_diagnostic_and_cannot_authorize_capabilities() {
    let decisions: Vec<Value> = ["0.5.0-SNAPSHOT", "0.6.0-SNAPSHOT"]
        .into_iter()
        .map(|provider_version| {
            let mut advertised = actual_capabilities();
            advertised["version"] = json!(provider_version);
            let normalized = serde_json::to_value(available_managed_capabilities(
                normalize_server_capabilities(&advertised).unwrap(),
            ))
            .unwrap();
            assert_eq!(normalized["providerVersion"], provider_version);

            let mut incompatible = advertised;
            incompatible["methods"][3]["features"]["rollback"] = json!(false);
            let incomplete = normalize_server_capabilities(&incompatible).unwrap();
            assert!(incomplete.java_import_external_class.preview);
            assert!(
                !incomplete.java_import_external_class.apply,
                "provider version {provider_version} must not authorize an incomplete contract"
            );

            json!({
                "api": normalized["api"],
                "apiVersion": normalized["apiVersion"],
                "provider": normalized["provider"],
                "javaImportExternalClass": normalized["javaImportExternalClass"],
                "languageKernel": normalized["languageKernel"],
                "safety": normalized["safety"]
            })
        })
        .collect();

    assert_eq!(
        decisions[0], decisions[1],
        "provider version must not change API, capability, or safety decisions"
    );
}

#[test]
fn actual_schema_v1_language_metadata_and_exact_safety_flags_are_normalized() {
    let metadata = normalize_server_capabilities(&actual_capabilities()).unwrap();
    let normalized = serde_json::to_value(available_managed_capabilities(metadata)).unwrap();

    assert_eq!(
        normalized.pointer("/languageKernel/available"),
        Some(&json!(true))
    );
    assert_eq!(
        normalized.pointer("/languageKernel/schema"),
        Some(&actual_language_kernel())
    );
    let safety_keys: HashSet<&str> = normalized["safety"]
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect();
    assert_eq!(
        safety_keys,
        [
            "previewBeforeApply",
            "snapshotValidation",
            "transactionRollback",
            "workspaceScopedWrites"
        ]
        .into_iter()
        .collect()
    );
    for flag in [
        "previewBeforeApply",
        "snapshotValidation",
        "transactionRollback",
        "workspaceScopedWrites",
    ] {
        assert_eq!(
            normalized.pointer(&format!("/safety/{flag}")),
            Some(&json!(true))
        );
    }
}

#[test]
fn provider_neutral_schema_is_the_only_adapter_source_and_retains_advertised_false_safety() {
    let mut capabilities = complete_capabilities();
    capabilities["languageKernel"] = materialize_operation_defaults(json!({
        "schemaVersion": 1,
        "adapters": [{
            "languageId": "kotlin",
            "extensions": ["kts", "kt"],
            "backend": "custom-language-kernel-v7",
            "runtime": {
                "executionMode": "external-process",
                "supportsTimeout": true,
                "supportsCancellation": true,
                "usesWorkspaceOverlay": true,
                "recordsProcessProvenance": true,
                "limits": {
                    "requestTimeoutMillis": 7_500,
                    "maxInputBytes": 4_096,
                    "maxOutputBytes": 8_192,
                    "maxProcesses": 2
                }
            },
            "capabilities": [
                {"operation": "renameModule", "stability": "experimental", "evidence": "language-server", "mutationAuthority": "proposal-only"},
                {"operation": "inspectModule", "stability": "refused", "evidence": "none", "mutationAuthority": "none"}
            ],
            "toolchainReadiness": "ready",
            "workspaceReadiness": "ready",
            "sessionReadiness": "ready"
        }],
        "vocabulary": {
            "stability": ["stable", "experimental", "structural", "refused", "not-applicable"],
            "evidence": ["compiler", "language-server", "native-ast", "structural-parse", "lexical", "none"],
            "mutationAuthority": ["managed-stable", "proposal-only", "none"],
            "executionMode": ["in-process", "external-process"]
        }
    }));
    capabilities["languageKernel"]["adapters"][0]["capabilities"][0]["backend"] =
        json!("kotlin-analysis-server-v2");
    capabilities["languageKernel"]["adapters"][0]["capabilities"][0]["runtime"] = json!({
        "executionMode": "in-process", "supportsTimeout": false,
        "supportsCancellation": false, "usesWorkspaceOverlay": false,
        "recordsProcessProvenance": false,
        "limits": {"requestTimeoutMillis": null, "maxInputBytes": 2_048,
            "maxOutputBytes": null, "maxProcesses": null}
    });
    capabilities["languageKernel"]["adapters"][0]["capabilities"][0]["extensions"] = json!(["kt"]);
    capabilities["safety"] = json!({
        "previewBeforeApply": false,
        "snapshotValidation": true,
        "transactionRollback": false,
        "workspaceScopedWrites": true
    });
    capabilities["previewSource"] = json!("private-preview-source-sentinel");
    capabilities["diagnostics"] = json!(["private-diagnostic-sentinel"]);
    capabilities["responsePayload"] = json!({"id": "private-response-id-sentinel"});
    capabilities["nativeErrorDetail"] = json!("private-native-detail-sentinel");

    let metadata = normalize_server_capabilities(&capabilities).unwrap();
    let normalized = serde_json::to_value(available_managed_capabilities(metadata)).unwrap();
    assert_eq!(
        normalized.pointer("/languageKernel/schema/adapters"),
        Some(&json!([{
            "languageId": "kotlin",
            "extensions": ["kt", "kts"],
            "backend": "custom-language-kernel-v7",
            "runtime": {
                "executionMode": "external-process",
                "supportsTimeout": true,
                "supportsCancellation": true,
                "usesWorkspaceOverlay": true,
                "recordsProcessProvenance": true,
                "limits": {
                    "requestTimeoutMillis": 7_500,
                    "maxInputBytes": 4_096,
                    "maxOutputBytes": 8_192,
                    "maxProcesses": 2
                }
            },
            "capabilities": [
                {"operation": "inspectModule", "stability": "refused", "evidence": "none", "mutationAuthority": "none",
                    "backend": "custom-language-kernel-v7",
                    "runtime": {
                        "executionMode": "external-process", "supportsTimeout": true,
                        "supportsCancellation": true, "usesWorkspaceOverlay": true,
                        "recordsProcessProvenance": true,
                        "limits": {"requestTimeoutMillis": 7_500, "maxInputBytes": 4_096,
                            "maxOutputBytes": 8_192, "maxProcesses": 2}
                    },
                    "extensions": ["kt", "kts"]},
                {"operation": "renameModule", "stability": "experimental", "evidence": "language-server", "mutationAuthority": "proposal-only",
                    "backend": "kotlin-analysis-server-v2",
                    "runtime": {
                        "executionMode": "in-process", "supportsTimeout": false,
                        "supportsCancellation": false, "usesWorkspaceOverlay": false,
                        "recordsProcessProvenance": false,
                        "limits": {"requestTimeoutMillis": null, "maxInputBytes": 2_048,
                            "maxOutputBytes": null, "maxProcesses": null}
                    },
                    "extensions": ["kt"]}
            ]
        }]))
    );
    assert_eq!(
        normalized.get("safety"),
        Some(&json!({
            "previewBeforeApply": false,
            "snapshotValidation": true,
            "transactionRollback": false,
            "workspaceScopedWrites": true
        }))
    );
    let serialized = normalized.to_string();
    for forbidden in [
        "toolchainReadiness",
        "workspaceReadiness",
        "sessionReadiness",
        "private-preview-source-sentinel",
        "private-diagnostic-sentinel",
        "private-response-id-sentinel",
        "private-native-detail-sentinel",
    ] {
        assert!(!serialized.contains(forbidden));
    }

    capabilities["languageKernel"]["schemaVersion"] = json!(2);
    assert!(matches!(
        normalize_server_capabilities(&capabilities),
        Err(ref error) if error == PROTOCOL_FAILED
    ));
}

#[test]
fn legacy_capabilities_report_language_metadata_unavailable_without_inventing_safety() {
    let metadata = normalize_server_capabilities(&complete_capabilities()).unwrap();
    let normalized = serde_json::to_value(available_managed_capabilities(metadata)).unwrap();
    assert_eq!(
        normalized.pointer("/languageKernel/available"),
        Some(&json!(false))
    );
    assert_eq!(
        normalized.pointer("/languageKernel/schema"),
        Some(&Value::Null)
    );
    assert_eq!(
        normalized.pointer("/languageKernel/reason"),
        Some(&json!(LANGUAGE_KERNEL_UNAVAILABLE))
    );
    assert!(normalized.get("safety").is_none());
}

#[test]
fn malformed_language_metadata_fails_closed_for_bounds_identity_vocabulary_and_semantics() {
    let mut cases: Vec<(&str, Value)> = Vec::new();

    let mut value = actual_capabilities();
    value["languageKernel"]["schemaVersion"] = json!(2);
    cases.push(("schema version", value));

    let mut value = actual_capabilities();
    value["languageKernel"]["vocabulary"]["stability"] = json!([
        "experimental",
        "stable",
        "structural",
        "refused",
        "not-applicable"
    ]);
    cases.push(("vocabulary order", value));

    for (name, pointer, replacement) in [
        (
            "language id",
            "/languageKernel/adapters/0/languageId",
            json!("Java"),
        ),
        (
            "extension",
            "/languageKernel/adapters/0/extensions/0",
            json!(".java"),
        ),
        (
            "stability",
            "/languageKernel/adapters/0/capabilities/0/stability",
            json!("beta"),
        ),
        (
            "evidence",
            "/languageKernel/adapters/0/capabilities/0/evidence",
            json!("guess"),
        ),
        (
            "mutation authority",
            "/languageKernel/adapters/0/capabilities/0/mutationAuthority",
            json!("direct"),
        ),
        (
            "execution mode",
            "/languageKernel/adapters/0/runtime/executionMode",
            json!("worker"),
        ),
        (
            "timeout bound",
            "/languageKernel/adapters/1/runtime/limits/requestTimeoutMillis",
            json!(300_001),
        ),
        (
            "input bound",
            "/languageKernel/adapters/1/runtime/limits/maxInputBytes",
            json!(MAX_RUNTIME_BYTES + 1),
        ),
        (
            "process bound",
            "/languageKernel/adapters/1/runtime/limits/maxProcesses",
            json!(65),
        ),
    ] {
        let mut value = actual_capabilities();
        *value.pointer_mut(pointer).unwrap() = replacement;
        cases.push((name, value));
    }

    let mut value = actual_capabilities();
    value["languageKernel"]["adapters"][1]["languageId"] = json!("java");
    cases.push(("duplicate language", value));

    let mut value = actual_capabilities();
    value["languageKernel"]["adapters"][1]["extensions"] = json!(["java"]);
    cases.push(("ambiguous extension", value));

    let mut value = actual_capabilities();
    value["languageKernel"]["adapters"][0]["extensions"] = json!(["java", "java"]);
    cases.push(("duplicate extension", value));

    let mut value = actual_capabilities();
    let duplicate = value["languageKernel"]["adapters"][1]["capabilities"][0].clone();
    value["languageKernel"]["adapters"][1]["capabilities"]
        .as_array_mut()
        .unwrap()
        .push(duplicate);
    cases.push(("duplicate operation", value));

    let mut value = actual_capabilities();
    value["languageKernel"]["adapters"][0]["capabilities"][0]["mutationAuthority"] =
        json!("managed-stable");
    cases.push(("managed-stable experimental", value));

    let mut value = actual_capabilities();
    value["languageKernel"]["adapters"][0]["capabilities"][5]["evidence"] = json!("lexical");
    cases.push(("managed-stable lexical", value));

    let mut value = actual_capabilities();
    value["languageKernel"]["adapters"][0]["runtime"]["recordsProcessProvenance"] = json!(true);
    cases.push(("in-process provenance", value));

    let mut value = actual_capabilities();
    value["languageKernel"]["adapters"][0]["runtime"]["usesWorkspaceOverlay"] = json!(true);
    cases.push(("in-process overlay", value));

    let mut value = actual_capabilities();
    value["languageKernel"]["adapters"][1]["runtime"]["limits"]["requestTimeoutMillis"] =
        Value::Null;
    cases.push(("timeout coherence", value));

    let mut value = actual_capabilities();
    value["languageKernel"]["adapters"] = Value::Array(
        (0..=MAX_LANGUAGE_ADAPTERS)
            .map(|index| {
                json!({
                    "languageId": format!("extra-{index}"),
                    "extensions": [format!("x{index}")],
                    "backend": "fixture",
                    "runtime": actual_language_kernel()["adapters"][0]["runtime"].clone(),
                    "capabilities": []
                })
            })
            .collect(),
    );
    cases.push(("adapter bound", value));

    let mut value = actual_capabilities();
    value["languageKernel"]["adapters"][0]["extensions"] = Value::Array(
        (0..=MAX_LANGUAGE_EXTENSIONS)
            .map(|index| json!(format!("x{index}")))
            .collect(),
    );
    cases.push(("extension bound", value));

    let mut value = actual_capabilities();
    value["languageKernel"]["adapters"][0]["capabilities"] = Value::Array(
        (0..=MAX_LANGUAGE_CAPABILITIES)
            .map(|index| {
                json!({
                    "operation": format!("operation-{index}"),
                    "stability": "stable", "evidence": "compiler", "mutationAuthority": "none",
                    "backend": "eclipse-jdt-3.44",
                    "runtime": actual_language_kernel()["adapters"][0]["runtime"].clone(),
                    "extensions": ["java"]
                })
            })
            .collect(),
    );
    cases.push(("capability bound", value));

    let mut value = actual_capabilities();
    value["languageKernel"]["adapters"][0]["backend"] = json!("é".repeat(129));
    cases.push(("UTF-8 string bound", value));

    for field in ["backend", "runtime", "extensions"] {
        let mut value = actual_capabilities();
        value["languageKernel"]["adapters"][0]["capabilities"][0]
            .as_object_mut()
            .unwrap()
            .remove(field);
        cases.push((
            match field {
                "backend" => "missing operation backend",
                "runtime" => "missing operation runtime",
                _ => "missing operation extensions",
            },
            value,
        ));
    }

    for (name, field, replacement) in [
        ("wrong operation backend type", "backend", json!(7)),
        (
            "wrong operation runtime type",
            "runtime",
            json!("in-process"),
        ),
        (
            "wrong operation extensions type",
            "extensions",
            json!("java"),
        ),
    ] {
        let mut value = actual_capabilities();
        value["languageKernel"]["adapters"][0]["capabilities"][0][field] = replacement;
        cases.push((name, value));
    }

    for (name, extensions) in [
        ("empty operation extensions", json!([])),
        ("duplicate operation extensions", json!(["java", "java"])),
        ("non-canonical operation extension", json!([".java"])),
    ] {
        let mut value = actual_capabilities();
        value["languageKernel"]["adapters"][0]["capabilities"][0]["extensions"] = extensions;
        cases.push((name, value));
    }

    let mut value = actual_capabilities();
    value["languageKernel"]["adapters"][0]["capabilities"][0]["extensions"] = Value::Array(
        (0..=MAX_LANGUAGE_EXTENSIONS)
            .map(|index| json!(format!("x{index}")))
            .collect(),
    );
    cases.push(("operation extension bound", value));

    let mut value = actual_capabilities();
    value["languageKernel"]["adapters"][0]["capabilities"][0]["backend"] = json!("é".repeat(129));
    cases.push(("operation backend UTF-8 bound", value));

    let mut value = actual_capabilities();
    value["languageKernel"]["adapters"][0]["capabilities"][0]["runtime"]
        ["recordsProcessProvenance"] = json!(true);
    cases.push(("operation runtime coherence", value));

    let mut value = actual_capabilities();
    value["safety"]["snapshotValidation"] = json!("yes");
    cases.push(("safety boolean", value));

    for (name, value) in cases {
        assert!(
            matches!(normalize_server_capabilities(&value), Err(ref error) if error == PROTOCOL_FAILED),
            "malformed case was accepted: {name}"
        );
    }
}

#[test]
fn incomplete_import_is_isolated_from_other_capabilities() {
    for pointer in [
        "/methods/3/features/targetDirectory",
        "/methods/3/features/preview",
        "/methods/3/features/discard",
    ] {
        let mut capabilities = complete_capabilities();
        *capabilities.pointer_mut(pointer).unwrap() = Value::Bool(false);
        assert!(
            !normalize_server_capabilities(&capabilities)
                .unwrap()
                .java_import_external_class
                .supported
        );
    }
    for pointer in ["/methods/3/features/apply", "/methods/3/features/rollback"] {
        let mut capabilities = complete_capabilities();
        capabilities["methods"][3]["features"]["preservesLeadingSourceComments"] = json!(true);
        *capabilities.pointer_mut(pointer).unwrap() = Value::Bool(false);
        let import = normalize_server_capabilities(&capabilities)
            .unwrap()
            .java_import_external_class;
        assert!(import.preview);
        assert!(!import.apply);
    }
    for (name, preview) in [
        ("refactor.apply", true),
        ("patch.rollback", true),
        ("refactor.discard", false),
    ] {
        let mut missing = complete_capabilities();
        missing["methods"][3]["features"]["preservesLeadingSourceComments"] = json!(true);
        missing["methods"]
            .as_array_mut()
            .unwrap()
            .retain(|method| method["name"] != name);
        let import = normalize_server_capabilities(&missing)
            .unwrap()
            .java_import_external_class;
        assert_eq!(import.preview, preview, "{name}");
        assert!(!import.apply, "{name}");
    }
}

#[test]
fn daemon_params_are_exact_and_source_is_preview_only() {
    let preview = preview_params("secret source", "src/main/java/example");
    assert_eq!(
        preview,
        json!({
            "code": "secret source", "targetDirectory": "src/main/java/example",
            "sourceKind": "clipboard", "sourceUrl": null, "licensePolicy": "warn"
        })
    );
    for forbidden in [
        "targetPackage",
        "workspaceId",
        "workspaceGeneration",
        "selectionGeneration",
        "requestId",
        "approval",
        "ui",
    ] {
        assert!(preview.get(forbidden).is_none());
    }
    assert_eq!(plan_params("plan-1"), json!({"planId": "plan-1"}));
    assert_eq!(transaction_params("tx-1"), json!({"transactionId": "tx-1"}));
    assert!(transaction_params("tx-1").get("force").is_none());
}

#[test]
fn import_preview_accepts_unlocated_diagnostics() {
    let root = temp_workspace("import-null-diagnostic");
    let request = preview_request();
    let mut raw = rich_plan("preview");
    raw["diagnosticsAfterPreview"] = json!([{
        "severity": "error", "message": "Build model unavailable.", "path": null,
        "line": null, "column": null, "code": "buildModel.unavailable"
    }]);
    let normalized = normalize_plan(raw.clone(), &root, &request).unwrap();
    assert!(normalized["diagnosticsAfterPreview"][0]
        .get("line")
        .is_none());
    assert!(normalized["diagnosticsAfterPreview"][0]
        .get("column")
        .is_none());
    for invalid in [json!(0), json!(-1), json!("1")] {
        raw["diagnosticsAfterPreview"][0]["line"] = invalid;
        assert!(normalize_plan(raw.clone(), &root, &request).is_err());
    }
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn import_preview_rejects_nonclipboard_provenance_url() {
    let root = temp_workspace("import-unexpected-url");
    let mut raw = rich_plan("preview");
    raw["provenance"]["sourceUrl"] = json!("https://example.invalid/unexpected.java");
    assert!(normalize_plan(raw, &root, &preview_request()).is_err());
    let mut legacy = rich_plan("preview");
    legacy["provenance"]["sourceUrl"] = json!("null");
    assert!(
        normalize_plan(legacy, &root, &preview_request()).unwrap()["provenance"]["sourceUrl"]
            .is_null()
    );
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn rich_preview_statuses_and_nested_protocol_fields_are_normalized() {
    let root = temp_workspace("normalize");
    fs::write(root.join("pom.xml"), "<project/>").unwrap();
    let request = preview_request();
    for (wire, normalized_status) in [
        ("preview", "ready"),
        ("refused", "refused"),
        ("stale", "stale"),
        ("error", "error"),
    ] {
        let normalized = normalize_plan(rich_plan(wire), &root, &request).unwrap();
        assert_eq!(normalized["status"], normalized_status);
        assert_eq!(normalized.pointer("/packageChanges/0/path"), None);
        assert_eq!(
            normalized
                .pointer("/packageChanges/1/path")
                .and_then(Value::as_str),
            Some("src/main/java/example/Widget.java")
        );
        assert_eq!(
            normalized
                .pointer("/structuredDiff/0/hunks/0/lines/0")
                .and_then(Value::as_str),
            Some("+package example;")
        );
        assert_eq!(
            normalized
                .pointer("/diagnosticsAfterPreview/0/code")
                .and_then(Value::as_str),
            Some("RK001")
        );
        assert_eq!(
            normalized
                .pointer("/provenance/detectedLicense")
                .and_then(Value::as_str),
            Some("Apache-2.0")
        );
        assert_eq!(
            normalized
                .pointer("/conflicts/0/path")
                .and_then(Value::as_str),
            Some("pom.xml")
        );
        assert_eq!(normalized["workspaceGeneration"], 7);
        assert!(normalized.get("code").is_none());
    }
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn malformed_oversized_ids_paths_and_provenance_are_rejected_without_source_echo() {
    let root = temp_workspace("invalid");
    fs::write(root.join("pom.xml"), "<project/>").unwrap();
    let request = preview_request();
    let secret = "private clipboard source must not escape";
    let mut cases = Vec::new();
    let mut malformed = rich_plan("preview");
    malformed["confidence"] = json!(2);
    cases.push(malformed);
    let mut oversized = rich_plan("preview");
    oversized["renderedDiff"] = Value::String("x".repeat(MAX_TEXT_BYTES + 1));
    cases.push(oversized);
    let mut wrong_id = rich_plan("preview");
    wrong_id["planId"] = Value::String("/bad/id".into());
    cases.push(wrong_id);
    let mut traversal = rich_plan("preview");
    traversal["affectedFiles"][0]["path"] = Value::String("../Secret.java".into());
    cases.push(traversal);
    let mut provenance = rich_plan("preview");
    provenance["provenance"]["sourceKind"] = Value::String("url".into());
    cases.push(provenance);
    for mut raw in cases {
        raw["backendSource"] = Value::String(secret.into());
        let error = normalize_plan(raw, &root, &request).unwrap_err();
        assert!(matches!(
            error.as_str(),
            PROTOCOL_FAILED | "Invalid RefactorKit protocol identifier."
        ));
        assert!(!error.contains(secret));
    }
    assert!(validate_id(&"x".repeat(MAX_ID_BYTES + 1)).is_err());
    assert!(safe_path("/tmp/secret", &root).is_err());
    assert!(safe_path("src/../secret", &root).is_err());
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn request_deserialization_and_all_correlation_guards_are_exact() {
    let preview_json = json!({
        "code": "class X {}", "targetDirectory": "src", "sourceKind": "clipboard",
        "sourceUrl": null, "licensePolicy": "warn", "workspaceId": "w",
        "workspaceGeneration": 2, "selectionGeneration": 3, "requestId": "r"
    });
    assert!(serde_json::from_value::<PreviewRequest>(preview_json.clone()).is_ok());
    let mut extra = preview_json;
    extra["targetPackage"] = json!("forbidden");
    assert!(serde_json::from_value::<PreviewRequest>(extra).is_err());
    assert!(require_generation(0).is_err());
    assert!(require_generation(1).is_ok());
    let root = canonical_workspace().unwrap();
    assert!(validate_workspace("wrong-workspace", 1).is_err());
    assert!(validate_workspace(&workspace_id_for_path(&root), 0).is_err());

    let guard = Guard {
        kind: PlanKind::ExternalJavaImport,
        workspace_id: "w".into(),
        workspace_generation: 2,
        selection_generation: 3,
        request_id: "r".into(),
    };
    assert!(guard_matches(&guard, "w", 2, 3, "r"));
    assert!(!guard_matches(&guard, "other", 2, 3, "r"));
    assert!(!guard_matches(&guard, "w", 4, 3, "r"));
    assert!(!guard_matches(&guard, "w", 2, 4, "r"));
    assert!(!guard_matches(&guard, "w", 2, 3, "other"));
    let approval = ApprovalEvidence {
        approval_id: "a".into(),
        approved_plan_id: "plan-1".into(),
        approved_at: "time".into(),
    };
    assert!(approval_matches(&approval, "plan-1"));
    assert!(!approval_matches(&approval, "plan-2"));
}

#[test]
fn mutation_request_contracts_remain_camel_case_and_closed() {
    let apply = json!({
        "planId": "plan-1",
        "workspaceId": "workspace-1",
        "workspaceGeneration": 7,
        "selectionGeneration": 9,
        "requestId": "request-1",
        "approval": {
            "approvalId": "approval-1",
            "approvedPlanId": "plan-1",
            "approvedAt": "2026-07-13T00:00:00Z"
        }
    });
    assert!(serde_json::from_value::<ApplyRequest>(apply.clone()).is_ok());
    let mut extra_apply = apply;
    extra_apply["approval"]["unexpected"] = json!(true);
    assert!(serde_json::from_value::<ApplyRequest>(extra_apply).is_err());

    let discard = json!({
        "planId": "plan-1",
        "workspaceId": "workspace-1",
        "workspaceGeneration": 7,
        "selectionGeneration": 9,
        "requestId": "request-1"
    });
    assert!(serde_json::from_value::<DiscardRequest>(discard.clone()).is_ok());
    let mut extra_discard = discard;
    extra_discard["force"] = json!(true);
    assert!(serde_json::from_value::<DiscardRequest>(extra_discard).is_err());

    let rollback = json!({
        "transactionId": "transaction-1",
        "workspaceId": "workspace-1",
        "workspaceGeneration": 7,
        "requestId": "request-1"
    });
    assert!(serde_json::from_value::<RollbackRequest>(rollback.clone()).is_ok());
    let mut extra_rollback = rollback;
    extra_rollback["force"] = json!(true);
    assert!(serde_json::from_value::<RollbackRequest>(extra_rollback).is_err());
}

#[test]
fn discard_retires_local_plan_before_any_daemon_failure() {
    let mut manager = Manager::default();
    manager.plans.insert(
        "plan-1".into(),
        Guard {
            kind: PlanKind::ExternalJavaImport,
            workspace_id: "w".into(),
            workspace_generation: 1,
            selection_generation: 1,
            request_id: "r".into(),
        },
    );
    consume_plan(&mut manager, "plan-1");
    assert!(!manager.plans.contains_key("plan-1"));
    assert!(manager.consumed_plans.contains("plan-1"));
    // This is the state retained even if ensure_session/refactor.discard subsequently fails.
    assert_eq!(plan_params("plan-1"), json!({"planId": "plan-1"}));
}

#[test]
fn import_rollback_conflict_requires_the_exact_typed_provider_refusal() {
    let make = |kind, rpc_code, rpc_refusal_code: Option<&str>| SessionCallError {
        kind,
        rpc_code,
        rpc_refusal_code: rpc_refusal_code.map(str::to_string),
        rpc_message: None,
    };
    assert!(is_rollback_conflict(&make(
        SessionCallErrorKind::Rejected, Some(-32005), Some("rollback.conflict")
    )));
    assert!(!is_rollback_conflict(&make(
        SessionCallErrorKind::Rejected, Some(-32005), None
    )));
    assert!(!is_rollback_conflict(&make(
        SessionCallErrorKind::Rejected, Some(-32005), Some("rollback.other")
    )));
    assert!(!is_rollback_conflict(&make(
        SessionCallErrorKind::Rejected, Some(-32002), Some("rollback.conflict")
    )));
    assert!(!is_rollback_conflict(&make(
        SessionCallErrorKind::Protocol, Some(-32005), Some("rollback.conflict")
    )));
}

#[test]
fn managed_workspace_authority_uses_the_registered_persistent_identity() {
    let _lock = daemon_env_lock();
    let root = temp_workspace("persistent-identity");
    let home = root.join("test-ide-home");
    let registry = home.join("workspaces.json");
    fs::create_dir_all(root.join(".ide")).unwrap();
    fs::write(root.join(".ide/workspace.json"), json!({
        "id": "persisted-workspace-id", "path": root, "name": "Workspace",
        "createdAt": "2026-01-01T00:00:00Z", "updatedAt": "2026-01-01T00:00:00Z"
    }).to_string()).unwrap();
    let registered = crate::commands::workspace_registry::ensure_workspace_at(&root, &registry).unwrap();
    assert_eq!(registered.id, "persisted-workspace-id");
    let old_home = env::var_os("IDE_HOME");
    let old_root = env::var_os(crate::workspace::WORKSPACE_ROOT_ENV);
    env::set_var("IDE_HOME", &home);
    env::set_var(crate::workspace::WORKSPACE_ROOT_ENV, &root);
    let accepted = validate_workspace("persisted-workspace-id", 1);
    let unrelated = validate_workspace(&workspace_id_for_path(&root), 1);
    let zero_generation = validate_workspace("persisted-workspace-id", 0);
    fs::write(&registry, json!({
        "version": 1, "currentWorkspaceId": "other-workspace", "workspaces": []
    }).to_string()).unwrap();
    let stale = validate_workspace("persisted-workspace-id", 1);
    fs::remove_file(&registry).unwrap();
    let missing = validate_workspace("persisted-workspace-id", 1);
    match old_home { Some(value) => env::set_var("IDE_HOME", value), None => env::remove_var("IDE_HOME") }
    match old_root { Some(value) => env::set_var(crate::workspace::WORKSPACE_ROOT_ENV, value), None => env::remove_var(crate::workspace::WORKSPACE_ROOT_ENV) }
    fs::remove_dir_all(&root).unwrap();
    assert!(accepted.is_ok(), "a registered persistent workspace ID must be accepted");
    assert!(unrelated.is_err(), "a path-derived ID must not replace the registered identity");
    assert!(zero_generation.is_err());
    assert!(stale.is_err(), "a changed registry must retire the old identity");
    assert!(missing.is_err(), "an absent registry must not authorize a workspace");
}

#[test]
fn reset_models_workspace_switch_and_app_exit_cleanup() {
    let state = RefactorKitDaemonState::default();
    {
        let mut manager = state.0.lock().unwrap();
        manager.plans.insert(
            "plan".into(),
            Guard {
                kind: PlanKind::ExternalJavaImport,
                workspace_id: "w".into(),
                workspace_generation: 1,
                selection_generation: 1,
                request_id: "r".into(),
            },
        );
        manager.transactions.insert(
            "tx".into(),
            TransactionGuard {
                workspace_id: "w".into(),
                workspace_generation: 1,
                operation: None,
                rollback_files: vec![],
            },
        );
        manager.consumed_plans.insert("old".into());
        manager.engine_plans.insert(
            "cli-plan".into(),
            EnginePlanGuard {
                operation: RefactoringOperation::FormatFile,
                target: RefactoringTarget {
                    kind: "file".into(),
                    path: "Sample.java".into(),
                    identity: "Sample.java".into(),
                    selection: None,
                },
                change_intent: None,
                apply_eligible: true,
                preview_artifact: RefactorKitPreviewArtifact {
                    affected_files: vec![json!({"change":"edit","path":"Sample.java"})],
                    patch: "reviewed patch".into(),
                    review_evidence: vec![json!("formatter")],
                },
                workspace_id: "w".into(),
                workspace_generation: 1,
                selection_generation: 1,
                request_id: "cli-request".into(),
            },
        );
        manager.engine_transactions.insert(
            "cli-tx".into(),
            TransactionGuard {
                workspace_id: "w".into(),
                workspace_generation: 1,
                operation: Some("format-file".into()),
                rollback_files: vec![json!({"change":"edit","path":"Sample.java"})],
            },
        );
        reset_daemon(&mut manager);
        assert!(manager.plans.is_empty() && manager.transactions.is_empty());
        assert!(manager.consumed_plans.is_empty());
        assert!(manager.engine_plans.contains_key("cli-plan"));
        assert!(manager.engine_transactions.contains_key("cli-tx"));
    }
    state.shutdown_all();
    let manager = state.0.lock().unwrap();
    assert!(
        manager.session.is_none()
            && manager.plans.is_empty()
            && manager.transactions.is_empty()
            && manager.consumed_plans.is_empty()
            && manager.engine_plans.is_empty()
            && manager.engine_transactions.is_empty()
    );
}

#[cfg(unix)]
fn daemon_env_lock() -> crate::test_environment::EnvironmentGuard<'static> {
    super::daemon_env_test_lock()
}

#[cfg(unix)]
fn fake_session(root: &Path, body: &str) -> (Session, PathBuf) {
    use std::os::unix::fs::PermissionsExt;
    let script = root.join(format!(
        "fake-daemon-{}.sh",
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    fs::write(&script, format!("#!/bin/sh\n{body}\n")).unwrap();
    let mut permissions = fs::metadata(&script).unwrap().permissions();
    permissions.set_mode(0o700);
    fs::set_permissions(&script, permissions).unwrap();
    env::set_var("IDE_REFACTORKIT_DAEMON", &script);
    let session = spawn_session("fake", 1, root).unwrap();
    env::remove_var("IDE_REFACTORKIT_DAEMON");
    (session, script)
}

#[test]
#[cfg(unix)]
fn paired_reads_send_both_requests_and_correlate_reversed_replies() {
    let _lock = daemon_env_lock();
    let root = temp_workspace("paired-reads");
    let (mut session, _) = fake_session(&root, r#"
        read -r first
        read -r second
        printf '%s\n' '{"jsonrpc":"2.0","id":2,"result":"definition"}' '{"jsonrpc":"2.0","id":1,"result":"references"}'
        read -r control
        printf '%s\n' '{"jsonrpc":"2.0","id":3,"result":"ready"}'
        read -r until_close
    "#);
    let reply = session_call_pair_until_shutdown(
        &mut session, "intelligence.query", [json!({"kind":"references"}), json!({"kind":"definition"})],
        Duration::from_secs(3), &AtomicBool::new(false),
    ).unwrap();
    assert_eq!(reply, [json!("references"), json!("definition")]);
    assert_eq!(session_call(&mut session, "server.version", json!({}), Duration::from_secs(3)).unwrap(), "ready");
    drop(session);
    fs::remove_dir_all(root).unwrap();
}

#[test]
#[cfg(unix)]
fn cancelling_an_admitted_pair_retires_its_daemon() {
    let _lock = daemon_env_lock();
    let root = temp_workspace("paired-read-cancel");
    let (mut session, _) = fake_session(&root, "read -r first; read -r second; touch admitted; read -r until_close");
    let shutdown = AtomicBool::new(false);
    thread::scope(|scope| {
        scope.spawn(|| {
            let deadline = Instant::now() + Duration::from_secs(3);
            while !root.join("admitted").exists() {
                assert!(Instant::now() < deadline, "Both reads should be admitted before cancellation");
                thread::sleep(Duration::from_millis(5));
            }
            shutdown.store(true, Ordering::Release);
        });
        assert!(session_call_pair_until_shutdown(
            &mut session, "intelligence.query", [json!({}), json!({})],
            Duration::from_secs(5), &shutdown,
        ).is_err());
    });
    assert!(matches!(session.child.try_wait(), Ok(Some(_))));
    drop(session);
    fs::remove_dir_all(root).unwrap();
}

#[test]
#[cfg(unix)]
fn duplicate_import_plan_id_retires_the_daemon_without_exposing_a_replacement() {
    let _lock = daemon_env_lock();
    for (existing, status) in [
        ("active", "preview"),
        ("active", "refused"),
        ("consumed", "preview"),
        ("previous-session", "preview"),
    ] {
        let root = temp_workspace("duplicate-import-plan");
        let response = root.join("response.json");
        fs::write(
            &response,
            format!(
                "{}\n",
                json!({"jsonrpc": "2.0", "id": 1, "result": rich_plan(status)})
            ),
        )
        .unwrap();
        let body = format!("read line; cat '{}'; read line", response.display());
        let (mut session, script) = fake_session(&root, &body);
        session.capabilities =
            Some(normalize_server_capabilities(&complete_capabilities()).unwrap());
        let mut manager = Manager {
            session: Some(session),
            ..Manager::default()
        };
        match existing {
            "active" => {
                manager.plans.insert(
                    "plan-1".into(),
                    Guard {
                        kind: PlanKind::ExternalJavaImport,
                        workspace_id: "ws-test".into(),
                        workspace_generation: 7,
                        selection_generation: 9,
                        request_id: "request-1".into(),
                    },
                );
            }
            "consumed" => {
                manager.consumed_plans.insert("plan-1".into());
            }
            _ => {
                manager.seen_daemon_plan_ids.insert("plan-1".into());
            }
        }
        let result = preview_external_import_in_session(
            &mut manager,
            &root,
            "src/main/java/example",
            &preview_request(),
        );
        assert_eq!(result.unwrap_err(), PROTOCOL_FAILED);
        assert!(manager.session.is_none());
        assert!(manager.plans.is_empty());
        assert!(manager.consumed_plans.is_empty());
        if existing == "previous-session" {
            assert!(manager.seen_daemon_plan_ids.contains("plan-1"));
        }
        fs::remove_file(script).unwrap();
        fs::remove_dir_all(root).unwrap();
    }
}

#[test]
#[cfg(unix)]
fn daemon_replacement_cannot_reuse_a_previously_reviewed_plan_id() {
    let _lock = daemon_env_lock();
    let root = temp_workspace("restarted-plan");
    let response = root.join("response.json");
    fs::write(
        &response,
        format!(
            "{}\n",
            json!({"jsonrpc": "2.0", "id": 1, "result": rich_plan("preview")})
        ),
    )
    .unwrap();
    let body = format!("read line; cat '{}'; read line", response.display());
    let (mut first, first_script) = fake_session(&root, &body);
    let mut capabilities = complete_capabilities();
    capabilities["methods"][3]["features"]["preservesLeadingSourceComments"] = json!(true);
    first.capabilities = Some(normalize_server_capabilities(&capabilities).unwrap());
    let mut manager = Manager {
        session: Some(first),
        ..Manager::default()
    };
    let first_preview = preview_external_import_in_session(
        &mut manager,
        &root,
        "src/main/java/example",
        &preview_request(),
    )
    .unwrap();
    assert_eq!(first_preview["planId"], "plan-1");
    assert_eq!(first_preview["applyEligibility"]["eligible"], true);
    reset_daemon(&mut manager);
    assert!(manager.seen_daemon_plan_ids.contains("plan-1"));

    let (mut second, second_script) = fake_session(&root, &body);
    second.capabilities = Some(normalize_server_capabilities(&capabilities).unwrap());
    manager.session = Some(second);
    assert_eq!(
        preview_external_import_in_session(
            &mut manager,
            &root,
            "src/main/java/example",
            &preview_request(),
        )
        .unwrap_err(),
        PROTOCOL_FAILED,
    );
    assert!(manager.session.is_none());
    assert!(!manager.plans.contains_key("plan-1"));
    reset(&mut manager);
    assert!(manager.seen_daemon_plan_ids.contains("plan-1"));
    fs::remove_file(first_script).unwrap();
    fs::remove_file(second_script).unwrap();
    fs::remove_dir_all(root).unwrap();
}

#[test]
#[cfg(unix)]
fn full_plan_identity_history_refuses_new_preview_without_retiring_live_session() {
    let _lock = daemon_env_lock();
    let root = temp_workspace("plan-history-limit");
    let (mut session, script) = fake_session(&root, "read line");
    session.capabilities = Some(normalize_server_capabilities(&complete_capabilities()).unwrap());
    let mut manager = Manager {
        session: Some(session),
        ..Manager::default()
    };
    manager.seen_daemon_plan_ids = (0..65_536).map(|id| format!("plan-{id}")).collect();
    let error = preview_external_import_in_session(
        &mut manager,
        &root,
        "src/main/java/example",
        &preview_request(),
    )
    .unwrap_err();
    assert!(error.contains("plan limit"));
    assert_eq!(manager.session.as_ref().unwrap().next_id, 0);
    reset_daemon(&mut manager);
    assert_eq!(manager.seen_daemon_plan_ids.len(), 65_536);
    fs::remove_file(script).unwrap();
    fs::remove_dir_all(root).unwrap();
}

#[test]
#[cfg(unix)]
fn read_only_session_can_open_and_query_without_mutation_methods() {
    let _lock = daemon_env_lock();
    let root = temp_workspace("read-only-session");
    let mut capabilities = actual_capabilities();
    capabilities["methods"]
        .as_array_mut()
        .unwrap()
        .retain(|method| {
            !matches!(
                method.get("name").and_then(Value::as_str),
                Some(
                    "refactor.apply"
                        | "refactor.discard"
                        | "patch.rollback"
                        | "java.importExternalClass"
                )
            )
        });
    capabilities["methods"]
        .as_array_mut()
        .unwrap()
        .push(json!({"name": "symbol.search"}));
    let caps_file = root.join("capabilities.json");
    let open_file = root.join("opened.json");
    fs::write(
        &caps_file,
        format!(
            "{}\n",
            json!({"jsonrpc":"2.0","id":1,"result":capabilities})
        ),
    )
    .unwrap();
    fs::write(
        &open_file,
        format!(
            "{}\n",
            json!({"jsonrpc":"2.0","id":2,"result":{"root":root}})
        ),
    )
    .unwrap();
    let body = format!(
        "read first; cat '{}'; read second; cat '{}'; read third; printf '%s\\n' '{{\"jsonrpc\":\"2.0\",\"id\":3,\"result\":{{\"items\":[]}}}}'",
        caps_file.display(), open_file.display()
    );
    let previous = env::var_os("IDE_REFACTORKIT_DAEMON");
    let (mut preliminary, script) = fake_session(&root, &body);
    terminate(&mut preliminary.child);
    drop(preliminary);
    env::set_var("IDE_REFACTORKIT_DAEMON", &script);
    let mut manager = Manager::default();
    ensure_session(&mut manager, "read-only", 1, &root).unwrap();
    let metadata = manager
        .session
        .as_ref()
        .unwrap()
        .capabilities
        .as_ref()
        .unwrap();
    assert!(metadata.language_kernel.available);
    assert!(!metadata.java_import_external_class.supported);
    assert_eq!(
        call(&mut manager, "symbol.search", json!({}), REQUEST_TIMEOUT).unwrap(),
        json!({"items":[]})
    );
    reset(&mut manager);
    match previous {
        Some(value) => env::set_var("IDE_REFACTORKIT_DAEMON", value),
        None => env::remove_var("IDE_REFACTORKIT_DAEMON"),
    }
    fs::remove_dir_all(root).unwrap();
}

#[test]
#[cfg(unix)]
fn unverified_import_stays_reviewable_but_cannot_apply_and_can_be_discarded() {
    let _lock = daemon_env_lock();
    let root = temp_workspace("import-preview-only");
    let capture = root.join("second-request.json");
    let response = json!({"jsonrpc": "2.0", "id": 1, "result": rich_plan("preview")});
    let body = format!(
        "read first; printf '%s\\n' '{}'; read second; printf '%s' \"$second\" > '{}'; printf '%s\\n' '{{\"jsonrpc\":\"2.0\",\"id\":2,\"result\":{{\"discarded\":true}}}}'",
        response,
        capture.display()
    );
    let (mut session, script) = fake_session(&root, &body);
    session.capabilities = Some(normalize_server_capabilities(&complete_capabilities()).unwrap());
    let mut manager = Manager {
        session: Some(session),
        ..Manager::default()
    };
    let request = preview_request();
    let preview = preview_external_import_in_session(
        &mut manager,
        &root,
        &request.target_directory,
        &request,
    )
    .unwrap();
    assert_eq!(preview["status"], "ready");
    assert!(!preview["renderedDiff"].as_str().unwrap().is_empty());
    assert_eq!(preview["applyEligibility"]["eligible"], false);
    assert_eq!(
        preview["applyEligibility"]["blockers"][0],
        IMPORT_COMMENTS_UNVERIFIED
    );
    assert!(manager.plans.contains_key("plan-1"));
    assert_eq!(
        require_external_import_apply(&manager),
        Err(IMPORT_COMMENTS_UNVERIFIED.to_string())
    );
    let discarded = call(
        &mut manager,
        "refactor.discard",
        plan_params("plan-1"),
        REQUEST_TIMEOUT,
    )
    .unwrap();
    assert_eq!(discarded["discarded"], true);
    let frame: Value = serde_json::from_slice(&fs::read(&capture).unwrap()).unwrap();
    assert_eq!(frame["method"], "refactor.discard");
    assert!(!root.join("src/main/java/example/Widget.java").exists());
    reset(&mut manager);
    fs::remove_file(script).unwrap();
    fs::remove_dir_all(root).unwrap();
}

#[test]
#[cfg(unix)]
fn daemon_sessions_keep_private_scratch_under_ide_home_and_reclaim_it_on_drop() {
    use std::os::unix::fs::PermissionsExt;

    let _lock = daemon_env_lock();
    let workspace = temp_workspace("daemon-scratch");
    let body = r#"
        printf '%s\n' "$TMPDIR" "$TEMP" "$TMP" "$REFRACTORKIT_DAEMON_TMPDIR" "${JAVA_TOOL_OPTIONS-unset}" > scratch-environment
        touch "$TMPDIR/overlay"
        read -r request
        printf '%s\n' '{"jsonrpc":"2.0","id":1,"result":true}'
        read -r request
    "#;
    let (mut first, _) = fake_session(&workspace, body);
    let read_scratch = |session: &mut Session| {
        assert_eq!(
            session_call(session, "server.version", json!({}), Duration::from_secs(3)).unwrap(),
            json!(true)
        );
        let captured = fs::read_to_string(workspace.join("scratch-environment")).unwrap();
        let captured: Vec<_> = captured.lines().collect();
        let scratch = PathBuf::from(captured[0]);
        assert_eq!(&captured[..4], &[captured[0]; 4]);
        assert_eq!(captured[4], "unset");
        assert_eq!(
            scratch.parent(),
            Some(crate::app_config::ide_home_dir().unwrap().canonicalize().unwrap().as_path())
        );
        assert_eq!(fs::metadata(&scratch).unwrap().permissions().mode() & 0o777, 0o700);
        assert!(scratch.join("overlay").is_file());
        scratch
    };
    let first_scratch = read_scratch(&mut first);
    let (mut second, _) = fake_session(&workspace, body);
    let second_scratch = read_scratch(&mut second);
    assert_ne!(first_scratch, second_scratch);
    drop(first);
    assert!(!first_scratch.exists());
    assert!(second_scratch.join("overlay").is_file());
    drop(second);
    assert!(!second_scratch.exists());
    fs::remove_dir_all(workspace).unwrap();
}

#[test]
#[cfg(unix)]
fn emitted_json_rpc_frame_has_only_the_exact_protocol_fields() {
    let _lock = daemon_env_lock();
    let root = temp_workspace("frame");
    let capture = root.join("captured-frame.json");
    let body = format!(
            "read line; printf '%s' \"$line\" > '{}'; printf '{{\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{{\"ok\":true}}}}\\n'",
            capture.display()
        );
    let (mut session, script) = fake_session(&root, &body);
    assert_eq!(
        session_call(
            &mut session,
            "java.importExternalClass",
            preview_params("class X {}", "src/main/java/example"),
            Duration::from_secs(1),
        )
        .unwrap(),
        json!({"ok": true})
    );
    let frame: Value = serde_json::from_slice(&fs::read(&capture).unwrap()).unwrap();
    assert_eq!(
        frame
            .as_object()
            .unwrap()
            .keys()
            .cloned()
            .collect::<HashSet<_>>(),
        ["jsonrpc", "id", "method", "params"]
            .into_iter()
            .map(ToString::to_string)
            .collect()
    );
    assert_eq!(frame["jsonrpc"], "2.0");
    assert_eq!(frame["id"], 1);
    assert_eq!(frame["method"], "java.importExternalClass");
    assert_eq!(
        frame["params"],
        preview_params("class X {}", "src/main/java/example")
    );
    terminate(&mut session.child);
    fs::remove_file(script).unwrap();
    fs::remove_dir_all(root).unwrap();
}

#[test]
#[cfg(unix)]
fn detailed_transport_retains_only_safe_json_rpc_error_code() {
    let _lock = daemon_env_lock();
    let root = temp_workspace("structured-error");
    let (mut session, script) = fake_session(
        &root,
        "read line; printf '{\"jsonrpc\":\"2.0\",\"id\":1,\"error\":{\"code\":-32602,\"message\":\"/private/toolchain secret-source\",\"data\":{\"payload\":\"secret\"}}}\\n'",
    );

    let error = session_call_detailed(
        &mut session,
        "symbol.search",
        json!({"languageId": "typescript", "query": "Service"}),
        Duration::from_secs(1),
    )
    .unwrap_err();

    assert_eq!(error.kind, SessionCallErrorKind::Rejected);
    assert_eq!(error.rpc_code, Some(-32602));
    assert_eq!(error.rpc_message, None);
    let debug = format!("{error:?}");
    for forbidden in ["private", "toolchain", "secret", "payload"] {
        assert!(!debug.contains(forbidden));
    }
    terminate(&mut session.child);
    fs::remove_file(script).unwrap();
    fs::remove_dir_all(root).unwrap();
}

#[test]
#[cfg(unix)]
fn detailed_transport_keeps_the_session_usable_after_json_rpc_internal_error() {
    let _lock = daemon_env_lock();
    let root = temp_workspace("internal-error-retry");
    let (mut session, script) = fake_session(
        &root,
        "read first; printf '{\"jsonrpc\":\"2.0\",\"id\":1,\"error\":{\"code\":-32603,\"message\":\"Internal error\"}}\\n'; read second; printf '{\"jsonrpc\":\"2.0\",\"id\":2,\"result\":{\"recovered\":true}}\\n'",
    );

    let error = session_call_detailed(
        &mut session,
        "intelligence.query",
        json!({"requestId": "query-1", "kind": "definition"}),
        Duration::from_secs(1),
    )
    .unwrap_err();
    assert_eq!(error.kind, SessionCallErrorKind::Rejected);
    assert_eq!(error.rpc_code, Some(-32603));

    let response = session_call_detailed(
        &mut session,
        "intelligence.query",
        json!({"requestId": "query-2", "kind": "implementations"}),
        Duration::from_secs(1),
    )
    .unwrap();
    assert_eq!(response, json!({"recovered": true}));

    terminate(&mut session.child);
    fs::remove_file(script).unwrap();
    fs::remove_dir_all(root).unwrap();
}

#[test]
#[cfg(unix)]
fn detailed_transport_retains_bounded_plain_text_for_safe_rpc_refusals() {
    let _lock = daemon_env_lock();
    let root = temp_workspace("safe-structured-error");
    let (mut session, script) = fake_session(
        &root,
        "read line; printf '{\"jsonrpc\":\"2.0\",\"id\":1,\"error\":{\"code\":-32602,\"message\":\"changeSignature.reorderParameters refuses public method or protected method until external-consumer risk and hierarchy evidence are complete\\\\n\"}}\\n'",
    );

    let error = session_call_detailed(
        &mut session,
        "refactor.preview",
        json!({"operation": "reorder-method-parameters"}),
        Duration::from_secs(1),
    )
    .unwrap_err();

    assert_eq!(error.kind, SessionCallErrorKind::Rejected);
    assert_eq!(
        error.rpc_message.as_deref(),
        Some("changeSignature.reorderParameters refuses public method or protected method until external-consumer risk and hierarchy evidence are complete")
    );
    assert_eq!(format!("{error:?}").contains("external-consumer"), false);
    terminate(&mut session.child);
    fs::remove_file(script).unwrap();
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn safe_rpc_error_message_explains_parameter_removal_side_effects() {
    let refusal = "Removed call-site argument may have observable effects; only literals and exact JDT-bound local/parameter reads are supported";
    assert_eq!(
        safe_rpc_error_message(Some(&json!(refusal))).as_deref(),
        Some("Removing this argument could remove a side effect. RefactorKit supports removing literals and reads of local variables or parameters when their bindings are known")
    );
    assert_eq!(
        safe_rpc_error_message(Some(&json!(format!("{refusal}: /private/source.java")))),
        None
    );
}

#[test]
fn safe_rpc_error_message_has_a_strict_length_limit() {
    let value = json!("a".repeat(600));
    assert_eq!(value.as_str().unwrap().len(), 600);
    assert_eq!(
        safe_rpc_error_message(Some(&json!("public method is not editable"))),
        Some("public method is not editable".into())
    );
    let message = safe_rpc_error_message(Some(&value)).expect("plain text should be accepted");
    assert_eq!(message.chars().count(), 513);
    assert!(message.ends_with('…'));
}

#[test]
#[cfg(unix)]
fn cancellable_transport_terminates_the_owned_daemon_after_bounded_grace() {
    let _lock = daemon_env_lock();
    let root = temp_workspace("cancel-navigation");
    let (mut session, script) = fake_session(&root, "read line; sleep 30");
    let cancelled = Arc::new(AtomicBool::new(false));
    let signal = cancelled.clone();
    let signal_thread = thread::spawn(move || {
        thread::sleep(Duration::from_millis(75));
        signal.store(true, Ordering::SeqCst);
    });
    let started = Instant::now();

    let error = session_call_detailed_cancellable(
        &mut session,
        "intelligence.query",
        json!({"requestId": "cancel-me"}),
        Duration::from_secs(3),
        &cancelled,
    )
    .unwrap_err();

    signal_thread.join().unwrap();
    assert_eq!(error.kind, SessionCallErrorKind::Session);
    assert!(started.elapsed() < Duration::from_secs(2));
    assert!(session.child.try_wait().unwrap().is_some());
    fs::remove_file(script).unwrap();
    fs::remove_dir_all(root).unwrap();
}

#[test]
#[cfg(unix)]
fn longer_cancellation_grace_keeps_the_original_request_deadline() {
    let _lock = daemon_env_lock();
    let root = temp_workspace("cancel-original-deadline");
    let (mut session, script) = fake_session(&root, "read query; read cancellation; sleep 30");
    let cancelled = Arc::new(AtomicBool::new(false));
    let signal = cancelled.clone();
    let signal_thread = thread::spawn(move || {
        thread::sleep(Duration::from_millis(75));
        signal.store(true, Ordering::SeqCst);
    });
    let started = Instant::now();
    let error = session_call_detailed_cancellable_with_grace(
        &mut session,
        "intelligence.query",
        json!({"requestId": "cancel-original-deadline"}),
        Duration::from_millis(500),
        &cancelled,
        Duration::from_secs(3),
    ).unwrap_err();

    signal_thread.join().unwrap();
    assert_eq!(error.kind, SessionCallErrorKind::Session);
    assert!(started.elapsed() < Duration::from_secs(2));
    assert!(session.child.try_wait().unwrap().is_some());
    fs::remove_file(script).unwrap();
    fs::remove_dir_all(root).unwrap();
}

#[test]
#[cfg(unix)]
fn acknowledged_intelligence_cancellation_keeps_the_provider_session_usable() {
    assert_acknowledged_cancellation_keeps_the_provider_session_usable("intelligence.query");
}

#[cfg(unix)]
fn assert_retry_cancellation_targets_the_distinct_active_request(
    make_id: fn(&str) -> String,
    flag: &str,
) {
    let _lock = daemon_env_lock();
    let root = temp_workspace("signature-retry-cancel");
    let second_path = root.join("second.json");
    let cancel_path = root.join("cancel.json");
    let body = format!(
        "read first; printf '{{\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{{\"status\":\"refused\"}}}}\\n'; read second; printf '%s' \"$second\" > '{}'; read cancellation; printf '%s' \"$cancellation\" > '{}'; printf '{{\"jsonrpc\":\"2.0\",\"id\":2,\"error\":{{\"code\":-32800,\"message\":\"Cancelled\"}}}}\\n'; sleep 2",
        second_path.display(), cancel_path.display()
    );
    let (mut session, script) = fake_session(&root, &body);
    let cancelled = Arc::new(AtomicBool::new(false));
    let original = "signature-original";
    let retry = make_id(original);
    session_call_detailed_cancellable(
        &mut session,
        "intelligence.query",
        json!({"requestId":original,"expectedDocumentVersion":3}),
        Duration::from_secs(3),
        &cancelled,
    ).unwrap();
    let signal = cancelled.clone();
    let observed = second_path.clone();
    let worker = thread::spawn(move || {
        let deadline = Instant::now() + Duration::from_secs(2);
        while !observed.exists() && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(5));
        }
        signal.store(true, Ordering::SeqCst);
    });
    let error = session_call_detailed_cancellable(
        &mut session,
        "intelligence.query",
        json!({"requestId":retry,"expectedDocumentVersion":3,(flag):true}),
        Duration::from_secs(3),
        &cancelled,
    ).unwrap_err();
    worker.join().unwrap();
    assert_eq!(error.rpc_code, Some(-32800));
    let sent: Value = serde_json::from_slice(&fs::read(&second_path).unwrap()).unwrap();
    let cancellation: Value = serde_json::from_slice(&fs::read(&cancel_path).unwrap()).unwrap();
    assert_eq!(sent["params"]["requestId"], retry);
    assert_eq!(sent["params"]["expectedDocumentVersion"], 3);
    assert_eq!(sent["params"][flag], true);
    assert_eq!(cancellation["params"]["requestId"], retry);
    assert_ne!(retry, original);
    terminate(&mut session.child);
    fs::remove_file(script).unwrap();
    fs::remove_dir_all(root).unwrap();
}

#[test]
#[cfg(unix)]
fn signature_retry_cancellation_targets_the_distinct_active_request() {
    assert_retry_cancellation_targets_the_distinct_active_request(
        super::java_signature_help::open_call_retry_id, "javaOpenCallSignatureHelp",
    );
}

#[test]
#[cfg(unix)]
fn local_reference_retry_cancellation_targets_the_distinct_active_request() {
    assert_retry_cancellation_targets_the_distinct_active_request(
        super::java_local_references::retry_id, super::java_local_references::FEATURE,
    );
}

#[test]
#[cfg(unix)]
fn cancelled_signature_does_not_send_the_retry() {
    let _lock = daemon_env_lock();
    let root = temp_workspace("signature-retry-pre-cancel");
    let second_path = root.join("second.json");
    let body = format!(
        "read first; printf '{{\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{{\"status\":\"refused\"}}}}\\n'; if read second; then printf '%s' \"$second\" > '{}'; fi",
        second_path.display()
    );
    let (mut session, script) = fake_session(&root, &body);
    let cancelled = AtomicBool::new(false);
    session_call_detailed_cancellable(
        &mut session, "intelligence.query", json!({"requestId":"original"}),
        Duration::from_secs(3), &cancelled,
    ).unwrap();
    cancelled.store(true, Ordering::SeqCst);
    let error = session_call_detailed_cancellable(
        &mut session, "intelligence.query",
        json!({"requestId":super::java_signature_help::open_call_retry_id("original")}),
        Duration::from_secs(3), &cancelled,
    ).unwrap_err();
    assert_eq!(error.rpc_code, Some(-32800));
    assert!(!second_path.exists());
    terminate(&mut session.child);
    fs::remove_file(script).unwrap();
    fs::remove_dir_all(root).unwrap();
}

#[test]
#[cfg(unix)]
fn acknowledged_kotlin_symbol_cancellation_keeps_the_provider_session_usable() {
    assert_acknowledged_cancellation_keeps_the_provider_session_usable("kotlin.symbols");
}

#[cfg(unix)]
fn assert_acknowledged_cancellation_keeps_the_provider_session_usable(method: &str) {
    let _lock = daemon_env_lock();
    let root = temp_workspace("cancel-navigation-ack");
    let notification_path = root.join("cancellation.json");
    let body = format!(
        "read query; read cancellation; printf '%s' \"$cancellation\" > '{}'; printf '{{\"jsonrpc\":\"2.0\",\"id\":1,\"error\":{{\"code\":-32800,\"message\":\"Request cancelled\"}}}}\\n'; read followup; printf '{{\"jsonrpc\":\"2.0\",\"id\":2,\"result\":{{\"session\":\"usable\"}}}}\\n'; sleep 2",
        notification_path.display()
    );
    let (mut session, script) = fake_session(&root, &body);
    let cancelled = Arc::new(AtomicBool::new(false));
    let signal = cancelled.clone();
    let signal_thread = thread::spawn(move || {
        thread::sleep(Duration::from_millis(75));
        signal.store(true, Ordering::SeqCst);
    });

    let error = session_call_detailed_cancellable(
        &mut session,
        method,
        json!({"requestId": "cancel-me"}),
        Duration::from_secs(3),
        &cancelled,
    )
    .unwrap_err();
    signal_thread.join().unwrap();

    assert_eq!(error.kind, SessionCallErrorKind::Rejected);
    assert_eq!(error.rpc_code, Some(-32800));
    let notification: Value =
        serde_json::from_slice(&fs::read(&notification_path).unwrap()).unwrap();
    assert_eq!(notification["method"], "intelligence.cancel");
    assert_eq!(notification["params"]["requestId"], "cancel-me");
    assert!(notification.get("id").is_none());
    assert!(session.child.try_wait().unwrap().is_none());
    assert_eq!(
        session_call_detailed(
            &mut session,
            "server.version",
            json!({}),
            Duration::from_secs(1),
        )
        .unwrap(),
        json!({"session": "usable"})
    );

    terminate(&mut session.child);
    fs::remove_file(script).unwrap();
    fs::remove_dir_all(root).unwrap();
}

#[test]
#[cfg(unix)]
fn delayed_intelligence_cancellation_acknowledgement_keeps_the_provider_session_usable() {
    let _lock = daemon_env_lock();
    let root = temp_workspace("cancel-navigation-delayed-ack");
    let (mut session, script) = fake_session(
        &root,
        "read query; read cancellation; sleep 0.4; printf '{\"jsonrpc\":\"2.0\",\"id\":1,\"error\":{\"code\":-32800,\"message\":\"Request cancelled\"}}\\n'; read followup; printf '{\"jsonrpc\":\"2.0\",\"id\":2,\"result\":{\"session\":\"usable\"}}\\n'; sleep 2",
    );
    let cancelled = Arc::new(AtomicBool::new(false));
    let signal = cancelled.clone();
    let signal_thread = thread::spawn(move || {
        thread::sleep(Duration::from_millis(75));
        signal.store(true, Ordering::SeqCst);
    });
    let started = Instant::now();

    let error = session_call_detailed_cancellable(
        &mut session,
        "intelligence.query",
        json!({"requestId": "cancel-me"}),
        Duration::from_secs(3),
        &cancelled,
    )
    .unwrap_err();
    signal_thread.join().unwrap();

    assert_eq!(error.kind, SessionCallErrorKind::Rejected);
    assert_eq!(error.rpc_code, Some(-32800));
    assert!(started.elapsed() >= Duration::from_millis(450));
    assert!(started.elapsed() < Duration::from_secs(2));
    assert!(session.child.try_wait().unwrap().is_none());
    assert_eq!(
        session_call_detailed(
            &mut session,
            "server.version",
            json!({}),
            Duration::from_secs(1),
        )
        .unwrap(),
        json!({"session": "usable"})
    );

    terminate(&mut session.child);
    fs::remove_file(script).unwrap();
    fs::remove_dir_all(root).unwrap();
}

#[test]
#[cfg(unix)]
fn malformed_oversized_wrong_id_timeout_and_process_death_kill_sessions() {
    let _lock = daemon_env_lock();
    let scenarios = [
        "read line; printf 'not-json\\n'",
        "read line; printf '{\"jsonrpc\":\"2.0\",\"id\":999,\"result\":{}}\\n'",
        "read line; head -c 2097153 /dev/zero | tr '\\000' x; printf '\\n'",
        "read line; exit 0",
        "read line; sleep 2",
    ];
    for body in scenarios {
        let root = temp_workspace("fake");
        let (mut session, script) = fake_session(&root, body);
        let error = session_call(
            &mut session,
            "test.method",
            json!({}),
            Duration::from_millis(100),
        )
        .unwrap_err();
        assert!(matches!(error.as_str(), PROTOCOL_FAILED | SESSION_FAILED));
        assert!(
            session.child.try_wait().unwrap().is_some(),
            "failed session was not killed"
        );
        fs::remove_file(script).unwrap();
        fs::remove_dir_all(root).unwrap();
    }
}

#[test]
#[cfg(unix)]
fn process_death_clears_all_manager_lifecycle_state() {
    let _lock = daemon_env_lock();
    let root = temp_workspace("death");
    let (session, script) = fake_session(&root, "read line; exit 0");
    let mut manager = Manager {
        session: Some(session),
        ..Manager::default()
    };
    manager.plans.insert(
        "plan".into(),
        Guard {
            kind: PlanKind::ExternalJavaImport,
            workspace_id: "w".into(),
            workspace_generation: 1,
            selection_generation: 1,
            request_id: "r".into(),
        },
    );
    manager.transactions.insert(
        "tx".into(),
        TransactionGuard {
            workspace_id: "w".into(),
            workspace_generation: 1,
            operation: None,
            rollback_files: vec![],
        },
    );
    assert_eq!(
        call(&mut manager, "test", json!({}), Duration::from_millis(200)),
        Err(SESSION_FAILED.to_string())
    );
    assert!(
        manager.session.is_none() && manager.plans.is_empty() && manager.transactions.is_empty()
    );
    fs::remove_file(script).unwrap();
    fs::remove_dir_all(root).unwrap();
}

#[test]
#[cfg(unix)]
#[ignore = "requires a legacy packaged RefactorKit daemon without comment-preservation discovery"]
fn legacy_packaged_import_is_review_only_at_the_native_boundary() {
    let _lock = daemon_env_lock();
    let root = temp_workspace("legacy-import-preview");
    let _registry = RegisteredTestWorkspace::new(&root);
    let previous_root = env::var_os(crate::workspace::WORKSPACE_ROOT_ENV);
    env::set_var(crate::workspace::WORKSPACE_ROOT_ENV, &root);
    let existing = root.join("src/main/java/example/Existing.java");
    let original = b"package example;\npublic class Existing {}\n";
    fs::write(&existing, original).unwrap();
    fs::write(root.join("pom.xml"), "<project><modelVersion>4.0.0</modelVersion><artifactId>probe</artifactId></project>\n").unwrap();
    let state = RefactorKitDaemonState::default();
    let mut request = preview_request();
    request.workspace_id = workspace_id_for_path(&root);
    request.workspace_generation = 1;
    request.selection_generation = 1;
    request.code = "package example;\n\npublic final class LegacyImport {\n  public static final String REQUIREMENT = \"REQ-REFACTORKIT-JAVA-IMPORT-002\";\n}\n".into();
    let workspace_id = request.workspace_id.clone();
    let request_id = request.request_id.clone();
    let plan = preview_refactorkit_external_java_import(request, &state).unwrap();
    assert_eq!(plan["status"], "ready");
    assert!(plan["diagnosticsAfterPreview"].as_array().unwrap().iter().any(|diagnostic| {
        diagnostic["code"] == "buildModel.unavailable" && diagnostic.get("line").is_none()
            && diagnostic.get("column").is_none()
    }));
    assert_eq!(plan["applyEligibility"]["eligible"], false);
    let plan_id = plan["planId"].as_str().unwrap().to_string();
    let apply = ApplyRequest {
        plan_id: plan_id.clone(),
        workspace_id: workspace_id.clone(),
        workspace_generation: 1,
        selection_generation: 1,
        request_id: request_id.clone(),
        approval: ApprovalEvidence {
            approval_id: "approval-1".into(),
            approved_plan_id: plan_id.clone(),
            approved_at: "2026-01-01T00:00:00Z".into(),
        },
    };
    assert_eq!(
        apply_refactorkit_plan(apply, &state),
        Err(IMPORT_COMMENTS_UNVERIFIED.to_string())
    );
    assert!(!root
        .join("src/main/java/example/LegacyImport.java")
        .exists());
    let discard = DiscardRequest {
        plan_id: plan_id.clone(),
        workspace_id: workspace_id.clone(),
        workspace_generation: 1,
        selection_generation: 1,
        request_id,
    };
    assert_eq!(
        discard_refactorkit_plan(discard, &state).unwrap()["discarded"],
        true
    );
    let mut second_request = preview_request();
    second_request.workspace_id = workspace_id.clone();
    second_request.workspace_generation = 1;
    second_request.selection_generation = 1;
    second_request.request_id = "request-2".into();
    second_request.code = "package example;\n\npublic final class AnotherLegacyImport {\n  public static final String REQUIREMENT = \"REQ-REFACTORKIT-JAVA-IMPORT-002\";\n}\n".into();
    let second = preview_refactorkit_external_java_import(second_request, &state).unwrap();
    assert_eq!(second["status"], "ready");
    assert_ne!(second["planId"].as_str().unwrap(), plan_id);
    assert_eq!(
        discard_refactorkit_plan(
            DiscardRequest {
                plan_id: second["planId"].as_str().unwrap().into(),
                workspace_id,
                workspace_generation: 1,
                selection_generation: 1,
                request_id: "request-2".into(),
            },
            &state
        )
        .unwrap()["discarded"],
        true
    );
    assert_eq!(fs::read(&existing).unwrap(), original);
    state.shutdown_all();
    match previous_root {
        Some(value) => env::set_var(crate::workspace::WORKSPACE_ROOT_ENV, value),
        None => env::remove_var(crate::workspace::WORKSPACE_ROOT_ENV),
    }
    fs::remove_dir_all(root).unwrap();
}

#[test]
#[ignore = "requires an installed compatible RefactorKit packaged daemon; creates only a temporary Java workspace"]
fn packaged_daemon_full_preview_discard_apply_rollback_smoke() {
    let root = temp_workspace("packaged-smoke");
    let target = root.join("src/main/java/example");
    let existing = target.join("Existing.java");
    let original = b"package example;\npublic class Existing {}\n";
    fs::write(&existing, original).unwrap();
    let imported = target.join("ImportedSmoke.java");
    let before_entries = fs::read_dir(&target).unwrap().count();
    let mut manager = Manager::default();
    ensure_session(&mut manager, "smoke-workspace", 1, &root).unwrap();
    let capabilities = manager
        .session
        .as_ref()
        .unwrap()
        .capabilities
        .as_ref()
        .unwrap();
    assert!(!capabilities.provider_version.is_empty());
    assert!(diagnostics_v2_is_authorized(capabilities));
    assert!(capabilities.provider_version.len() <= 128);
    assert!(!capabilities.provider_version.chars().any(char::is_control));
    eprintln!(
        "running packaged RefactorKit smoke with provider version {}",
        capabilities.provider_version
    );

    let first = call(
        &mut manager,
        "java.importExternalClass",
        preview_params(
            "// MIT License\npackage old.pkg;\npublic class DiscardedSmoke {}\n",
            "src/main/java/example",
        ),
        REQUEST_TIMEOUT,
    )
    .unwrap();
    let first_id = first["planId"].as_str().unwrap().to_string();
    assert!(!target.join("DiscardedSmoke.java").exists());
    let discarded = call(
        &mut manager,
        "refactor.discard",
        plan_params(&first_id),
        REQUEST_TIMEOUT,
    )
    .unwrap();
    assert_eq!(discarded["discarded"], true);

    let raw = call(
        &mut manager,
        "java.importExternalClass",
        preview_params(
            "// MIT License\npackage old.pkg;\n/** Imported type documentation. */\npublic class ImportedSmoke {}\n",
            "src/main/java/example",
        ),
        REQUEST_TIMEOUT,
    )
    .unwrap();
    let request = PreviewRequest {
        code: String::new(),
        target_directory: "src/main/java/example".into(),
        source_kind: "clipboard".into(),
        source_url: None,
        license_policy: "warn".into(),
        workspace_id: "smoke-workspace".into(),
        workspace_generation: 1,
        selection_generation: 1,
        request_id: "smoke-preview".into(),
    };
    let preview = normalize_plan(raw, &root, &request).unwrap();
    assert_eq!(preview["status"], "ready");
    let diff = preview["renderedDiff"].as_str().unwrap();
    assert!(
        diff.contains("// MIT License"),
        "preview dropped the source license comment"
    );
    assert!(
        diff.contains("Imported type documentation."),
        "preview dropped the type documentation"
    );
    assert!(!preview["structuredDiff"].as_array().unwrap()[0]["hunks"]
        .as_array()
        .unwrap()
        .is_empty());
    assert!(preview["diagnosticsAfterPreview"].is_array());
    assert_eq!(
        fs::read_dir(&target).unwrap().count(),
        before_entries,
        "preview wrote workspace"
    );
    assert!(!imported.exists());

    let plan_id = preview["planId"].as_str().unwrap();
    let applied_raw = call(
        &mut manager,
        "refactor.apply",
        plan_params(plan_id),
        REQUEST_TIMEOUT,
    )
    .unwrap();
    let applied = normalize_apply(applied_raw, &root, plan_id).unwrap();
    assert!(imported.exists());
    let imported_source = fs::read_to_string(&imported).unwrap();
    assert!(imported_source.contains("// MIT License"));
    assert!(imported_source.contains("Imported type documentation."));
    let transaction_id = applied["transactionId"].as_str().unwrap();
    let rollback_raw = call(
        &mut manager,
        "patch.rollback",
        transaction_params(transaction_id),
        REQUEST_TIMEOUT,
    )
    .unwrap();
    let rollback = normalize_rollback(rollback_raw, &root, transaction_id).unwrap();
    assert_eq!(rollback["rolledBack"], true);
    assert!(!imported.exists());
    assert_eq!(
        fs::read(&existing).unwrap(),
        original,
        "rollback did not restore exact bytes"
    );
    assert_eq!(fs::read_dir(&target).unwrap().count(), before_entries);
    reset(&mut manager);
    fs::remove_dir_all(root).unwrap();
}

#[test]
#[cfg(unix)]
#[ignore = "requires a comment-preserving packaged RefactorKit daemon and JDK 21"]
fn packaged_comment_preserving_import_uses_managed_native_apply_and_rollback() {
    let _lock = daemon_env_lock();
    let root = temp_workspace("packaged-comments");
    let home = temp_workspace("packaged-comments-home");
    fs::create_dir_all(root.join(".ide")).unwrap();
    fs::write(root.join(".ide/workspace.json"), json!({
        "id": "persisted-import-workspace", "path": root, "name": "Workspace",
        "createdAt": "2026-01-01T00:00:00Z", "updatedAt": "2026-01-01T00:00:00Z"
    }).to_string()).unwrap();
    crate::commands::workspace_registry::ensure_workspace_at(&root, &home.join("workspaces.json")).unwrap();
    let previous_home = env::var_os("IDE_HOME");
    env::set_var("IDE_HOME", &home);
    let previous_root = env::var_os(crate::workspace::WORKSPACE_ROOT_ENV);
    env::set_var(crate::workspace::WORKSPACE_ROOT_ENV, &root);
    let source_dir = root.join("src/main/java/example");
    let existing = source_dir.join("Existing.java");
    let existing_bytes = b"package example;\npublic class Existing {}\n";
    let pom = root.join("pom.xml");
    let pom_bytes = b"<project xmlns=\"http://maven.apache.org/POM/4.0.0\"><modelVersion>4.0.0</modelVersion><groupId>example</groupId><artifactId>import-smoke</artifactId><version>1.0</version></project>\n";
    fs::write(&existing, existing_bytes).unwrap();
    fs::write(&pom, pom_bytes).unwrap();
    let target = source_dir.join("CommentedImport.java");
    let mut request = preview_request();
    request.workspace_id = "persisted-import-workspace".into();
    request.workspace_generation = 1;
    request.selection_generation = 1;
    request.request_id = "commented-import".into();
    request.code = "// MIT License\npackage old.pkg;\n/** Preserved type documentation. */\npublic class CommentedImport {}\n".into();
    let workspace_id = request.workspace_id.clone();
    let request_id = request.request_id.clone();
    let state = RefactorKitDaemonState::default();
    let preview = preview_refactorkit_external_java_import(request, &state).unwrap();
    assert_eq!(preview["status"], "ready");
    assert_eq!(preview["applyEligibility"]["eligible"], true);
    let diff = preview["renderedDiff"].as_str().unwrap();
    assert!(diff.contains("// MIT License") && diff.contains("Preserved type documentation."));
    assert!(!target.exists());
    let plan_id = preview["planId"].as_str().unwrap().to_string();
    let applied = apply_refactorkit_plan(
        ApplyRequest {
            plan_id: plan_id.clone(),
            workspace_id: workspace_id.clone(),
            workspace_generation: 1,
            selection_generation: 1,
            request_id: request_id.clone(),
            approval: ApprovalEvidence {
                approval_id: "approval-comments".into(),
                approved_plan_id: plan_id,
                approved_at: "2026-01-01T00:00:00Z".into(),
            },
        },
        &state,
    )
    .unwrap();
    let imported = fs::read_to_string(&target).unwrap();
    assert!(
        imported.contains("// MIT License") && imported.contains("Preserved type documentation.")
    );
    assert!(imported.contains("package example;"));
    let compiled = temp_workspace("compiled-comments");
    let java_home = env::var_os("JAVA_HOME").expect("JAVA_HOME must point to JDK 21");
    let output = std::process::Command::new(Path::new(&java_home).join("bin/javac"))
        .arg("-d")
        .arg(&compiled)
        .arg(&existing)
        .arg(&target)
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "javac failed: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    let rollback = rollback_refactorkit_transaction(
        RollbackRequest {
            transaction_id: applied["transactionId"].as_str().unwrap().into(),
            workspace_id: workspace_id.clone(),
            workspace_generation: 1,
            request_id: request_id.clone(),
        },
        &state,
    )
    .unwrap();
    assert_eq!(rollback["changedFiles"], json!([{
        "change": "delete", "path": "src/main/java/example/CommentedImport.java", "primary": false
    }]));
    assert_eq!(rollback["rolledBack"], true);
    assert!(!target.exists());
    assert_eq!(fs::read(&existing).unwrap(), existing_bytes);
    assert_eq!(fs::read(&pom).unwrap(), pom_bytes);

    let mut conflict_request = preview_request();
    conflict_request.workspace_id = workspace_id.clone();
    conflict_request.workspace_generation = 1;
    conflict_request.selection_generation = 1;
    conflict_request.request_id = "commented-import-conflict".into();
    conflict_request.code = "// MIT License\npackage old.pkg;\n/** Preserved type documentation. */\npublic class CommentedImport {}\n".into();
    let conflict_plan = preview_refactorkit_external_java_import(conflict_request, &state).unwrap();
    let conflict_id = conflict_plan["planId"].as_str().unwrap().to_string();
    let conflict_apply = apply_refactorkit_plan(ApplyRequest {
        plan_id: conflict_id.clone(), workspace_id: workspace_id.clone(), workspace_generation: 1,
        selection_generation: 1, request_id: "commented-import-conflict".into(),
        approval: ApprovalEvidence { approval_id: "approval-conflict".into(), approved_plan_id: conflict_id,
            approved_at: "2026-01-01T00:00:00Z".into() },
    }, &state).unwrap();
    let external_edit = b"package example;\n// external user edit\npublic class CommentedImport {}\n";
    fs::write(&target, external_edit).unwrap();
    {
        let mut manager = state.0.lock().unwrap();
        let error = session_call_detailed(
            manager.session.as_mut().unwrap(), "patch.rollback",
            transaction_params(conflict_apply["transactionId"].as_str().unwrap()), REQUEST_TIMEOUT,
        ).unwrap_err();
        assert_eq!(error.kind, SessionCallErrorKind::Rejected);
        assert_eq!(error.rpc_code, Some(-32005));
        assert_eq!(error.rpc_refusal_code.as_deref(), Some("rollback.conflict"));
    }
    let conflict = rollback_refactorkit_transaction(RollbackRequest {
        transaction_id: conflict_apply["transactionId"].as_str().unwrap().into(), workspace_id: workspace_id.clone(),
        workspace_generation: 1, request_id: "conflict-rollback".into(),
    }, &state).unwrap();
    assert_eq!(conflict["rolledBack"], false);
    assert_eq!(conflict["diagnostics"][0]["code"], "rollback.conflict");
    assert_eq!(fs::read(&target).unwrap(), external_edit);
    assert_eq!(fs::read(&existing).unwrap(), existing_bytes);
    assert_eq!(fs::read(&pom).unwrap(), pom_bytes);
    fs::write(&target, imported).unwrap();
    let retried = rollback_refactorkit_transaction(RollbackRequest {
        transaction_id: conflict_apply["transactionId"].as_str().unwrap().into(), workspace_id,
        workspace_generation: 1, request_id: "conflict-rollback-retry".into(),
    }, &state).unwrap();
    assert_eq!(retried["rolledBack"], true);
    assert!(!target.exists());
    state.shutdown_all();
    match previous_root {
        Some(value) => env::set_var(crate::workspace::WORKSPACE_ROOT_ENV, value),
        None => env::remove_var(crate::workspace::WORKSPACE_ROOT_ENV),
    }
    match previous_home {
        Some(value) => env::set_var("IDE_HOME", value),
        None => env::remove_var("IDE_HOME"),
    }
    fs::remove_dir_all(compiled).unwrap();
    fs::remove_dir_all(home).unwrap();
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn command_entry_points_remain_typed() {
    fn capabilities_command<
        F: std::future::Future<Output = Result<RefactorKitCapabilities, String>>,
    >(
        _: fn(tauri::AppHandle<tauri::Wry>) -> F,
    ) {
    }
    capabilities_command(super::get_refactorkit_capabilities::<tauri::Wry>);
    fn preview_command<F: std::future::Future<Output = Result<Value, String>>>(
        _: fn(PreviewRequest, tauri::AppHandle<tauri::Wry>) -> F,
    ) {
    }
    preview_command(super::preview_refactorkit_external_java_import::<tauri::Wry>);
    fn apply_command<F: std::future::Future<Output = Result<Value, String>>>(
        _: fn(ApplyRequest, tauri::AppHandle<tauri::Wry>) -> F,
    ) {
    }
    apply_command(super::apply_refactorkit_plan::<tauri::Wry>);
    fn discard_command<F: std::future::Future<Output = Result<Value, String>>>(
        _: fn(DiscardRequest, tauri::AppHandle<tauri::Wry>) -> F,
    ) {
    }
    discard_command(super::discard_refactorkit_plan::<tauri::Wry>);
    fn rollback_command<F: std::future::Future<Output = Result<Value, String>>>(
        _: fn(RollbackRequest, tauri::AppHandle<tauri::Wry>) -> F,
    ) {
    }
    rollback_command(super::rollback_refactorkit_transaction::<tauri::Wry>);
    let _: for<'a> fn(
        PreviewRefactoringRequest,
        State<'a, RefactorKitDaemonState>,
    ) -> Result<Value, String> = super::preview_refactorkit_refactoring;
    let _: for<'a> fn(
        ApplyRefactoringRequest,
        State<'a, RefactorKitDaemonState>,
    ) -> Result<Value, String> = super::apply_refactorkit_refactoring;
    let _: for<'a> fn(
        RollbackRefactoringRequest,
        State<'a, RefactorKitDaemonState>,
    ) -> Result<Value, String> = super::rollback_refactorkit_refactoring;
    let _: for<'a> fn(DiscardRequest, State<'a, RefactorKitDaemonState>) -> Result<Value, String> =
        super::discard_refactorkit_refactoring;
    let _: for<'a> fn(
        State<'a, RefactorKitDaemonState>,
        State<'a, SavedSnapshotSemanticState>,
    ) -> Result<(), String> = super::shutdown_refactorkit_daemon;
    let _: for<'a> fn(
        StartSavedSnapshotSemanticSessionRequest,
        State<'a, SavedSnapshotSemanticState>,
    ) -> Result<Value, SavedSnapshotSemanticError> =
        super::start_refactorkit_saved_snapshot_semantic_session;
    let _: for<'a> fn(
        StopSavedSnapshotSemanticSessionRequest,
        State<'a, SavedSnapshotSemanticState>,
    ) -> Result<Value, SavedSnapshotSemanticError> =
        super::stop_refactorkit_saved_snapshot_semantic_session;
    let _: for<'a> fn(
        SearchSavedSnapshotSymbolsRequest,
        State<'a, SavedSnapshotSemanticState>,
    ) -> Result<Value, SavedSnapshotSemanticError> =
        super::search_refactorkit_saved_snapshot_symbols;
    let _: for<'a> fn(
        ResolveSavedSnapshotDefinitionRequest,
        State<'a, SavedSnapshotSemanticState>,
    ) -> Result<Value, SavedSnapshotSemanticError> =
        super::resolve_refactorkit_saved_snapshot_definition;
}

#[test]
fn facade_is_thin_and_tauri_free_below_the_inbound_boundary() {
    let facade = include_str!("../refactorkit_daemon.rs");
    let registration = include_str!("../../lib.rs");
    // Command wrappers expose the Java editor, project, language-settings, navigation, source,
    // watch and engine endpoints while protocol and process work stay outside this boundary.
    assert_eq!(
        facade
            .lines()
            .filter(|line| line.trim() == "#[tauri::command]")
            .count(),
        29
    );
    // Keep the inbound facade bounded while placing source-command adapters at the Tauri boundary.
    assert!(facade.lines().count() < 550);
    let context_commands = include_str!("java_context_commands.rs");
    // Saved-source recovery, dependency-cycle inspection and its cancellation enter through this boundary.
    assert_eq!(
        context_commands
            .lines()
            .filter(|line| line.trim() == "#[tauri::command]")
            .count(),
        18
    );
    let source_commands = include_str!("java_source_commands.rs");
    assert_eq!(
        source_commands
            .lines()
            .filter(|line| line.trim() == "#[tauri::command]")
            .count(),
        6
    );
    for (boundary, command) in [
        (facade, "read_refactorkit_typescript_document_symbols"),
        (context_commands, "query_refactorkit_java_saved_symbols"),
        (context_commands, "cancel_refactorkit_java_saved_symbols"),
        (context_commands, "inspect_refactorkit_project_dependency_cycles"),
        (context_commands, "cancel_refactorkit_project_dependency_cycles"),
    ] {
        assert!(
            boundary.contains(&format!("fn {command}(")),
            "missing command {command}"
        );
        assert!(
            registration.contains(&format!("::{command},")),
            "unregistered command {command}"
        );
    }
    for forbidden in [
        concat!("std::process::", "Command"),
        concat!("Child", "Stdin"),
        concat!("workspace_", "root()"),
        concat!("serde_json::", "to_vec"),
        "languageKernel",
        "consumed_plans",
    ] {
        assert!(!facade.contains(forbidden), "facade contains {forbidden}");
    }

    for (name, module) in [
        (
            "java_editor_transaction",
            include_str!("java_editor_transaction.rs"),
        ),
        ("application", include_str!("application.rs")),
        ("capability_policy", include_str!("capability_policy.rs")),
        ("contract", include_str!("contract.rs")),
        ("path_policy", include_str!("path_policy.rs")),
        (
            "saved_snapshot_document_symbols",
            include_str!("saved_snapshot_semantic/document_symbols.rs"),
        ),
        ("java_saved_symbols", include_str!("java_saved_symbols.rs")),
        (
            "java_project_dependency_cycles",
            include_str!("java_project_dependency_cycles.rs"),
        ),
        (
            "saved_snapshot_semantic",
            include_str!("saved_snapshot_semantic.rs"),
        ),
        ("transport", include_str!("transport.rs")),
        ("java_navigation", include_str!("java_navigation.rs")),
        ("java_editor_diagnostics", include_str!("java_editor_diagnostics.rs")),
        ("java_entry_points", include_str!("java_entry_points.rs")),
        (
            "java_dependency_source",
            include_str!("java_dependency_source.rs"),
        ),
        (
            "java_editor_refactoring",
            include_str!("java_editor_refactoring.rs"),
        ),
        (
            "java_context_refactoring",
            include_str!("java_context_refactoring.rs"),
        ),
        (
            "java_project_context",
            include_str!("java_project_context.rs"),
        ),
    ] {
        assert!(!module.contains("tauri::"), "{name} depends on Tauri");
        assert!(
            !module.contains("#[tauri::command]"),
            "{name} exposes a Tauri command"
        );
    }
}

// ---------------------------------------------------------------------------
// General Java refactoring slice (REQ-IDE-REFACTORKIT-JAVA-REFACTORING-001)
// ---------------------------------------------------------------------------

fn refactor_target() -> RefactoringTarget {
    RefactoringTarget {
        kind: "class".into(),
        path: "src/main/java/example/Widget.java".into(),
        identity: "example.Widget".into(),
        selection: None,
    }
}

fn refactor_preview_request(workspace_id: &str) -> PreviewRefactoringRequest {
    PreviewRefactoringRequest {
        operation: RefactoringOperation::RenameClass,
        target: refactor_target(),
        authority: WorkspaceAuthority {
            workspace_id: workspace_id.into(),
            workspace_generation: 1,
        },
        selection_generation: 1,
        request_id: "refactor-request-1".into(),
    }
}

fn rich_refactoring_plan(status: &str) -> Value {
    json!({
        "planId": "refactor-plan-1",
        "operation": "rename-class",
        "status": status,
        "summary": "Rename Widget to WidgetV2",
        "confidence": 0.93,
        "riskLevel": "low",
        "risks": ["Affects call sites"],
        "evidence": [
            {"kind": "edit", "summary": "Update declaration"},
            {"kind": "edit", "summary": "Update references"}
        ],
        "affectedFiles": [{
            "change": "edit", "path": "src/main/java/example/Widget.java",
            "previousPath": null, "primary": true
        }],
        "renderedDiff": "--- a/src/main/java/example/Widget.java\n+++ b/src/main/java/example/Widget.java",
        "structuredDiff": [{
            "path": "src/main/java/example/Widget.java", "change": "edit",
            "hunks": [{"oldStart": 1, "oldLines": 1, "newStart": 1, "newLines": 1,
                "lines": ["-package example;", "+package example;"]}]
        }],
        "warnings": [],
        "diagnosticsAfterPreview": [],
        "conflicts": [],
        "refusalReasons": if status == "preview" { json!([]) } else { json!(["not ready"]) },
        "applyEligibility": {"eligible": status == "preview", "blockers": if status == "preview" { json!([]) } else { json!(["blocked"]) }},
        "staleness": {"stale": status == "stale", "reasons": if status == "stale" { json!(["changed"]) } else { json!([]) }},
        "provider": {"name": "refactorkit", "version": "0.5.0-SNAPSHOT"}
    })
}

#[test]
#[cfg(unix)]
fn duplicate_legacy_java_preview_cannot_replace_the_reviewed_plan() {
    let _lock = daemon_env_lock();
    let root = temp_workspace("duplicate-java-plan");
    let _registry = RegisteredTestWorkspace::new(&root);
    let previous_root = env::var_os(crate::workspace::WORKSPACE_ROOT_ENV);
    env::set_var(crate::workspace::WORKSPACE_ROOT_ENV, &root);
    let workspace_id = workspace_id_for_path(&root);
    let first = root.join("first.json");
    let second = root.join("second.json");
    for (id, path) in [(1, &first), (2, &second)] {
        fs::write(
            path,
            format!(
                "{}\n",
                json!({
                    "jsonrpc": "2.0", "id": id, "result": rich_refactoring_plan("preview")
                })
            ),
        )
        .unwrap();
    }
    let body = format!(
        "read line; cat '{}'; read line; cat '{}'; read line",
        first.display(),
        second.display()
    );
    let (mut session, script) = fake_session(&root, &body);
    session.workspace_id = workspace_id.clone();
    let state = RefactorKitDaemonState(std::sync::Mutex::new(Manager {
        session: Some(session),
        ..Manager::default()
    }));
    assert_eq!(
        preview_refactoring(refactor_preview_request(&workspace_id), &state).unwrap()["planId"],
        "refactor-plan-1"
    );
    assert_eq!(
        preview_refactoring(refactor_preview_request(&workspace_id), &state).unwrap_err(),
        PROTOCOL_FAILED
    );
    {
        let manager = state.0.lock().unwrap();
        assert!(manager.session.is_none());
        assert!(manager.plans.is_empty());
        assert!(manager.seen_daemon_plan_ids.contains("refactor-plan-1"));
    }
    match previous_root {
        Some(value) => env::set_var(crate::workspace::WORKSPACE_ROOT_ENV, value),
        None => env::remove_var(crate::workspace::WORKSPACE_ROOT_ENV),
    }
    fs::remove_file(script).unwrap();
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn general_refactoring_requests_are_closed_and_camel_case() {
    let target = json!({
        "kind": "class", "path": "src/main/java/example/Widget.java", "identity": "example.Widget"
    });
    let preview = json!({
        "operation": "rename-class", "target": target,
        "authority": {"workspaceId": "w", "workspaceGeneration": 2},
        "selectionGeneration": 3, "requestId": "r"
    });
    assert!(serde_json::from_value::<PreviewRefactoringRequest>(preview.clone()).is_ok());
    let mut extra = preview.clone();
    extra["target"]["package"] = json!("forbidden");
    assert!(serde_json::from_value::<PreviewRefactoringRequest>(extra).is_err());
    let mut bad_operation = preview;
    bad_operation["operation"] = json!("change-signature");
    assert!(
        serde_json::from_value::<PreviewRefactoringRequest>(bad_operation).is_err(),
        "non-canonical change-signature must be rejected"
    );

    let apply = json!({
        "planId": "plan-1", "operation": "rename-member", "target": target,
        "authority": {"workspaceId": "w", "workspaceGeneration": 2},
        "selectionGeneration": 3, "requestId": "r",
        "approval": {"approvalId": "a", "approvedPlanId": "plan-1", "approvedAt": "t"}
    });
    assert!(serde_json::from_value::<ApplyRefactoringRequest>(apply.clone()).is_ok());
    let mut extra_apply = apply;
    extra_apply["unexpected"] = json!(true);
    assert!(serde_json::from_value::<ApplyRefactoringRequest>(extra_apply).is_err());

    let rollback = json!({
        "transactionId": "tx-1", "operation": "safe-delete",
        "authority": {"workspaceId": "w", "workspaceGeneration": 2}, "requestId": "r"
    });
    assert!(serde_json::from_value::<RollbackRefactoringRequest>(rollback.clone()).is_ok());
    let mut extra_rollback = rollback;
    extra_rollback["force"] = json!(true);
    assert!(serde_json::from_value::<RollbackRefactoringRequest>(extra_rollback).is_err());

    for (operation, name) in [
        (
            RefactoringOperation::CreateMavenModule,
            "create-maven-module",
        ),
        (
            RefactoringOperation::CreateGradleModule,
            "create-gradle-module",
        ),
        (RefactoringOperation::RenameClass, "rename-class"),
        (RefactoringOperation::RenameMember, "rename-member"),
        (
            RefactoringOperation::RenameLocalVariable,
            "rename-local-variable",
        ),
        (RefactoringOperation::MoveClass, "move-class"),
        (RefactoringOperation::MoveSourceRoot, "move-source-root"),
        (
            RefactoringOperation::ChangeMethodSignature,
            "change-method-signature",
        ),
        (
            RefactoringOperation::RemoveMethodParameter,
            "remove-method-parameter",
        ),
        (RefactoringOperation::MakeStatic, "make-static"),
        (RefactoringOperation::MakePublic, "make-public"),
        (RefactoringOperation::ChangeFieldType, "change-field-type"),
        (RefactoringOperation::ExtractConstant, "extract-constant"),
        (RefactoringOperation::ExtractVariable, "extract-variable"),
        (RefactoringOperation::InlineMethod, "inline-method"),
        (RefactoringOperation::ExtractParameter, "extract-parameter"),
        (RefactoringOperation::ExtractField, "extract-field"),
        (RefactoringOperation::ExtractInterface, "extract-interface"),
        (
            RefactoringOperation::ExtractSuperclass,
            "extract-superclass",
        ),
        (RefactoringOperation::PullUpMember, "pull-up-member"),
        (RefactoringOperation::PushDownMember, "push-down-member"),
        (RefactoringOperation::MoveMember, "move-member"),
        (RefactoringOperation::EncapsulateField, "encapsulate-field"),
        (RefactoringOperation::SafeDelete, "safe-delete"),
    ] {
        assert_eq!(operation.as_str(), name);
        assert_eq!(serde_json::to_value(operation).unwrap(), json!(name));
        assert!(serde_json::from_value::<RefactoringOperation>(json!(name)).is_ok());
    }
}

#[test]
fn general_refactoring_params_are_exact_and_authority_free() {
    let target = refactor_target();
    assert_eq!(
        refactoring_preview_params("rename-class", &target),
        json!({
            "operation": "rename-class",
            "target": {
                "kind": "class",
                "path": "src/main/java/example/Widget.java",
                "identity": "example.Widget"
            }
        })
    );
    let with_selection = RefactoringTarget {
        selection: Some(RefactoringSelection { start: 10, end: 20 }),
        ..target.clone()
    };
    assert_eq!(
        refactoring_target_params(&with_selection),
        json!({
            "kind": "class", "path": "src/main/java/example/Widget.java",
            "identity": "example.Widget", "selection": {"start": 10, "end": 20}
        })
    );
    assert_eq!(
        refactoring_apply_params("plan-1"),
        json!({"planId": "plan-1"})
    );
    assert_eq!(
        refactoring_rollback_params("tx-1"),
        json!({"transactionId": "tx-1"})
    );
    assert_eq!(
        refactoring_discard_params("plan-1"),
        json!({"planId": "plan-1"})
    );
    let preview = refactoring_preview_params("rename-class", &target);
    for forbidden in [
        "workspaceId",
        "workspaceGeneration",
        "selectionGeneration",
        "requestId",
        "approval",
        "authority",
    ] {
        assert!(preview.get(forbidden).is_none());
    }
}

#[test]
fn general_refactoring_preview_statuses_are_normalized_without_apply_authority() {
    let root = temp_workspace("refactor-normalize");
    fs::write(
        root.join("src/main/java/example/Widget.java"),
        "package example; public class Widget {}",
    )
    .unwrap();
    let request = refactor_preview_request(&workspace_id_for_path(&root));
    for (wire, status) in [
        ("preview", "ready"),
        ("refused", "refused"),
        ("stale", "stale"),
        ("error", "error"),
    ] {
        let normalized =
            normalize_refactoring_preview(rich_refactoring_plan(wire), &root, &request).unwrap();
        assert_eq!(normalized["status"], status);
        assert_eq!(normalized["operation"], "rename-class");
        assert_eq!(normalized["grantsApplyAuthority"], false);
        assert_eq!(
            normalized.pointer("/target/path").and_then(Value::as_str),
            Some("src/main/java/example/Widget.java")
        );
        assert_eq!(
            normalized["authority"]["workspaceId"],
            request.authority.workspace_id
        );
        assert_eq!(
            normalized["selectionGeneration"],
            request.selection_generation
        );
        assert_eq!(normalized["risks"], json!(["Affects call sites"]));
        assert_eq!(
            normalized
                .pointer("/evidence/0/kind")
                .and_then(Value::as_str),
            Some("edit")
        );
        assert_eq!(
            normalized.pointer("/applyEligibility/eligible"),
            Some(&Value::Bool(status == "ready"))
        );
        assert!(normalized.get("code").is_none());
    }
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn general_refactoring_apply_outcomes_are_normalized_honestly() {
    let root = temp_workspace("refactor-apply");
    fs::write(
        root.join("src/main/java/example/Widget.java"),
        "package example; public class Widget {}",
    )
    .unwrap();
    let applied = json!({
        "planId": "refactor-plan-1", "operation": "rename-class", "outcome": "applied",
        "changedFiles": [{"change": "edit", "path": "src/main/java/example/Widget.java", "primary": true}],
        "primaryFile": "src/main/java/example/Widget.java", "diagnostics": [],
        "transactionId": "refactor-tx-1",
        "provider": {"name": "refactorkit", "version": "0.5.0-SNAPSHOT"}
    });
    let normalized =
        normalize_refactoring_apply(applied.clone(), &root, "refactor-plan-1", "rename-class")
            .unwrap();
    assert_eq!(normalized["outcome"], "applied");
    assert_eq!(normalized["transactionId"], "refactor-tx-1");

    for outcome in ["refused", "stale", "failed", "indeterminate"] {
        let raw = json!({
            "planId": "refactor-plan-1", "operation": "rename-class", "outcome": outcome,
            "changedFiles": [], "diagnostics": [],
            "provider": {"name": "refactorkit", "version": "0.5.0-SNAPSHOT"}
        });
        let normalized =
            normalize_refactoring_apply(raw, &root, "refactor-plan-1", "rename-class").unwrap();
        assert_eq!(normalized["outcome"], outcome);
        assert!(
            normalized.get("transactionId").is_none(),
            "{outcome} must not fabricate a transaction"
        );
    }

    let mut wrong_plan = applied.clone();
    wrong_plan["planId"] = json!("other-plan");
    assert!(
        normalize_refactoring_apply(wrong_plan, &root, "refactor-plan-1", "rename-class").is_err()
    );
    let mut wrong_operation = applied.clone();
    wrong_operation["operation"] = json!("move-class");
    assert!(
        normalize_refactoring_apply(wrong_operation, &root, "refactor-plan-1", "rename-class")
            .is_err()
    );
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn general_refactoring_rollback_is_normalized_and_correlated() {
    let root = temp_workspace("refactor-rollback");
    fs::write(
        root.join("src/main/java/example/Widget.java"),
        "package example; public class Widget {}",
    )
    .unwrap();
    let raw = json!({
        "transactionId": "tx-1", "rolledBack": true,
        "changedFiles": [{"change": "edit", "path": "src/main/java/example/Widget.java", "primary": true}],
        "conflicts": [{"kind": "reference", "summary": "External call site"}],
        "diagnostics": []
    });
    let normalized = normalize_refactoring_rollback(raw.clone(), &root, "tx-1").unwrap();
    assert_eq!(normalized["rolledBack"], true);
    assert_eq!(normalized["transactionId"], "tx-1");
    assert_eq!(
        normalized
            .pointer("/conflicts/0/kind")
            .and_then(Value::as_str),
        Some("reference")
    );
    let mut mismatch = raw;
    mismatch["transactionId"] = json!("tx-2");
    assert!(normalize_refactoring_rollback(mismatch, &root, "tx-1").is_err());
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn general_refactoring_capability_is_advertised_only_when_offered() {
    let mut advertised = complete_capabilities();
    advertised["javaRefactor"] = json!({
        "operations": ["rename-class","rename-member","rename-local-variable","move-class","change-method-signature","safe-delete"],
        "stability": "experimental", "preview": true, "apply": true, "rollback": true, "discard": true
    });
    advertised["methods"].as_array_mut().unwrap().extend(
        json!([
            {"name": "java.refactor.preview"}, {"name": "java.refactor.apply"},
            {"name": "java.refactor.rollback"}, {"name": "java.refactor.discard"}
        ])
        .as_array()
        .unwrap()
        .clone(),
    );

    let normalized = serde_json::to_value(available_managed_capabilities(
        normalize_server_capabilities(&advertised).unwrap(),
    ))
    .unwrap();
    assert_eq!(
        normalized.pointer("/generalRefactoring/supported"),
        Some(&json!(true))
    );
    assert_eq!(
        normalized.pointer("/generalRefactoring/operations"),
        Some(&json!([
            "rename-class",
            "rename-member",
            "rename-local-variable",
            "move-class",
            "change-method-signature",
            "safe-delete"
        ]))
    );
    for flag in ["preview", "apply", "rollback", "discard"] {
        assert_eq!(
            normalized.pointer(&format!("/generalRefactoring/{flag}")),
            Some(&json!(true))
        );
    }

    let absent = serde_json::to_value(available_managed_capabilities(
        normalize_server_capabilities(&complete_capabilities()).unwrap(),
    ))
    .unwrap();
    assert_eq!(
        absent.pointer("/generalRefactoring/supported"),
        Some(&json!(false))
    );
    assert!(absent.pointer("/generalRefactoring/reason").is_some());
    assert_eq!(
        absent.pointer("/generalRefactoring/operations"),
        Some(&json!([
            "rename-class",
            "rename-member",
            "rename-local-variable",
            "move-class",
            "change-method-signature",
            "safe-delete"
        ]))
    );

    let mut incomplete_operations = advertised.clone();
    incomplete_operations["javaRefactor"]["operations"] = json!(["rename-class"]);
    assert_eq!(
        normalize_server_capabilities(&incomplete_operations)
            .err()
            .as_deref(),
        Some(UNAVAILABLE)
    );
    let mut missing_method = advertised.clone();
    missing_method["methods"]
        .as_array_mut()
        .unwrap()
        .retain(|method| {
            method.get("name").and_then(Value::as_str) != Some("java.refactor.rollback")
        });
    assert_eq!(
        normalize_server_capabilities(&missing_method)
            .err()
            .as_deref(),
        Some(UNAVAILABLE)
    );
    let mut false_flag = advertised.clone();
    false_flag["javaRefactor"]["rollback"] = json!(false);
    assert_eq!(
        normalize_server_capabilities(&false_flag).err().as_deref(),
        Some(UNAVAILABLE)
    );
}

#[test]
fn refactoring_rollback_rejects_operation_mismatch_and_unknown_transaction() {
    let _lock = daemon_env_lock();
    let state = RefactorKitDaemonState::default();
    let root = canonical_workspace().unwrap();
    let _registry = RegisteredTestWorkspace::new(&root);
    let workspace_id = workspace_id_for_path(&root);
    {
        let mut manager = state.0.lock().unwrap();
        manager.transactions.insert(
            "tx-1".into(),
            TransactionGuard {
                workspace_id: workspace_id.clone(),
                workspace_generation: 1,
                operation: Some("rename-class".into()),
                rollback_files: vec![],
            },
        );
    }
    let authority = WorkspaceAuthority {
        workspace_id: workspace_id.clone(),
        workspace_generation: 1,
    };
    let mismatch = RollbackRefactoringRequest {
        transaction_id: "tx-1".into(),
        operation: RefactoringOperation::MoveClass,
        authority: authority.clone(),
        request_id: "r".into(),
    };
    assert_eq!(
        rollback_refactoring(mismatch, &state),
        Err("RefactorKit transaction operation mismatch.".to_string())
    );
    let unknown = RollbackRefactoringRequest {
        transaction_id: "tx-999".into(),
        operation: RefactoringOperation::RenameClass,
        authority,
        request_id: "r".into(),
    };
    assert_eq!(
        rollback_refactoring(unknown, &state),
        Err("RefactorKit transaction is stale or unknown.".to_string())
    );
}

#[cfg(unix)]
fn install_fixture_daemon(
    root: &Path,
    workspace_root: &Path,
    caps: &Value,
    preview: &Value,
    apply: &Value,
    rollback: &Value,
) -> PathBuf {
    fs::write(
        root.join("caps.json"),
        format!("{}\n", serde_json::to_string(caps).unwrap()),
    )
    .unwrap();
    fs::write(
        root.join("preview.json"),
        format!("{}\n", serde_json::to_string(preview).unwrap()),
    )
    .unwrap();
    fs::write(
        root.join("apply.json"),
        format!("{}\n", serde_json::to_string(apply).unwrap()),
    )
    .unwrap();
    fs::write(
        root.join("rollback.json"),
        format!("{}\n", serde_json::to_string(rollback).unwrap()),
    )
    .unwrap();
    let caps_path = root.join("caps.json").display().to_string();
    let preview_path = root.join("preview.json").display().to_string();
    let apply_path = root.join("apply.json").display().to_string();
    let rollback_path = root.join("rollback.json").display().to_string();
    let open = format!(
        "{{\"jsonrpc\":\"2.0\",\"id\":2,\"result\":{{\"root\":\"{}\"}}}}",
        workspace_root.display()
    );
    let discard = "{\"jsonrpc\":\"2.0\",\"id\":4,\"result\":{\"discarded\":true}}";
    let script = root.join(format!(
        "fixture-daemon-{}.sh",
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    let body = format!(
        "#!/bin/sh\nwhile read line; do\n  id=$(printf '%s' \"$line\" | sed -n 's/.*\"id\":\\([0-9]\\+\\)[^0-9].*/\\1/p')\n  case \"$id\" in\n    1) cat '{caps_path}' ;;\n    2) printf '%s\\n' '{open}' ;;\n    3) cat '{preview_path}' ;;\n    4) printf '%s\\n' '{discard}' ;;\n    5) sed -e 's/\"id\":3/\"id\":5/' -e 's/refactor-plan-1/refactor-plan-2/g' '{preview_path}' ;;\n    6) cat '{apply_path}' ;;\n    7) cat '{rollback_path}' ;;\n  esac\n done\n",
        caps_path = caps_path,
        preview_path = preview_path,
        apply_path = apply_path,
        rollback_path = rollback_path,
        open = open,
        discard = discard,
    );
    fs::write(&script, body).unwrap();
    use std::os::unix::fs::PermissionsExt;
    let mut permissions = fs::metadata(&script).unwrap().permissions();
    permissions.set_mode(0o700);
    fs::set_permissions(&script, permissions).unwrap();
    env::set_var("IDE_REFACTORKIT_DAEMON", &script);
    script
}

#[test]
#[cfg(unix)]
fn general_refactoring_preview_discard_apply_rollback_flow_with_fixture_peer() {
    let _lock = daemon_env_lock();
    let root = temp_workspace("refactor-flow");
    let workspace_root = canonical_workspace().unwrap();
    let _registry = RegisteredTestWorkspace::new(&workspace_root);
    let workspace_id = workspace_id_for_path(&workspace_root);

    let caps = json!({
        "id": 1, "jsonrpc": "2.0", "result": {
            "version": "0.5.0-SNAPSHOT", "apiVersion": "0.2",
            "protocol": "json-rpc-2.0", "transport": "stdio",
            "methods": [
                {"name": "refactor.apply"}, {"name": "refactor.discard"}, {"name": "patch.rollback"},
                {"name": "java.importExternalClass", "stability": "experimental", "features": {
                    "targetDirectory": true, "preview": true, "apply": true,
                    "discard": true, "rollback": true, "preservesLeadingSourceComments": true}},
                {"name": "java.refactor.preview"}, {"name": "java.refactor.apply"},
                {"name": "java.refactor.rollback"}, {"name": "java.refactor.discard"}
            ],
            "javaRefactor": {
                "operations": ["rename-class","rename-member","rename-local-variable","move-class","change-method-signature","safe-delete"],
                "stability": "experimental", "preview": true, "apply": true,
                "rollback": true, "discard": true
            }
        }
    });
    let preview = json!({
        "id": 3, "jsonrpc": "2.0", "result": {
            "planId": "refactor-plan-1", "operation": "rename-class", "status": "preview",
            "summary": "Rename Widget to WidgetV2", "confidence": 0.93, "riskLevel": "low",
            "risks": ["Affects call sites"],
            "evidence": [
                {"kind": "edit", "summary": "Update declaration"},
                {"kind": "edit", "summary": "Update references"}
            ],
            "affectedFiles": [{"change": "edit", "path": "src/main/java/example/Widget.java",
                "previousPath": null, "primary": true}],
            "renderedDiff": "--- a/src/main/java/example/Widget.java\n+++ b/src/main/java/example/Widget.java",
            "structuredDiff": [{"path": "src/main/java/example/Widget.java", "change": "edit",
                "hunks": [{"oldStart": 1, "oldLines": 1, "newStart": 1, "newLines": 1,
                    "lines": ["-package example;", "+package example;"]}]}],
            "warnings": [], "diagnosticsAfterPreview": [], "conflicts": [],
            "refusalReasons": [], "applyEligibility": {"eligible": true, "blockers": []},
            "staleness": {"stale": false, "reasons": []},
            "provider": {"name": "refactorkit", "version": "0.5.0-SNAPSHOT"}
        }
    });
    let apply = json!({
        "id": 6, "jsonrpc": "2.0", "result": {
            "planId": "refactor-plan-2", "operation": "rename-class", "outcome": "applied",
            "changedFiles": [{"change": "edit", "path": "src/main/java/example/Widget.java", "primary": true}],
            "primaryFile": "src/main/java/example/Widget.java", "diagnostics": [],
            "transactionId": "refactor-tx-1",
            "provider": {"name": "refactorkit", "version": "0.5.0-SNAPSHOT"}
        }
    });
    let rollback = json!({
        "id": 7, "jsonrpc": "2.0", "result": {
            "transactionId": "refactor-tx-1", "rolledBack": true,
            "changedFiles": [{"change": "edit", "path": "src/main/java/example/Widget.java", "primary": true}],
            "conflicts": [], "diagnostics": []
        }
    });
    let script = install_fixture_daemon(&root, &workspace_root, &caps, &preview, &apply, &rollback);

    let state = RefactorKitDaemonState::default();

    let previewed = preview_refactoring(refactor_preview_request(&workspace_id), &state).unwrap();
    assert_eq!(previewed["planId"], "refactor-plan-1");
    assert_eq!(previewed["operation"], "rename-class");
    assert_eq!(previewed["status"], "ready");
    assert_eq!(previewed["grantsApplyAuthority"], false);
    assert_eq!(
        previewed.pointer("/applyEligibility/eligible"),
        Some(&Value::Bool(true))
    );
    assert_eq!(previewed["authority"]["workspaceId"], workspace_id.clone());
    assert_eq!(previewed["selectionGeneration"], 1);

    let wrong_route = discard_refactorkit_plan(
        DiscardRequest {
            plan_id: "refactor-plan-1".into(),
            workspace_id: workspace_id.clone(),
            workspace_generation: 1,
            selection_generation: 1,
            request_id: "refactor-request-1".into(),
        },
        &state,
    );
    assert_eq!(
        wrong_route.unwrap_err(),
        "RefactorKit plan operation mismatch."
    );

    let approval = || ApprovalEvidence {
        approval_id: "approval-1".into(),
        approved_plan_id: "refactor-plan-1".into(),
        approved_at: "2026-07-13T00:00:00Z".into(),
    };
    assert_eq!(
        apply_refactorkit_plan(
            ApplyRequest {
                plan_id: "refactor-plan-1".into(),
                workspace_id: workspace_id.clone(),
                workspace_generation: 1,
                selection_generation: 1,
                request_id: "refactor-request-1".into(),
                approval: approval(),
            },
            &state,
        )
        .unwrap_err(),
        "RefactorKit plan operation mismatch."
    );

    // Model an import plan using the same peer: neither Java command may consume it.
    state
        .0
        .lock()
        .unwrap()
        .plans
        .get_mut("refactor-plan-1")
        .unwrap()
        .kind = PlanKind::ExternalJavaImport;
    assert_eq!(
        apply_refactoring(
            ApplyRefactoringRequest {
                plan_id: "refactor-plan-1".into(),
                operation: RefactoringOperation::RenameClass,
                target: refactor_target(),
                authority: WorkspaceAuthority {
                    workspace_id: workspace_id.clone(),
                    workspace_generation: 1,
                },
                selection_generation: 1,
                request_id: "refactor-request-1".into(),
                approval: approval(),
            },
            &state,
        )
        .unwrap_err(),
        "RefactorKit plan operation mismatch."
    );
    assert_eq!(
        discard_refactoring(
            DiscardRequest {
                plan_id: "refactor-plan-1".into(),
                workspace_id: workspace_id.clone(),
                workspace_generation: 1,
                selection_generation: 1,
                request_id: "refactor-request-1".into(),
            },
            &state,
        )
        .unwrap_err(),
        "RefactorKit plan operation mismatch."
    );
    state
        .0
        .lock()
        .unwrap()
        .plans
        .get_mut("refactor-plan-1")
        .unwrap()
        .kind = PlanKind::JavaRefactoring {
        operation: RefactoringOperation::RenameClass,
        target: refactor_target(),
    };

    let discarded = discard_refactoring(
        DiscardRequest {
            plan_id: "refactor-plan-1".into(),
            workspace_id: workspace_id.clone(),
            workspace_generation: 1,
            selection_generation: 1,
            request_id: "refactor-request-1".into(),
        },
        &state,
    )
    .unwrap();
    assert_eq!(discarded["discarded"], true);

    let mut second_preview = refactor_preview_request(&workspace_id);
    second_preview.target.selection = Some(RefactoringSelection { start: 2, end: 4 });
    let reviewed_target = second_preview.target.clone();
    let previewed2 = preview_refactoring(second_preview, &state).unwrap();
    assert_eq!(previewed2["status"], "ready");
    let request_counter = state.0.lock().unwrap().session.as_ref().unwrap().next_id;

    let apply_request = |operation, target| ApplyRefactoringRequest {
        plan_id: "refactor-plan-2".into(),
        operation,
        target,
        authority: WorkspaceAuthority {
            workspace_id: workspace_id.clone(),
            workspace_generation: 1,
        },
        selection_generation: 1,
        request_id: "refactor-request-1".into(),
        approval: ApprovalEvidence {
            approval_id: "approval-1".into(),
            approved_plan_id: "refactor-plan-2".into(),
            approved_at: "2026-07-13T00:00:00Z".into(),
        },
    };
    let mut targets = Vec::new();
    let mut target = reviewed_target.clone();
    target.identity = "example.OtherWidget".into();
    targets.push(target);
    let mut target = reviewed_target.clone();
    target.path = "src/main/java/example/OtherWidget.java".into();
    targets.push(target);
    let mut target = reviewed_target.clone();
    target.kind = "member".into();
    targets.push(target);
    let mut target = reviewed_target.clone();
    target.selection = Some(RefactoringSelection { start: 3, end: 4 });
    targets.push(target);
    let mut target = reviewed_target.clone();
    target.selection = Some(RefactoringSelection { start: 2, end: 5 });
    targets.push(target);
    let mut target = reviewed_target.clone();
    target.selection = None;
    targets.push(target);
    for target in targets {
        let error = apply_refactoring(
            apply_request(RefactoringOperation::RenameClass, target),
            &state,
        )
        .unwrap_err();
        assert_eq!(error, "RefactorKit plan target mismatch.");
    }
    assert_eq!(
        apply_refactoring(
            apply_request(RefactoringOperation::MoveClass, reviewed_target.clone()),
            &state,
        )
        .unwrap_err(),
        "RefactorKit plan operation mismatch."
    );
    assert_eq!(
        state.0.lock().unwrap().session.as_ref().unwrap().next_id,
        request_counter
    );

    // Exhausting preview history must not block an already reviewed Apply or rollback.
    state
        .0
        .lock()
        .unwrap()
        .seen_daemon_plan_ids
        .extend((0..65_536).map(|id| format!("historical-plan-{id}")));

    let applied = apply_refactoring(
        ApplyRefactoringRequest {
            plan_id: "refactor-plan-2".into(),
            operation: RefactoringOperation::RenameClass,
            target: reviewed_target,
            authority: WorkspaceAuthority {
                workspace_id: workspace_id.clone(),
                workspace_generation: 1,
            },
            selection_generation: 1,
            request_id: "refactor-request-1".into(),
            approval: ApprovalEvidence {
                approval_id: "approval-1".into(),
                approved_plan_id: "refactor-plan-2".into(),
                approved_at: "2026-07-13T00:00:00Z".into(),
            },
        },
        &state,
    )
    .unwrap();
    assert_eq!(applied["outcome"], "applied");
    assert_eq!(applied["transactionId"], "refactor-tx-1");

    let rolled_back = rollback_refactoring(
        RollbackRefactoringRequest {
            transaction_id: "refactor-tx-1".into(),
            operation: RefactoringOperation::RenameClass,
            authority: WorkspaceAuthority {
                workspace_id: workspace_id.clone(),
                workspace_generation: 1,
            },
            request_id: "refactor-request-3".into(),
        },
        &state,
    )
    .unwrap();
    assert_eq!(rolled_back["rolledBack"], true);
    assert_eq!(rolled_back["transactionId"], "refactor-tx-1");

    state.shutdown_all();
    env::remove_var("IDE_REFACTORKIT_DAEMON");
    fs::remove_file(&script).unwrap();
    fs::remove_dir_all(root).unwrap();
}

#[path = "rpc_responses_real_tests.rs"]
mod rpc_responses_real_tests;
