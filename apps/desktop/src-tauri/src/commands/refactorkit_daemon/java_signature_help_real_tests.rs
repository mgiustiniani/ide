use super::super::super::java_navigation::{query_at, JavaNavigationState};
use super::*;

const CALLER: &str = "src/main/java/example/Caller.java";
const TEST_CALLER: &str = "src/test/java/example/Caller.java";
const TARGET: &str = "src/main/java/example/Target.java";
const SAVED_CALL: &str =
    "package example;\r\nclass Caller { int run() { return Target.score(1, 2); } }\r\n";
const SAVED_TARGET: &str =
    "package example;\r\nclass Target { static int score(int a, int b) { return a + b; } }\r\n";
const DRAFT_TARGET: &str = "package example;\r\nclass Target { static int score(int count, String text) { return count + text.length(); } }\r\n";
const AMBIGUOUS_TARGET: &str = "package example;\r\nclass Target { static int score(int count, String text) { return count; } static int score(int count, StringBuilder text) { return count; } }\r\n";

struct TestRuntime {
    home: Option<std::ffi::OsString>,
    daemon: Option<std::ffi::OsString>,
}

impl TestRuntime {
    fn select(root: &Path) -> Self {
        let daemon = std::env::var_os("IDE_REAL_REFACTORKIT_DAEMON")
            .expect("Select the verified RefactorKit daemon");
        let expected = Path::new(&daemon)
            .canonicalize()
            .expect("Open the selected daemon");
        let previous = Self {
            home: std::env::var_os("IDE_HOME"),
            daemon: std::env::var_os("IDE_REFACTORKIT_DAEMON"),
        };
        std::env::set_var("IDE_HOME", root.join("isolated-ide-home"));
        std::env::set_var("IDE_REFACTORKIT_DAEMON", daemon);
        assert_eq!(
            super::super::super::transport::discover_daemon(),
            Some(expected),
            "Run this qualification in a fresh test process with --test-threads=1"
        );
        previous
    }
}

impl Drop for TestRuntime {
    fn drop(&mut self) {
        for (name, value) in [
            ("IDE_HOME", &self.home),
            ("IDE_REFACTORKIT_DAEMON", &self.daemon),
        ] {
            match value {
                Some(value) => std::env::set_var(name, value),
                None => std::env::remove_var(name),
            }
        }
    }
}

#[test]
#[ignore = "requires a verified RefactorKit archive, Maven and JDK 21"]
fn real_java_signature_help_correlates_captured_buffers() {
    qualify_signature_help(false, false);
}

#[test]
#[ignore = "requires a verified RefactorKit archive, evaluated Gradle and JDK 21"]
fn real_gradle_java_signature_help_correlates_captured_buffers() {
    qualify_signature_help(true, false);
}

#[test]
#[ignore = "requires a verified open-call RefactorKit archive, Maven and JDK 21"]
fn real_java_open_signature_help_correlates_captured_buffers() {
    qualify_signature_help(false, true);
}

#[test]
#[ignore = "requires a verified open-call RefactorKit archive, evaluated Gradle and JDK 21"]
fn real_gradle_java_open_signature_help_correlates_captured_buffers() {
    qualify_signature_help(true, true);
}

fn qualify_signature_help(gradle: bool, open_call: bool) {
    let fixture = Fixture::new();
    let _runtime = TestRuntime::select(&fixture.root);
    fs::create_dir_all(fixture.root.join(CALLER).parent().unwrap()).unwrap();
    fs::write(fixture.root.join(CALLER), SAVED_CALL).unwrap();
    fs::write(fixture.root.join(TARGET), SAVED_TARGET).unwrap();
    if open_call {
        fs::create_dir_all(fixture.root.join(TEST_CALLER).parent().unwrap()).unwrap();
        fs::write(fixture.root.join(TEST_CALLER), SAVED_CALL).unwrap();
    }
    let mut request = fixture.request();
    request.sdk_home = std::env::var("IDE_JAVA_CONTEXT_TEST_JDK").expect("Select JDK 21");
    if gradle {
        configure_gradle(&fixture.root, &mut request);
    } else {
        configure_maven(&fixture.root, &mut request);
    }
    let state = JavaProjectContextState::default();
    let context = query_owned(fixture.binding.clone(), request.clone(), state.shared(), 0).unwrap();
    assert_eq!(context["status"], "available", "{context}");
    let context = &context["context"];
    let mut authority = request_settings(&request);
    authority["snapshotHash"] = context["snapshotHash"].clone();
    authority["contextHash"] = context["contextHash"].clone();
    authority["contextSchemaVersion"] = context["schemaVersion"].clone();
    authority["platformIdentities"] = json!(context["sdk"]
        .as_array()
        .unwrap()
        .iter()
        .map(|sdk| &sdk["identitySha256"])
        .collect::<Vec<_>>());

    let nav = JavaNavigationState::new(&state);
    let query = |path: &str, arguments: &str, version: u64, target: &str| {
        let line = format!(
            "class Caller {{ int run() {{ return /* 😀 */ Target.score({arguments}); }} }}"
        );
        let text = format!("package example;\r\n{line}\r\n");
        let cursor = line.find(',').unwrap() + 1;
        let document = json!({"path":path,"text":text,"version":version});
        let payload = json!({
            "workspaceId":fixture.binding.workspace_id,"generation":1,
            "requestId":format!("signature-{version}"),"kind":"signatureHelp",
            "projectContext":authority,"document":document,
            "position":{"line":1,"character":line[..cursor].encode_utf16().count()},
            "includeDeclaration":false,"limit":1,"editorOverlay":{"documents":[
                document, {"path":TARGET,"text":target,"version":version}
            ]}
        });
        query_at(
            fixture.binding.clone(),
            serde_json::from_value(payload).unwrap(),
            &nav,
        )
        .unwrap()
    };
    let ready = query(CALLER, "1, \"text\"", 4, DRAFT_TARGET);
    assert_eq!(ready["status"], "ready", "{ready}");
    assert_eq!(
        ready["signatures"][0]["label"],
        "int score(int count, String text)"
    );
    assert_eq!(ready["activeParameter"], 1);
    assert_eq!(
        ready["editorOverlay"]["documents"]
            .as_array()
            .unwrap()
            .len(),
        2
    );

    let open = query(CALLER, "1, ", 5, DRAFT_TARGET);
    if open_call {
        assert_eq!(open["status"], "ready", "{open}");
        assert_eq!(
            open["signatures"][0]["label"],
            "int score(int count, String text)"
        );
        assert_eq!(open["activeParameter"], 1);
    } else {
        assert_eq!(
            open["refusalCode"], "java.signatureHelp.bindingUnavailable",
            "{open}"
        );
        assert!(open.get("signatures").is_none());
    }
    let ambiguous = query(CALLER, "1, ", 6, AMBIGUOUS_TARGET);
    assert_eq!(
        ambiguous["refusalCode"], "java.signatureHelp.bindingUnavailable",
        "{ambiguous}"
    );
    assert!(ambiguous.get("signatures").is_none());
    if open_call {
        let test_complete = query(TEST_CALLER, "1, \"text\"", 7, DRAFT_TARGET);
        assert_eq!(test_complete["status"], "ready", "{test_complete}");
        assert_eq!(test_complete["activeParameter"], 1);
        let test_open = query(TEST_CALLER, "1, ", 8, DRAFT_TARGET);
        assert_eq!(
            test_open["refusalCode"], "java.signatureHelp.bindingUnavailable",
            "{test_open}"
        );
        assert!(test_open.get("signatures").is_none());
        assert_eq!(
            fs::read_to_string(fixture.root.join(TEST_CALLER)).unwrap(),
            SAVED_CALL
        );
    }
    if open_call && std::env::var("IDE_MEASURE_JAVA_OPEN_SIGNATURE").as_deref() == Ok("1") {
        for version in 9..14 {
            let started = std::time::Instant::now();
            let response = query(CALLER, "1, ", version, DRAFT_TARGET);
            assert_eq!(response["status"], "ready", "{response}");
            eprintln!(
                "open signature end-to-end: {} ms",
                started.elapsed().as_millis()
            );
        }
    }
    assert_eq!(
        fs::read_to_string(fixture.root.join(CALLER)).unwrap(),
        SAVED_CALL
    );
    assert_eq!(
        fs::read_to_string(fixture.root.join(TARGET)).unwrap(),
        SAVED_TARGET
    );
    assert!(!fixture.root.join("target").exists());
    assert!(!fixture.root.join("build").exists());
    state.shutdown_all();
}

fn configure_maven(root: &Path, request: &mut Request) {
    request.maven_repository = std::env::var("IDE_JAVA_CONTEXT_MAVEN_REPOSITORY").unwrap();
    fs::write(
        root.join("pom.xml"),
        concat!(
            "<project><modelVersion>4.0.0</modelVersion><groupId>example</groupId>",
            "<artifactId>signature-help</artifactId><version>1</version>",
            "<properties><maven.compiler.release>21</maven.compiler.release></properties>",
            "<build><plugins><plugin><artifactId>maven-compiler-plugin</artifactId>",
            "<version>3.13.0</version></plugin></plugins></build></project>"
        ),
    )
    .unwrap();
}

fn configure_gradle(root: &Path, request: &mut Request) {
    fs::write(
        root.join("settings.gradle"),
        "rootProject.name = 'signature-help'\n",
    )
    .unwrap();
    fs::write(root.join("build.gradle"), "plugins { id 'java' }\njava { toolchain { languageVersion = JavaLanguageVersion.of(21) } }\n").unwrap();
    fs::write(root.join("gradle.properties"), format!(
        "org.gradle.daemon=false\norg.gradle.workers.max=2\norg.gradle.java.installations.auto-detect=false\norg.gradle.java.installations.auto-download=false\norg.gradle.java.installations.paths={}\n",
        request.sdk_home,
    )).unwrap();
    request.gradle = Some(GradleSettings {
        executable: std::env::var("IDE_JAVA_CONTEXT_TEST_GRADLE").expect("Select Gradle"),
        user_home: root
            .join(".ide/gradle-cache")
            .to_string_lossy()
            .into_owned(),
        gradle_runtime_home: Some(request.sdk_home.clone()),
        project_properties: BTreeMap::new(),
    });
    request.evaluate_gradle = Some(true);
}
