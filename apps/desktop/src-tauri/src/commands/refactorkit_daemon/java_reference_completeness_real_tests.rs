//! Real-provider checks for Java reference completeness discovery.
use super::*;
use crate::commands::refactorkit_daemon::{daemon_env_test_lock, java_local_references, transport};

struct DaemonOverride(Option<std::ffi::OsString>);

impl DaemonOverride {
    fn install() -> Self {
        let previous = std::env::var_os("IDE_REFACTORKIT_DAEMON");
        std::env::set_var(
            "IDE_REFACTORKIT_DAEMON",
            std::env::var_os("IDE_REAL_REFACTORKIT_DAEMON").unwrap(),
        );
        Self(previous)
    }
}

impl Drop for DaemonOverride {
    fn drop(&mut self) {
        if let Some(value) = &self.0 {
            std::env::set_var("IDE_REFACTORKIT_DAEMON", value);
        } else {
            std::env::remove_var("IDE_REFACTORKIT_DAEMON");
        }
    }
}

#[test]
#[ignore = "requires a packaged provider without the Java reference completeness discovery"]
fn packaged_correct_empty_without_discovery_remains_unverified() {
    let _env = daemon_env_test_lock();
    let _restore = DaemonOverride::install();
    let fixture = Fixture::new();
    let saved = MAIN.replace(
        "public int run()",
        "public void unused() {} public int run()",
    );
    fs::write(fixture.root.join(MAIN_PATH), &saved).unwrap();
    let mut request = fixture.request("references");
    request.document.text = saved.clone();
    request.include_declaration = false;
    let line = saved.lines().nth(1).unwrap();
    request.position.character = line[..line.find("unused()").unwrap()]
        .encode_utf16()
        .count() as u64;
    let result = query_owned(
        fixture.binding.clone(),
        request.clone(),
        fixture.state.0.clone(),
        fixture.state.1.clone(),
    )
    .unwrap();
    assert_eq!(result["status"], "ready", "{result}");
    assert_eq!(result["complete"], false, "{result}");
    assert_eq!(result["total"], 0, "{result}");
    let mut guard = fixture.state.0.lock().unwrap();
    let active = guard.as_mut().unwrap();
    assert!(!advertises_query_feature(
        &active.capabilities,
        java_local_references::COMPLETE_REQUIRES_TARGET
    ));
    let raw = transport::session_call(
        &mut active.session,
        "intelligence.query",
        json!({
            "requestId":"raw-unused", "kind":"references", "languageId":"java", "path":MAIN_PATH,
            "position":{"line":request.position.line,"character":request.position.character},
            "includeDeclaration":false, "limit":1000, "expectedSnapshotHash":result["snapshotHash"],
            "sourceAuthority":{"kind":"saved-snapshot"}
        }),
        REQUEST_TIMEOUT,
    )
    .unwrap();
    assert_eq!(raw["status"], "ready", "{raw}");
    assert_eq!(raw["complete"], true, "{raw}");
    assert_eq!(raw["total"], 0, "{raw}");
    drop(guard);
    assert_eq!(
        fs::read_to_string(fixture.root.join(MAIN_PATH)).unwrap(),
        saved
    );
}

#[test]
#[ignore = "requires a packaged provider advertising Java reference completeness, JDK 21 and an offline Maven repository"]
fn packaged_java_empty_reference_completeness_requires_provider_discovery() {
    check_empty_reference_completeness(true);
}

#[test]
#[ignore = "requires a packaged provider without Java reference completeness discovery, JDK 21 and an offline Maven repository"]
fn packaged_java_empty_references_without_discovery_remain_unverified() {
    check_empty_reference_completeness(false);
}

fn check_empty_reference_completeness(expect_discovery: bool) {
    let _env = daemon_env_test_lock();
    let _restore = DaemonOverride::install();
    let sdk = fs::canonicalize(std::env::var_os("IDE_JAVA_CONTEXT_TEST_JDK").unwrap()).unwrap();
    let repository = std::env::var("IDE_JAVA_CONTEXT_MAVEN_REPOSITORY").unwrap();
    let fixture = Fixture::new();
    let saved = MAIN
        .replace(
            "public int run()",
            "public void unused() {} public int run()",
        )
        .replace(
            "String marker = \"😀\";",
            "String marker = \"😀\"; marker.length();",
        );
    let draft = saved.replace("void unused()", "void /* draft */ unused()");
    fs::write(fixture.root.join(MAIN_PATH), &saved).unwrap();
    let mut session = spawn_session(&fixture.binding.workspace_id, 1, &fixture.root).unwrap();
    let outcome = (|| {
        let (capabilities, context, initial) =
            open_mixed_maven_navigation_context(&mut session, &fixture.root, &sdk, &repository)?;
        assert_eq!(
            advertises_query_feature(
                &capabilities,
                java_local_references::COMPLETE_REQUIRES_TARGET,
            ),
            expect_discovery
        );
        let mut without_discovery = capabilities.clone();
        for method in without_discovery["methods"].as_array_mut().unwrap() {
            if method["name"] == "intelligence.query" {
                method["features"]
                    .as_object_mut()
                    .unwrap()
                    .remove(java_local_references::COMPLETE_REQUIRES_TARGET);
            }
        }
        let mut opened = Some(initial);
        let verification = (String::from("project.context.aggregate"), json!({}));
        let captured = [(MAIN_PATH.to_string(), digest(saved.as_bytes()))];
        let mut results = Vec::new();
        for (is_draft, text) in [(false, &saved), (true, &draft)] {
            for (index, current_capabilities) in
                [&without_discovery, &capabilities].into_iter().enumerate()
            {
                let mut request = fixture.request("references");
                request.request_id = format!("empty-reference-{is_draft}-{index}");
                request.project_context = Some(context.clone());
                request.document.text = text.clone();
                request.include_declaration = false;
                let line = text.lines().nth(1).unwrap();
                request.position.character = line[..line.find("unused()").unwrap()]
                    .encode_utf16()
                    .count() as u64;
                if is_draft {
                    request.document.version += 1;
                    request.editor_overlay = Some(EditorOverlay {
                        documents: vec![request.document.clone()],
                    });
                }
                results.push(query_session(
                    &fixture.binding,
                    &request,
                    &request,
                    &fixture.root,
                    Some(&sdk),
                    &saved,
                    is_draft.then_some(captured.as_slice()),
                    &mut session,
                    current_capabilities,
                    &mut opened,
                    Some(&verification),
                    &AtomicBool::new(false),
                )?);
            }
        }
        for (index, token) in ["unused()", "length()"].into_iter().enumerate() {
            let mut request = fixture.request("references");
            request.request_id = format!("empty-reference-control-{index}");
            request.project_context = Some(context.clone());
            request.document.text = saved.clone();
            request.include_declaration = index == 0;
            let line = saved.lines().nth(1).unwrap();
            request.position.character =
                line[..line.find(token).unwrap()].encode_utf16().count() as u64;
            results.push(query_session(
                &fixture.binding,
                &request,
                &request,
                &fixture.root,
                Some(&sdk),
                &saved,
                None,
                &mut session,
                &capabilities,
                &mut opened,
                Some(&verification),
                &AtomicBool::new(false),
            )?);
        }
        Ok::<_, String>(results)
    })();
    terminate(&mut session.child);
    let results = outcome.unwrap();
    for pair in [[0, 1], [2, 3]] {
        for field in [
            "workspaceId",
            "generation",
            "documentPath",
            "documentVersion",
            "snapshotHash",
            "indexGeneration",
            "sourceHash",
            "projectContext",
            "editorOverlay",
            "provider",
            "returned",
            "warningCount",
            "sourceFiles",
            "truncated",
        ] {
            assert_eq!(results[pair[0]][field], results[pair[1]][field], "{field}");
        }
        for index in pair {
            assert_eq!(results[index]["status"], "ready", "{}", results[index]);
            assert_eq!(results[index]["total"], 0, "{}", results[index]);
            assert_eq!(results[index]["locations"], json!([]));
        }
        assert_eq!(results[pair[0]]["complete"], false, "{}", results[pair[0]]);
        assert_eq!(
            results[pair[1]]["complete"], expect_discovery,
            "{}",
            results[pair[1]]
        );
    }
    assert_eq!(results[4]["complete"], true, "{}", results[4]);
    assert_eq!(results[4]["total"], 1, "{}", results[4]);
    let line = saved.lines().nth(1).unwrap();
    let start = line[..line.find("unused()").unwrap()]
        .encode_utf16()
        .count();
    assert_eq!(results[4]["locations"][0]["path"], MAIN_PATH);
    assert_eq!(
        results[4]["locations"][0]["range"]["start"]["character"],
        start
    );
    assert_eq!(results[5]["complete"], false, "{}", results[5]);
    assert_eq!(results[5]["total"], 0, "{}", results[5]);
    assert_eq!(
        fs::read_to_string(fixture.root.join(MAIN_PATH)).unwrap(),
        saved
    );
}
