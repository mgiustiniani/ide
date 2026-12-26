use super::*;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

#[path = "java_reference_completeness_real_tests.rs"]
mod reference_completeness_real_tests;

const MAIN: &str = "package example;\npublic class Main { public int run() { String marker = \"😀\"; return new Helper().sum(1); } }\n";
const HELPER: &str = "package example;\npublic class Helper extends BaseHelper { public int sum(int value) { return value + 1; } public String sum(String value) { return value; } }\n";
const BASE: &str = "package example;\npublic class BaseHelper {}\n";
const MAIN_PATH: &str = "src/main/java/example/Main.java";
const HELPER_PATH: &str = "src/main/java/example/Helper.java";
const BASE_PATH: &str = "src/main/java/example/BaseHelper.java";

fn verification_context(schema: &str) -> ProjectContext {
    ProjectContext {
        project_path: "maven".into(),
        sdk_home: "/sdk".into(),
        maven_repository: String::new(),
        active_maven_profiles: Vec::new(),
        inactive_maven_profiles: Vec::new(),
        snapshot_hash: "a".repeat(64),
        context_hash: "b".repeat(64),
        context_schema_version: schema.into(),
        platform_identities: vec!["c".repeat(64)],
        gradle: None,
    }
}

fn stale_context_response(context: &ProjectContext) -> Value {
    json!({"schemaVersion":context.context_schema_version,"status":"refused","snapshotHash":"d".repeat(64),
        "contextHash":null,"analysis":null,"selectedSource":null,"sdk":[],"modules":[],"providers":[],"buildEvidence":[],
        "refusal":{"code":"java.context.snapshotStale","message":"Project inputs changed during context acquisition"}})
}

#[test]
fn kotlin_definition_toolchain_is_opt_in_and_requires_an_advertised_saved_gradle_definition() {
    let fixture = Fixture::new();
    let mut request = fixture.request("definition");
    let capability = json!({
        "methods":[{"name":"intelligence.query","features":{"kotlinDefinitionToolchain":true}}]
    });
    assert!(!supports_kotlin_definition(&request, &capability));
    let property_capability = json!({
        "methods":[{"name":"intelligence.query","features":{"javaSavedUpstreamKotlinPropertyDefinition":true}}]
    });
    let jvm_static_capability = json!({
        "methods":[{"name":"intelligence.query","features":{(KOTLIN_JVM_STATIC_DEFINITION):true}}]
    });
    let jvm_static_draft_capability = json!({
        "methods":[{"name":"intelligence.query","features":{(KOTLIN_JVM_STATIC_DRAFT_DEFINITION):true}}]
    });
    assert!(!supports_saved_kotlin_definition(
        &request,
        &property_capability,
        KOTLIN_PROPERTY_DEFINITION
    ));
    assert!(!supports_saved_kotlin_definition(
        &request,
        &jvm_static_capability,
        KOTLIN_JVM_STATIC_DEFINITION
    ));
    request.project_context = Some(verification_context("java-project-context-v7"));
    assert!(supports_saved_kotlin_definition(
        &request,
        &property_capability,
        KOTLIN_PROPERTY_DEFINITION
    ));
    assert!(supports_saved_kotlin_definition(
        &request,
        &jvm_static_capability,
        KOTLIN_JVM_STATIC_DEFINITION
    ));
    assert!(!supports_draft_kotlin_jvm_static_definition(
        &request,
        &jvm_static_draft_capability
    ));
    assert!(!supports_saved_kotlin_definition(
        &request,
        &property_capability,
        KOTLIN_JVM_STATIC_DEFINITION
    ));
    assert!(!supports_kotlin_definition(&request, &capability));
    let mut context = verification_context("java-project-context-v3");
    context.gradle = Some(
        serde_json::from_value(json!({
            "executable":"/tools/gradle","userHome":"","projectProperties":{}
        }))
        .unwrap(),
    );
    request.project_context = Some(context);
    assert!(supports_kotlin_definition(&request, &capability));
    assert!(!supports_kotlin_definition(
        &request,
        &json!({"methods":[]})
    ));
    request.editor_overlay = Some(EditorOverlay { documents: vec![] });
    assert!(!supports_kotlin_definition(&request, &capability));
    assert!(!supports_saved_kotlin_definition(
        &request,
        &property_capability,
        KOTLIN_PROPERTY_DEFINITION
    ));
    assert!(!supports_saved_kotlin_definition(
        &request,
        &jvm_static_capability,
        KOTLIN_JVM_STATIC_DEFINITION
    ));
    assert!(supports_draft_kotlin_jvm_static_definition(
        &request,
        &jvm_static_draft_capability
    ));
    assert!(!supports_draft_kotlin_jvm_static_definition(
        &request,
        &jvm_static_capability
    ));
    request.editor_overlay = None;
    request.kind = "references".into();
    assert!(!supports_kotlin_definition(&request, &capability));
    assert!(!supports_saved_kotlin_definition(
        &request,
        &jvm_static_capability,
        KOTLIN_JVM_STATIC_DEFINITION
    ));

    let sdk = fixture.root.join("jdk");
    let compiler = fixture.root.join("compiler.jar");
    let dependency = fixture.root.join("dependency.jar");
    fs::write(&compiler, []).unwrap();
    fs::write(&dependency, []).unwrap();
    let classpath = std::env::join_paths([&dependency]).unwrap();
    assert_eq!(kotlin_definition_toolchain(&sdk, None, None).unwrap(), None);
    assert!(kotlin_definition_toolchain(&sdk, Some(compiler.as_os_str()), None).is_err());
    assert!(
        kotlin_definition_toolchain(&sdk, Some(OsStr::new("compiler.jar")), Some(&classpath))
            .is_err()
    );
    assert_eq!(
        kotlin_definition_toolchain(&sdk, Some(compiler.as_os_str()), Some(&classpath)).unwrap(),
        Some(json!({"jdkHome":sdk,"compilerJar":compiler,"compilerClasspath":[dependency]})),
    );
}

#[test]
fn typed_snapshot_refusal_is_distinct_from_current_context_and_untrusted_context_failures() {
    let context = verification_context("java-project-context-v7");
    let stale = stale_context_response(&context);
    assert_eq!(
        context_verification_result(&stale, &context).unwrap(),
        ContextVerification::SnapshotStale
    );
    let valid = json!({"schemaVersion":context.context_schema_version,"status":"available","snapshotHash":context.snapshot_hash,
        "contextHash":context.context_hash,"sdk":[{"identitySha256":context.platform_identities[0]}]});
    assert_eq!(
        context_verification_result(&valid, &context).unwrap(),
        ContextVerification::Current
    );
    for field in ["schemaVersion", "snapshotHash", "contextHash"] {
        let mut changed = valid.clone();
        changed[field] = json!("wrong");
        assert!(context_verification_result(&changed, &context).is_err());
    }
    let mut sdk = valid;
    sdk["sdk"][0]["identitySha256"] = json!("e".repeat(64));
    assert!(context_verification_result(&sdk, &context).is_err());
    let invalid = [
        ("schemaVersion", json!("java-project-context-v6")),
        ("snapshotHash", json!("invalid")),
        ("snapshotHash", json!(context.snapshot_hash)),
        ("status", json!("partial")),
        ("contextHash", json!(context.context_hash)),
        ("analysis", json!({"backend":"unexpected"})),
        ("selectedSource", json!({"path":"Source.java"})),
        (
            "sdk",
            json!([{"identitySha256":context.platform_identities[0]}]),
        ),
        ("modules", json!([{}])),
        ("providers", json!([{}])),
        ("buildEvidence", json!([{}])),
        (
            "refusal",
            json!({"code":"java.context.other","message":"not a snapshot refusal"}),
        ),
        (
            "refusal",
            json!({"code":"java.context.snapshotStale","message":"x".repeat(4097)}),
        ),
        (
            "refusal",
            json!({"code":"java.context.snapshotStale","message":""}),
        ),
    ];
    for (field, value) in invalid {
        let mut changed = stale.clone();
        changed[field] = value;
        assert!(
            context_verification_result(&changed, &context).is_err(),
            "{changed}"
        );
    }
    for field in ["sdk", "modules", "providers", "buildEvidence"] {
        let mut missing = stale.clone();
        missing.as_object_mut().unwrap().remove(field);
        assert!(context_verification_result(&missing, &context).is_err());
    }
}

#[test]
fn typed_query_snapshot_refusal_requires_correlated_request_and_no_navigation_evidence() {
    let fixture = Fixture::new();
    let mut request = fixture.request("mutationSelection");
    let context = verification_context("java-project-context-v2");
    let snapshot_hash = context.snapshot_hash.clone();
    let refusal = json!({
        "schemaVersion":1,
        "status":"refused",
        "requestId":request.request_id,
        "kind":request.kind,
        "snapshotHash":"d".repeat(64),
        "indexGeneration":4,
        "error":{"code":"java.context.snapshotStale","message":"Project inputs changed"}
    });
    assert!(!navigation_reports_stale_snapshot(
        &refusal,
        &request,
        &snapshot_hash,
        3
    ));
    request.project_context = Some(context);
    assert!(navigation_reports_stale_snapshot(
        &refusal,
        &request,
        &snapshot_hash,
        3
    ));
    for (key, value) in [
        ("requestId", json!("another-request")),
        ("kind", json!("definition")),
        ("indexGeneration", json!(2)),
        ("snapshotHash", json!(snapshot_hash)),
        ("locations", json!([{"path":MAIN_PATH}])),
        ("selection", json!({"path":MAIN_PATH})),
        (
            "error",
            json!({"code":"java.context.snapshotStale","message":""}),
        ),
    ] {
        let mut invalid = refusal.clone();
        invalid[key] = value;
        assert!(
            !navigation_reports_stale_snapshot(&invalid, &request, &snapshot_hash, 3),
            "{invalid}"
        );
    }
}

#[test]
fn saved_input_recovery_retires_only_read_only_sdk_contexts_and_never_admits_editor_plans() {
    let fixture = Fixture::new();
    let mut request = fixture.request("definition");
    assert!(saved_inputs_refusal(&request, "source changed").is_err());
    request.project_context = Some(verification_context("java-project-context-v7"));
    let refusal = saved_inputs_refusal(&request, "source changed").unwrap();
    assert_eq!(refusal["status"], "refused");
    assert_eq!(refusal["projectContextRetired"], true);
    assert!(refusal.get("locations").is_none());
    assert!(refusal.get("editorPreview").is_none());
    for mutation_mode in [None, Some("durable-editor-owned")] {
        request.editor_refactoring = Some(serde_json::from_value(json!({
            "operation":"format-file", "target":{"kind":"file","path":MAIN_PATH,"identity":"@cursor"},
            "selectionGeneration":1, "mutationMode":mutation_mode,
        })).unwrap());
        assert!(saved_inputs_refusal(&request, "source changed").is_err());
    }
}

#[test]
fn navigation_context_verification_preserves_v7_scope_and_pins_current_authority() {
    let context = verification_context("java-project-context-v7");
    let selected = (
        "project.context.v7".into(),
        json!({
            "providerId":"maven-effective-v1", "moduleId":"app", "sourceSetId":"main",
            "sourceRelativePath":"pkg/Runner.java", "expectedSnapshotHash":"old",
            "expectedContextHash":"old", "sdkHome":"/old-sdk"
        }),
    );
    let (method, params) =
        navigation_context_verification_request(&context, Path::new("/sdk"), Some(&selected))
            .unwrap();
    assert_eq!(method, "project.context.v7");
    assert_eq!(params["providerId"], "maven-effective-v1");
    assert_eq!(params["moduleId"], "app");
    assert_eq!(params["sourceSetId"], "main");
    assert_eq!(params["sourceRelativePath"], "pkg/Runner.java");
    assert_eq!(params["sdkHome"], "/sdk");
    assert_eq!(params["expectedSnapshotHash"], context.snapshot_hash);
    assert_eq!(params["expectedContextHash"], context.context_hash);
}

#[test]
fn navigation_aggregate_verification_uses_supported_fields_and_preserves_required_facts() {
    let context = verification_context("java-project-context-v3");
    let selected = (
        "project.context.aggregate".into(),
        json!({"sdkHome":"/old-sdk", "expectedSnapshotHash":"old", "requiredFacts":["runtime"]}),
    );
    let (method, params) =
        navigation_context_verification_request(&context, Path::new("/sdk"), Some(&selected))
            .unwrap();
    assert_eq!(method, "project.context.aggregate");
    assert_eq!(
        params,
        json!({"sdkHome":"/sdk", "expectedSnapshotHash":context.snapshot_hash,
        "requiredFacts":["runtime"]})
    );
}

#[test]
fn navigation_context_verification_never_downgrades_versioned_contexts() {
    for schema in [
        "java-project-context-v3",
        "java-project-context-v4",
        "java-project-context-v5",
        "java-project-context-v6",
        "java-project-context-v7",
    ] {
        let context = verification_context(schema);
        assert!(
            navigation_context_verification_request(&context, Path::new("/sdk"), None).is_err()
        );
        let legacy = ("project.context".into(), json!({}));
        assert!(navigation_context_verification_request(
            &context,
            Path::new("/sdk"),
            Some(&legacy)
        )
        .is_err());
    }
}

#[test]
fn navigation_context_verification_keeps_the_legacy_route_for_v1_and_v2() {
    for schema in ["java-project-context-v1", "java-project-context-v2"] {
        let context = verification_context(schema);
        let (method, params) =
            navigation_context_verification_request(&context, Path::new("/sdk"), None).unwrap();
        assert_eq!(method, "project.context");
        assert_eq!(params["expectedSnapshotHash"], context.snapshot_hash);
        assert_eq!(params["expectedContextHash"], context.context_hash);
    }
}

struct Fixture {
    root: PathBuf,
    binding: CurrentWorkspaceBinding,
    state: JavaNavigationState,
}
impl Fixture {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!(
            "ide-java-navigation-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(root.join("src/main/java/example")).unwrap();
        fs::write(root.join(MAIN_PATH), MAIN).unwrap();
        fs::write(root.join(HELPER_PATH), HELPER).unwrap();
        fs::write(root.join(BASE_PATH), BASE).unwrap();
        fs::write(root.join("pom.xml"), "<project><modelVersion>4.0.0</modelVersion><groupId>example</groupId><artifactId>navigation</artifactId><version>1</version><properties><maven.compiler.release>21</maven.compiler.release></properties></project>").unwrap();
        let registry = root.join("registry.json");
        crate::commands::workspace_registry::ensure_workspace_at(&root, &registry).unwrap();
        let binding = current_workspace_binding_at(&root, &registry).unwrap();
        Self {
            root,
            binding,
            state: JavaNavigationState::default(),
        }
    }
    fn request(&self, kind: &str) -> JavaNavigationRequest {
        let line = MAIN.lines().nth(1).unwrap();
        let character = line[..line.find("sum(1)").unwrap()].encode_utf16().count() as u64;
        let mut value = json!({"workspaceId": self.binding.workspace_id, "generation": 1, "requestId": format!("test-{kind}"), "kind": kind,
            "document": {"path": MAIN_PATH, "text": MAIN, "version": 7}, "position": {"line": 1, "character": character}, "includeDeclaration": true,
            "limit": if kind == "definition" || kind == "typeDefinition" {1} else if kind == "typeHierarchy" || kind == "implementations" {200} else if kind == "callHierarchy" {500} else {1000}});
        if kind == "typeHierarchy" {
            value["direction"] = json!("supertypes");
        } else if kind == "callHierarchy" {
            value["direction"] = json!("incoming");
        }
        serde_json::from_value(value).unwrap()
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        self.state.shutdown_all();
        let _ = fs::remove_dir_all(&self.root);
    }
}

#[test]
fn provider_rpc_failures_report_the_required_recovery_action() {
    use super::super::transport::SessionCallErrorKind;

    assert!(rpc_failure_message(SessionCallErrorKind::Session, true)
        .contains("synchronize the Java project and retry"));
    assert!(rpc_failure_message(SessionCallErrorKind::Protocol, true)
        .contains("invalid Java navigation response"));
    assert!(
        rpc_failure_message(SessionCallErrorKind::RequestTooLarge, true)
            .contains("Reduce the unsaved Java overlay")
    );
    assert!(rpc_failure_message(SessionCallErrorKind::Rejected, true)
        .contains("synchronize the Java project and retry"));
    assert!(rpc_failure_message(SessionCallErrorKind::Session, false).contains("retry the query"));
}

#[test]
fn provider_refusal_preserves_a_bounded_typed_reason_code() {
    let fixture = Fixture::new();
    let request = fixture.request("definition");
    let raw = json!({
        "schemaVersion": 1,
        "requestId": request.request_id,
        "kind": request.kind,
        "status": "refused",
        "snapshotHash": "a".repeat(64),
        "indexGeneration": 2,
        "error": {
            "code": "java.context.sourceAnalysisUnqualified",
            "message": "Build metadata is available, but Java source analysis is unqualified for this context"
        }
    });

    let normalized = normalize(
        raw,
        &request,
        &fixture.root,
        &"a".repeat(64),
        1,
        &digest(MAIN.as_bytes()),
        "0.7.0",
    )
    .unwrap();
    assert_eq!(normalized["status"], "refused");
    assert_eq!(
        normalized["refusalCode"],
        "java.context.sourceAnalysisUnqualified"
    );

    let malformed = json!({
        "schemaVersion": 1,
        "requestId": request.request_id,
        "kind": request.kind,
        "status": "refused",
        "snapshotHash": "a".repeat(64),
        "indexGeneration": 2,
        "error": {"code": "java.context/sourceAnalysis", "message": "Unqualified"}
    });
    let normalized_without_code = normalize(
        malformed,
        &request,
        &fixture.root,
        &"a".repeat(64),
        1,
        &digest(MAIN.as_bytes()),
        "0.7.0",
    )
    .unwrap();
    assert!(normalized_without_code.get("refusalCode").is_none());
}

#[test]
fn internal_json_rpc_error_refuses_only_the_query_and_preserves_selected_context() {
    use super::super::transport::{SessionCallError, SessionCallErrorKind};

    let fixture = Fixture::new();
    let mut request = fixture.request("definition");
    request.project_context = Some(
        serde_json::from_value(json!({
            "projectPath": "",
            "sdkHome": "/configured-jdk",
            "mavenRepository": "/repository",
            "activeMavenProfiles": [],
            "inactiveMavenProfiles": [],
            "snapshotHash": "a".repeat(64),
            "contextHash": "c".repeat(64),
            "platformIdentities": ["d".repeat(64)]
        }))
        .unwrap(),
    );
    let error = SessionCallError {
        kind: SessionCallErrorKind::Rejected,
        rpc_code: Some(JSON_RPC_INTERNAL_ERROR),
        rpc_message: None,
        rpc_refusal_code: None,
    };

    let response = recoverable_query_error(&request, &error).unwrap();
    assert_eq!(response["status"], "refused");
    assert!(response.get("projectContextRetired").is_none());
    assert!(response["message"]
        .as_str()
        .unwrap()
        .contains("retry the query"));

    let unrelated_rpc_error = SessionCallError {
        rpc_code: Some(-32602),
        ..error
    };
    assert!(recoverable_query_error(&request, &unrelated_rpc_error).is_none());
}

#[test]
fn selected_context_refusal_reports_retirement_only_when_context_was_selected() {
    let fixture = Fixture::new();
    let message = "The Java project session was retired.";
    let mut request = fixture.request("definition");

    let no_context = selected_context_refusal(&request, message, true);
    assert_eq!(no_context["status"], "refused");
    assert!(no_context.get("projectContextRetired").is_none());

    request.project_context = Some(
        serde_json::from_value(json!({
            "projectPath": "",
            "sdkHome": "/configured-jdk",
            "mavenRepository": "/repository",
            "activeMavenProfiles": [],
            "inactiveMavenProfiles": [],
            "snapshotHash": "a".repeat(64),
            "contextHash": "c".repeat(64),
            "platformIdentities": ["d".repeat(64)]
        }))
        .unwrap(),
    );

    let retired = selected_context_refusal(&request, message, true);
    assert_eq!(retired["projectContextRetired"], true);
    let exited_session = selected_context_refusal(
        &request,
        super::super::java_project_context::SESSION_RETIRED_MESSAGE,
        false,
    );
    assert_eq!(exited_session["projectContextRetired"], true);
    let changed_maven_runtime = selected_context_refusal(
        &request,
        super::super::java_project_context::MAVEN_RUNTIME_CHANGED_MESSAGE,
        false,
    );
    assert_eq!(changed_maven_runtime["projectContextRetired"], true);
    let still_selected = selected_context_refusal(&request, message, false);
    assert!(still_selected.get("projectContextRetired").is_none());
}

#[test]
fn longer_definition_cancellation_is_limited_to_cooperative_java_sdk_overlays() {
    let fixture = Fixture::new();
    let mut request = fixture.request("definition");
    request.project_context = Some(verification_context("java-project-context-v2"));
    let capabilities = json!({
        "methods": [{"name": "intelligence.query", "features": {"cooperativeCancellation": true}}]
    });
    assert_eq!(navigation_cancellation_grace(&request, &capabilities, false), CANCELLATION_ACK_TIMEOUT);
    request.editor_overlay = Some(EditorOverlay {
        documents: vec![Document { path: MAIN_PATH.into(), text: MAIN.into(), version: 1 }],
    });
    assert_eq!(navigation_cancellation_grace(&request, &capabilities, false), Duration::from_secs(3));
    assert_eq!(navigation_cancellation_grace(&request, &json!({}), false), CANCELLATION_ACK_TIMEOUT);
    assert_eq!(navigation_cancellation_grace(&request, &capabilities, true), CANCELLATION_ACK_TIMEOUT);
    let mut mixed = request.clone();
    mixed.editor_overlay.as_mut().unwrap().documents.push(Document {
        path: "Peer.kt".into(), text: "class Peer".into(), version: 1,
    });
    assert_eq!(navigation_cancellation_grace(&mixed, &capabilities, false), CANCELLATION_ACK_TIMEOUT);
    let mut usages = request.clone();
    usages.kind = "references".into();
    assert_eq!(navigation_cancellation_grace(&usages, &capabilities, false), CANCELLATION_ACK_TIMEOUT);
    request.project_context = None;
    assert_eq!(navigation_cancellation_grace(&request, &capabilities, false), CANCELLATION_ACK_TIMEOUT);
}

#[test]
fn cancellation_requires_the_exact_workspace_generation_and_request_id() {
    let fixture = Fixture::new();
    let request = fixture.request("definition");
    let (cancelled, registration) = fixture.state.2.register(&request).unwrap();

    assert!(!fixture
        .state
        .2
        .cancel(&request.workspace_id, 2, &request.request_id));
    assert!(!fixture
        .state
        .2
        .cancel(&request.workspace_id, request.generation, "another-request"));
    assert!(!cancelled.load(Ordering::SeqCst));
    assert!(fixture.state.2.cancel(
        &request.workspace_id,
        request.generation,
        &request.request_id
    ));
    assert!(cancelled.load(Ordering::SeqCst));

    drop(registration);
    assert!(!fixture.state.2.cancel(
        &request.workspace_id,
        request.generation,
        &request.request_id
    ));
}

fn definition_raw(request: &JavaNavigationRequest) -> Value {
    json!({"schemaVersion": 1, "requestId": request.request_id, "kind": request.kind, "status": "ready",
        "snapshotHash": "a".repeat(64), "indexGeneration": 2, "providerId": "java-jdt-bindings-v1", "backend": BACKEND,
        "evidence": "compiler", "completeness": "semantic", "provenanceHash": "b".repeat(64),
        "cache": nav_cache(),
        "sourceAuthority": {"kind": "saved-snapshot", "path": MAIN_PATH, "contentSha256": digest(MAIN.as_bytes())},
        "locations": [{"path": HELPER_PATH, "range": {"start": {"line": 1, "character": 33}, "end": {"line": 1, "character": 36}}}]})
}

#[test]
fn java_to_kotlin_property_navigation_requires_the_attested_name_and_saved_bytes() {
    let fixture = Fixture::new();
    let mut request = fixture.request("definition");
    let context = verification_context("java-project-context-v7");
    request.project_context = Some(context.clone());
    let path = "src/main/java/example/Values.kt";
    let text = "package example\n/* 😀 */ var amount = 1\n";
    fs::write(fixture.root.join(path), text).unwrap();
    let mut raw = definition_raw(&request);
    raw["contextSchemaVersion"] = json!(context.context_schema_version);
    raw["contextHash"] = json!(context.context_hash);
    raw["platformIdentities"] = json!(context.platform_identities);
    raw["definitionOrigin"] = json!("upstream-kotlin-source");
    raw["definitionContentSha256"] = json!({(path):digest(text.as_bytes())});
    raw["locations"] = json!([{"path":path,
        "range":{"start":{"line":1,"character":13},"end":{"line":1,"character":19}}}]);
    raw["kotlinPropertyIdentity"] = json!({"kind":"property","ownerBinaryName":"example.ValuesKt",
        "propertyName":"amount","descriptor":"I","symbolId":"verified-amount"});
    raw["propertyDeclarationKind"] = json!("top-level");
    raw["propertyMutability"] = json!("var");
    raw["accessKind"] = json!("write");
    raw["downstreamMainScope"] = json!({"buildModelProviderId":"maven-effective-v1","ownerModuleId":"lib",
        "ownerSourceSetId":"main","consumerModuleId":"app","javaSourceSetId":"main","kotlinSourceSetId":"main"});
    let validate = |raw| {
        normalize(
            raw,
            &request,
            &fixture.root,
            &context.snapshot_hash,
            2,
            &digest(MAIN.as_bytes()),
            "0.8.0",
        )
    };
    assert_eq!(validate(raw.clone()).unwrap()["savedKotlinPropertyDefinition"], true);
    raw["definitionOrigin"] = json!("local-kotlin-source");
    assert!(validate(raw.clone()).is_err());
    raw.as_object_mut().unwrap().remove("downstreamMainScope");
    assert_eq!(validate(raw.clone()).unwrap()["savedKotlinPropertyDefinition"], true);
    raw["propertyMutability"] = json!("val");
    assert!(validate(raw.clone()).is_err());
    raw["accessKind"] = json!("read");
    assert_eq!(validate(raw.clone()).unwrap()["savedKotlinPropertyDefinition"], true);
    raw["kotlinPropertyIdentity"]["descriptor"] = json!("J");
    assert!(validate(raw.clone()).is_err());
    raw["kotlinPropertyIdentity"]["descriptor"] = json!("I");
    raw["locations"][0]["range"]["start"]["character"] = json!(12);
    assert!(validate(raw.clone()).is_err());
    raw["locations"][0]["range"]["start"]["character"] = json!(13);
    fs::write(fixture.root.join(path), format!("{text}\n")).unwrap();
    assert!(validate(raw).is_err());
}

#[test]
fn java_to_kotlin_function_navigation_requires_the_attested_scope_name_and_saved_bytes() {
    let fixture = Fixture::new();
    let mut request = fixture.request("definition");
    let context = verification_context("java-project-context-v7");
    request.project_context = Some(context.clone());
    let path = "src/main/java/example/Values.kt";
    let text = "package example\n/* 😀 */ fun answer() = 1\n";
    fs::write(fixture.root.join(path), text).unwrap();
    let mut raw = definition_raw(&request);
    raw["contextSchemaVersion"] = json!(context.context_schema_version);
    raw["contextHash"] = json!(context.context_hash);
    raw["platformIdentities"] = json!(context.platform_identities);
    raw["definitionOrigin"] = json!("upstream-kotlin-source");
    raw["definitionContentSha256"] = json!({(path):digest(text.as_bytes())});
    raw["locations"] = json!([{"path":path,
        "range":{"start":{"line":1,"character":13},"end":{"line":1,"character":19}}}]);
    raw["functionDeclarationKind"] = json!("top-level");
    raw["jvmIdentity"] = json!({"kind":"callable","ownerBinaryName":"example.ValuesKt",
        "memberName":"answer","descriptor":"()I"});
    raw["downstreamMainScope"] = json!({"buildModelProviderId":"maven-effective-v1","ownerModuleId":"lib",
        "ownerSourceSetId":"main","consumerModuleId":"app","javaSourceSetId":"main","kotlinSourceSetId":"main"});
    let validate = |raw| {
        normalize(
            raw,
            &request,
            &fixture.root,
            &context.snapshot_hash,
            2,
            &digest(MAIN.as_bytes()),
            "0.8.0",
        )
    };
    assert_eq!(validate(raw.clone()).unwrap()["savedKotlinFunctionDefinition"], true);
    raw["definitionOrigin"] = json!("local-kotlin-source");
    assert!(validate(raw.clone()).is_err());
    raw.as_object_mut().unwrap().remove("downstreamMainScope");
    assert_eq!(validate(raw.clone()).unwrap()["savedKotlinFunctionDefinition"], true);
    raw["functionDeclarationKind"] = json!("member");
    assert_eq!(validate(raw.clone()).unwrap()["savedKotlinFunctionDefinition"], true);
    raw["functionDeclarationKind"] = json!("top-level-extension");
    assert!(validate(raw.clone()).is_err());
    raw["jvmIdentity"]["descriptor"] = json!("(Ljava/lang/String;I)I");
    assert_eq!(validate(raw.clone()).unwrap()["savedKotlinFunctionDefinition"], true);
    raw["locations"][0]["range"]["start"]["character"] = json!(12);
    assert!(validate(raw.clone()).is_err());
    raw["locations"][0]["range"]["start"]["character"] = json!(13);
    fs::write(fixture.root.join(path), format!("{text}\n")).unwrap();
    assert!(validate(raw).is_err());
}

#[test]
fn java_test_definition_requires_evidence_and_the_captured_kotlin_destination() {
    let fixture = Fixture::new();
    let mut request = fixture.request("definition");
    let context = verification_context("java-project-context-v7");
    request.project_context = Some(context.clone());
    let path = "src/test/kotlin/example/Answers.kt";
    let file = fixture.root.join(path);
    fs::create_dir_all(file.parent().unwrap()).unwrap();
    fs::write(&file, "fun answer() = 41\n").unwrap();
    let draft = "\nfun /* 😀 */ answer() = 42\n";
    let start = "fun /* 😀 */ ".encode_utf16().count();
    request.editor_overlay = Some(EditorOverlay {
        documents: vec![
            Document { path: MAIN_PATH.into(), text: MAIN.into(), version: 12 },
            Document { path: path.into(), text: draft.into(), version: 21 },
        ],
    });
    let mut raw = definition_raw(&request);
    raw["contextSchemaVersion"] = json!(context.context_schema_version);
    raw["contextHash"] = json!(context.context_hash);
    raw["platformIdentities"] = json!(context.platform_identities);
    raw["providerSnapshotHash"] = json!("f".repeat(64));
    raw["sourceAuthority"] = json!({"kind":"immutable-editor-overlay","baseSnapshotHash":context.snapshot_hash,
        "overlayHash":"e".repeat(64),"documents":[
            {"path":MAIN_PATH,"version":12,"contentSha256":digest(MAIN.as_bytes())},
            {"path":path,"version":21,"contentSha256":digest(draft.as_bytes())},
        ]});
    raw["sourceSetKind"] = json!("test");
    raw["javaEvidence"] = json!("saved-main-source-classes");
    raw["definitionOrigin"] = json!("local-kotlin-draft");
    raw["functionDeclarationKind"] = json!("top-level");
    raw["jvmIdentity"] = json!({"kind":"callable","ownerBinaryName":"example.AnswersKt",
        "memberName":"answer","descriptor":"()I"});
    raw["definitionContentSha256"] = json!({(path):digest(draft.as_bytes())});
    raw["locations"] = json!([{"path":path,
        "range":{"start":{"line":1,"character":start},"end":{"line":1,"character":start + 6}}}]);
    let validate = |raw| normalize(raw, &request, &fixture.root, &context.snapshot_hash, 2,
        &digest(MAIN.as_bytes()), "0.8.0");
    let result = validate(raw.clone()).unwrap();
    assert_eq!(result["sourceSetKind"], "test");
    assert_eq!(result["locations"], raw["locations"]);
    assert!(result.get("savedKotlinFunctionDefinition").is_none());
    for (field, invalid) in [
        ("javaEvidence", json!("unattested")),
        ("definitionOrigin", json!("local-kotlin-source")),
        ("definitionContentSha256", json!({(path):digest(b"fun answer() = 41\n")})),
    ] {
        let mut forged = raw.clone();
        forged[field] = invalid;
        assert!(validate(forged).is_err(), "{field}");
    }
}

#[test]
fn java_to_kotlin_type_navigation_requires_the_attested_scope_identity_and_saved_bytes() {
    let fixture = Fixture::new();
    let mut request = fixture.request("definition");
    let context = verification_context("java-project-context-v7");
    request.project_context = Some(context.clone());
    let path = "lib/src/main/kotlin/example/Models.kt";
    let line = "/* 😀 */ class PublicAnswer(val value: Int)";
    let text = format!("package example\n{line}\n");
    let file = fixture.root.join(path);
    fs::create_dir_all(file.parent().unwrap()).unwrap();
    fs::write(&file, &text).unwrap();
    let start = line[..line.find("PublicAnswer").unwrap()].encode_utf16().count();
    let mut raw = definition_raw(&request);
    raw["contextSchemaVersion"] = json!(context.context_schema_version);
    raw["contextHash"] = json!(context.context_hash);
    raw["platformIdentities"] = json!(context.platform_identities);
    raw["definitionOrigin"] = json!("upstream-kotlin-source");
    raw["definitionContentSha256"] = json!({(path):digest(text.as_bytes())});
    raw["locations"] = json!([{"path":path,
        "range":{"start":{"line":1,"character":start},"end":{"line":1,"character":start + 12}}}]);
    raw["typeDeclarationKind"] = json!("top-level");
    raw["downstreamMainScope"] = json!({"buildModelProviderId":"maven-effective-v1","ownerModuleId":"lib",
        "ownerSourceSetId":"main","consumerModuleId":"app","javaSourceSetId":"main","kotlinSourceSetId":"main"});
    let validate = |raw| {
        normalize(
            raw,
            &request,
            &fixture.root,
            &context.snapshot_hash,
            2,
            &digest(MAIN.as_bytes()),
            "0.8.0",
        )
    };
    for (kind, member, descriptor) in [("type", "", "Lexample/PublicAnswer;"), ("callable", "<init>", "(I)V")] {
        raw["jvmIdentity"] = json!({"kind":kind,"ownerBinaryName":"example.PublicAnswer",
            "memberName":member,"descriptor":descriptor});
        assert_eq!(validate(raw.clone()).unwrap()["savedKotlinTypeDefinition"], true);
    }
    raw["jvmIdentity"]["descriptor"] = json!("()V");
    assert!(validate(raw.clone()).is_err());
    raw["definitionOrigin"] = json!("local-kotlin-source");
    assert!(validate(raw.clone()).is_err());
    raw.as_object_mut().unwrap().remove("downstreamMainScope");
    assert_eq!(validate(raw.clone()).unwrap()["savedKotlinTypeDefinition"], true);
    raw["jvmIdentity"]["descriptor"] = json!("(J)V");
    assert!(validate(raw.clone()).is_err());
    raw["jvmIdentity"]["descriptor"] = json!("(I)V");
    fs::write(file, format!("{text}\n")).unwrap();
    assert!(validate(raw).is_err());
}

#[test]
fn java_to_named_kotlin_navigation_checks_the_source_name_and_saved_bytes() {
    let fixture = Fixture::new();
    let mut request = fixture.request("definition");
    let context = verification_context("java-project-context-v7");
    request.project_context = Some(context.clone());
    let path = "src/main/java/example/Answer.kt";
    let row = r#"@JvmName("scoreJvm") fun /* 😀 */ score(value: Int) = value"#;
    let text = format!("package example\n{row}\n");
    let start = row[..row.find("score(value").unwrap()].encode_utf16().count();
    fs::write(fixture.root.join(path), &text).unwrap();
    let mut raw = definition_raw(&request);
    raw["contextSchemaVersion"] = json!(context.context_schema_version);
    raw["contextHash"] = json!(context.context_hash);
    raw["platformIdentities"] = json!(context.platform_identities);
    raw["definitionOrigin"] = json!("local-kotlin-source");
    raw["definitionContentSha256"] = json!({(path):digest(text.as_bytes())});
    raw["locations"] = json!([{"path":path,"range":{
        "start":{"line":1,"character":start},"end":{"line":1,"character":start+5},
    }}]);
    raw["kotlinSourceName"] = json!("score");
    raw["jvmIdentity"] = json!({"kind":"callable","ownerBinaryName":"example.AnswerKt",
        "memberName":"scoreJvm","descriptor":"(I)I"});
    let validate = |raw| {
        normalize(raw, &request, &fixture.root, &context.snapshot_hash, 2,
            &digest(MAIN.as_bytes()), "0.8.0")
    };
    assert_eq!(validate(raw.clone()).unwrap()["locations"], raw["locations"]);
    for (key, value) in [
        ("kotlinSourceName", json!("scoreJvm")),
        ("jvmStaticBridgeIdentity", json!({})),
        ("locations", json!([])),
    ] {
        let mut invalid = raw.clone();
        invalid[key] = value;
        assert!(validate(invalid).is_err());
    }
    let mut wrong_range = raw.clone();
    wrong_range["locations"][0]["range"]["start"]["character"] = json!(start - 1);
    assert!(validate(wrong_range).is_err());
    let moved = format!("\n\n{text}");
    let mut draft_request = request.clone();
    draft_request.editor_overlay = Some(EditorOverlay {
        documents: vec![
            Document { path: MAIN_PATH.into(), text: MAIN.into(), version: 12 },
            Document { path: path.into(), text: moved.clone(), version: 16 },
        ],
    });
    let mut draft = raw.clone();
    draft["sourceAuthority"] = json!({"kind":"immutable-editor-overlay", "baseSnapshotHash":context.snapshot_hash,
        "overlayHash":"e".repeat(64), "documents":[{"path":MAIN_PATH,"version":12,"contentSha256":digest(MAIN.as_bytes())},
            {"path":path,"version":16,"contentSha256":digest(moved.as_bytes())}]});
    draft["providerSnapshotHash"] = json!("f".repeat(64));
    draft["definitionOrigin"] = json!("local-kotlin-draft");
    draft["definitionContentSha256"] = json!({(path):digest(moved.as_bytes())});
    draft["locations"][0]["range"]["start"]["line"] = json!(3);
    draft["locations"][0]["range"]["end"]["line"] = json!(3);
    let validate_draft = |raw| normalize(raw, &draft_request, &fixture.root, &context.snapshot_hash, 2,
        &digest(MAIN.as_bytes()), "0.8.0");
    assert_eq!(validate_draft(draft.clone()).unwrap()["locations"], draft["locations"]);
    draft["definitionOrigin"] = json!("local-kotlin-source");
    assert!(validate_draft(draft).is_err());
    fs::write(fixture.root.join(path), format!("{text}\n")).unwrap();
    assert!(validate(raw).is_err());
}

#[test]
fn java_to_jvm_static_navigation_requires_the_attested_bridge_and_saved_declaration() {
    let fixture = Fixture::new();
    let mut request = fixture.request("definition");
    let context = verification_context("java-project-context-v7");
    request.project_context = Some(context.clone());
    let path = "src/main/java/example/Answer.kt";
    let row =
        "class Answer { companion object { @JvmStatic fun /* 😀 */ score(value: Int) = value } }";
    let text = format!("package example\n{row}\n");
    let start = row[..row.find("score").unwrap()].encode_utf16().count();
    fs::write(fixture.root.join(path), &text).unwrap();
    let mut raw = definition_raw(&request);
    raw["contextSchemaVersion"] = json!(context.context_schema_version);
    raw["contextHash"] = json!(context.context_hash);
    raw["platformIdentities"] = json!(context.platform_identities);
    raw["definitionOrigin"] = json!("local-kotlin-source");
    raw["definitionContentSha256"] = json!({(path):digest(text.as_bytes())});
    raw["locations"] = json!([{"path":path,"range":{
        "start":{"line":1,"character":start},"end":{"line":1,"character":start+5},
    }}]);
    raw["functionDeclarationKind"] = json!("companion");
    raw["jvmIdentity"] = json!({"kind":"callable","ownerBinaryName":"example.Answer$Companion",
        "memberName":"score","descriptor":"(I)I"});
    raw["jvmStaticBridgeIdentity"] = json!({"kind":"callable","ownerBinaryName":"example.Answer",
        "memberName":"score","descriptor":"(I)I"});
    let validate = |raw| {
        normalize(
            raw,
            &request,
            &fixture.root,
            &context.snapshot_hash,
            2,
            &digest(MAIN.as_bytes()),
            "0.8.0",
        )
    };
    let accepted = validate(raw.clone()).unwrap();
    assert_eq!(accepted["locations"], raw["locations"]);
    for (key, value) in [
        ("definitionOrigin", json!("upstream-kotlin-source")),
        ("downstreamMainScope", json!({})),
        ("jvmStaticBridgeIdentity", Value::Null),
        ("functionDeclarationKind", json!("member")),
        ("locations", json!([])),
    ] {
        let mut unmatched = raw.clone();
        unmatched[key] = value;
        assert!(validate(unmatched).is_err());
    }
    let mut wrong_descriptor = raw.clone();
    wrong_descriptor["jvmStaticBridgeIdentity"]["descriptor"] = json!("(J)I");
    assert!(validate(wrong_descriptor).is_err());
    let mut wrong_range = raw.clone();
    wrong_range["locations"][0]["range"]["start"]["character"] = json!(start - 1);
    assert!(validate(wrong_range).is_err());
    let mut draft_request = request.clone();
    draft_request.editor_overlay = Some(EditorOverlay {
        documents: vec![Document {
            path: MAIN_PATH.into(),
            text: MAIN.into(),
            version: 12,
        }],
    });
    let mut draft_raw = raw.clone();
    draft_raw["sourceAuthority"] = json!({"kind":"immutable-editor-overlay",
        "baseSnapshotHash":context.snapshot_hash,"overlayHash":"e".repeat(64),
        "documents":[{"path":MAIN_PATH,"version":12,"contentSha256":digest(MAIN.as_bytes())}]});
    draft_raw["providerSnapshotHash"] = json!("f".repeat(64));
    let normalize_draft = |raw| {
        normalize(
            raw,
            &draft_request,
            &fixture.root,
            &context.snapshot_hash,
            2,
            &digest(MAIN.as_bytes()),
            "0.8.0",
        )
    };
    assert_eq!(
        normalize_draft(draft_raw.clone()).unwrap()["locations"],
        raw["locations"]
    );
    draft_raw["sourceAuthority"]["documents"][0]["version"] = json!(7);
    assert!(normalize_draft(draft_raw).is_err());

    let mixed_capabilities = json!({"methods":[{"name":"intelligence.query",
        "features":{(KOTLIN_JVM_STATIC_MIXED_DRAFT_DEFINITION):true}}]});
    let java_only_capabilities = json!({"methods":[{"name":"intelligence.query",
        "features":{(KOTLIN_JVM_STATIC_DRAFT_DEFINITION):true}}]});
    assert!(!supports_draft_kotlin_jvm_static_definition(&draft_request, &mixed_capabilities));
    let draft_text = format!("package example\n\n{row}\n");
    draft_request.editor_overlay.as_mut().unwrap().documents.push(Document {
        path: path.into(), text: draft_text.clone(), version: 21,
    });
    assert!(validate_request(&draft_request, &fixture.root).is_ok());
    assert!(supports_draft_kotlin_jvm_static_definition(&draft_request, &mixed_capabilities));
    assert!(!supports_draft_kotlin_jvm_static_definition(&draft_request, &java_only_capabilities));
    let mut mixed_raw = raw.clone();
    mixed_raw["providerSnapshotHash"] = json!("f".repeat(64));
    mixed_raw["sourceAuthority"] = json!({"kind":"immutable-editor-overlay",
        "baseSnapshotHash":context.snapshot_hash,"overlayHash":"e".repeat(64),
        "documents":[
            {"path":MAIN_PATH,"version":12,"contentSha256":digest(MAIN.as_bytes())},
            {"path":path,"version":21,"contentSha256":digest(draft_text.as_bytes())},
        ],
    });
    mixed_raw["definitionOrigin"] = json!("local-kotlin-draft");
    mixed_raw["locations"][0]["range"]["start"]["line"] = json!(2);
    mixed_raw["locations"][0]["range"]["end"]["line"] = json!(2);
    mixed_raw["definitionContentSha256"][path] = json!(digest(draft_text.as_bytes()));
    let normalize_mixed = |raw| normalize(
        raw, &draft_request, &fixture.root, &context.snapshot_hash, 2,
        &digest(MAIN.as_bytes()), "0.8.0",
    );
    let result = normalize_mixed(mixed_raw.clone()).unwrap();
    assert_eq!(result["locations"], mixed_raw["locations"]);
    assert_eq!(result["sourceFiles"], json!([{"path":path,"text":draft_text}]));
    let mut wrong_origin = mixed_raw.clone();
    wrong_origin["definitionOrigin"] = json!("local-kotlin-source");
    assert!(normalize_mixed(wrong_origin).is_err());
    mixed_raw["definitionContentSha256"][path] = json!(digest(text.as_bytes()));
    assert!(normalize_mixed(mixed_raw).is_err());
    fs::write(fixture.root.join(path), format!("{text}\n")).unwrap();
    assert!(validate(raw).is_err());
}

#[test]
#[ignore = "requires packaged RefactorKit, a mixed Maven template and an invalid Kotlin compiler configuration"]
fn java_navigation_uses_jdt_with_an_unavailable_optional_kotlin_compiler() {
    let _env = super::super::daemon_env_test_lock();
    let fixture = Fixture::new();
    fs::remove_dir_all(fixture.root.join("src")).unwrap();
    let template = PathBuf::from(std::env::var_os("IDE_KOTLIN_MIXED_MAVEN_PROJECT").unwrap());
    let sdk = fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap()).unwrap();
    let repository = std::env::var("IDE_KOTLIN_MIXED_MAVEN_REPOSITORY").unwrap();
    let diagnostic = configured_kotlin_toolchain(&sdk).unwrap_err();
    let caller = "app/src/main/java/pkg/Caller.java";
    let kotlin = "app/src/main/kotlin/pkg/Support.kt";
    let text = "package pkg; public class Caller { int run() { return control(); } int control() { return 42; } }";
    let kotlin_text = "package pkg\nfun support() = 42\n";
    for (path, contents) in [(caller, text), (kotlin, kotlin_text)] {
        let path = fixture.root.join(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, contents).unwrap();
    }
    for path in ["pom.xml", "app/pom.xml"] {
        fs::copy(template.join(path), fixture.root.join(path)).unwrap();
    }
    let mut session = spawn_session(&fixture.binding.workspace_id, 1, &fixture.root).unwrap();
    let queried = (|| {
        let (capabilities, model, initial) =
            open_mixed_maven_navigation_context(&mut session, &fixture.root, &sdk, &repository)?;
        assert!(advertises_query_feature(&capabilities, KOTLIN_JVM_STATIC_DEFINITION));
        assert!(advertises_query_feature(&capabilities, KOTLIN_JVM_STATIC_MIXED_DRAFT_DEFINITION));
        let mut opened = Some(initial);
        let verification = (String::from("project.context.aggregate"), json!({}));
        let mut request = fixture.request("definition");
        request.project_context = Some(model);
        request.document.path = caller.into();
        request.document.text = text.into();
        request.position = Position { line: 0, character: text.find("control()").unwrap() as u64 };
        let mut query = |request: &JavaNavigationRequest, saved| query_session(
            &fixture.binding, request, request, &fixture.root, Some(&sdk), text, saved,
            &mut session, &capabilities, &mut opened, Some(&verification), &AtomicBool::new(false),
        );
        let ordinary = query(&request, None)?;
        assert_eq!(ordinary["status"], "ready", "{ordinary}");
        let start = text.rfind("control()").unwrap();
        assert_eq!(ordinary["locations"], json!([{"path":caller,"range":{
            "start":{"line":0,"character":start}, "end":{"line":0,"character":start+"control".len()},
        }}]));

        request.request_id = "mixed-draft-compiler-unavailable".into();
        request.editor_overlay = Some(EditorOverlay { documents: vec![
            request.document.clone(),
            Document { path: kotlin.into(), text: kotlin_text.replace("42", "43"), version: 8 },
        ] });
        let saved = [(caller.into(), digest(text.as_bytes())), (kotlin.into(), digest(kotlin_text.as_bytes()))];
        let mixed = query(&request, Some(&saved))?;
        assert_eq!(mixed["status"], "unavailable", "{mixed}");
        assert_eq!(mixed["refusalCode"], "kotlin.compilerSettingsRequired");
        assert_eq!(mixed["message"], diagnostic);
        assert!(mixed.get("locations").is_none());
        Ok::<_, String>(())
    })();
    terminate(&mut session.child);
    queried.unwrap();
    assert_eq!(fs::read_to_string(fixture.root.join(caller)).unwrap(), text);
    assert_eq!(fs::read_to_string(fixture.root.join(kotlin)).unwrap(), kotlin_text);
    assert!(!fixture.root.join("app/target").exists());
}

#[test]
#[ignore = "requires the packaged Java-to-Kotlin static bridge daemon and an offline Maven Kotlin template"]
fn saved_java_static_bridge_opens_the_kotlin_companion_in_a_mixed_module() {
    let _env = super::super::daemon_env_test_lock();
    check_java_static_bridge(false, StaticBridgeQuery::SavedDefinition);
    check_java_static_bridge(true, StaticBridgeQuery::SavedDefinition);
}

#[test]
#[ignore = "requires the packaged Java overlay static bridge daemon and an offline Maven Kotlin template"]
fn java_draft_static_bridge_uses_both_current_buffers_and_opens_saved_kotlin() {
    let _env = super::super::daemon_env_test_lock();
    check_java_static_bridge(false, StaticBridgeQuery::DraftDefinition);
    check_java_static_bridge(true, StaticBridgeQuery::DraftDefinition);
}

#[test]
#[ignore = "requires the packaged Java-to-Kotlin static bridge references daemon and an offline Maven Kotlin template"]
fn java_saved_static_bridge_references_include_the_kotlin_calls() {
    let _env = super::super::daemon_env_test_lock();
    check_java_static_bridge(false, StaticBridgeQuery::SavedReferences);
}

#[test]
#[ignore = "requires the packaged static bridge references daemon and a buildable offline mixed Maven template"]
fn java_saved_static_bridge_references_include_the_kotlin_calls_after_build() {
    let _env = super::super::daemon_env_test_lock();
    check_java_static_bridge(true, StaticBridgeQuery::SavedReferences);
}

#[test]
#[ignore = "requires packaged Java draft JVM references and an offline Maven Kotlin template"]
fn java_draft_static_bridge_references_track_the_overload_in_both_buffers() {
    let _env = super::super::daemon_env_test_lock();
    check_java_static_bridge(false, StaticBridgeQuery::DraftReferences);
    check_java_static_bridge(true, StaticBridgeQuery::DraftReferences);
}

#[test]
#[ignore = "requires packaged mixed Java/Kotlin draft JVM references and offline Maven"]
fn java_cursor_finds_static_bridge_references_in_java_and_kotlin_drafts() {
    let _env = super::super::daemon_env_test_lock();
    check_java_static_bridge(false, StaticBridgeQuery::MixedDraftReferences);
    check_java_static_bridge(true, StaticBridgeQuery::MixedDraftReferences);
}

#[test]
#[ignore = "requires packaged mixed Java/Kotlin draft JVM definitions and offline Maven"]
fn java_cursor_opens_the_bound_companion_in_saved_and_draft_kotlin() {
    let _env = super::super::daemon_env_test_lock();
    check_java_static_bridge(false, StaticBridgeQuery::MixedDraftDefinition);
    check_java_static_bridge(true, StaticBridgeQuery::MixedDraftDefinition);
}

#[test]
#[ignore = "requires packaged Java method references and an offline mixed Maven template"]
fn java_cursor_finds_saved_and_draft_java_method_calls_in_both_languages() {
    let _env = super::super::daemon_env_test_lock();
    for warm in [false, true] {
        check_java_method_references(warm);
    }
}

fn check_java_method_references(warm: bool) {
    let fixture = Fixture::new();
    fs::remove_dir_all(fixture.root.join("src")).unwrap();
    let template = PathBuf::from(std::env::var_os("IDE_KOTLIN_MIXED_MAVEN_PROJECT").unwrap());
    let sdk = fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap()).unwrap();
    let repository = std::env::var("IDE_KOTLIN_MIXED_MAVEN_REPOSITORY").unwrap();
    let target = "app/src/main/java/pkg/Target.java";
    let caller = "app/src/main/java/pkg/Caller.java";
    let helper = "app/src/main/java/pkg/Input.java";
    let kotlin = "app/src/main/kotlin/pkg/Calls.kt";
    let java_target = concat!(
        "package pkg;\npublic class Target {\n",
        "    public static String /* 😀 */ score(int value) { return \"int\"; }\n",
        "    public static String /* 😀 */ score(String value) { return value; }\n}\n",
    );
    let java_caller = "package pkg;\npublic class Caller { String run() { return /* 😀 */ Target.score(Input.value()); } }\n";
    let java_helper = "package pkg; public class Input { static int value() { return 7; } }\n";
    let kotlin_source = concat!(
        "package pkg\nimport pkg.Target.score as viaScore\n",
        "fun direct() = /* 😀 */ Target.score(41)\n",
        "fun throughAlias() = /* 😀 */ viaScore(\"saved\")\n",
    );
    let files = [(target, java_target), (caller, java_caller), (helper, java_helper), (kotlin, kotlin_source)];
    for (path, text) in files {
        let destination = fixture.root.join(path);
        fs::create_dir_all(destination.parent().unwrap()).unwrap();
        fs::write(destination, text).unwrap();
    }
    for path in ["pom.xml", "app/pom.xml"] {
        fs::copy(template.join(path), fixture.root.join(path)).unwrap();
    }
    let classes = ["Target.class", "Caller.class", "Input.class", "CallsKt.class"]
        .map(|name| fixture.root.join("app/target/classes/pkg").join(name));
    let compiled = if warm {
        let output = std::process::Command::new(std::env::var_os("IDE_KOTLIN_EXTENSION_RENAME_MAVEN").unwrap())
            .env("JAVA_HOME", &sdk).current_dir(&fixture.root)
            .args(["-o", "-q", &format!("-Dmaven.repo.local={repository}"), "compile"])
            .output().unwrap();
        assert!(output.status.success(), "{}\n{}", String::from_utf8_lossy(&output.stdout), String::from_utf8_lossy(&output.stderr));
        Some(classes.each_ref().map(|path| fs::read(path).unwrap()))
    } else { None };
    let moved_target = format!("\n{java_target}");
    let moved_kotlin = format!("\n{kotlin_source}");
    let changed_kotlin = moved_kotlin.replace("viaScore(\"saved\")", "viaScore(9)");
    let changed_helper = java_helper.replace("int value() { return 7;", "String value() { return \"draft\";");
    let document = |path: &str, text: &str, version| Document { path: path.into(), text: text.into(), version };
    let position = |text: &str, line: usize, token: &str| {
        let row = text.lines().nth(line).unwrap();
        Position { line: line as u64, character: row[..row.find(token).unwrap()].encode_utf16().count() as u64 }
    };
    let mut session = spawn_session(&fixture.binding.workspace_id, 1, &fixture.root).unwrap();
    let queried = (|| {
        let (capabilities, model, initial) = open_mixed_maven_navigation_context(&mut session, &fixture.root, &sdk, &repository)?;
        let mut opened = Some(initial);
        let context_verification = (String::from("project.context.aggregate"), json!({}));
        let mut results = Vec::new();
        let captures = [
            (caller, java_caller, 1, false, None),
            (target, java_target, 3, true, None),
            (target, java_target, 3, true, Some(vec![document(target, &moved_target, 12)])),
            (caller, java_caller, 1, false, Some(vec![document(caller, java_caller, 13),
                document(helper, &changed_helper, 14), document(kotlin, &moved_kotlin, 15)])),
            (caller, java_caller, 1, false, Some(vec![document(caller, java_caller, 13),
                document(helper, &changed_helper, 14), document(kotlin, &changed_kotlin, 16)])),
            (target, java_target, 3, false, Some(vec![document(target, java_target, 17),
                document(kotlin, &moved_kotlin, 18)])),
        ];
        for (index, (path, saved, line, include_declaration, documents)) in captures.into_iter().enumerate() {
            let mut request = fixture.request("references");
            request.request_id = format!("java-method-references-{index}");
            request.project_context = Some(model.clone());
            request.document = documents.as_ref().map_or_else(|| document(path, saved, 11), |capture| capture[0].clone());
            request.include_declaration = include_declaration;
            request.position = position(&request.document.text, line, "score");
            let captured_saved = documents.as_ref().map(|documents| documents.iter().map(|document| {
                let (_, text) = files.iter().find(|(path, _)| *path == document.path).unwrap();
                (document.path.clone(), digest(text.as_bytes()))
            }).collect::<Vec<_>>());
            request.editor_overlay = documents.map(|documents| EditorOverlay { documents });
            assert_eq!(request.document.path, path);
            validate_request(&request, &fixture.root)?;
            results.push(query_session(&fixture.binding, &request, &request, &fixture.root, Some(&sdk),
                saved, captured_saved.as_deref(), &mut session, &capabilities, &mut opened,
                Some(&context_verification), &AtomicBool::new(false))?);
        }
        Ok::<_, String>(results)
    })();
    terminate(&mut session.child);
    let results = queried.unwrap_or_else(|error| panic!("warm={warm}: {error}"));
    let location = |path: &str, text: &str, line, token: &str| {
        let point = position(text, line, token);
        json!({"path":path,"range":{
            "start":{"line":point.line,"character":point.character},
            "end":{"line":point.line,"character":point.character+token.encode_utf16().count() as u64},
        }})
    };
    let draft_alias = location(kotlin, &moved_kotlin, 4, "viaScore");
    let java_call = location(caller, java_caller, 1, "score");
    let saved_kotlin_call = location(kotlin, kotlin_source, 2, "score");
    for (index, result) in results.iter().enumerate() {
        let expected = match index {
            0 => vec![java_call.clone(), saved_kotlin_call.clone()],
            1 => vec![location(target, java_target, 3, "score"), location(kotlin, kotlin_source, 3, "viaScore")],
            2 => vec![java_call.clone(), location(target, &moved_target, 3, "score"), saved_kotlin_call.clone()],
            3 => vec![java_call.clone(), draft_alias.clone()],
            4 => vec![java_call.clone()],
            _ => vec![draft_alias.clone()],
        };
        assert_eq!(result["status"], "ready", "warm={warm}: {result}");
        assert_eq!(result["sameModuleJavaMethodReferencesAnalyzed"], true, "{result}");
        assert_eq!(result["complete"], false, "{result}");
        let locations = result["locations"].as_array().unwrap();
        assert_eq!(locations.len(), expected.len(), "{result}");
        assert!(expected.iter().all(|location| locations.contains(location)), "{result}");
        let expected_kotlin = match index {
            0..=2 => Some(kotlin_source),
            3 | 5 => Some(moved_kotlin.as_str()),
            _ => None,
        };
        if let Some(text) = expected_kotlin {
            assert!(result["sourceFiles"].as_array().unwrap().contains(&json!({"path":kotlin,"text":text})));
        }
    }
    for (path, text) in files { assert_eq!(fs::read_to_string(fixture.root.join(path)).unwrap(), text); }
    if let Some(before) = compiled {
        assert_eq!(classes.map(|path| fs::read(path).unwrap()), before);
    } else {
        assert!(!fixture.root.join("app/target").exists());
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum StaticBridgeQuery {
    SavedDefinition,
    DraftDefinition,
    MixedDraftDefinition,
    DraftReferences,
    MixedDraftReferences,
    SavedReferences,
}

fn open_mixed_maven_navigation_context(
    session: &mut Session,
    root: &Path,
    sdk: &Path,
    repository: &str,
) -> Result<(Value, ProjectContext, (String, u64)), String> {
    use super::super::transport::session_call;
    let capabilities = session_call(
        session,
        "server.capabilities",
        json!({}),
        REQUEST_TIMEOUT,
    )?;
    let project = session_call(
        session,
        "project.open",
        json!({
            "root": root, "mavenRepository": repository, "resolveDependencies": false,
        }),
        REQUEST_TIMEOUT,
    )?;
    let snapshot = project["snapshotHash"]
        .as_str()
        .ok_or("Missing project snapshot")?;
    let aggregate = session_call(
        session,
        "project.context.aggregate",
        json!({
            "sdkHome":sdk, "expectedSnapshotHash":snapshot,
        }),
        REQUEST_TIMEOUT,
    )?;
    if aggregate["status"] != "available" {
        return Err(format!(
            "The fixture did not supply a Java project context: {aggregate}"
        ));
    }
    let model = ProjectContext {
        project_path: String::new(),
        sdk_home: sdk.to_string_lossy().into_owned(),
        maven_repository: repository.into(),
        active_maven_profiles: vec![],
        inactive_maven_profiles: vec![],
        snapshot_hash: snapshot.into(),
        context_hash: aggregate["contextHash"]
            .as_str()
            .ok_or("Missing context hash")?
            .into(),
        context_schema_version: aggregate["schemaVersion"]
            .as_str()
            .ok_or("Missing context schema")?
            .into(),
        platform_identities: aggregate["sdk"]
            .as_array()
            .ok_or("Missing SDK evidence")?
            .iter()
            .map(|row| {
                row["identitySha256"]
                    .as_str()
                    .map(str::to_owned)
                    .ok_or("Missing SDK identity")
            })
            .collect::<Result<Vec<_>, _>>()?,
        gradle: None,
    };
    let generation = session_call(session, "index.status", json!({}), REQUEST_TIMEOUT)?
        ["generation"]
        .as_u64()
        .ok_or("Missing project generation")?;
    Ok((capabilities, model, (snapshot.into(), generation)))
}

fn check_java_static_bridge(warm: bool, query: StaticBridgeQuery) {
    let mixed_definition = query == StaticBridgeQuery::MixedDraftDefinition;
    let mixed_drafts = mixed_definition || query == StaticBridgeQuery::MixedDraftReferences;
    let references = matches!(
        query,
        StaticBridgeQuery::SavedReferences | StaticBridgeQuery::DraftReferences | StaticBridgeQuery::MixedDraftReferences
    );
    let fixture = Fixture::new();
    fs::remove_dir_all(fixture.root.join("src")).unwrap();
    let template = PathBuf::from(std::env::var_os("IDE_KOTLIN_MIXED_MAVEN_PROJECT").unwrap());
    let sdk = fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap()).unwrap();
    let repository = std::env::var("IDE_KOTLIN_MIXED_MAVEN_REPOSITORY").unwrap();
    let caller = "app/src/main/java/pkg/JavaStaticCaller.java";
    let target = "app/src/main/kotlin/pkg/StaticAnswer.kt";
    let calls = "app/src/main/kotlin/pkg/Calls.kt";
    let peer = "app/src/main/java/pkg/JavaStaticPeer.java";
    let java = concat!(
        "package pkg;\n",
        "public final class JavaStaticCaller {\n",
        "    public static int selected() { return /* 😀 */ StaticAnswer.score(41); }\n",
        "    public static int control() { return JavaStaticCaller.score(\"text\"); }\n",
        "    public static int score(String text) { return text.length(); }\n",
        "}\n",
    );
    let saved_java;
    let java = if mixed_definition {
        saved_java = java.replace("StaticAnswer.score(41)", "OtherStaticAnswer.score(CallsKt.input())");
        saved_java.as_str()
    } else {
        java
    };
    let kotlin = concat!(
        "package pkg\n",
        "class StaticAnswer { companion object { @JvmStatic fun /* 😀 */ score(value: Int) = value + 1 } }\n",
        "fun kotlinControl(): Int = JavaStaticCaller.score(\"control\")\n",
        "class OtherStaticAnswer { companion object {\n",
        "    @JvmStatic fun /* 😀 */ score(value: Int) = value + 2\n",
        "    @JvmStatic fun score(text: String) = text.length\n",
        "} }\n",
        "fun direct(): Int = /* 😀 */ StaticAnswer.score(41)\n",
        "fun qualified(): Int = StaticAnswer.Companion.score(21)\n",
        "fun other(): Int = OtherStaticAnswer.score(41)\n",
        "fun otherString(): Int = OtherStaticAnswer.Companion.score(\"other\")\n",
    );
    let peer_text = "package pkg; public class JavaStaticPeer { public static String input() { return \"saved\"; } }\n";
    let draft = if mixed_definition {
        java.to_owned()
    } else {
        java.replace(
            "StaticAnswer.score(41)",
            if mixed_drafts {
                "OtherStaticAnswer.score(JavaStaticPeer.input() + CallsKt.input())"
            } else {
                "OtherStaticAnswer.score(JavaStaticPeer.input())"
            },
        )
    };
    let peer_draft = peer_text.replace(
        "String input() { return \"saved\";",
        "int input() { return 7;",
    );
    let calls_saved = "package pkg\nfun input(): Int = 7\n";
    let calls_int = format!("{calls_saved}fun added(): Int = /* 😀 */ OtherStaticAnswer.score(21)\n");
    let calls_string = calls_int.replace("score(21)", "score(\"draft\")");
    let string_input = calls_string.replace("input(): Int = 7", "input(): String = \"draft\"");
    let moved_kotlin = format!("\n\n{kotlin}");
    for path in ["pom.xml", "app/pom.xml", caller, target, peer] {
        let destination = fixture.root.join(path);
        fs::create_dir_all(destination.parent().unwrap()).unwrap();
        match path {
            path if path == caller => fs::write(destination, java).unwrap(),
            path if path == target => fs::write(destination, kotlin).unwrap(),
            path if path == peer => fs::write(destination, peer_text).unwrap(),
            _ => {
                fs::copy(template.join(path), destination).unwrap();
            }
        }
    }
    if mixed_drafts {
        fs::write(fixture.root.join(calls), calls_saved).unwrap();
    }
    let compiled_sources = [
        "StaticAnswer.class",
        "OtherStaticAnswer.class",
        "OtherStaticAnswer$Companion.class",
        "JavaStaticPeer.class",
    ]
    .map(|class| fixture.root.join("app/target/classes/pkg").join(class));
    let compiled_before = if warm {
        let output = std::process::Command::new(
            std::env::var_os("IDE_KOTLIN_EXTENSION_RENAME_MAVEN").unwrap(),
        )
        .env("JAVA_HOME", &sdk)
        .current_dir(&fixture.root)
        .args([
            "-o",
            "-q",
            &format!("-Dmaven.repo.local={repository}"),
            "compile",
        ])
        .output()
        .unwrap();
        assert!(
            output.status.success(),
            "{}\n{}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );
        Some(
            compiled_sources
                .each_ref()
                .map(|path| fs::read(path).unwrap()),
        )
    } else {
        None
    };
    let position = |text: &str, line: usize| {
        let row = text.lines().nth(line).unwrap();
        Position {
            line: line as u64,
            character: row[..row.find("score").unwrap()].encode_utf16().count() as u64,
        }
    };
    let mut session = spawn_session(&fixture.binding.workspace_id, 1, &fixture.root).unwrap();
    let queried = (|| {
        let (capabilities, model, initial) =
            open_mixed_maven_navigation_context(&mut session, &fixture.root, &sdk, &repository)?;
        let mut opened = Some(initial);
        let context_verification = (String::from("project.context.aggregate"), json!({}));
        // The ordinary Java control must omit the cross-language opt-in.
        let mut legacy_capabilities = capabilities.clone();
        for method in legacy_capabilities["methods"].as_array_mut().unwrap() {
            if method["name"] == "intelligence.query" {
                method["features"].as_object_mut().unwrap().remove(JAVA_METHOD_SAVED_REFERENCES);
            }
        }
        let mut results = Vec::new();
        for line in [2, 3] {
            let mut request = fixture.request(if references {
                "references"
            } else {
                "definition"
            });
            request.include_declaration = false;
            request.request_id = format!("jvm-static-saved-{line}");
            request.project_context = Some(model.clone());
            request.document.path = caller.into();
            request.document.text = java.into();
            request.position = position(java, line);
            results.push(query_session(
                &fixture.binding,
                &request,
                &request,
                &fixture.root,
                Some(&sdk),
                java,
                None,
                &mut session,
                if line == 3 { &legacy_capabilities } else { &capabilities },
                &mut opened,
                Some(&context_verification),
                &AtomicBool::new(false),
            )?);
        }
        let captures: &[(&str, u64, Option<(&str, u64)>)] = match query {
            StaticBridgeQuery::DraftDefinition => &[(&peer_draft, 24, None)],
            StaticBridgeQuery::DraftReferences => &[(&peer_draft, 24, None), (peer_text, 25, None)],
            StaticBridgeQuery::MixedDraftReferences => &[
                (&peer_draft, 24, Some((&calls_int, 31))),
                (&peer_draft, 24, Some((&calls_string, 32))),
                (peer_text, 25, Some((&calls_string, 32))),
                (&peer_draft, 26, Some((&string_input, 33))),
            ],
            StaticBridgeQuery::MixedDraftDefinition => &[
                (&peer_draft, 24, Some((&calls_int, 31))),
                (&peer_draft, 24, Some((&string_input, 33))),
                (&peer_draft, 24, Some((&string_input, 33))),
            ],
            _ => &[],
        };
        for (index, &(peer_frame, version, kotlin_frame)) in captures.iter().enumerate() {
            let mut request = fixture.request(if references {
                "references"
            } else {
                "definition"
            });
            request.include_declaration = false;
            request.request_id = format!("jvm-static-draft-{index}");
            request.project_context = Some(model.clone());
            request.document.path = caller.into();
            request.document.text = draft.clone();
            request.position = position(&draft, 2);
            let mut documents = vec![Document {
                path: caller.into(), text: draft.clone(), version: 12,
            }];
            let mut captured_saved = vec![(caller.into(), digest(java.as_bytes()))];
            if !mixed_definition {
                documents.push(Document {
                    path: peer.into(),
                    text: peer_frame.into(),
                    version,
                });
                captured_saved.push((peer.into(), digest(peer_text.as_bytes())));
            }
            if let Some((text, version)) = kotlin_frame {
                documents.push(Document {
                    path: calls.into(), text: text.into(), version,
                });
                captured_saved.push((calls.into(), digest(calls_saved.as_bytes())));
            }
            if mixed_definition && index == 2 {
                documents.push(Document {
                    path: target.into(), text: moved_kotlin.clone(), version: 41,
                });
                captured_saved.push((target.into(), digest(kotlin.as_bytes())));
            }
            request.editor_overlay = Some(EditorOverlay { documents });
            validate_request(&request, &fixture.root)?;
            results.push(query_session(
                &fixture.binding,
                &request,
                &request,
                &fixture.root,
                Some(&sdk),
                java,
                Some(&captured_saved),
                &mut session,
                &capabilities,
                &mut opened,
                Some(&context_verification),
                &AtomicBool::new(false),
            )?);
        }
        Ok::<_, String>(results)
    })();
    terminate(&mut session.child);
    let results = queried.unwrap();
    let location = |path: &str, point: Position| {
        json!({"path":path,"range":{
            "start":{"line":point.line,"character":point.character},
            "end":{"line":point.line,"character":point.character+5},
        }})
    };
    if references {
        let result = &results[0];
        assert_eq!(result["status"], "ready", "warm={warm}: {result}");
        assert_eq!(result["complete"], false, "{result}");
        assert_eq!(result["total"], 3, "{result}");
        let locations = result["locations"].as_array().unwrap();
        assert_eq!(locations.len(), 3);
        for expected in [
            location(caller, position(java, 2)),
            location(target, position(kotlin, 7)),
            location(target, position(kotlin, 8)),
        ] {
            assert!(
                locations.contains(&expected),
                "Missing {expected}: {result}"
            );
        }
        let control = &results[1];
        assert_eq!(control["status"], "ready", "{control}");
        assert!(control.get("sameModuleJavaMethodReferencesAnalyzed").is_none());
        assert_eq!(
            control["locations"],
            json!([location(caller, position(java, 3))]),
            "{control}"
        );
    } else {
        for (result, expected) in [
            (&results[0], location(target, position(kotlin, if mixed_definition { 4 } else { 1 }))),
            (&results[1], location(caller, position(java, 4))),
        ] {
            assert_eq!(result["status"], "ready", "{result}");
            assert_eq!(result["locations"], json!([expected]), "{result}");
        }
    }
    if query == StaticBridgeQuery::DraftDefinition {
        let result = &results[2];
        assert_eq!(result["status"], "ready", "{result}");
        assert_eq!(
            result["locations"],
            json!([location(target, position(kotlin, 4))])
        );
    }
    for (index, result) in results.iter().skip(2).enumerate() {
        assert_eq!(result["status"], "ready", "warm={warm}: {result}");
        if mixed_definition {
            let (text, line) = match index {
                0 => (kotlin, 4),
                1 => (kotlin, 5),
                _ => (moved_kotlin.as_str(), 7),
            };
            assert_eq!(result["locations"], json!([location(target, position(text, line))]));
            assert_eq!(result["sourceFiles"], json!([{"path":target,"text":text}]));
            let (helper, version) = if index == 0 { (&calls_int, 31) } else { (&string_input, 33) };
            let documents = result["editorOverlay"]["documents"].as_array().unwrap();
            assert_eq!(documents.len(), if index == 2 { 3 } else { 2 });
            assert!(documents.contains(&json!({
                "path":caller,"version":12,"contentSha256":digest(java.as_bytes()),
            })));
            assert!(documents.contains(&json!({
                "path":calls,"version":version,"contentSha256":digest(helper.as_bytes()),
            })));
            if index == 2 {
                assert!(documents.contains(&json!({
                    "path":target,"version":41,"contentSha256":digest(moved_kotlin.as_bytes()),
                })));
            }
            continue;
        }
        if references {
            assert_eq!(result["complete"], false, "{result}");
            let expected_count = if mixed_drafts && index != 1 { 3 } else { 2 };
            assert_eq!(result["total"], expected_count, "{result}");
            let locations = result["locations"].as_array().unwrap();
            assert_eq!(locations.len(), expected_count as usize, "{result}");
            assert!(
                locations.contains(&location(caller, position(&draft, 2))),
                "{result}"
            );
            let string_bridge = if mixed_drafts { index >= 2 } else { index == 1 };
            assert!(locations.contains(&location(target, position(kotlin, if string_bridge { 10 } else { 9 }))), "{result}");
            let files = result["sourceFiles"].as_array().unwrap();
            assert!(
                files.contains(&json!({"path":caller,"text":draft})),
                "{result}"
            );
            assert!(
                files.contains(&json!({"path":target,"text":kotlin})),
                "{result}"
            );
            if mixed_drafts {
                assert_eq!(result["sameModuleMixedDraftCallersAnalyzed"], true, "{result}");
                let (text, version) = match index {
                    0 => (&calls_int, 31),
                    3 => (&string_input, 33),
                    _ => (&calls_string, 32),
                };
                assert_eq!(locations.contains(&location(calls, position(text, 2))), index != 1);
                assert_eq!(files.contains(&json!({"path":calls,"text":text})), index != 1);
                assert!(result["editorOverlay"]["documents"].as_array().unwrap().contains(&json!({
                    "path":calls,"version":version,"contentSha256":digest(text.as_bytes()),
                })));
            }
        }
        let (peer_frame, version) = match (mixed_drafts, index) {
            (_, 0) | (true, 1) => (peer_draft.as_str(), 24),
            (true, 3) => (peer_draft.as_str(), 26),
            _ => (peer_text, 25),
        };
        let documents = result["editorOverlay"]["documents"].as_array().unwrap();
        assert_eq!(documents.len(), if mixed_drafts { 3 } else { 2 });
        assert!(documents.contains(
            &json!({"path":caller,"version":12,"contentSha256":digest(draft.as_bytes())})
        ));
        assert!(documents.contains(
            &json!({"path":peer,"version":version,"contentSha256":digest(peer_frame.as_bytes())})
        ));
    }
    assert_eq!(fs::read_to_string(fixture.root.join(caller)).unwrap(), java);
    assert_eq!(
        fs::read_to_string(fixture.root.join(target)).unwrap(),
        kotlin
    );
    assert_eq!(
        fs::read_to_string(fixture.root.join(peer)).unwrap(),
        peer_text
    );
    if mixed_drafts {
        assert_eq!(fs::read_to_string(fixture.root.join(calls)).unwrap(), calls_saved);
    }
    if let Some(before) = compiled_before {
        assert_eq!(compiled_sources.map(|path| fs::read(path).unwrap()), before);
    } else {
        assert!(!fixture.root.join("app/target").exists());
    }
}

#[test]
fn utf16_positions_reject_surrogate_splits_and_handle_crlf() {
    let text = "a😀b\r\nnext\n";
    assert!(valid_position(
        text,
        &Position {
            line: 0,
            character: 3
        }
    ));
    assert!(!valid_position(
        text,
        &Position {
            line: 0,
            character: 2
        }
    ));
    assert!(valid_position(
        text,
        &Position {
            line: 0,
            character: 4
        }
    ));
    assert!(!valid_position(
        text,
        &Position {
            line: 0,
            character: 5
        }
    ));
    assert!(valid_position(
        text,
        &Position {
            line: 2,
            character: 0
        }
    ));
    assert!(!valid_position(
        text,
        &Position {
            line: 3,
            character: 0
        }
    ));
}

#[test]
fn configured_navigation_requires_exact_context_schema_and_platform_attestation() {
    let f = Fixture::new();
    let mut request = f.request("definition");
    request.project_context = Some(serde_json::from_value(json!({"projectPath":"","sdkHome":"/configured-jdk","mavenRepository":"/repository",
        "activeMavenProfiles":[],"inactiveMavenProfiles":[],"snapshotHash":"a".repeat(64),"contextHash":"c".repeat(64),"platformIdentities":["d".repeat(64)]})).unwrap());
    let mut raw = definition_raw(&request);
    let check = |value: Value| {
        normalize(
            value,
            &request,
            &f.root,
            &"a".repeat(64),
            2,
            &digest(MAIN.as_bytes()),
            "0.7.0",
        )
    };
    assert!(check(raw.clone()).is_err());
    raw["contextHash"] = json!("c".repeat(64));
    raw["contextSchemaVersion"] = json!("java-project-context-v1");
    raw["platformIdentities"] = json!(["d".repeat(64)]);
    assert_eq!(
        check(raw.clone()).unwrap()["projectContext"]["contextHash"],
        "c".repeat(64)
    );
    let mut v2_request = request.clone();
    v2_request
        .project_context
        .as_mut()
        .unwrap()
        .context_schema_version = "java-project-context-v2".into();
    let mut v2_raw = raw.clone();
    v2_raw["contextSchemaVersion"] = json!("java-project-context-v2");
    let v2_result = normalize(
        v2_raw,
        &v2_request,
        &f.root,
        &"a".repeat(64),
        2,
        &digest(MAIN.as_bytes()),
        "0.7.0",
    )
    .unwrap();
    assert_eq!(
        v2_result["projectContext"]["contextSchemaVersion"],
        "java-project-context-v2"
    );
    let mut v3_request = request.clone();
    v3_request
        .project_context
        .as_mut()
        .unwrap()
        .context_schema_version = "java-project-context-v3".into();
    let mut v3_raw = raw.clone();
    v3_raw["contextSchemaVersion"] = json!("java-project-context-v3");
    let v3_result = normalize(
        v3_raw,
        &v3_request,
        &f.root,
        &"a".repeat(64),
        2,
        &digest(MAIN.as_bytes()),
        "0.7.0",
    )
    .unwrap();
    assert_eq!(
        v3_result["projectContext"]["contextSchemaVersion"],
        "java-project-context-v3"
    );
    for (key, value) in [
        ("contextHash", json!("e".repeat(64))),
        ("contextSchemaVersion", json!("other")),
        ("platformIdentities", json!(["e".repeat(64)])),
    ] {
        let mut wrong = raw.clone();
        wrong[key] = value;
        assert!(check(wrong).is_err());
    }
}

#[test]
fn java_context_authority_preserves_the_selected_schema_version() {
    for schema in [
        "java-project-context-v1",
        "java-project-context-v2",
        "java-project-context-v3",
    ] {
        let context: ProjectContext = serde_json::from_value(json!({
            "projectPath": "",
            "sdkHome": "/configured-jdk",
            "mavenRepository": "/repository",
            "activeMavenProfiles": [],
            "inactiveMavenProfiles": [],
            "snapshotHash": "a".repeat(64),
            "contextHash": "c".repeat(64),
            "contextSchemaVersion": schema,
            "platformIdentities": ["d".repeat(64)]
        }))
        .unwrap();

        assert_eq!(
            java_context_authority(&context, Path::new("/configured-jdk")),
            json!({
                "sdkHome": "/configured-jdk",
                "expectedContextHash": "c".repeat(64),
                "contextSchemaVersion": schema
            })
        );
    }
}

#[test]
fn immutable_navigation_requires_exact_document_versions_hashes_and_overlay_ranges() {
    let f = Fixture::new();
    let mut request = f.request("definition");
    request.project_context = Some(serde_json::from_value(json!({"projectPath":"","sdkHome":"/jdk","mavenRepository":"",
        "activeMavenProfiles":[],"inactiveMavenProfiles":[],"snapshotHash":"a".repeat(64),"contextHash":"c".repeat(64),"platformIdentities":["d".repeat(64)]})).unwrap());
    let dirty_helper = format!("// declaration draft\n{HELPER}");
    request.editor_overlay = Some(EditorOverlay {
        documents: vec![
            request.document.clone(),
            Document {
                path: HELPER_PATH.into(),
                text: dirty_helper.clone(),
                version: 2,
            },
        ],
    });
    assert!(validate_request(&request, &f.root).is_ok());
    let mut raw = definition_raw(&request);
    raw["contextHash"] = json!("c".repeat(64));
    raw["contextSchemaVersion"] = json!("java-project-context-v1");
    raw["platformIdentities"] = json!(["d".repeat(64)]);
    raw["providerSnapshotHash"] = json!("e".repeat(64));
    raw["sourceAuthority"] = json!({"kind":"immutable-editor-overlay","baseSnapshotHash":"a".repeat(64),"overlayHash":"f".repeat(64),"documents":
        request.editor_overlay.as_ref().unwrap().documents.iter().map(|document|json!({"path":document.path,"version":document.version,"contentSha256":digest(document.text.as_bytes())})).collect::<Vec<_>>()});
    raw["locations"][0]["range"]["start"]["line"] = json!(2);
    raw["locations"][0]["range"]["end"]["line"] = json!(2);
    let check = |raw| {
        normalize(
            raw,
            &request,
            &f.root,
            &"a".repeat(64),
            2,
            &digest(MAIN.as_bytes()),
            "0.7.0",
        )
    };
    let normalized = check(raw.clone()).unwrap();
    assert_eq!(normalized["sourceFiles"][0]["text"], dirty_helper);
    for key in ["version", "contentSha256", "path"] {
        let mut stale = raw.clone();
        stale["sourceAuthority"]["documents"][0][key] = json!("invalid");
        assert!(check(stale).is_err());
    }
    assert_eq!(
        fs::read_to_string(f.root.join(HELPER_PATH)).unwrap(),
        HELPER
    );
}

#[test]
fn immutable_navigation_refuses_missing_sdk_authority_or_missing_saved_documents() {
    let f = Fixture::new();
    let mut request = f.request("definition");
    request.editor_overlay = Some(EditorOverlay {
        documents: vec![request.document.clone()],
    });
    assert!(validate_request(&request, &f.root).is_err());
    request.project_context = Some(serde_json::from_value(json!({"projectPath":"","sdkHome":"/jdk","mavenRepository":"",
        "activeMavenProfiles":[],"inactiveMavenProfiles":[],"snapshotHash":"a".repeat(64),"contextHash":"c".repeat(64),"platformIdentities":["d".repeat(64)]})).unwrap());
    request
        .editor_overlay
        .as_mut()
        .unwrap()
        .documents
        .push(Document {
            path: "../outside.java".into(),
            text: "class Outside {}".into(),
            version: 1,
        });
    assert!(validate_request(&request, &f.root).is_err());
}

#[test]
fn requests_refuse_unsaved_text_and_unsafe_source_paths() {
    let fixture = Fixture::new();
    let mut request = fixture.request("definition");
    assert!(validate_request(&request, &fixture.root).is_ok());
    let mut type_hierarchy = fixture.request("typeHierarchy");
    type_hierarchy.limit = 201;
    assert!(validate_request(&type_hierarchy, &fixture.root).is_err());
    let mut call_hierarchy = fixture.request("callHierarchy");
    call_hierarchy.limit = 501;
    assert!(validate_request(&call_hierarchy, &fixture.root).is_err());
    let mut implementations = fixture.request("implementations");
    assert!(validate_request(&implementations, &fixture.root).is_ok());
    implementations.limit = 201;
    assert!(validate_request(&implementations, &fixture.root).is_err());
    request.document.text.push_str("// unsaved");
    assert!(validate_request(&request, &fixture.root).is_err());
    for path in [
        "../Main.java",
        "/Main.java",
        "C:/Main.java",
        "src\\Main.java",
        "src/./Main.java",
    ] {
        assert!(source(&fixture.root, path).is_err());
    }
}

#[test]
fn normalization_binds_compiler_evidence_to_snapshot_source_and_utf16_ranges() {
    let fixture = Fixture::new();
    let request = fixture.request("definition");
    let raw = definition_raw(&request);
    let parsed = normalize(
        raw.clone(),
        &request,
        &fixture.root,
        &"a".repeat(64),
        1,
        &digest(MAIN.as_bytes()),
        "0.7.0",
    )
    .unwrap();
    assert_eq!(parsed["sourceFiles"][0]["text"], HELPER);
    assert_eq!(parsed["documentVersion"], 7);
    for (field, value) in [
        ("requestId", json!("another")),
        ("snapshotHash", json!("c".repeat(64))),
        ("evidence", json!("structural")),
        ("providerId", json!("other-provider")),
    ] {
        let mut invalid = raw.clone();
        invalid[field] = value;
        assert!(normalize(
            invalid,
            &request,
            &fixture.root,
            &"a".repeat(64),
            1,
            &digest(MAIN.as_bytes()),
            "0.7.0"
        )
        .is_err());
    }
    let mut invalid = raw.clone();
    invalid["sourceAuthority"]["contentSha256"] = json!("c".repeat(64));
    assert!(normalize(
        invalid,
        &request,
        &fixture.root,
        &"a".repeat(64),
        1,
        &digest(MAIN.as_bytes()),
        "0.7.0"
    )
    .is_err());
    let mut invalid = raw.clone();
    invalid["locations"][0]["range"]["end"]["character"] = json!(9999);
    assert!(normalize(
        invalid,
        &request,
        &fixture.root,
        &"a".repeat(64),
        1,
        &digest(MAIN.as_bytes()),
        "0.7.0"
    )
    .is_err());
    let mut invalid = raw;
    invalid["locations"][0]["path"] = json!("../outside.java");
    assert!(normalize(
        invalid,
        &request,
        &fixture.root,
        &"a".repeat(64),
        1,
        &digest(MAIN.as_bytes()),
        "0.7.0"
    )
    .is_err());
}

fn nav_symbol(name: &str, kind: &str, location: Value) -> Value {
    json!({
        "id": format!("sym-{name}"),
        "name": name,
        "symbolKind": kind,
        "languageId": "java",
        "providerId": "java-jdt-bindings-v1",
        "backend": BACKEND,
        "evidence": "compiler",
        "completeness": "semantic",
        "location": location
    })
}

fn nav_cache() -> Value {
    json!({ "entries": 1, "hits": 0, "misses": 1 })
}

#[test]
fn semantic_type_and_call_navigation_normalize_direction_partial_coverage_and_locations() {
    let fixture = Fixture::new();
    let source_hash = digest(MAIN.as_bytes());
    let helper_line = HELPER.lines().nth(1).unwrap();
    let helper_start = helper_line.find("Helper").unwrap() as u64;
    let helper_location = json!({
        "path": HELPER_PATH,
        "range": {"start": {"line": 1, "character": helper_start}, "end": {"line": 1, "character": helper_start + 6}}
    });
    let main_line = MAIN.lines().nth(1).unwrap();
    let method_start = main_line.find("run").unwrap() as u64;
    let main_method_location = json!({
        "path": MAIN_PATH,
        "range": {"start": {"line": 1, "character": method_start}, "end": {"line": 1, "character": method_start + 3}}
    });
    let mut type_definition = fixture.request("typeDefinition");
    let mut raw = definition_raw(&type_definition);
    raw["kind"] = json!("typeDefinition");
    raw["cache"] = nav_cache();
    raw["target"] = nav_symbol("Helper", "class", helper_location.clone());
    raw["scope"] = json!("workspace-source");
    let decoded = normalize(
        raw,
        &type_definition,
        &fixture.root,
        &"a".repeat(64),
        1,
        &source_hash,
        "0.8.0",
    )
    .unwrap();
    assert_eq!(decoded["rootName"], "Helper");
    assert_eq!(decoded["returned"], 1);
    assert_eq!(decoded["items"], json!([]));

    let mut type_hierarchy = fixture.request("typeHierarchy");
    type_hierarchy.direction = Some("supertypes".into());
    let raw = json!({"schemaVersion":1,"requestId":type_hierarchy.request_id,"kind":"typeHierarchy","status":"ready",
        "snapshotHash":"a".repeat(64),"indexGeneration":2,"providerId":"java-jdt-bindings-v1","backend":BACKEND,
        "evidence":"compiler","completeness":"semantic","provenanceHash":"b".repeat(64),
        "sourceAuthority":{"kind":"saved-snapshot","path":MAIN_PATH,"contentSha256":source_hash},
        "cache":nav_cache(),
        "root":nav_symbol("Main", "class", main_method_location.clone()),"direction":"supertypes","scope":"workspace-source","complete":true,
        "warningCount":0,"total":1,"returned":1,"truncated":false,
        "items":[{"relation":"supertype","symbol":nav_symbol("Helper", "class", helper_location.clone())}]});
    let decoded = normalize(
        raw,
        &type_hierarchy,
        &fixture.root,
        &"a".repeat(64),
        1,
        &source_hash,
        "0.8.0",
    )
    .unwrap();
    assert_eq!(decoded["direction"], "supertypes");
    assert_eq!(decoded["items"][0]["relation"], "supertype");

    let mut call_hierarchy = fixture.request("callHierarchy");
    call_hierarchy.direction = Some("incoming".into());
    let call_start = call_hierarchy.position.character;
    let raw = json!({
        "schemaVersion": 1,
        "requestId": call_hierarchy.request_id,
        "kind": "callHierarchy",
        "status": "ready",
        "snapshotHash": "a".repeat(64),
        "indexGeneration": 2,
        "providerId": "java-jdt-bindings-v1",
        "backend": BACKEND,
        "evidence": "compiler",
        "completeness": "partial",
        "provenanceHash": "b".repeat(64),
        "sourceAuthority": {"kind": "saved-snapshot", "path": MAIN_PATH, "contentSha256": source_hash},
        "cache": nav_cache(),
        "root": nav_symbol("sum", "method", helper_location),
        "direction": "incoming",
        "scope": "workspace-direct-invocations",
        "targetScope": "workspace-source+resolved-classpath",
        "complete": false,
        "warningCount": 1,
        "total": 1,
        "returned": 1,
        "truncated": false,
        "items": [{
            "method": nav_symbol("run", "method", main_method_location.clone()),
            "methodIdentity": {
                "schemaVersion": "java-method-binding-identity-v1",
                "name": "run",
                "qualifiedName": "example.Main#run()",
                "bindingKey": "Lexample/Main;.run()V",
                "jvmIdentity": null
            },
            "sourceNavigation": {"status": "available", "location": main_method_location},
            "callSites": [{"path": MAIN_PATH, "range": {
                "start": {"line": 1, "character": call_start},
                "end": {"line": 1, "character": call_start + 3},
            }}],
        }],
    });
    let decoded = normalize(
        raw,
        &call_hierarchy,
        &fixture.root,
        &"a".repeat(64),
        1,
        &source_hash,
        "0.8.0",
    )
    .unwrap();
    assert_eq!(decoded["complete"], false);
    assert_eq!(decoded["items"][0]["label"], "example.Main#run()");
    assert_eq!(
        decoded["items"][0]["callSites"].as_array().unwrap().len(),
        1
    );
    assert_eq!(decoded["locations"].as_array().unwrap().len(), 2);

    type_definition.kind = "typeHierarchy".into();
    type_definition.direction = None;
    assert!(validate_request(&type_definition, &fixture.root).is_err());
}

#[test]
fn classpath_call_hierarchy_preserves_binary_identity_without_fabricating_source() {
    let fixture = Fixture::new();
    let source_hash = digest(MAIN.as_bytes());
    let mut request = fixture.request("callHierarchy");
    request.direction = Some("outgoing".into());
    let main_line = MAIN.lines().nth(1).unwrap();
    let method_start = main_line.find("run").unwrap() as u64;
    let call_start = request.position.character;
    let method_location = json!({"path": MAIN_PATH, "range": {
        "start": {"line": 1, "character": method_start},
        "end": {"line": 1, "character": method_start + 3}
    }});
    let call_site = json!({"path": MAIN_PATH, "range": {
        "start": {"line": 1, "character": call_start},
        "end": {"line": 1, "character": call_start + 3}
    }});
    let method_identity = json!({
        "schemaVersion": "java-method-binding-identity-v1",
        "name": "pick",
        "qualifiedName": "dependency.Overloads#pick(java.lang.String)",
        "bindingKey": "Ldependency/Overloads;.pick(Ljava/lang/String;)Ljava/lang/String;",
        "jvmIdentity": {
            "kind": "callable",
            "ownerBinaryName": "dependency.Overloads",
            "memberName": "pick",
            "descriptor": "(Ljava/lang/String;)Ljava/lang/String;"
        }
    });
    let raw = json!({
        "schemaVersion": 1,
        "requestId": request.request_id,
        "kind": "callHierarchy",
        "status": "ready",
        "snapshotHash": "a".repeat(64),
        "indexGeneration": 2,
        "providerId": "java-jdt-bindings-v1",
        "backend": BACKEND,
        "evidence": "compiler",
        "completeness": "partial",
        "provenanceHash": "b".repeat(64),
        "sourceAuthority": {"kind": "saved-snapshot", "path": MAIN_PATH, "contentSha256": source_hash},
        "cache": nav_cache(),
        "root": nav_symbol("Caller#invoke()", "method", method_location.clone()),
        "direction": "outgoing",
        "scope": "workspace-direct-invocations",
        "targetScope": "workspace-source+resolved-classpath",
        "complete": false,
        "warningCount": 1,
        "total": 2,
        "returned": 2,
        "truncated": false,
        "items": [
            {
                "method": nav_symbol("run", "method", method_location.clone()),
                "methodIdentity": {
                    "schemaVersion": "java-method-binding-identity-v1",
                    "name": "run",
                    "qualifiedName": "example.Main#run()",
                    "bindingKey": "Lexample/Main;.run()V",
                    "jvmIdentity": null
                },
                "sourceNavigation": {"status": "available", "location": method_location},
                "callSites": [call_site]
            },
            {
                "method": null,
                "methodIdentity": method_identity,
                "sourceNavigation": {"status": "unavailable", "reason": "classpathSourceUnavailable", "location": null},
                "callSites": [call_site]
            }
        ]
    });
    let decoded = normalize(
        raw.clone(),
        &request,
        &fixture.root,
        &"a".repeat(64),
        1,
        &source_hash,
        "0.8.0",
    )
    .unwrap();

    assert_eq!(
        decoded["targetScope"],
        "workspace-source+resolved-classpath"
    );
    assert_eq!(decoded["returned"], 2);
    assert_eq!(
        decoded["items"][0]["sourceNavigation"]["status"],
        "available"
    );
    assert_eq!(
        decoded["items"][1]["label"],
        method_identity["qualifiedName"]
    );
    assert_eq!(decoded["items"][1]["methodIdentity"], method_identity);
    assert_eq!(
        decoded["items"][1]["sourceNavigation"]["status"],
        "unavailable"
    );
    assert_eq!(
        decoded["items"][1]["sourceNavigation"]["location"],
        Value::Null
    );
    assert!(decoded["items"][1].get("location").is_none());
    assert_eq!(decoded["locations"].as_array().unwrap().len(), 3);

    let mut invalid = raw;
    invalid["items"][1]["sourceNavigation"]["location"] = json!({"path": MAIN_PATH});
    assert!(normalize(
        invalid,
        &request,
        &fixture.root,
        &"a".repeat(64),
        1,
        &source_hash,
        "0.8.0",
    )
    .is_err());
}

#[test]
fn hierarchy_capabilities_require_the_specific_saved_query_and_position_flags() {
    let capability = json!({"name":"RefactorKit","apiVersion":"0.2","protocol":"json-rpc-2.0","transport":"stdio","version":"0.8.0",
    "methods":[
        {"name":"intelligence.query","stability":"experimental","requiresProject":true,"writesWorkspace":false,
            "features":{"javaSavedSnapshotTypeDefinition":true,"typeDefinitionAtPosition":true,"javaSavedSnapshotTypeHierarchy":true,
                "typeHierarchyAtPosition":true,"javaSavedSnapshotCallHierarchy":true,"callHierarchyAtPosition":true,
                "javaSavedSnapshotImplementations":true,"implementationsAtPosition":true,
                "snapshotBound":true,"typedRefusal":true,"bounded":true}},
        {"name":"project.open","writesWorkspace":false}
    ]});
    assert!(advertised(&capability, "typeDefinition"));
    assert!(advertised(&capability, "typeHierarchy"));
    assert!(advertised(&capability, "callHierarchy"));
    assert!(advertised(&capability, "implementations"));
    let mut missing = capability;
    missing["methods"][0]["features"]["callHierarchyAtPosition"] = json!(false);
    assert!(!advertised(&missing, "callHierarchy"));
    missing["methods"][0]["features"]["javaSavedSnapshotImplementations"] = json!(false);
    assert!(!advertised(&missing, "implementations"));
}

#[test]
fn implementation_results_require_exact_target_kind_scope_and_concrete_relations() {
    let fixture = Fixture::new();
    let request = fixture.request("implementations");
    let method_line = HELPER.lines().nth(1).unwrap();
    let method_start = method_line.find("sum(int").unwrap() as u64;
    let source_hash = digest(MAIN.as_bytes());
    let mut raw = definition_raw(&request);
    raw.as_object_mut().unwrap().remove("locations");
    raw["cache"] = nav_cache();
    raw["completeness"] = json!("semantic");
    let impl_location = json!({"path":HELPER_PATH,"range":{
        "start":{"line":1,"character":method_start},
        "end":{"line":1,"character":method_start+3}
    }});
    raw["root"] = nav_symbol("example.Base#sum(int)", "method", impl_location.clone());
    raw["targetKind"] = json!("method");
    raw["scope"] = json!("workspace-source");
    raw["complete"] = json!(true);
    raw["warningCount"] = json!(0);
    raw["total"] = json!(1);
    raw["returned"] = json!(1);
    raw["truncated"] = json!(false);
    raw["items"] = json!([{
        "relation":"concreteMethod",
        "symbol":nav_symbol("example.Helper#sum(int)", "method", impl_location)
    }]);
    let decoded = normalize(
        raw.clone(),
        &request,
        &fixture.root,
        &"a".repeat(64),
        2,
        &source_hash,
        "0.8.0",
    )
    .unwrap();
    assert_eq!(decoded["targetKind"], "method");
    assert_eq!(decoded["scope"], "workspace-source");
    assert_eq!(decoded["items"][0]["relation"], "concreteMethod");
    assert_eq!(decoded["complete"], true);

    let mut partial = raw.clone();
    partial["completeness"] = json!("partial");
    partial["complete"] = json!(false);
    partial["warningCount"] = json!(1);
    let decoded_partial = normalize(
        partial,
        &request,
        &fixture.root,
        &"a".repeat(64),
        2,
        &source_hash,
        "0.8.0",
    )
    .unwrap();
    assert_eq!(decoded_partial["complete"], false);
    assert_eq!(decoded_partial["warningCount"], 1);

    let mut wrong_relation = raw.clone();
    wrong_relation["targetKind"] = json!("type");
    assert!(normalize(
        wrong_relation,
        &request,
        &fixture.root,
        &"a".repeat(64),
        2,
        &source_hash,
        "0.8.0",
    )
    .is_err());
    let mut wrong_scope = raw;
    wrong_scope["scope"] = json!("workspace-direct-invocations");
    assert!(normalize(
        wrong_scope,
        &request,
        &fixture.root,
        &"a".repeat(64),
        2,
        &source_hash,
        "0.8.0",
    )
    .is_err());
}

#[test]
fn reference_limits_preserve_semantic_completeness_separately_from_truncation() {
    let fixture = Fixture::new();
    let request = fixture.request("references");
    let mut raw = definition_raw(&request);
    let locs = raw.as_object_mut().unwrap().remove("locations").unwrap();
    raw["references"] = locs;
    raw["total"] = json!(2);
    raw["returned"] = json!(1);
    raw["truncated"] = json!(true);
    raw["complete"] = json!(true);
    raw["warningCount"] = json!(0);
    let result = normalize(
        raw,
        &request,
        &fixture.root,
        &"a".repeat(64),
        1,
        &digest(MAIN.as_bytes()),
        "0.7.0",
    )
    .unwrap();
    assert_eq!(result["complete"], true);
    assert_eq!(result["truncated"], true);
}

#[test]
fn ordinary_java_references_preserve_partial_coverage_for_saved_and_overlay() {
    let fixture = Fixture::new();
    let mut request = fixture.request("references");
    let mut raw = definition_raw(&request);
    raw.as_object_mut().unwrap().remove("locations");
    raw["references"] = json!([]);
    raw["total"] = json!(0);
    raw["returned"] = json!(0);
    raw["truncated"] = json!(false);
    raw["complete"] = json!(false);
    raw["completeness"] = json!("partial");
    raw["warningCount"] = json!(0);
    let normalize_result = |raw: Value, request: &JavaNavigationRequest| normalize(
        raw, request, &fixture.root, &"a".repeat(64), 1,
        &digest(MAIN.as_bytes()), "0.8.0",
    );
    let saved = normalize_result(raw.clone(), &request).unwrap();
    assert_eq!(saved["complete"], false);
    assert_eq!(saved["locations"], json!([]));
    let mut contradictory = raw.clone();
    contradictory["complete"] = json!(true);
    assert!(normalize_result(contradictory, &request).is_err());

    request.editor_overlay = Some(EditorOverlay { documents: vec![request.document.clone()] });
    raw["providerSnapshotHash"] = json!("e".repeat(64));
    raw["sourceAuthority"] = json!({"kind":"immutable-editor-overlay",
        "baseSnapshotHash":"a".repeat(64),"overlayHash":"f".repeat(64),
        "documents":[{"path":request.document.path,"version":request.document.version,
            "contentSha256":digest(request.document.text.as_bytes())}]});
    assert_eq!(normalize_result(raw.clone(), &request).unwrap()["complete"], false);
    raw["sourceAuthority"]["documents"][0]["version"] = json!(999);
    assert!(normalize_result(raw, &request).is_err());
}

#[test]
fn legacy_empty_java_references_do_not_claim_completeness_without_discovery() {
    let fixture = Fixture::new();
    let mut request = fixture.request("references");
    let raw = json!({"status":"ready", "complete":true, "total":0, "returned":0,
        "truncated":false, "references":[]});
    let qualify = |request: &JavaNavigationRequest, response: &Value, discovered: bool| {
        !super::super::java_local_references::unverified_legacy_empty(request, response, discovered)
    };
    for include_declaration in [true, false] {
        request.include_declaration = include_declaration;
        assert!(!qualify(&request, &raw, false));
        assert!(qualify(&request, &raw, true));
        request.editor_overlay = Some(EditorOverlay { documents: vec![request.document.clone()] });
        assert!(!qualify(&request, &raw, false));
        request.editor_overlay = None;
    }
    for (field, value) in [("jvmStaticBridgeIdentity", json!({})), ("functionDeclarationKind", json!("companion")),
        ("kotlinSourceName", json!("score")), ("sameModuleJavaMethodReferencesAnalyzed", json!(true)),
        ("downstreamMainKotlinFunctionAnalyzed", json!(true)), ("definitionOrigin", json!("local-kotlin-source"))] {
        let mut mixed = raw.clone();
        mixed[field] = value;
        assert!(qualify(&request, &mixed, false), "{field}");
    }
    let mut java_origin = raw.clone();
    java_origin["definitionOrigin"] = json!("local-java-source");
    assert!(!qualify(&request, &java_origin, false));
    let mut nonempty = raw.clone();
    nonempty["total"] = json!(1);
    nonempty["returned"] = json!(1);
    nonempty["references"] = json!([{}]);
    assert!(qualify(&request, &nonempty, false));
    let mut truncated = raw.clone();
    truncated["total"] = json!(1);
    truncated["truncated"] = json!(true);
    assert!(qualify(&request, &truncated, false));
    let mut refused = raw.clone();
    refused["status"] = json!("refused");
    assert!(qualify(&request, &refused, false));
    request.kind = "definition".into();
    assert!(qualify(&request, &raw, false));
}

#[test]
fn local_reference_retry_is_limited_to_an_empty_partial_java_capture() {
    let fixture = Fixture::new();
    let mut request = fixture.request("references");
    request.project_context = Some(verification_context("java-project-context-v7"));
    let raw = json!({"status":"ready","completeness":"partial","complete":false,"warningCount":0,
        "total":0,"returned":0,"truncated":false,"references":[]});
    let eligible = |request: &JavaNavigationRequest, params: &Value, response: &Value| {
        super::super::java_local_references::may_retry(request, params, response)
    };
    assert!(eligible(&request, &json!({}), &raw));
    assert!(!eligible(&request, &json!({"kotlinDefinitionToolchain":{}}), &raw));
    let mut nonempty = raw.clone();
    nonempty["references"] = json!([{}]);
    assert!(!eligible(&request, &json!({}), &nonempty));
    let mut omitted = raw.clone();
    omitted["total"] = json!(1);
    omitted["truncated"] = json!(true);
    assert!(!eligible(&request, &json!({}), &omitted));
    let mut complete = raw.clone();
    complete["complete"] = json!(true);
    assert!(!eligible(&request, &json!({}), &complete));
    let mut warned = raw.clone();
    warned["warningCount"] = json!(1);
    assert!(!eligible(&request, &json!({}), &warned));
    request.editor_overlay = Some(EditorOverlay { documents: vec![
        request.document.clone(), Document { path:"Peer.kt".into(), text:"fun x() = 1".into(), version:1 },
    ] });
    assert!(!eligible(&request, &json!({}), &raw));
    let id = super::super::java_local_references::retry_id(&request.request_id);
    assert_ne!(id, request.request_id);
    assert!(id.len() <= 128);
    assert_ne!(super::super::java_local_references::retry_id(&id), id);
}

#[test]
fn local_reference_single_query_requires_both_features_and_java_authority() {
    let fixture = Fixture::new();
    let mut request = fixture.request("references");
    request.project_context = Some(verification_context("java-project-context-v7"));
    let direct = super::super::java_local_references::may_query_direct;
    assert!(direct(&request, &json!({}), true, true));
    assert!(!direct(&request, &json!({}), false, true));
    assert!(!direct(&request, &json!({}), true, false));
    assert!(!direct(&request, &json!({"kotlinDefinitionToolchain":{}}), true, true));
    request.editor_overlay = Some(EditorOverlay { documents: vec![
        request.document.clone(), Document { path:"Peer.kt".into(), text:"fun x() = 1".into(), version:1 },
    ] });
    assert!(!direct(&request, &json!({}), true, true));
    request.editor_overlay = None;
    request.project_context = None;
    assert!(!direct(&request, &json!({}), true, true));
    request.project_context = Some(verification_context("java-project-context-v7"));
    request.kind = "definition".into();
    assert!(!direct(&request, &json!({}), true, true));
}

#[test]
fn optional_overlay_guards_preserve_legacy_requests_and_bind_the_complete_capture() {
    let fixture = Fixture::new();
    let mut request = fixture.request("references");
    let mut selected = request.document.clone();
    selected.version += 4;
    request.editor_overlay = Some(EditorOverlay { documents: vec![
        selected.clone(), Document { path: HELPER_PATH.into(), text: HELPER.into(), version: 9 },
    ] });
    let capabilities = json!({"methods":[{"name":"intelligence.query","features":{
        "javaImmutableEditorOverlayExpectedAuthority":true}}]});
    let mut legacy = json!({});
    assert!(pin_editor_overlay(&mut legacy, &request, &json!({"methods":[]})).unwrap().is_none());
    assert_eq!(legacy, json!({}));
    let mut params = json!({});
    let hash = pin_editor_overlay(&mut params, &request, &capabilities).unwrap().unwrap();
    assert_eq!(params["expectedDocumentVersion"], selected.version);
    assert_eq!(params["expectedDocumentSha256"], digest(selected.text.as_bytes()));
    assert_eq!(params["expectedOverlayHash"], hash);
    assert!(verify_pinned_overlay(&json!({"status":"ready","sourceAuthority":{"overlayHash":hash}}), Some(&hash)).is_ok());
    assert!(verify_pinned_overlay(&json!({"status":"ready","sourceAuthority":{"overlayHash":"wrong"}}), Some(&hash)).is_err());
    assert!(verify_pinned_overlay(&json!({"status":"ready"}), Some(&hash)).is_err());
    assert!(verify_pinned_overlay(&json!({"status":"refused"}), Some(&hash)).is_ok());
    request.editor_overlay.as_mut().unwrap().documents[0].text.push('x');
    assert!(pin_editor_overlay(&mut json!({}), &request, &capabilities).is_err());
    request.editor_overlay.as_mut().unwrap().documents[0].text = selected.text;
    let overlay = request.editor_overlay.as_mut().unwrap();
    overlay.documents[1].path = "src/main/kotlin/Peer.kt".into();
    overlay.documents[1].text = "fun peer() = \"😀\"".into();
    let mut mixed = json!({});
    assert!(pin_editor_overlay(&mut mixed, &request, &capabilities).unwrap().is_none());
    assert_eq!(mixed, json!({}));
}

#[test]
fn named_kotlin_references_check_both_language_tokens_and_exact_digests() {
    let fixture = Fixture::new();
    let mut request = fixture.request("references");
    let context = verification_context("java-project-context-v7");
    request.project_context = Some(context.clone());
    let path = "src/main/java/example/Answer.kt";
    let text = "val answer = /* 😀 */ score(41)\n";
    fs::write(fixture.root.join(path), text).unwrap();
    let site = |path: &str, text: &str, line: usize, name: &str| {
        let row = text.lines().nth(line).unwrap();
        let start = row[..row.find(name).unwrap()].encode_utf16().count();
        json!({"path":path,"range":{"start":{"line":line,"character":start},
            "end":{"line":line,"character":start+name.len()}}})
    };
    let mut raw = definition_raw(&request);
    raw["contextSchemaVersion"] = json!(context.context_schema_version);
    raw["contextHash"] = json!(context.context_hash);
    raw["platformIdentities"] = json!(context.platform_identities);
    raw.as_object_mut().unwrap().remove("locations");
    raw["references"] = json!([site(MAIN_PATH, MAIN, 1, "sum"), site(path, text, 0, "score")]);
    raw["referenceContentSha256"] = json!({(MAIN_PATH):digest(MAIN.as_bytes()),(path):digest(text.as_bytes())});
    raw["sourceSetKind"] = json!("main");
    raw["kotlinSourceName"] = json!("score");
    raw["jvmIdentity"] = json!({"kind":"callable","ownerBinaryName":"example.AnswerKt",
        "memberName":"sum","descriptor":"(I)I"});
    raw["completeness"] = json!("partial");
    raw["complete"] = json!(false);
    raw["total"] = json!(2);
    raw["returned"] = json!(2);
    raw["truncated"] = json!(false);
    raw["warningCount"] = json!(0);
    let validate = |raw| normalize(raw, &request, &fixture.root, &context.snapshot_hash, 2,
        &digest(MAIN.as_bytes()), "0.8.0");
    assert_eq!(validate(raw.clone()).unwrap()["locations"], raw["references"]);
    let mut wrong_java_name = raw.clone();
    wrong_java_name["jvmIdentity"]["memberName"] = json!("other");
    assert!(validate(wrong_java_name).is_err());
    let mut wrong_kotlin_name = raw.clone();
    wrong_kotlin_name["kotlinSourceName"] = json!("other");
    assert!(validate(wrong_kotlin_name).is_err());
    let mut wrong_digest = raw.clone();
    wrong_digest["referenceContentSha256"][path] = json!(digest(b"stale"));
    assert!(validate(wrong_digest).is_err());

    let changed = format!("\n{text}");
    let mut draft_request = request.clone();
    draft_request.editor_overlay = Some(EditorOverlay { documents: vec![
        Document { path: MAIN_PATH.into(), text: MAIN.into(), version: 12 },
        Document { path: path.into(), text: changed.clone(), version: 16 },
    ] });
    raw["providerSnapshotHash"] = json!("f".repeat(64));
    raw["sourceAuthority"] = json!({"kind":"immutable-editor-overlay", "baseSnapshotHash":context.snapshot_hash,
        "overlayHash":"e".repeat(64), "documents":[{"path":MAIN_PATH,"version":12,"contentSha256":digest(MAIN.as_bytes())},
            {"path":path,"version":16,"contentSha256":digest(changed.as_bytes())}]});
    raw["references"][1] = site(path, &changed, 1, "score");
    raw["referenceContentSha256"][path] = json!(digest(changed.as_bytes()));
    let result = normalize(raw.clone(), &draft_request, &fixture.root, &context.snapshot_hash, 2,
        &digest(MAIN.as_bytes()), "0.8.0").unwrap();
    assert_eq!(result["locations"], raw["references"]);
    assert_eq!(result["sameModuleMixedDraftCallersAnalyzed"], true);
}

#[test]
fn jvm_static_references_require_admission_and_exact_partial_results() {
    let fixture = Fixture::new();
    let mut request = fixture.request("references");
    let capabilities = json!({"methods":[{"name":"intelligence.query",
        "features":{(SAVED_JVM_STATIC_COMPANION_REFERENCES):true}}]});
    let draft_capabilities = json!({"methods":[{"name":"intelligence.query",
        "features":{(KOTLIN_JVM_STATIC_DRAFT_REFERENCES):true}}]});
    assert!(!supports_jvm_static_references(&request, &capabilities));
    let context = verification_context("java-project-context-v7");
    request.project_context = Some(context.clone());
    assert!(supports_jvm_static_references(&request, &capabilities));
    assert!(!supports_jvm_static_references(
        &request,
        &draft_capabilities
    ));
    assert!(!supports_jvm_static_references(&request, &json!({})));
    request.editor_overlay = Some(EditorOverlay { documents: vec![] });
    assert!(!supports_jvm_static_references(&request, &capabilities));
    assert!(supports_jvm_static_references(
        &request,
        &draft_capabilities
    ));
    request.editor_overlay = None;

    let path = "src/main/kotlin/Answer.kt";
    let text = "val answer = /* 😀 */ Answer.score(41)\n";
    let start = text[..text.find("score").unwrap()].encode_utf16().count();
    fs::create_dir_all(fixture.root.join(path).parent().unwrap()).unwrap();
    fs::write(fixture.root.join(path), text).unwrap();
    let mut raw = definition_raw(&request);
    raw["contextSchemaVersion"] = json!(context.context_schema_version);
    raw["contextHash"] = json!(context.context_hash);
    raw["platformIdentities"] = json!(context.platform_identities);
    raw.as_object_mut().unwrap().remove("locations");
    raw["references"] = json!([{"path":path,"range":{
        "start":{"line":0,"character":start},"end":{"line":0,"character":start+5},
    }}]);
    raw["referenceContentSha256"] = json!({(path):digest(text.as_bytes())});
    raw["sourceSetKind"] = json!("main");
    raw["functionDeclarationKind"] = json!("companion");
    raw["jvmIdentity"] = json!({"kind":"callable","ownerBinaryName":"example.Answer$Companion",
        "memberName":"score","descriptor":"(I)I"});
    raw["jvmStaticBridgeIdentity"] = json!({"kind":"callable","ownerBinaryName":"example.Answer",
        "memberName":"score","descriptor":"(I)I"});
    raw["completeness"] = json!("partial");
    raw["complete"] = json!(false);
    raw["total"] = json!(2);
    raw["returned"] = json!(1);
    raw["truncated"] = json!(true);
    raw["warningCount"] = json!(0);
    let validate = |raw| {
        normalize(
            raw,
            &request,
            &fixture.root,
            &context.snapshot_hash,
            2,
            &digest(MAIN.as_bytes()),
            "0.8.0",
        )
    };
    let result = validate(raw.clone()).unwrap();
    assert_eq!(result["locations"], raw["references"]);
    assert_eq!(result["complete"], false);
    assert_eq!(result["truncated"], true);
    let mut unmarked = raw.clone();
    for field in [
        "jvmStaticBridgeIdentity",
        "jvmIdentity",
        "functionDeclarationKind",
    ] {
        unmarked.as_object_mut().unwrap().remove(field);
    }
    unmarked["completeness"] = json!("semantic");
    assert!(validate(unmarked).is_err());
    let mut saved_java_method = raw.clone();
    saved_java_method.as_object_mut().unwrap().remove("functionDeclarationKind");
    saved_java_method.as_object_mut().unwrap().remove("jvmStaticBridgeIdentity");
    saved_java_method["sameModuleJavaMethodReferencesAnalyzed"] = json!(true);
    saved_java_method["jvmIdentity"]["ownerBinaryName"] = json!("example.Answer");
    let saved_result = validate(saved_java_method.clone()).unwrap();
    assert_eq!(saved_result["sameModuleJavaMethodReferencesAnalyzed"], true);
    assert!(saved_result.get("editorOverlay").is_none());
    saved_java_method["sourceAuthority"]["contentSha256"] = json!(digest(b"stale"));
    assert!(validate(saved_java_method).is_err());
    for (key, value) in [
        ("complete", json!(true)),
        ("completeness", json!("semantic")),
        ("sourceSetKind", json!("test")),
        ("referenceContentSha256", json!({(path):digest(b"stale")})),
        ("jvmStaticBridgeIdentity", Value::Null),
        (
            "references",
            json!([{"path":path,"range":{
                "start":{"line":0,"character":start-1},"end":{"line":0,"character":start+4},
            }}]),
        ),
    ] {
        let mut invalid = raw.clone();
        invalid[key] = value;
        assert!(validate(invalid).is_err(), "Accepted invalid {key}");
    }
    let mut draft_request = request.clone();
    let draft_text = MAIN.replace("new Helper().sum(1)", "Answer.score(41)");
    let peer_text = format!("{HELPER}\n// Current peer\n");
    draft_request.document.text = draft_text.clone();
    draft_request.editor_overlay = Some(EditorOverlay {
        documents: vec![
            Document {
                path: MAIN_PATH.into(),
                text: draft_text.clone(),
                version: 12,
            },
            Document {
                path: HELPER_PATH.into(),
                text: peer_text.clone(),
                version: 18,
            },
        ],
    });
    let draft_line = draft_text.lines().nth(1).unwrap();
    let start = draft_line[..draft_line.find("score").unwrap()]
        .encode_utf16()
        .count();
    let java_location = json!({"path":MAIN_PATH,"range":{
        "start":{"line":1,"character":start},"end":{"line":1,"character":start+5},
    }});
    raw["references"]
        .as_array_mut()
        .unwrap()
        .push(java_location.clone());
    raw["referenceContentSha256"][MAIN_PATH] = json!(digest(draft_text.as_bytes()));
    raw["sourceAuthority"] = json!({"kind":"immutable-editor-overlay",
        "baseSnapshotHash":context.snapshot_hash,"overlayHash":"e".repeat(64),
        "documents":[{"path":MAIN_PATH,"version":12,"contentSha256":digest(draft_text.as_bytes())},
            {"path":HELPER_PATH,"version":18,"contentSha256":digest(peer_text.as_bytes())}]});
    raw["providerSnapshotHash"] = json!("f".repeat(64));
    raw["returned"] = json!(2);
    raw["truncated"] = json!(false);
    let validate_overlay = |raw| {
        normalize(
            raw,
            &draft_request,
            &fixture.root,
            &context.snapshot_hash,
            2,
            &digest(draft_text.as_bytes()),
            "0.8.0",
        )
    };
    let result = validate_overlay(raw.clone()).unwrap();
    assert_eq!(result["locations"][1], java_location);
    assert!(result["sourceFiles"]
        .as_array()
        .unwrap()
        .contains(&json!({"path":MAIN_PATH,"text":draft_text})));
    assert_eq!(
        result["editorOverlay"]["documents"],
        raw["sourceAuthority"]["documents"]
    );
    let mut stale_peer = raw.clone();
    stale_peer["sourceAuthority"]["documents"][1]["version"] = json!(17);
    assert!(validate_overlay(stale_peer).is_err());
    let mut stale_java = raw.clone();
    stale_java["referenceContentSha256"][MAIN_PATH] = json!(digest(MAIN.as_bytes()));
    assert!(validate_overlay(stale_java).is_err());

    let kotlin_draft = format!("// Unsaved\n{text}");
    draft_request.editor_overlay.as_mut().unwrap().documents.push(Document {
        path: path.into(), text: kotlin_draft.clone(), version: 23,
    });
    let mixed_capabilities = json!({"methods":[{"name":"intelligence.query",
        "features":{(KOTLIN_JVM_STATIC_MIXED_DRAFT_REFERENCES):true}}]});
    assert!(!supports_jvm_static_references(&draft_request, &draft_capabilities));
    assert!(supports_jvm_static_references(&draft_request, &mixed_capabilities));
    assert!(validate_request(&draft_request, &fixture.root).is_ok());
    let mut hierarchy = draft_request.clone();
    hierarchy.kind = "callHierarchy".into();
    hierarchy.direction = Some("outgoing".into());
    assert!(validate_request(&hierarchy, &fixture.root).is_err());

    raw["references"][0]["range"]["start"]["line"] = json!(1);
    raw["references"][0]["range"]["end"]["line"] = json!(1);
    raw["referenceContentSha256"][path] = json!(digest(kotlin_draft.as_bytes()));
    raw["sourceAuthority"]["documents"].as_array_mut().unwrap().push(json!({
        "path":path,"version":23,"contentSha256":digest(kotlin_draft.as_bytes())
    }));
    let validate_mixed = |raw| normalize(
        raw, &draft_request, &fixture.root, &context.snapshot_hash, 2,
        &digest(draft_text.as_bytes()), "0.8.0",
    );
    assert!(validate_mixed(raw.clone()).is_err());
    raw["sameModuleMixedDraftCallersAnalyzed"] = json!(true);
    let result = validate_mixed(raw.clone()).unwrap();
    assert_eq!(result["sameModuleMixedDraftCallersAnalyzed"], true);
    assert_eq!(result["locations"], raw["references"]);
    assert!(result["sourceFiles"].as_array().unwrap().contains(&json!({
        "path":path,"text":kotlin_draft,
    })));
    let mut ordinary = raw.clone();
    for key in [
        "functionDeclarationKind", "jvmIdentity", "jvmStaticBridgeIdentity",
        "sameModuleMixedDraftCallersAnalyzed", "referenceContentSha256",
    ] {
        ordinary.as_object_mut().unwrap().remove(key);
    }
    ordinary["references"] = json!([java_location]);
    ordinary["total"] = json!(1);
    ordinary["returned"] = json!(1);
    ordinary["complete"] = json!(true);
    ordinary["completeness"] = json!("semantic");
    let result = validate_mixed(ordinary).unwrap();
    assert_eq!(result["complete"], true);
    assert!(result.get("sameModuleMixedDraftCallersAnalyzed").is_none());
    let mut stale_capture = raw.clone();
    stale_capture["sourceAuthority"]["documents"][2]["contentSha256"] = json!(digest(text.as_bytes()));
    assert!(validate_mixed(stale_capture).is_err());

    let method_capabilities = json!({"methods":[{"name":"intelligence.query",
        "features":{(JAVA_METHOD_DRAFT_REFERENCES):true}}]});
    let saved_method_capabilities = json!({"methods":[{"name":"intelligence.query",
        "features":{(JAVA_METHOD_SAVED_REFERENCES):true}}]});
    assert!(supports_java_method_references(&draft_request, &method_capabilities));
    assert!(!supports_java_method_references(&draft_request, &mixed_capabilities));
    assert!(!supports_java_method_references(&request, &method_capabilities));
    assert!(supports_java_method_references(&request, &saved_method_capabilities));
    assert!(!supports_java_method_references(&draft_request, &saved_method_capabilities));
    let alias = kotlin_draft.replace("Answer.score", "viaScore");
    let mut alias_request = draft_request.clone();
    alias_request.editor_overlay.as_mut().unwrap().documents[2].text = alias.clone();
    for key in ["functionDeclarationKind", "jvmStaticBridgeIdentity", "sameModuleMixedDraftCallersAnalyzed"] {
        raw.as_object_mut().unwrap().remove(key);
    }
    raw["sameModuleJavaMethodReferencesAnalyzed"] = json!(true);
    raw["jvmIdentity"]["ownerBinaryName"] = json!("example.Answer");
    let alias_line = alias.lines().nth(1).unwrap();
    let alias_start = alias_line[..alias_line.find("viaScore").unwrap()].encode_utf16().count();
    raw["references"][0]["range"] = json!({
        "start":{"line":1,"character":alias_start},"end":{"line":1,"character":alias_start+8},
    });
    raw["references"][0]["sourceName"] = json!("viaScore");
    raw["referenceContentSha256"][path] = json!(digest(alias.as_bytes()));
    raw["sourceAuthority"]["documents"][2]["contentSha256"] = json!(digest(alias.as_bytes()));
    let validate_method = |raw| normalize(
        raw, &alias_request, &fixture.root, &context.snapshot_hash, 2,
        &digest(draft_text.as_bytes()), "0.8.0",
    );
    let result = validate_method(raw.clone()).unwrap();
    assert_eq!(result["sameModuleJavaMethodReferencesAnalyzed"], true);
    assert_eq!(result["locations"][0]["range"], raw["references"][0]["range"]);
    assert!(result["sourceFiles"].as_array().unwrap().contains(&json!({"path":path,"text":alias})));
    for (key, value) in [("complete", json!(true)), ("sourceSetKind", json!("test"))] {
        let mut invalid = raw.clone();
        invalid[key] = value;
        assert!(validate_method(invalid).is_err());
    }
    let mut wrong_alias = raw.clone();
    wrong_alias["references"][0]["sourceName"] = json!("otherAlias");
    assert!(validate_method(wrong_alias).is_err());
    raw["references"][1]["sourceName"] = json!("viaScore");
    assert!(validate_method(raw).is_err());
}

#[test]
#[cfg(unix)]
fn source_symlinks_outside_the_workspace_are_refused() {
    let fixture = Fixture::new();
    let outside = Fixture::new();
    std::os::unix::fs::symlink(
        outside.root.join(MAIN_PATH),
        fixture.root.join("Escaped.java"),
    )
    .unwrap();
    assert!(source(&fixture.root, "Escaped.java").is_err());
}

#[test]
#[ignore = "requires the packaged local-reference provider, JDK 21 and an offline Maven repository"]
fn packaged_java_local_references_preserve_saved_and_draft_authority() {
    let _env = super::super::daemon_env_test_lock();
    let previous = std::env::var_os("IDE_REFACTORKIT_DAEMON");
    struct Restore(Option<std::ffi::OsString>);
    impl Drop for Restore {
        fn drop(&mut self) {
            if let Some(value) = &self.0 { std::env::set_var("IDE_REFACTORKIT_DAEMON", value); }
            else { std::env::remove_var("IDE_REFACTORKIT_DAEMON"); }
        }
    }
    let _restore = Restore(previous);
    std::env::set_var("IDE_REFACTORKIT_DAEMON", std::env::var_os("IDE_REAL_REFACTORKIT_DAEMON").unwrap());
    let sdk = fs::canonicalize(std::env::var_os("IDE_JAVA_CONTEXT_TEST_JDK").unwrap()).unwrap();
    let repository = std::env::var("IDE_JAVA_CONTEXT_MAVEN_REPOSITORY").unwrap();
    let fixture = Fixture::new();
    let saved = format!("{}record Item(int amount) {{ int sum() {{ return amount + amount; }} }}\n",
        MAIN.replace("String marker = \"😀\";", "String marker = \"😀\"; marker.length();"));
    let draft = saved.replace("marker.length();", "marker.length(); marker.length();");
    fs::write(fixture.root.join(MAIN_PATH), &saved).unwrap();
    let mut session = spawn_session(&fixture.binding.workspace_id, 1, &fixture.root).unwrap();
    let outcome = (|| {
        let (capabilities, context, initial) = open_mixed_maven_navigation_context(&mut session, &fixture.root, &sdk, &repository)?;
        assert!(advertises_query_feature(&capabilities, super::super::java_local_references::FEATURE));
        let mut opened = Some(initial);
        let verification = (String::from("project.context.aggregate"), json!({}));
        let mut results = Vec::new();
        for (index, text) in [saved.as_str(), draft.as_str()].into_iter().enumerate() {
            let mut request = fixture.request("references");
            request.request_id = format!("local-reference-{index}");
            request.project_context = Some(context.clone());
            request.document.text = text.into();
            request.position.character = text.lines().nth(1).unwrap().find("marker =").unwrap() as u64;
            request.include_declaration = true;
            let captured = [(MAIN_PATH.to_string(), digest(saved.as_bytes()))];
            if index == 1 { request.editor_overlay = Some(EditorOverlay { documents: vec![request.document.clone()] }); }
            results.push(query_session(&fixture.binding, &request, &request, &fixture.root, Some(&sdk), &saved,
                (index == 1).then_some(captured.as_slice()), &mut session, &capabilities, &mut opened,
                Some(&verification), &AtomicBool::new(false))?);
        }
        let mut unsupported = fixture.request("references");
        unsupported.request_id = "local-reference-unsupported".into();
        unsupported.project_context = Some(context.clone());
        unsupported.document.text = saved.clone();
        let line = saved.lines().nth(1).unwrap();
        unsupported.position.character = line[..line.find("length()").unwrap()].encode_utf16().count() as u64;
        results.push(query_session(&fixture.binding, &unsupported, &unsupported, &fixture.root, Some(&sdk), &saved,
            None, &mut session, &capabilities, &mut opened, Some(&verification), &AtomicBool::new(false))?);
        let mut baseline_capabilities = capabilities.clone();
        for method in baseline_capabilities["methods"].as_array_mut().unwrap() {
            if method["name"] == "intelligence.query" {
                method["features"][super::super::java_local_references::PRESERVES_PARTIAL] = json!(false);
            }
        }
        let record_draft = saved.replace("amount + amount", "amount + amount + amount");
        let captured = [(MAIN_PATH.to_string(), digest(saved.as_bytes()))];
        for (draft, text) in [(false, &saved), (true, &record_draft)] {
            for (index, current_capabilities) in [&baseline_capabilities, &capabilities].into_iter().enumerate() {
                let mut record = fixture.request("references");
                record.request_id = format!("record-reference-{draft}-{index}");
                record.project_context = Some(context.clone());
                record.document.text = text.clone();
                if draft { record.document.version += 1; }
                record.position.line = 2;
                record.position.character = "record Item(int ".encode_utf16().count() as u64;
                record.limit = 1;
                if draft { record.editor_overlay = Some(EditorOverlay { documents: vec![record.document.clone()] }); }
                results.push(query_session(&fixture.binding, &record, &record, &fixture.root, Some(&sdk), &saved,
                    draft.then_some(captured.as_slice()), &mut session, current_capabilities, &mut opened,
                    Some(&verification), &AtomicBool::new(false))?);
            }
        }
        Ok::<_, String>(results)
    })();
    terminate(&mut session.child);
    let results = outcome.unwrap();
    for (result, count) in results.iter().take(2).zip([2, 3]) {
        assert_eq!(result["status"], "ready", "{result}");
        assert_eq!(result["complete"], true, "{result}");
        assert_eq!(result["total"], count, "{result}");
    }
    assert_eq!(results[2]["status"], "ready", "{}", results[2]);
    assert_eq!(results[2]["complete"], false, "{}", results[2]);
    assert_eq!(results[2]["locations"], json!([]));
    for pair in [[3, 4], [5, 6]] {
        for field in ["status", "complete", "total", "returned", "truncated", "locations"] {
            assert_eq!(results[pair[0]][field], results[pair[1]][field], "record {field}: {:?}", &results[3..]);
        }
        assert_eq!(results[pair[1]]["complete"], false, "{}", results[pair[1]]);
        assert_eq!(results[pair[1]]["truncated"], true, "{}", results[pair[1]]);
    }
    assert_eq!(fs::read_to_string(fixture.root.join(MAIN_PATH)).unwrap(), saved);
}

#[test]
#[ignore = "requires IDE_REAL_REFACTORKIT_DAEMON with the qualified Java references completeness fix"]
fn packaged_java_local_references_remain_partial_in_the_ide() {
    let _env = super::super::daemon_env_test_lock();
    let engine = std::env::var_os("IDE_REAL_REFACTORKIT_DAEMON").unwrap();
    let previous = std::env::var_os("IDE_REFACTORKIT_DAEMON");
    struct Restore(Option<std::ffi::OsString>);
    impl Drop for Restore {
        fn drop(&mut self) {
            if let Some(value) = &self.0 {
                std::env::set_var("IDE_REFACTORKIT_DAEMON", value);
            } else {
                std::env::remove_var("IDE_REFACTORKIT_DAEMON");
            }
        }
    }
    let _restore = Restore(previous);
    std::env::set_var("IDE_REFACTORKIT_DAEMON", engine);
    let fixture = Fixture::new();
    let mut request = fixture.request("references");
    let line = MAIN.lines().nth(1).unwrap();
    request.position.character = line[..line.find("marker").unwrap()].encode_utf16().count() as u64;
    let result = query_owned(fixture.binding.clone(), request, fixture.state.0.clone(), fixture.state.1.clone()).unwrap();
    assert_eq!(result["status"], "ready", "{result}");
    assert_eq!(result["complete"], false);
    assert_eq!(result["locations"], json!([]));
    assert_eq!(fs::read_to_string(fixture.root.join(MAIN_PATH)).unwrap(), MAIN);
}

#[test]
#[ignore = "requires IDE_REAL_REFACTORKIT_DAEMON pointing to an installed daemon; run separately with --test-threads=1"]
fn installed_refactorkit_java_navigation_uses_utf16_and_exact_bindings() {
    let engine = std::env::var_os("IDE_REAL_REFACTORKIT_DAEMON")
        .expect("Set IDE_REAL_REFACTORKIT_DAEMON to the installed daemon");
    let previous = std::env::var_os("IDE_REFACTORKIT_DAEMON");
    struct Override(Option<std::ffi::OsString>);
    impl Drop for Override {
        fn drop(&mut self) {
            if let Some(value) = &self.0 {
                std::env::set_var("IDE_REFACTORKIT_DAEMON", value);
            } else {
                std::env::remove_var("IDE_REFACTORKIT_DAEMON");
            }
        }
    }
    let _override = Override(previous);
    std::env::set_var("IDE_REFACTORKIT_DAEMON", engine);
    let fixture = Fixture::new();
    let definition = query_owned(
        fixture.binding.clone(),
        fixture.request("definition"),
        fixture.state.0.clone(),
        fixture.state.1.clone(),
    )
    .unwrap();
    assert_eq!(definition["status"], "ready", "{definition}");
    assert_eq!(definition["locations"][0]["path"], HELPER_PATH);
    assert_eq!(
        definition["locations"][0]["range"]["start"]["character"],
        HELPER.lines().nth(1).unwrap().find("sum(int").unwrap()
    );
    assert_eq!(definition["provider"]["evidence"], "compiler");
    let mut type_request = fixture.request("typeDefinition");
    let source_line = MAIN.lines().nth(1).unwrap();
    let helper_start = source_line.find("Helper").unwrap();
    type_request.position.character = source_line[..helper_start].encode_utf16().count() as u64;
    let type_definition = query_owned(
        fixture.binding.clone(),
        type_request,
        fixture.state.0.clone(),
        fixture.state.1.clone(),
    )
    .unwrap();
    assert_eq!(type_definition["status"], "ready", "{type_definition}");
    assert_eq!(type_definition["rootName"], "Helper");
    assert_eq!(type_definition["locations"][0]["path"], HELPER_PATH);

    let mut hierarchy_request = fixture.request("typeHierarchy");
    hierarchy_request.position.character =
        source_line[..helper_start].encode_utf16().count() as u64;
    hierarchy_request.direction = Some("supertypes".into());
    let hierarchy = query_owned(
        fixture.binding.clone(),
        hierarchy_request,
        fixture.state.0.clone(),
        fixture.state.1.clone(),
    )
    .unwrap();
    assert_eq!(hierarchy["status"], "ready", "{hierarchy}");
    assert_eq!(hierarchy["direction"], "supertypes");
    assert!(hierarchy["items"]
        .as_array()
        .unwrap()
        .iter()
        .any(|item| item["label"] == "BaseHelper"));

    let calls = query_owned(
        fixture.binding.clone(),
        fixture.request("callHierarchy"),
        fixture.state.0.clone(),
        fixture.state.1.clone(),
    )
    .unwrap();
    assert_eq!(calls["status"], "ready", "{calls}");
    assert_eq!(calls["direction"], "incoming");
    assert!(
        calls["items"].as_array().unwrap().iter().any(|item| {
            (item["label"] == "example.Main#run(example.Helper)"
                || item["methodIdentity"]["name"] == "run")
                && !item["callSites"].as_array().unwrap().is_empty()
        }),
        "{calls}"
    );
    let mut request = fixture.request("references");
    request.include_declaration = false;
    let references = query_owned(
        fixture.binding.clone(),
        request,
        fixture.state.0.clone(),
        fixture.state.1.clone(),
    )
    .unwrap();
    assert_eq!(references["status"], "ready", "{references}");
    assert_eq!(references["total"], 1);
    assert_eq!(references["locations"][0]["path"], MAIN_PATH);
    assert_eq!(
        references["locations"][0]["range"]["start"]["character"],
        fixture.request("references").position.character
    );
    let mut request = fixture.request("references");
    request.limit = 1;
    let bounded = query_owned(
        fixture.binding.clone(),
        request,
        fixture.state.0.clone(),
        fixture.state.1.clone(),
    )
    .unwrap();
    assert_eq!(bounded["status"], "ready", "{bounded}");
    assert_eq!(bounded["total"], 2);
    assert_eq!(bounded["truncated"], true);
    assert_eq!(bounded["complete"], true);
    let mut unsaved = fixture.request("definition");
    unsaved.document.text.push_str("// unsaved");
    assert_eq!(
        query_owned(
            fixture.binding.clone(),
            unsaved,
            fixture.state.0.clone(),
            fixture.state.1.clone()
        )
        .unwrap()["status"],
        "refused"
    );
    assert_eq!(
        fs::read_to_string(fixture.root.join(MAIN_PATH)).unwrap(),
        MAIN
    );
    fs::write(
        fixture.root.join(MAIN_PATH),
        MAIN.replace("sum(1)", "sum(2)"),
    )
    .unwrap();
    assert_eq!(
        query_owned(
            fixture.binding.clone(),
            fixture.request("definition"),
            fixture.state.0.clone(),
            fixture.state.1.clone()
        )
        .unwrap()["status"],
        "refused"
    );
    fixture.state.shutdown_all();
    assert!(fixture.state.0.lock().unwrap().is_none());
}

#[test]
fn project_path_prefixing_does_not_create_an_absent_editor_overlay() {
    let mut value = json!({
        "locations": [{"path": "src/main/java/example/Helper.java"}],
        "sourceFiles": [{"path": "src/main/java/example/Helper.java", "text": HELPER}],
    });

    prefix_project_paths(&mut value, "project");

    assert_eq!(
        value["locations"][0]["path"],
        "project/src/main/java/example/Helper.java"
    );
    assert_eq!(
        value["sourceFiles"][0]["path"],
        "project/src/main/java/example/Helper.java"
    );
    assert!(value.get("editorOverlay").is_none());
}

#[test]
fn project_path_prefixing_updates_nested_hierarchy_and_call_site_locations() {
    let mut value = json!({
        "locations": [{"path": "src/main/java/example/BaseHelper.java"}],
        "sourceFiles": [{"path": "src/main/java/example/BaseHelper.java", "text": BASE}],
        "items": [
            {
                "label": "BaseHelper",
                "relation": "supertype",
                "location": {"path": "src/main/java/example/BaseHelper.java"}
            },
            {
                "label": "run",
                "location": {"path": "src/main/java/example/Runner.java"},
                "sourceNavigation": {"status": "available", "location": {"path": "src/main/java/example/Runner.java"}},
                "callSites": [{"path": "src/main/java/example/Runner.java"}]
            }
        ]
    });

    prefix_project_paths(&mut value, "project");

    assert_eq!(
        value["items"][0]["location"]["path"],
        "project/src/main/java/example/BaseHelper.java"
    );
    assert_eq!(
        value["items"][1]["location"]["path"],
        "project/src/main/java/example/Runner.java"
    );
    assert_eq!(
        value["items"][1]["sourceNavigation"]["location"]["path"],
        "project/src/main/java/example/Runner.java"
    );
    assert_eq!(
        value["items"][1]["callSites"][0]["path"],
        "project/src/main/java/example/Runner.java"
    );
}

#[test]
fn project_path_prefixing_updates_overlay_document_paths_when_present() {
    let mut value = json!({
        "locations": [],
        "sourceFiles": [],
        "editorOverlay": {
            "documents": [{"path": "src/main/java/example/Main.java", "version": 3}]
        }
    });

    prefix_project_paths(&mut value, "project");

    assert_eq!(
        value["editorOverlay"]["documents"][0]["path"],
        "project/src/main/java/example/Main.java"
    );
}

#[test]
fn provider_qualified_v3_context_still_returns_project_relative_navigation_paths() {
    let mut value = json!({
        "locations": [{"path": "included/src/main/java/example/Helper.java"}],
        "sourceFiles": [{"path": "included/src/main/java/example/Helper.java", "text": HELPER}],
    });
    let context = ProjectContext {
        project_path: "selected".into(),
        sdk_home: "/sdk".into(),
        maven_repository: String::new(),
        active_maven_profiles: Vec::new(),
        inactive_maven_profiles: Vec::new(),
        snapshot_hash: "a".repeat(64),
        context_hash: "b".repeat(64),
        context_schema_version: "java-project-context-v3".into(),
        platform_identities: vec!["c".repeat(64)],
        gradle: None,
    };

    qualify_project_paths(&mut value, &context);

    assert_eq!(
        value["locations"][0]["path"],
        "selected/included/src/main/java/example/Helper.java"
    );
    assert_eq!(
        value["sourceFiles"][0]["path"],
        "selected/included/src/main/java/example/Helper.java"
    );
}

fn editor_diagnostics_fixture(f: &Fixture) -> (JavaNavigationRequest, Value) {
    let mut request = f.request("diagnostics");
    request.limit = 500;
    request.project_context = Some(serde_json::from_value(json!({"projectPath":"","sdkHome":"/jdk","mavenRepository":"",
        "activeMavenProfiles":[],"inactiveMavenProfiles":[],"snapshotHash":"a".repeat(64),"contextHash":"c".repeat(64),"platformIdentities":["d".repeat(64)]})).unwrap());
    request.document.text = MAIN.replace("sum(1)", "missing(1)");
    request.editor_overlay = Some(EditorOverlay {
        documents: vec![
            request.document.clone(),
            Document {
                path: HELPER_PATH.into(),
                text: HELPER.into(),
                version: 2,
            },
            Document {
                path: BASE_PATH.into(),
                text: BASE.into(),
                version: 3,
            },
        ],
    });
    let documents = &request.editor_overlay.as_ref().unwrap().documents;
    let raw = json!({"schemaVersion":1,"requestId":request.request_id,"kind":"diagnostics","status":"ready",
        "snapshotHash":"a".repeat(64),"indexGeneration":2,"providerId":"java-jdt-bindings-v1","backend":BACKEND,
        "evidence":"compiler","coverage":"compiler-errors","complete":true,"provenanceHash":"b".repeat(64),
        "contextHash":"c".repeat(64),"contextSchemaVersion":"java-project-context-v1","platformIdentities":["d".repeat(64)],
        "providerSnapshotHash":"e".repeat(64),"analyzedSourceCount":documents.len(),"total":1,
        "sourceAuthority":{"kind":"immutable-editor-overlay","baseSnapshotHash":"a".repeat(64),"overlayHash":"f".repeat(64),
            "documents":documents.iter().map(|d|json!({"path":d.path,"version":d.version,"contentSha256":digest(d.text.as_bytes())})).collect::<Vec<_>>()},
        "items":[{"severity":"error","code":"java.jdt.typeResolution","message":"The method missing(int) is undefined",
            "location":{"path":MAIN_PATH,"range":{"start":{"line":1,"character":0},"end":{"line":1,"character":6}}}}]});
    (request, raw)
}

#[test]
fn editor_diagnostics_require_sdk_buffers_and_the_dedicated_capability() {
    let f = Fixture::new();
    let (mut request, _) = editor_diagnostics_fixture(&f);
    assert!(validate_request(&request, &f.root).is_ok());
    let inbound = json!({"workspaceId":request.workspace_id,"generation":request.generation,
        "requestId":request.request_id,"projectContext":request.project_context,"document":request.document,
        "editorOverlay":{"documents":request.editor_overlay.as_ref().unwrap().documents},"limit":500});
    assert!(
        serde_json::from_value::<super::super::java_editor_diagnostics::Request>(inbound.clone())
            .is_ok()
    );
    let mut missing_schema = inbound;
    missing_schema["projectContext"]
        .as_object_mut()
        .unwrap()
        .remove("contextSchemaVersion");
    assert!(
        serde_json::from_value::<super::super::java_editor_diagnostics::Request>(missing_schema)
            .is_err()
    );
    request.limit = 501;
    assert!(validate_request(&request, &f.root).is_err());
    request.limit = 500;
    request.editor_overlay = None;
    assert!(validate_request(&request, &f.root).is_err());
    let mut caps = json!({"name":"RefactorKit","apiVersion":"0.2","protocol":"json-rpc-2.0","transport":"stdio","version":"0.7.0",
        "methods":[{"name":"intelligence.query","stability":"experimental","requiresProject":true,"writesWorkspace":false,
            "features":{"snapshotBound":true,"typedRefusal":true,"bounded":true}}, {"name":"project.open","writesWorkspace":false}]});
    assert!(!advertised(&caps, "diagnostics"));
    caps["methods"][0]["features"]["javaImmutableEditorOverlayDiagnostics"] = json!(true);
    assert!(advertised(&caps, "diagnostics"));
    caps["methods"][0]["writesWorkspace"] = json!(true);
    assert!(!advertised(&caps, "diagnostics"));
}

#[test]
fn editor_diagnostics_publish_exact_errors_and_accept_an_attested_empty_result() {
    let f = Fixture::new();
    let (request, mut raw) = editor_diagnostics_fixture(&f);
    let check = |raw| {
        normalize(
            raw,
            &request,
            &f.root,
            &"a".repeat(64),
            2,
            &digest(MAIN.as_bytes()),
            "0.7.0",
        )
    };
    let normalized = check(raw.clone()).unwrap();
    assert_eq!(normalized["items"][0]["severity"], "error");
    assert_eq!(normalized["editorOverlay"]["documents"][0]["version"], 7);
    assert_eq!(normalized["coverage"], "compiler-errors");
    raw["items"] = json!([]);
    raw["total"] = json!(0);
    assert_eq!(check(raw).unwrap()["total"], 0);
    assert_eq!(fs::read_to_string(f.root.join(MAIN_PATH)).unwrap(), MAIN);
}

#[test]
fn editor_diagnostics_preserve_distinct_sdk_and_aggregate_compiler_identities() {
    let f = Fixture::new();
    for (id, backend) in [
        (
            "java-sdk-compiler-diagnostics-v1",
            "jdk25-javac-compiler-errors-v1",
        ),
        (
            "java-sdk-and-jdt-compiler-diagnostics-v1",
            "jdk25-javac-compiler-errors-v1+eclipse-jdt-3.44-bindings-v1",
        ),
    ] {
        let (mut request, mut raw) = editor_diagnostics_fixture(&f);
        request
            .project_context
            .as_mut()
            .unwrap()
            .context_schema_version = "java-project-context-v2".into();
        raw["contextSchemaVersion"] = json!("java-project-context-v2");
        raw["providerId"] = json!(id);
        raw["backend"] = json!(backend);
        raw["items"][0]["code"] = json!("java.javac.compiler.err.cant.resolve.location");
        let result = normalize(
            raw,
            &request,
            &f.root,
            &"a".repeat(64),
            2,
            &digest(MAIN.as_bytes()),
            "0.7.0",
        )
        .unwrap();
        assert_eq!(result["provider"]["id"], id);
        assert_eq!(result["provider"]["backend"], backend);
        assert_eq!(
            result["items"][0]["code"],
            "java.javac.compiler.err.cant.resolve.location"
        );
    }
}

#[test]
fn editor_diagnostics_admit_sdk26_only_with_v7_and_single_native_provenance() {
    let f = Fixture::new();
    for version in 1..=7 {
        let (mut request, mut raw) = editor_diagnostics_fixture(&f);
        let schema = format!("java-project-context-v{version}");
        request
            .project_context
            .as_mut()
            .unwrap()
            .context_schema_version = schema.clone();
        raw["contextSchemaVersion"] = json!(schema);
        raw["providerId"] = json!("java-sdk-compiler-diagnostics-v1");
        raw["backend"] = json!("jdk26-javac-compiler-errors-v1");
        raw["items"][0]["code"] = json!("java.javac.compiler.err.cant.resolve.location");
        let check = |raw| {
            normalize(
                raw,
                &request,
                &f.root,
                &"a".repeat(64),
                2,
                &digest(MAIN.as_bytes()),
                "0.7.0",
            )
        };
        assert_eq!(check(raw.clone()).is_ok(), version == 7, "v{version}");
        if version == 7 {
            let mut aggregate = raw.clone();
            aggregate["providerId"] = json!("java-sdk-and-jdt-compiler-diagnostics-v1");
            aggregate["backend"] =
                json!("jdk26-javac-compiler-errors-v1+eclipse-jdt-3.44-bindings-v1");
            assert!(check(aggregate).is_err());
            raw["items"][0]["code"] = json!("java.jdt.typeResolution");
            assert!(check(raw).is_err());
        }
    }
}

#[test]
fn editor_diagnostics_refuse_mixed_provenance_codes_and_unbounded_source_claims() {
    let f = Fixture::new();
    for (pointer, value) in [
        ("/providerId", json!("unknown-compiler")),
        ("/backend", json!(BACKEND)),
        ("/items/0/code", json!("java.jdt.typeResolution")),
        ("/items/0/code", json!("java.javac.compiler.warn.unused")),
        ("/analyzedSourceCount", json!(10001)),
    ] {
        let (mut request, mut raw) = editor_diagnostics_fixture(&f);
        request
            .project_context
            .as_mut()
            .unwrap()
            .context_schema_version = "java-project-context-v2".into();
        raw["contextSchemaVersion"] = json!("java-project-context-v2");
        raw["providerId"] = json!("java-sdk-compiler-diagnostics-v1");
        raw["backend"] = json!("jdk25-javac-compiler-errors-v1");
        raw["items"][0]["code"] = json!("java.javac.compiler.err.cant.resolve.location");
        *raw.pointer_mut(pointer).unwrap() = value;
        assert!(
            normalize(
                raw,
                &request,
                &f.root,
                &"a".repeat(64),
                2,
                &digest(MAIN.as_bytes()),
                "0.7.0"
            )
            .is_err(),
            "{pointer}"
        );
    }
    let (request, mut raw) = editor_diagnostics_fixture(&f);
    raw["providerId"] = json!("java-sdk-compiler-diagnostics-v1");
    raw["backend"] = json!("jdk25-javac-compiler-errors-v1");
    raw["items"][0]["code"] = json!("java.javac.compiler.err.cant.resolve.location");
    assert!(normalize(
        raw,
        &request,
        &f.root,
        &"a".repeat(64),
        2,
        &digest(MAIN.as_bytes()),
        "0.7.0"
    )
    .is_err());
}

#[test]
fn editor_diagnostics_reject_stale_incomplete_or_out_of_inventory_errors() {
    let f = Fixture::new();
    let (request, raw) = editor_diagnostics_fixture(&f);
    for (pointer, value) in [
        ("/requestId", json!("other")),
        ("/snapshotHash", json!("0".repeat(64))),
        ("/contextHash", json!("0".repeat(64))),
        ("/platformIdentities", json!([])),
        ("/coverage", json!("all")),
        ("/complete", json!(false)),
        ("/analyzedSourceCount", json!(2)),
        ("/total", json!(0)),
        ("/items/0/severity", json!("warning")),
        ("/items/0/message", json!("")),
        ("/items/0/message", json!("x".repeat(4097))),
        ("/items/0/location/path", json!("../outside.java")),
        ("/items/0/location/range/start/character", json!(5000)),
        ("/sourceAuthority/documents/1/version", json!(20)),
        (
            "/sourceAuthority/documents/1/contentSha256",
            json!("0".repeat(64)),
        ),
        ("/sourceAuthority/documents", json!([])),
        ("/providerSnapshotHash", json!("invalid")),
    ] {
        let mut changed = raw.clone();
        *changed.pointer_mut(pointer).unwrap() = value;
        assert!(
            normalize(
                changed,
                &request,
                &f.root,
                &"a".repeat(64),
                2,
                &digest(MAIN.as_bytes()),
                "0.7.0"
            )
            .is_err(),
            "{pointer}"
        );
    }
    let mut refused = raw;
    refused["status"] = json!("refused");
    refused["error"] = json!({"code":"java.diagnostics.limitExceeded","message":"Complete compiler errors exceed limit"});
    let result = normalize(
        refused,
        &request,
        &f.root,
        &"a".repeat(64),
        2,
        &digest(MAIN.as_bytes()),
        "0.7.0",
    )
    .unwrap();
    assert_eq!(result["status"], "refused");
    assert_eq!(result["refusalCode"], "java.diagnostics.limitExceeded");
    assert!(result.get("items").is_none());
}

#[test]
fn editor_diagnostics_validate_saved_closed_sources_without_fabricating_overlay_documents() {
    let f = Fixture::new();
    let (mut request, mut raw) = editor_diagnostics_fixture(&f);
    request.editor_overlay.as_mut().unwrap().documents.pop();
    raw["sourceAuthority"]["documents"]
        .as_array_mut()
        .unwrap()
        .pop();
    raw["items"][0]["location"] = json!({"path":BASE_PATH,"range":{"start":{"line":0,"character":0},"end":{"line":0,"character":6}}});
    let result = normalize(
        raw,
        &request,
        &f.root,
        &"a".repeat(64),
        2,
        &digest(MAIN.as_bytes()),
        "0.7.0",
    )
    .unwrap();
    assert_eq!(result["analyzedSourceCount"], 3);
    assert_eq!(
        result["editorOverlay"]["documents"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    assert_eq!(result["sourceFiles"][0]["path"], BASE_PATH);
    assert_eq!(result["sourceFiles"][0]["text"], BASE);
    assert_eq!(
        result["sourceFiles"][0]["contentSha256"],
        digest(BASE.as_bytes())
    );
}

#[test]
fn position_navigation_and_editor_diagnostics_use_their_respective_document_versions() {
    let f = Fixture::new();
    let (mut request, _) = editor_diagnostics_fixture(&f);
    request.editor_overlay.as_mut().unwrap().documents[0].version = 99;
    // Diagnostics are requested from the captured editor inventory itself.
    assert!(validate_request(&request, &f.root).is_err());
    // A position query can also carry a distinct view/model version. Its text,
    // inventory versions and response correlation still have to match exactly.
    request.kind = "definition".into();
    request.limit = 1;
    assert!(validate_request(&request, &f.root).is_ok());
    request.editor_overlay.as_mut().unwrap().documents[0]
        .text
        .push_str("changed");
    assert!(validate_request(&request, &f.root).is_err());
}
