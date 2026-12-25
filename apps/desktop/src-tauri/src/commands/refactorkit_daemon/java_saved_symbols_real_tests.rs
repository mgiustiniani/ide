use super::*;
use crate::commands::refactorkit_daemon::{java_saved_symbols, JavaReadRequests};

fn use_isolated_daemon() -> impl Drop {
    let daemon = std::env::var_os("IDE_REAL_REFACTORKIT_DAEMON").expect("Set isolated daemon");
    struct Restore(Option<std::ffi::OsString>);
    impl Drop for Restore {
        fn drop(&mut self) {
            match self.0.take() {
                Some(value) => std::env::set_var("IDE_REFACTORKIT_DAEMON", value),
                None => std::env::remove_var("IDE_REFACTORKIT_DAEMON"),
            }
        }
    }
    let restore = Restore(std::env::var_os("IDE_REFACTORKIT_DAEMON"));
    std::env::set_var("IDE_REFACTORKIT_DAEMON", daemon);
    restore
}

#[test]
#[ignore = "requires an isolated RefactorKit daemon advertising saved Java symbols and JDK 21"]
fn real_saved_java_symbols_use_selected_maven_source_authority() {
    let _restore = use_isolated_daemon();
    let fixture = Fixture::new();
    let main = "src/main/java/example/Engine.java";
    let test = "src/test/java/example/Engine.java";
    let materials = [
        ("pom.xml", "<project><modelVersion>4.0.0</modelVersion><groupId>example</groupId><artifactId>search-provider</artifactId><version>1</version><properties><maven.compiler.release>17</maven.compiler.release></properties><build><plugins><plugin><groupId>org.apache.maven.plugins</groupId><artifactId>maven-compiler-plugin</artifactId><version>3.13.0</version></plugin></plugins></build></project>\n"),
        (main, "package example;\nclass Engine {\n    /* 😀 */ static int findExact(int value) { return value; }\n    static String findExact(String text) { return text; }\n}\n"),
        (test, "package example;\nclass Engine { static long findExact(long value) { return value; } }\n"),
    ];
    for (name, text) in materials {
        let path = fixture.root.join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }
    let state = JavaProjectContextState::default();
    let mut settings = fixture.request();
    settings.sdk_home = std::env::var("IDE_JAVA_CONTEXT_TEST_JDK").expect("Use full JDK 21");
    let ticket = state.0.revision.fetch_add(1, Ordering::SeqCst) + 1;
    let observed = query_owned(
        fixture.binding.clone(),
        settings.clone(),
        state.0.clone(),
        ticket,
    )
    .unwrap();
    assert_eq!(observed["status"], "available", "{observed}");
    let context = &observed["context"];
    let module = &context["modules"][0];
    let mut request = json!({"workspaceId":fixture.binding.workspace_id,"generation":1,"requestId":"saved-symbol-service",
        "projectContext":{"projectPath":"","sdkHome":settings.sdk_home,"mavenRepository":"",
            "activeMavenProfiles":[],"inactiveMavenProfiles":[],"contextSchemaVersion":context["schemaVersion"],
            "snapshotHash":context["snapshotHash"],"contextHash":context["contextHash"],
            "platformIdentities":context["sdk"].as_array().unwrap().iter().map(|sdk| sdk["identitySha256"].clone()).collect::<Vec<_>>()},
        "scope":{"providerId":module["providerId"],"moduleId":module["id"],"sourceSetId":"main"},
        "query":"example.Engine","limit":50});
    let pending = JavaReadRequests::default();
    let read = |request: &Value| {
        java_saved_symbols::prepare_bound(
            serde_json::from_value(request.clone()).unwrap(),
            &state,
            &pending,
            fixture.binding.clone(),
        )
        .unwrap()()
        .unwrap()
    };
    let main_result = read(&request);
    assert_eq!(main_result["status"], "ready", "{main_result}");
    let symbols = main_result["result"]["symbols"].as_array().unwrap();
    assert_eq!(symbols.len(), 3);
    assert_eq!(symbols[1]["id"], "example.Engine#findExact(int)");
    assert_eq!(
        symbols[2]["id"],
        "example.Engine#findExact(java.lang.String)"
    );
    assert!(symbols
        .iter()
        .all(|symbol| symbol["location"]["path"] == main));
    assert_eq!(symbols[1]["location"]["range"]["start"]["character"], 24);
    request["scope"]["sourceSetId"] = json!("test");
    let test_result = read(&request);
    assert_eq!(test_result["status"], "ready", "{test_result}");
    assert_eq!(test_result["result"]["symbols"][0]["id"], "example.Engine");
    assert_eq!(
        test_result["result"]["symbols"][0]["location"]["path"],
        test
    );
    assert_eq!(
        test_result["result"]["indexGeneration"],
        main_result["result"]["indexGeneration"]
    );
    request["query"] = json!("absentDeclaration");
    assert_eq!(read(&request)["result"]["symbols"], json!([]));
    fs::write(
        fixture.root.join(test),
        "package example; class Edited {}\n",
    )
    .unwrap();
    let stale = read(&request);
    assert_eq!(stale["status"], "refused", "{stale}");
    assert!(stale["result"].is_null());
    assert_eq!(
        fs::read_to_string(fixture.root.join(test)).unwrap(),
        "package example; class Edited {}\n"
    );
    assert_eq!(
        fs::read_to_string(fixture.root.join(main)).unwrap(),
        materials[1].1
    );
    state.shutdown_all();
}

#[test]
#[ignore = "requires an isolated RefactorKit daemon supporting evaluated Gradle symbol search, Gradle and JDK 21"]
fn real_saved_java_symbols_distinguish_gradle_composite_source_sets() {
    let _restore = use_isolated_daemon();
    let fixture = Fixture::new();
    let build = "plugins { id 'java' }\ntasks.withType(JavaCompile).configureEach { options.release = 17 }\n";
    let projects = [
        ("app", "main", "int"),
        ("app", "test", "short"),
        ("tools/app", "main", "long"),
        ("tools/app", "test", "byte"),
    ];
    let mut inputs = BTreeMap::from([
        ("nested/settings.gradle".to_owned(), "rootProject.name = 'workspace'\ninclude ':app'\nincludeBuild 'tools'\n".to_owned()),
        ("nested/tools/settings.gradle".to_owned(), "rootProject.name = 'tools'\ninclude ':app'\n".to_owned()),
        ("nested/app/build.gradle".to_owned(), build.to_owned()),
        ("nested/tools/app/build.gradle".to_owned(), build.to_owned()),
    ]);
    for (module, source_set, parameter) in projects {
        inputs.insert(
            format!("nested/{module}/src/{source_set}/java/example/Engine.java"),
            format!("package example;\r\nclass Engine {{\r\n    /* 😀 */ static {parameter} findExact({parameter} value) {{ return value; }}\r\n}}\r\n"),
        );
    }
    for (relative, text) in &inputs {
        let path = fixture.root.join(relative);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }
    let gradle_home = fixture.root.join("gradle-home");
    fs::create_dir(&gradle_home).unwrap();
    let state = JavaProjectContextState::default();
    let mut settings = fixture.request();
    settings.project_path = "nested".into();
    settings.sdk_home = std::env::var("IDE_JAVA_CONTEXT_TEST_JDK").expect("Use full JDK 21");
    settings.gradle = Some(GradleSettings {
        executable: std::env::var("IDE_JAVA_CONTEXT_TEST_GRADLE").expect("Use installed Gradle"),
        user_home: gradle_home.to_string_lossy().into_owned(),
        gradle_runtime_home: Some(settings.sdk_home.clone()),
        project_properties: BTreeMap::new(),
    });
    settings.evaluate_gradle = Some(true);
    settings.aggregate_gradle_composite_context = Some(true);
    let ticket = state.0.revision.fetch_add(1, Ordering::SeqCst) + 1;
    let selected = query_owned(fixture.binding.clone(), settings.clone(), state.0.clone(), ticket).unwrap();
    assert_eq!(selected["status"], "available", "{selected}");
    let context = &selected["context"];
    assert_eq!(context["schemaVersion"], "java-project-context-v3");
    let modules = context["modules"].as_array().unwrap().iter()
        .filter(|module| module["projectPath"] == ":app").collect::<Vec<_>>();
    assert_eq!(modules.len(), 2);
    assert_ne!(modules[0]["id"], modules[1]["id"]);
    let mut request = json!({"workspaceId":fixture.binding.workspace_id,"generation":1,"requestId":"saved-gradle-symbols",
        "projectContext":{"projectPath":"nested","sdkHome":settings.sdk_home,"mavenRepository":"",
            "activeMavenProfiles":[],"inactiveMavenProfiles":[],"gradle":settings.gradle,
            "contextSchemaVersion":context["schemaVersion"],"snapshotHash":context["snapshotHash"],"contextHash":context["contextHash"],
            "platformIdentities":context["sdk"].as_array().unwrap().iter().map(|sdk| sdk["identitySha256"].clone()).collect::<Vec<_>>()},
        "scope":{"providerId":"gradle-effective-v1"},
        "query":"example.Engine","limit":50});
    let pending = JavaReadRequests::default();
    let read = |request: &Value| java_saved_symbols::prepare_bound(
        serde_json::from_value(request.clone()).unwrap(), &state, &pending, fixture.binding.clone(),
    ).unwrap()().unwrap();
    let mut index_generation = None;
    for (module, source_set, parameter) in projects {
        let root = format!("nested/{module}");
        let selected = modules.iter().find(|module| module["root"] == root).unwrap();
        request["scope"]["moduleId"] = selected["id"].clone();
        request["scope"]["sourceSetId"] = json!(source_set);
        let response = read(&request);
        assert_eq!(response["status"], "ready", "{response}");
        let result = &response["result"];
        assert_eq!(result["scope"], request["scope"]);
        assert_eq!(result["symbols"].as_array().unwrap().len(), 2);
        let method = &result["symbols"][1];
        let path = format!("{root}/src/{source_set}/java/example/Engine.java");
        assert_eq!(method["id"], format!("example.Engine#findExact({parameter})"));
        assert_eq!(method["location"]["path"], path);
        let source_line = inputs[&path].lines().nth(2).unwrap();
        let offset = source_line.find("findExact").unwrap();
        assert_eq!(method["location"]["range"]["start"]["character"], source_line[..offset].encode_utf16().count());
        let generation = result["indexGeneration"].as_u64().unwrap();
        assert_eq!(*index_generation.get_or_insert(generation), generation);
    }
    request["query"] = json!("absentDeclaration");
    assert_eq!(read(&request)["result"]["symbols"], json!([]));
    let changed = "nested/tools/app/build.gradle";
    inputs.get_mut(changed).unwrap().push_str("// external build edit\n");
    fs::write(fixture.root.join(changed), &inputs[changed]).unwrap();
    let stale = read(&request);
    assert_eq!(stale["status"], "refused", "{stale}");
    assert!(stale["result"].is_null());
    for (path, text) in inputs {
        assert_eq!(fs::read_to_string(fixture.root.join(path)).unwrap(), text);
    }
    assert!(!fixture.root.join("nested/.refactorkit/transactions").exists());
    state.shutdown_all();
}
