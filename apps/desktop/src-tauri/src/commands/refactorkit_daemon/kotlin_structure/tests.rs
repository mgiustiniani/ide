use super::*;

#[test]
fn workspace_dependency_assistance_uses_the_advertised_production_operation() {
    let cases = [
        (DraftKind::Completion, "kotlinDraftWorkspaceDependencyCompletion"),
        (DraftKind::Hover, "kotlinDraftWorkspaceDependencyHover"),
        (DraftKind::SignatureHelp, "kotlinDraftWorkspaceDependencySignatureHelp"),
    ];
    for (_, feature) in &cases {
        let capabilities = json!({"methods":[{
            "name":"intelligence.query","requiresProject":true,"writesWorkspace":false,
            "features":{(*feature):true},
        }]});
        for (kind, expected) in &cases {
            assert_eq!(kind.supports_workspace_dependency_assistance(&capabilities), expected == feature);
        }
    }
}

#[test]
fn toolchain_recovery_distinguishes_compiler_jdk_and_project_failures() {
    let refusal = |code: Option<&str>, message: &str| {
        serde_json::to_value(semantic_start_error(SessionCallError {
            kind: SessionCallErrorKind::Rejected,
            rpc_code: Some(-32602),
            rpc_message: Some(message.into()),
            rpc_refusal_code: code.map(str::to_owned),
        })).unwrap()
    };
    let unsupported = "kotlin.compilerVersionUnsupported: Kotlin compiler version must be one of 2.0.21";
    assert_eq!(refusal(None, unsupported)["code"], "kotlin.compilerSettingsRequired");
    assert_eq!(
        refusal(Some("kotlin.compilerIdentityInvalid"), "No readable JAR")["code"],
        "kotlin.compilerSettingsRequired"
    );
    let jdk = refusal(None, "kotlin.jdkVersionUnsupported: JDK major must be 21..21; detected '8.0.1'");
    assert_eq!(jdk["code"], "kotlin.projectJdkRequired");
    assert!(jdk["message"].as_str().unwrap().contains("Java Project"));
    assert!(refusal(Some("kotlin.jvmSourcesMissing"), unsupported)
        .as_str().unwrap().contains("source set"));
    assert!(refusal(None, &format!("{unsupported}; kotlin.jdkVersionUnsupported: another diagnostic")).is_string());
    assert!(refusal(None, &format!("Unknown failure with {unsupported}")).is_string());
}

#[test]
#[ignore = "requires packaged RefactorKit, an offline Maven project and unsupported compiler and JDK fixtures"]
fn kotlin_editor_reads_keep_packaged_compiler_and_jdk_refusals_distinct() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let (project, sdk, request) = mixed_maven_assistance_fixture();
    let path = &request.path;
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let mut old_compiler = toolchain.clone();
    old_compiler["compilerJar"] =
        json!(PathBuf::from(std::env::var_os("IDE_KOTLIN_UNSUPPORTED_COMPILER_JAR").unwrap()));
    let mut old_jdk = toolchain.clone();
    old_jdk["jdkHome"] =
        json!(PathBuf::from(std::env::var_os("IDE_KOTLIN_UNSUPPORTED_JDK").unwrap()));
    type Read = fn(&mut Session, &Request, &str, Value) -> Result<Value, KotlinEditorReadError>;
    fn draft_assist(session: &mut Session, request: &Request, path: &str, toolchain: Value, kind: DraftKind)
        -> Result<Value, KotlinEditorReadError>
    {
        let draft = Draft {
            kind, text: format!("{}\n", request.text), version: 1,
            position: Some(Position { line: 0, character: 0 }), companions: Vec::new(),
        };
        read_draft_with_line_range(session, request, path, toolchain, draft, None, None)
    }
    let readers: [Read; 17] = [
        read_diagnostics,
        read_symbols,
        |session, request, path, toolchain| {
            read_definition(session, request, path, toolchain, Position { line: 0, character: 0 }, None)
        },
        |session, request, path, toolchain| {
            read_references(session, request, path, toolchain, Position { line: 0, character: 0 }, None)
        },
        |session, request, path, toolchain| {
            read_saved_navigation(session, request, path, toolchain, Position { line: 0, character: 0 },
                KotlinNavigationQuery::Implementations, None)
        },
        |session, request, path, toolchain| {
            read_saved_navigation(session, request, path, toolchain, Position { line: 0, character: 0 },
                KotlinNavigationQuery::TypeHierarchy, None)
        },
        |session, request, path, toolchain| {
            read_saved_navigation(session, request, path, toolchain, Position { line: 0, character: 0 },
                KotlinNavigationQuery::CallHierarchy, None)
        },
        |session, request, path, toolchain| {
            let draft = Draft {
                kind: DraftKind::References, text: format!("{}\n", request.text), version: 1,
                position: Some(Position { line: 0, character: 0 }), companions: Vec::new(),
            };
            read_draft_with_line_range(session, request, path, toolchain, draft, None, None)
        },
        |session, request, path, toolchain| {
            let draft = Draft {
                kind: DraftKind::Diagnostics,
                text: format!("{}\n", request.text),
                version: 1,
                position: None,
                companions: Vec::new(),
            };
            read_draft_with_line_range(session, request, path, toolchain, draft, None, None)
        },
        |session, request, path, toolchain| {
            read_rename_preview(session, request, path, toolchain, Position { line: 0, character: 0 }, "updated", false)
        },
        |session, request, path, toolchain| {
            read_file_edit_preview(session, request, path, toolchain, SavedEdit::OrganizeImports, FileEditSelection::WholeFile)
        },
        |session, request, path, toolchain| {
            read_inline_method_preview(session, request, path, toolchain, Position { line: 0, character: 0 })
        },
        |session, request, path, toolchain| {
            read_extract_method_preview(session, request, path, toolchain, KotlinExpressionRange {
                start: Position { line: 0, character: 0 }, end: Position { line: 0, character: 1 },
            }, "extracted".into())
        },
        |session, request, path, toolchain| {
            read_change_signature_parameters(session, request, path, toolchain, Position { line: 0, character: 0 },
                KotlinParameterOperation::Reorder)
        },
        |session, request, path, toolchain| draft_assist(session, request, path, toolchain, DraftKind::Completion),
        |session, request, path, toolchain| draft_assist(session, request, path, toolchain, DraftKind::Hover),
        |session, request, path, toolchain| draft_assist(session, request, path, toolchain, DraftKind::SignatureHelp),
    ];
    for read in readers {
        for (input, compiler_recovery) in [(&old_compiler, true), (&old_jdk, false)] {
            let mut session = spawn_session(&request.workspace_id, 1, &project).unwrap();
            let result = read(&mut session, &request, path, input.clone());
            terminate(&mut session.child);
            let error = serde_json::to_value(result.unwrap_err()).unwrap();
            if compiler_recovery {
                assert_eq!(error["code"], "kotlin.compilerSettingsRequired", "{error}");
                assert!(error["message"].as_str().unwrap().contains("version is unsupported"));
            } else {
                assert_eq!(error["code"], "kotlin.projectJdkRequired", "{error}");
                assert!(error["message"].as_str().unwrap().contains("Java Project"), "{error}");
            }
        }
    }
    source_matches(&project.join(path), &request.text).unwrap();
}

#[test]
fn script_toolchain_recovery_requires_matching_script_authority() {
    let snapshot = json!("c".repeat(64));
    let result = json!({
        "schemaVersion": 1, "requestId": "script", "kind": "diagnostics",
        "host": "standalone", "snapshotHash": snapshot, "status": "refused",
        "error": {"code": "kotlin.scriptToolchainUnavailable", "message": "provider details"}
    });
    let error = |response: &Value, host| serde_json::to_value(
        validate_standalone_script_response(response, "script", "diagnostics", host, &Value::Null, &snapshot).unwrap_err()
    ).unwrap();
    let refused = error(&result, "standalone");
    assert_eq!(refused["code"], "kotlin.scriptToolchainRequired");
    assert!(!refused["message"].as_str().unwrap().contains("provider details"));
    assert_eq!(error(&result, "gradle"), INVALID_SCRIPT_ANALYSIS);
    let mut stale = result;
    stale["snapshotHash"] = json!("d".repeat(64));
    assert_eq!(error(&stale, "standalone"), INVALID_SCRIPT_ANALYSIS);
}

#[test]
#[ignore = "requires packaged RefactorKit and the standalone script and unsupported toolchain fixtures"]
fn standalone_script_reads_preserve_packaged_toolchain_refusal() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let project = PathBuf::from(std::env::var_os("IDE_KOTLIN_TOOLCHAIN_SCRIPT_PROJECT").unwrap());
    let sdk = PathBuf::from(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap());
    let text = read_saved_source(&project.join("Demo.kts")).unwrap();
    let request: Request = serde_json::from_value(json!({
        "workspaceId": "script-toolchain", "workspaceGeneration": 1, "requestId": "script-toolchain",
        "projectPath": ".", "sdkHome": sdk, "mavenRepository": "", "activeMavenProfiles": [],
        "inactiveMavenProfiles": [], "path": "Demo.kts", "text": text,
    })).unwrap();
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let mut session = spawn_session(&request.workspace_id, 1, &project).unwrap();
    let position = Position { line: 1, character: "val result = /* 😀 */ ".encode_utf16().count() as u64 };
    let draft_text = format!("{text}\n");
    for (field, variable) in [("compilerJar", "IDE_KOTLIN_UNSUPPORTED_COMPILER_JAR"), ("jdkHome", "IDE_KOTLIN_UNSUPPORTED_JDK")] {
        let mut unsupported = toolchain.clone();
        unsupported[field] = json!(PathBuf::from(std::env::var_os(variable).unwrap()));
        for (query, draft) in [
            (ScriptQuery::Diagnostics, None),
            (ScriptQuery::Definition(&position), None),
            (ScriptQuery::CallHierarchy(&position), None),
            (ScriptQuery::Hover(&position), Some((draft_text.as_str(), 2))),
        ] {
            let error = query_standalone_script_with_cancellation(
                &mut session, &request, &request.path, unsupported.clone(), query, draft, None,
            ).unwrap_err();
            assert_eq!(serde_json::to_value(error).unwrap()["code"], "kotlin.scriptToolchainRequired");
        }
    }
    let ready = query_standalone_script_with_cancellation(
        &mut session, &request, &request.path, toolchain, ScriptQuery::Diagnostics, None, None,
    );
    terminate(&mut session.child);
    assert_eq!(ready.unwrap()["diagnostics"], json!([]));
    source_matches(&project.join(&request.path), &text).unwrap();
}

#[test]
fn kotlin_editor_read_preserves_the_compiler_settings_refusal_code() {
    let changed = "Compiler artifact kotlin-stdlib-2.0.21.jar does not match the supported Kotlin toolchain.";
    for (configured, message) in [(Ok(None), KOTLIN_COMPILER_SETTINGS_REQUIRED), (Err(changed.into()), changed)] {
        let refusal = require_kotlin_toolchain(configured).err().unwrap();
        assert_eq!(
            serde_json::to_value(refusal).unwrap(),
            json!({"code": "kotlin.compilerSettingsRequired", "message": message})
        );
    }
    let other = "The Kotlin workspace is no longer active.";
    assert_eq!(
        serde_json::to_value(KotlinEditorReadError::from(other)).unwrap(),
        json!(other)
    );
    assert_eq!(
        serde_json::to_value(KotlinEditorReadError::from(KOTLIN_COMPILER_SETTINGS_REQUIRED)).unwrap(),
        json!(KOTLIN_COMPILER_SETTINGS_REQUIRED)
    );
}

#[test]
#[ignore = "requires an isolated IDE_HOME with a missing or changed verified compiler artifact"]
fn kotlin_editor_read_reports_the_unusable_verified_artifact() {
    let sdk = PathBuf::from(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap());
    let expected = std::env::var("IDE_KOTLIN_TEST_COMPILER_REFUSAL").unwrap();
    let refusal = require_kotlin_toolchain(configured_kotlin_toolchain(&sdk)).err().unwrap();
    let response = serde_json::to_value(refusal).unwrap();
    assert_eq!(response["code"], "kotlin.compilerSettingsRequired");
    assert!(response["message"].as_str().unwrap().starts_with(&expected), "{response}");
}

#[test]
fn kotlin_move_paths_accept_java_callers_but_only_rename_kotlin_files() {
    let root = std::env::current_dir().unwrap();
    let source = "pricing/Invoice.kt";
    let destination = "accounting/Invoice.kt";
    let caller = "client/JavaInvoice.java";
    let plan = json!({
        "affectedFiles": [source, destination, caller],
        "structuredDiff": [
            {"type": "modifyFile", "path": source},
            {"type": "modifyFile", "path": caller},
            {"type": "renameFile", "path": source, "newPath": destination}
        ]
    });
    let (moved, callers) = move_paths(&plan, &root, source).unwrap();
    assert_eq!(moved, destination);
    assert_eq!(callers, BTreeSet::from([caller.to_owned()]));

    let mut wrong_destination = plan.clone();
    wrong_destination["structuredDiff"][2]["newPath"] = json!("accounting/Invoice.java");
    wrong_destination["affectedFiles"][1] = json!("accounting/Invoice.java");
    assert!(move_paths(&wrong_destination, &root, source).is_err());

    let mut unexpected_caller = plan;
    unexpected_caller["structuredDiff"][1]["path"] = json!("client/JavaInvoice.txt");
    unexpected_caller["affectedFiles"][2] = json!("client/JavaInvoice.txt");
    assert!(move_paths(&unexpected_caller, &root, source).is_err());
}

#[test]
fn transitive_java_function_definition_checks_the_saved_kotlin_destination() {
    let path = "lib/Navigation.kt";
    let text = "/* 😀 */ fun navigationTarget(value: Int): Int = value + 1\n";
    let start = Position { line: 0, character: 13 };
    let end = Position { line: 0, character: 29 };
    let proof = json!({
        "transitiveKotlinFunctionDefinition": true,
        "definitionOrigin": "upstream-kotlin-source",
        "jvmIdentity": {
            "kind": "callable",
            "ownerBinaryName": "pkg.NavigationKt",
            "memberName": "navigationTarget",
            "descriptor": "(I)I"
        },
        "definitionContentSha256": { (path): digest(text.as_bytes()) }
    });
    assert!(verify_saved_java_kotlin_function_definition(&proof, path, text, &start, &end).is_ok());
    let modified = text.replace("+ 1", "+ 2");
    assert!(verify_saved_java_kotlin_function_definition(&proof, path, &modified, &start, &end).is_err());
    let mut unqualified = proof;
    unqualified["transitiveKotlinFunctionDefinition"] = json!(false);
    assert!(verify_saved_java_kotlin_function_definition(&unqualified, path, text, &start, &end).is_err());
}

#[test]
fn saved_object_alias_property_access_accepts_classified_kotlin_sites() {
    for label in ["read", "write", "read-write"] {
        let row = json!({"accessKind": label});
        assert_eq!(
            saved_object_alias_property_access(&row, "AliasUse.kt").unwrap(),
            row.get("accessKind"),
        );
    }
    assert_eq!(saved_object_alias_property_access(&json!({}), "AliasUse.kt").unwrap(), None);
    assert!(saved_object_alias_property_access(&json!({"accessKind": "declaration"}), "AliasUse.kt").is_err());
    assert!(saved_object_alias_property_access(&json!({"accessKind": null}), "AliasUse.kt").is_err());
    assert!(saved_object_alias_property_access(&json!({"accessKind": "read"}), "AliasUse.java").is_err());
}

#[test]
fn kotlin_draft_cancellation_is_bound_to_the_active_request_and_workspace_generation() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let id = |generation, request_id: &str| DraftCancellationId {
        workspace_id: "kotlin-cancellation-test".into(),
        workspace_generation: generation,
        request_id: request_id.into(),
    };
    let mut request: Request = serde_json::from_value(json!({
        "workspaceId": "kotlin-cancellation-test", "workspaceGeneration": 1,
        "requestId": "kotlin-draft-1", "projectPath": ".", "sdkHome": "/jdk",
        "mavenRepository": "", "activeMavenProfiles": [], "inactiveMavenProfiles": [],
        "path": "build.gradle.kts", "text": "val value = 42"
    })).unwrap();
    assert!(DraftCancellation::register_for_request(&request, &DraftKind::SignatureHelp).is_err());
    let syntax = DraftCancellation::register_for_request(&request, &DraftKind::Diagnostics).unwrap();
    cancel_draft(&id(1, "kotlin-draft-1")).unwrap();
    assert!(syntax.0.load(Ordering::SeqCst));
    drop(syntax);
    request.path = "Draft.kts".into();
    assert!(DraftCancellation::register_for_request(&request, &DraftKind::QuickFix).is_err());
    let active = DraftCancellation::register_for_request(&request, &DraftKind::Diagnostics).unwrap();
    cancel_draft(&id(2, "kotlin-draft-1")).unwrap();
    cancel_draft(&id(1, "kotlin-draft-2")).unwrap();
    assert!(!active.0.load(Ordering::SeqCst));
    cancel_draft(&id(1, "kotlin-draft-1")).unwrap();
    assert!(active.0.load(Ordering::SeqCst));
    drop(active);
    let next = DraftCancellation::register_for_request(&request, &DraftKind::SignatureHelp).unwrap();
    assert!(!next.0.load(Ordering::SeqCst));
    drop(next);
    for path in ["Draft.kt", "Draft.kts", "build.gradle.kts"] {
        request.path = path.into();
        let format = DraftCancellation::register_for_request(&request, &DraftKind::Format).unwrap();
        cancel_draft(&id(1, "kotlin-draft-1")).unwrap();
        assert!(format.0.load(Ordering::SeqCst));
    }
    request.path = "Draft.main.kts".into();
    assert!(DraftCancellation::register_for_request(&request, &DraftKind::Format).is_err());
}

#[test]
fn downstream_kotlin_function_references_require_a_public_function_shape() {
    let response = json!({
        "sourceSetKind": "main", "functionDeclarationKind": "top-level", "completeness": "partial", "complete": false,
        "jvmIdentity": {"kind": "callable", "ownerBinaryName": "pkg.SharedScoreKt",
                        "memberName": "sharedScore", "descriptor": "(I)I"},
    });
    assert_eq!(downstream_kotlin_function_name(&response), Some("sharedScore"));
    for (field, value) in [
        ("sourceSetKind", json!("test")),
        ("functionDeclarationKind", json!("member")),
        ("complete", json!(true)),
    ] {
        let mut invalid = response.clone();
        invalid[field] = value;
        assert_eq!(downstream_kotlin_function_name(&invalid), None);
    }
    let mut constructor = response;
    constructor["jvmIdentity"]["memberName"] = json!("<init>");
    assert_eq!(downstream_kotlin_function_name(&constructor), None);
}

#[test]
fn kotlin_selection_format_requires_exact_scope_and_preserves_surrounding_bytes() {
    let original = "val outside=1\nval inside=2\nval untouched=3\n";
    let lines = LineRange { start_line: 1, end_line: 1 };
    let mut result = json!({
        "formattedText": "val outside=1\nval inside = 2\nval untouched=3\n",
        "formatLines": lines,
    });
    assert!(checked_formatted_text(&result, original, Some(lines), "invalid").is_ok());
    assert!(checked_formatted_text(&result, original, None, "invalid").is_err());
    for text in [
        "val outside = 1\nval inside = 2\nval untouched=3\n",
        "val outside=1\nval inside = 2\nval untouched=3",
        "val outside=1\nval inside = 2\n\nval different=3\n",
        "val outside=1\nval untouched=3\n",
    ] {
        result["formattedText"] = json!(text);
        assert!(checked_formatted_text(&result, original, Some(lines), "invalid").is_err());
    }
}

#[test]
fn kotlin_selection_format_can_wrap_and_unwrap_inside_its_original_line_boundaries() {
    for eol in ["\n", "\r\n"] {
        for newline in ["", eol] {
            let before = ["// outside", "fun f(first: Int, second: Int) = first + second", "// outside"]
                .join(eol) + newline;
            let after = ["// outside", "fun f(", "    first: Int,", "    second: Int", ") = first + second", "// outside"]
                .join(eol) + newline;
            let short = LineRange { start_line: 1, end_line: 1 };
            let long = LineRange { start_line: 1, end_line: 4 };
            let wrap = json!({"formattedText": after, "formatLines": short});
            assert!(checked_formatted_text(&wrap, &before, Some(short), "invalid").is_ok());
            let unwrap = json!({"formattedText": before, "formatLines": long});
            assert!(checked_formatted_text(&unwrap, &after, Some(long), "invalid").is_ok());
        }
    }
}

#[test]
fn kotlin_formatting_preserves_crlf_and_rejects_mixed_line_endings() {
    let original = "val outside=1\r\nval inside=2\r\n";
    let lines = LineRange { start_line: 1, end_line: 1 };
    let mut result = json!({
        "formattedText": "val outside=1\r\nval inside = 2\r\n",
        "formatLines": lines,
    });
    assert!(checked_formatted_text(&result, original, Some(lines), "invalid").is_ok());
    for invalid in [
        "val outside=1\r\nval inside = 2\n",
        "val outside=1\nval inside = 2\n",
        "val outside=1\r\nval inside = 2",
        "val outside = 1\r\nval inside = 2\r\n",
    ] {
        result["formattedText"] = json!(invalid);
        assert!(checked_formatted_text(&result, original, Some(lines), "invalid").is_err());
    }
    result["formattedText"] = json!(original);
    assert!(checked_formatted_text(&result, "val outside=1\nval inside=2\r\n", Some(lines), "invalid").is_err());
}

#[test]
fn kotlin_draft_import_edits_can_only_remove_or_reorder_existing_directives() {
    let text = "package p\n\nimport java.time.Instant as Clock\nimport java.time.Duration\n\nfun now() = Clock.EPOCH\n";
    let mut edit = json!({"range":{"start":{"line":2,"character":0},
        "end":{"line":3,"character":25}}, "newText":"import java.time.Instant as Clock"});
    assert!(check_import_organization_edit(text, &edit, "invalid").is_ok());
    edit["newText"] = json!("import java.time.Instant as Clock; println(0)");
    assert!(check_import_organization_edit(text, &edit, "invalid").is_err());
    edit["newText"] = json!("import java.time.Instant as Other");
    assert!(check_import_organization_edit(text, &edit, "invalid").is_err());
    edit["newText"] = json!("import java.time.Instant as Clock");
    edit["range"]["end"] = json!({"line":5,"character":23});
    assert!(check_import_organization_edit(text, &edit, "invalid").is_err());
}

#[test]
fn kotlin_draft_import_edits_require_the_file_preamble() {
    let removal = |line| json!({"range":{"start":{"line":line,"character":0},
        "end":{"line":line,"character":25}}, "newText":""});
    let embedded = "val text = \"\"\"\npackage fake\n\nimport java.time.Duration\n\"\"\"\n";
    assert!(check_import_organization_edit(embedded, &removal(3), "invalid").is_err());
    let packaged = "/* License /* nested */ 😀 */\npackage example\n\nimport java.time.Duration\n";
    assert!(check_import_organization_edit(packaged, &removal(3), "invalid").is_ok());
    let unpackaged = "// License\r\nimport java.time.Duration\r\n";
    assert!(check_import_organization_edit(unpackaged, &removal(1), "invalid").is_ok());
    let intervening = "package example\nval text = \"\"\"\npackage fake\n\nimport java.time.Duration\n\"\"\"\n";
    assert!(check_import_organization_edit(intervening, &removal(4), "invalid").is_err());
}

#[test]
fn kotlin_missing_import_edits_preserve_the_header_and_line_endings() {
    let insertion = |line, text| json!({"range":{"start":{"line":line,"character":0},
        "end":{"line":line,"character":0}}, "newText":text});
    let name = "java.time.LocalDate";
    let lf = "\nimport java.time.LocalDate\n";
    let crlf = "\r\nimport java.time.LocalDate\r\n";
    let named = "/* License /* nested */ 😀 */\r\n\r\npackage sample\r\n\r\nfun now() = LocalDate.EPOCH\r\n";
    assert!(check_missing_import_edit(named, &insertion(3, crlf), name, "invalid").is_ok());
    assert!(check_missing_import_edit(named, &insertion(3, lf), name, "invalid").is_err());
    assert!(check_missing_import_edit(named, &insertion(2, crlf), name, "invalid").is_err());
    let unpackaged = "// License\n\nfun now() = LocalDate.EPOCH\n";
    assert!(check_missing_import_edit(unpackaged, &insertion(2, lf), name, "invalid").is_ok());
    assert!(check_missing_import_edit(unpackaged, &insertion(2, "import java.time.LocalDate"), name, "invalid").is_err());
    let embedded = "val quote = \"\"\"\npackage fake\n\nLocalDate\n\"\"\"\n";
    assert!(check_missing_import_edit(embedded, &insertion(2, lf), name, "invalid").is_err());
}

#[test]
fn kotlin_import_edits_skip_file_annotations_and_their_arguments() {
    let annotated = "@file:[Suppress(\"\"\"\npackage fake\nimport java.util.UUID\n\"\"\") JvmName(\"Demo\")]\n\nimport java.time.Duration\n";
    let insertion = |line| json!({"range":{"start":{"line":line,"character":0},
        "end":{"line":line,"character":0}}, "newText":"\nimport java.time.LocalDate\n"});
    assert!(check_missing_import_edit(annotated, &insertion(5), "java.time.LocalDate", "invalid").is_ok());
    assert!(check_missing_import_edit(annotated, &insertion(2), "java.time.LocalDate", "invalid").is_err());
    let removal = json!({"range":{"start":{"line":5,"character":0},
        "end":{"line":5,"character":25}}, "newText":""});
    assert!(check_import_organization_edit(annotated, &removal, "invalid").is_ok());
    assert!(kotlin_after_file_header("@file:Suppress(\"x${call()}\")\npackage p\n").is_none());
    assert!(kotlin_after_file_header("@file:[Suppress(\"x\")\npackage p\n").is_none());
}

#[cfg(target_os = "linux")]
#[test]
#[ignore = "requires packaged RefactorKit, Kotlin compiler and a Maven project with Kotlin MAIN and TEST"]
fn adds_kotlin_imports_after_a_license_header_or_in_the_default_package() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let sdk = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap()).unwrap();
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let project = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_DRAFT_IMPORTS_PROJECT").unwrap()).unwrap();
    let repository = std::env::var("IDE_KOTLIN_MIXED_MAVEN_REPOSITORY").unwrap();
    for (source_set, header, eol, insertion) in [
        ("main", "/* License /* nested */ 😀 */\r\n\r\npackage fixture\r\n\r\n", "\r\n", 3),
        ("test", "// License\n\n", "\n", 2),
        ("main", "@file:JvmName(\"HeaderProbe\")\r\npackage fixture\r\n\r\n", "\r\n", 2),
        ("test", "@file:[Suppress(\"\"\"\npackage fake\nimport java.util.UUID\n\"\"\") JvmName(\"HeaderDefault\")]\n\n", "\n", 5),
    ] {
        let path = format!("app/src/{source_set}/kotlin/fixture/MyImports.kt");
        let saved = read_saved_source(&project.join(&path)).unwrap();
        let request = Request {
            workspace_id: "kotlin-missing-import-header".into(), workspace_generation: 1, project_path: ".".into(),
            sdk_home: sdk.to_string_lossy().into_owned(), path: path.clone(), text: saved.clone(),
            maven_repository: repository.clone(), active_maven_profiles: vec![], inactive_maven_profiles: vec![],
            gradle_context: None, request_id: format!("missing-import-header-{source_set}"),
        };
        let body = "fun headerImportProbe() = /* 😀 */ LocalDate.EPOCH";
        let position = Position {
            line: header.lines().count() as u64,
            character: body.split_once("LocalDate").unwrap().0.encode_utf16().count() as u64,
        };
        let text = format!("{header}{body}{eol}");
        let mut session = spawn_session(&request.workspace_id, 1, &project).unwrap();
        let result = read_draft(&mut session, &request, &path, toolchain.clone(), Draft {
            kind: DraftKind::QuickFix, text, version: 3, position: Some(position), companions: vec![],
        });
        terminate(&mut session.child);
        let result = result.unwrap_or_else(|error| panic!("{source_set}: {error}"));
        let point = json!({"line": insertion, "character": 0});
        assert_eq!(result["qualifiedName"], "java.time.LocalDate");
        assert_eq!(result["edit"], json!({
            "range": {"start": point, "end": point},
            "newText": format!("{eol}import java.time.LocalDate{eol}"),
        }));
        assert_eq!(read_saved_source(&project.join(path)).unwrap(), saved);
    }
}

#[cfg(target_os = "linux")]
#[test]
#[ignore = "requires packaged RefactorKit, Kotlin compiler and a Maven project with Kotlin MAIN and TEST"]
fn organizes_kotlin_main_and_test_imports_from_the_editor_overlay() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let sdk = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap()).unwrap();
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let project = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_DRAFT_IMPORTS_PROJECT").unwrap()).unwrap();
    let repository = std::env::var("IDE_KOTLIN_MIXED_MAVEN_REPOSITORY").unwrap();
    for source_set in ["main", "test"] {
        let path = format!("app/src/{source_set}/kotlin/fixture/MyImports.kt");
        let saved = read_saved_source(&project.join(&path)).unwrap();
        let draft = saved.replace("import java.time.Instant", "import java.time.Duration\nimport java.time.Instant");
        let request = Request {
            workspace_id: "kotlin-draft-imports".into(), workspace_generation: 1, project_path: ".".into(),
            sdk_home: sdk.to_string_lossy().into_owned(), path: path.clone(), text: saved.clone(),
            maven_repository: repository.clone(), active_maven_profiles: vec![], inactive_maven_profiles: vec![],
            gradle_context: None, request_id: format!("organize-imports-{source_set}"),
        };
        let mut session = spawn_session(&request.workspace_id, 1, &project).unwrap();
        let outcome = (|| -> Result<_, String> {
            let mut organize = |text, version| read_draft_cancellable(&mut session, &request, &path, toolchain.clone(), Draft {
                kind: DraftKind::OrganizeImports, text, version, position: None, companions: vec![],
            }, None);
            let changed = organize(draft, 3)?;
            let unchanged = organize(saved.clone(), 4)?;
            let commented = organize(saved.replace("\n\nfun", "\n// import note\n\nfun"), 5);
            Ok((changed, unchanged, commented))
        })();
        terminate(&mut session.child);
        let (result, unchanged, commented) = outcome.unwrap_or_else(|error| panic!("{source_set}: {error}"));
        assert_eq!(result["version"], 3);
        assert_eq!(result["edit"]["range"], json!({
            "start":{"line":2,"character":0}, "end":{"line":3,"character":33}
        }));
        assert_eq!(result["edit"]["newText"], "import java.time.Instant as Clock");
        assert_eq!(unchanged["version"], 4);
        assert!(unchanged.get("edit").is_none());
        assert!(commented.unwrap_err().contains("one uncommented import block"));
        assert_eq!(read_saved_source(&project.join(path)).unwrap(), saved);
    }
}

#[cfg(target_os = "linux")]
#[test]
#[ignore = "requires packaged RefactorKit and a mixed Maven fixture with Java outline helpers"]
fn organizes_kotlin_imports_against_captured_java_in_main_and_test() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let sdk = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap()).unwrap();
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let project = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_DRAFT_IMPORTS_PROJECT").unwrap()).unwrap();
    let repository = std::env::var("IDE_KOTLIN_MIXED_MAVEN_REPOSITORY").unwrap();
    for (source_set, helper) in [("main", "MainOutlineHelper"), ("test", "TestOutlineHelper")] {
        let path = format!("app/src/{source_set}/kotlin/fixture/MyImports.kt");
        let saved = read_saved_source(&project.join(&path)).unwrap();
        let java_path = format!("app/src/{source_set}/java/fixture/{helper}.java");
        let saved_java = read_saved_source(&project.join(&java_path)).unwrap();
        let java = saved_java.replace("savedOnly()", "draftOnly()");
        assert_ne!(saved_java, java);
        let retained = format!("import fixture.{helper} as JavaHelper");
        let clean = format!("package fixture\n\n{retained}\n\nfun readDraft(): Int = /* 😀 */ JavaHelper.draftOnly()\n");
        let draft = clean.replace(&retained, &format!("import java.time.Duration\n{retained}"));
        let mut session = spawn_session("kotlin-mixed-imports", 1, &project).unwrap();
        let mut query = |label, version, text, java| {
            let request = Request {
                workspace_id: "kotlin-mixed-imports".into(), workspace_generation: 1, project_path: ".".into(),
                sdk_home: sdk.to_string_lossy().into_owned(), path: path.clone(), text: saved.clone(),
                maven_repository: repository.clone(), active_maven_profiles: vec![], inactive_maven_profiles: vec![],
                gradle_context: None, request_id: format!("mixed-imports-{source_set}-{label}"),
            };
            read_draft(&mut session, &request, &path, toolchain.clone(), Draft {
                kind: DraftKind::OrganizeImports, text, version, position: None,
                companions: vec![Document { path: java_path.clone(), version, text: java }],
            })
        };
        let changed = query("edit", 3, draft.clone(), java.clone());
        let unchanged = query("no-edit", 4, clean, java);
        let removed = query("missing-binding", 5, draft, saved_java.clone());
        terminate(&mut session.child);
        let changed = changed.unwrap_or_else(|error| panic!("{source_set}: {error}"));
        let unchanged = unchanged.unwrap_or_else(|error| panic!("{source_set}: {error}"));
        assert_eq!(changed["version"], 3);
        assert_eq!(changed["edit"]["range"], json!({
            "start":{"line":2,"character":0}, "end":{"line":3,"character":retained.encode_utf16().count()}
        }));
        assert_eq!(changed["edit"]["newText"], retained);
        assert_eq!(unchanged["version"], 4);
        assert!(unchanged.get("edit").is_none());
        assert!(removed.is_err(), "{source_set}: returned an edit with a missing Java binding");
        assert_eq!(read_saved_source(&project.join(path)).unwrap(), saved);
        assert_eq!(read_saved_source(&project.join(java_path)).unwrap(), saved_java);
    }
}

#[cfg(target_os = "linux")]
#[test]
#[ignore = "requires packaged RefactorKit, configured KtLint and Kotlin compiler, and Maven and script fixtures"]
fn formats_selected_lines_in_project_and_script_buffers_with_the_packaged_daemon() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let sdk = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap()).unwrap();
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let project = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_FORMAT_SELECTION_PROJECT").unwrap()).unwrap();
    let scripts = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_FORMAT_SELECTION_SCRIPTS").unwrap()).unwrap();
    let repository = std::env::var("IDE_KOTLIN_MIXED_MAVEN_REPOSITORY").unwrap();
    for (root, path, original_line, formatted_line) in [
        (&project, "app/src/main/kotlin/pkg/Greeter.kt", "        val chosen=\"x\" // 😀", "        val chosen = \"x\" // 😀"),
        (&scripts, "Demo.kts", "val chosen=\"x\" // 😀", "val chosen = \"x\" // 😀"),
        (&scripts, "settings.gradle.kts", "val chosen=\"x\" // 😀", "val chosen = \"x\" // 😀"),
    ] {
        let saved = read_saved_source(&root.join(path)).unwrap();
        let text = saved.replace("chosen=\"saved\"", "chosen=\"x\"");
        let line = text.lines().position(|line| line == original_line).unwrap();
        let expected = text.replace(original_line, formatted_line);
        let request = Request {
            workspace_id: "kotlin-selection-format".into(), workspace_generation: 1, project_path: ".".into(),
            sdk_home: sdk.to_string_lossy().into_owned(), path: path.into(), text: saved.clone(),
            maven_repository: if path.ends_with(".kt") { repository.clone() } else { String::new() },
            active_maven_profiles: vec![], inactive_maven_profiles: vec![], gradle_context: None,
            request_id: "format-selected-lines".into(),
        };
        let mut session = spawn_session(&request.workspace_id, 1, root).unwrap();
        let lines = Some(LineRange { start_line: line, end_line: line });
        let result = (|| -> Result<_, String> {
            let mut format = |lines| if path.ends_with(".kt") {
                read_draft_with_line_range(&mut session, &request, path, toolchain.clone(), Draft {
                    kind: DraftKind::Format, text: text.clone(), version: 3, position: None, companions: vec![],
                }, None, lines)
            } else {
                query_standalone_script(&mut session, &request, path, toolchain.clone(), ScriptQuery::Format(lines), Some((&text, 3))).map_err(Into::into)
            };
            let selected = format(lines)?;
            let full = format(None)?;
            Ok((selected, full))
        })();
        terminate(&mut session.child);
        let (formatted, full) = result.unwrap_or_else(|error| panic!("{path}: {error}"));
        assert_eq!(formatted["version"], 3);
        assert_eq!(formatted["formattedText"], expected);
        let full = full["formattedText"].as_str().unwrap();
        assert!(full.contains("val outside = "));
        let eol = if saved.contains('\r') { "\r\n" } else { "\n" };
        assert!(uses_format_line_ending(full, eol));
        assert_eq!(read_saved_source(&root.join(path)).unwrap(), saved);
    }
}

#[cfg(target_os = "linux")]
#[test]
#[ignore = "requires packaged RefactorKit, configured KtLint and Kotlin compiler, and the Maven format fixture"]
fn kotlin_project_format_cancellation_releases_the_daemon_for_organize_imports() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let sdk = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap()).unwrap();
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let root = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_FORMAT_SELECTION_PROJECT").unwrap()).unwrap();
    let path = "app/src/main/kotlin/pkg/Greeter.kt";
    let saved = read_saved_source(&root.join(path)).unwrap();
    let text = saved.replace("package pkg\n", "package pkg\n\nimport java.util.UUID\n\n");
    assert_ne!(saved, text);
    let request = Request {
        workspace_id: "kotlin-format-cancellation".into(), workspace_generation: 1, project_path: ".".into(),
        sdk_home: sdk.to_string_lossy().into_owned(), path: path.into(), text: saved.clone(),
        maven_repository: std::env::var("IDE_KOTLIN_MIXED_MAVEN_REPOSITORY").unwrap(),
        active_maven_profiles: vec![], inactive_maven_profiles: vec![], gradle_context: None,
        request_id: "cancel-project-format".into(),
    };
    let draft = |kind| Draft { kind, text: text.clone(), version: 3, position: None, companions: vec![] };
    let mut session = spawn_session(&request.workspace_id, 1, &root).unwrap();
    let daemon = session.child.id();
    let cancelled = cancel_running_draft_worker(&request, &DraftKind::Format, daemon, b"--format", |flag| {
        read_draft_cancellable(&mut session, &request, path, toolchain.clone(), draft(DraftKind::Format), Some(flag))
    });
    let request = Request { request_id: "organize-after-format-cancel".into(), ..request };
    let registration = DraftCancellation::register_for_request(&request, &DraftKind::OrganizeImports).unwrap();
    let organized = read_draft_cancellable(&mut session, &request, path, toolchain,
        draft(DraftKind::OrganizeImports), Some(registration.0.as_ref()));
    assert_eq!(session.child.id(), daemon);
    terminate(&mut session.child);
    cancelled.unwrap();
    let organized = organized.unwrap();
    assert_eq!(organized["version"], 3);
    assert_eq!(organized["edit"]["range"]["start"]["line"], 2);
    assert_eq!(organized["edit"]["newText"], "");
    assert_eq!(read_saved_source(&root.join(path)).unwrap(), saved);
}

#[cfg(target_os = "linux")]
#[test]
#[ignore = "requires packaged RefactorKit, configured KtLint and Kotlin compiler, and the script format fixtures"]
fn cancels_script_formatting_and_retries_in_the_same_daemon() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let sdk = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap()).unwrap();
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let root = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_FORMAT_SELECTION_SCRIPTS").unwrap()).unwrap();
    for (index, path) in ["Demo.kts", "settings.gradle.kts"].into_iter().enumerate() {
        let saved = read_saved_source(&root.join(path)).unwrap();
        let draft = saved.replace("chosen=\"saved\"", "chosen=\"x\"");
        let expected = draft.replace("chosen=\"x\"", "chosen = \"x\"");
        let line = draft.lines().position(|line| line.contains("chosen=\"x\"")).unwrap();
        let request = Request {
            workspace_id: "kotlin-script-format-cancellation".into(), workspace_generation: 1,
            project_path: ".".into(), sdk_home: sdk.to_string_lossy().into_owned(), path: path.into(), text: saved.clone(),
            maven_repository: String::new(), active_maven_profiles: vec![], inactive_maven_profiles: vec![],
            gradle_context: None, request_id: format!("cancel-script-format-{index}"),
        };
        let mut session = spawn_session(&request.workspace_id, 1, &root).unwrap();
        let daemon = session.child.id();
        let lines = Some(LineRange { start_line: line, end_line: line });
        let cancelled = cancel_running_draft_worker(&request, &DraftKind::Format, daemon, b"--format", |flag| {
            query_standalone_script_with_cancellation(&mut session, &request, path, toolchain.clone(),
                ScriptQuery::Format(lines), Some((&draft, 3)), Some(flag)).map_err(Into::into)
        });
        let request = Request { request_id: format!("retry-script-format-{index}"), ..request };
        let retry = query_standalone_script(&mut session, &request, path, toolchain.clone(),
            ScriptQuery::Format(lines), Some((&draft, 3)));
        assert_eq!(session.child.id(), daemon);
        terminate(&mut session.child);
        cancelled.unwrap_or_else(|error| panic!("{path}: {error}"));
        let retry = retry.unwrap();
        assert_eq!(retry["version"], 3);
        assert_eq!(retry["formattedText"], expected);
        assert_eq!(read_saved_source(&root.join(path)).unwrap(), saved);
    }
}

#[cfg(target_os = "linux")]
fn cancel_running_draft_worker(
    request: &Request,
    kind: &DraftKind,
    daemon: u32,
    worker_argument: &[u8],
    query: impl FnOnce(&AtomicBool) -> Result<Value, String>,
) -> Result<(), String> {
    let registration = DraftCancellation::register_for_request(request, kind)?;
    let cancellation_id = DraftCancellationId::for_request(request);
    let (result, worker) = std::thread::scope(|scope| {
        let observer = scope.spawn(|| {
            let deadline = std::time::Instant::now() + Duration::from_secs(30);
            while std::time::Instant::now() < deadline {
                if let Some(pid) = compiler_worker_pid(daemon, worker_argument) {
                    cancel_draft(&cancellation_id).unwrap();
                    return Some(pid);
                }
                std::thread::sleep(Duration::from_millis(10));
            }
            None
        });
        (query(registration.0.as_ref()), observer.join().unwrap())
    });
    let worker = worker.ok_or_else(|| format!("The worker did not start: {result:?}"))?;
    if result.as_ref().err().map(String::as_str) != Some(DRAFT_CANCELLED) {
        return Err(format!("Expected cancellation: {result:?}"));
    }
    if Path::new("/proc").join(worker).exists() {
        return Err("The canceled worker is still running.".into());
    }
    Ok(())
}

#[test]
fn kotlin_draft_read_acknowledges_registration_through_desktop_ipc() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let acknowledgements = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let observed = acknowledgements.clone();
    let app = tauri::test::mock_builder()
        .manage(JavaProjectContextState::default())
        .invoke_handler(tauri::generate_handler![
            read_refactorkit_kotlin_draft, read_refactorkit_kotlin_definition,
            read_refactorkit_kotlin_references, read_refactorkit_kotlin_implementations,
            read_refactorkit_kotlin_type_hierarchy, read_refactorkit_kotlin_call_hierarchy,
        ])
        .channel_interceptor(move |_, callback, index, _| {
            if callback.0 == 42 && index == 0 {
                observed.fetch_add(1, Ordering::SeqCst);
                cancel_draft(&DraftCancellationId {
                    workspace_id: "diagnostics-ipc-test".into(),
                    workspace_generation: 1,
                    request_id: "kotlin-diagnostics-1".into(),
                }).unwrap();
            }
            true
        })
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .unwrap();
    let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default()).build().unwrap();
    let kinds = ["diagnostics", "documentSymbols", "definition", "references",
        "implementations", "typeHierarchy", "callHierarchy"];
    let saved_commands = ["definition", "references", "implementations", "type_hierarchy", "call_hierarchy"];
    for (command, draft_kind) in kinds.into_iter().map(|kind| ("draft", Some(kind)))
        .chain(saved_commands.into_iter().map(|command| (command, None)))
    {
        let position = json!({"line": 0, "character": 4});
        let mut body = json!({
            "request": {
                "workspaceId": "diagnostics-ipc-test", "workspaceGeneration": 1,
                "requestId": "kotlin-diagnostics-1", "projectPath": ".", "sdkHome": "/jdk",
                "mavenRepository": "", "activeMavenProfiles": [], "inactiveMavenProfiles": [],
                "path": "Draft.kt", "text": "val value = 42"
            },
            "onRegistered": "__CHANNEL__:42"
        });
        if let Some(kind) = draft_kind {
            body["draft"] = json!({"kind": kind, "text": "val value = 43", "version": 1,
                "position": if matches!(kind, "diagnostics" | "documentSymbols") { Value::Null } else { position }});
        } else {
            body["position"] = position;
        }
        let error = tauri::test::get_ipc_response(&window, tauri::webview::InvokeRequest {
            cmd: format!("read_refactorkit_kotlin_{command}"),
            callback: tauri::ipc::CallbackFn(0),
            error: tauri::ipc::CallbackFn(1),
            url: "tauri://localhost".parse().unwrap(),
            body: body.into(),
            headers: Default::default(),
            invoke_key: tauri::test::INVOKE_KEY.to_string(),
        }).unwrap_err();
        assert_eq!(error, json!(DRAFT_CANCELLED));
    }
    assert_eq!(acknowledgements.load(Ordering::SeqCst), kinds.len() + saved_commands.len());
}

#[cfg(target_os = "linux")]
#[test]
#[ignore = "requires JDK 21, a packaged daemon and the mixed Maven reactor"]
fn kotlin_draft_diagnostics_cancellation_releases_the_real_daemon_for_the_next_signature() {
    assert_read_cancellation_releases_the_daemon(DraftKind::Diagnostics, false);
}

#[cfg(target_os = "linux")]
#[test]
#[ignore = "requires JDK 21, a packaged daemon and the mixed Maven reactor"]
fn kotlin_draft_outline_cancellation_releases_the_real_daemon_for_the_next_signature() {
    assert_read_cancellation_releases_the_daemon(DraftKind::DocumentSymbols, false);
}

#[cfg(target_os = "linux")]
#[test]
#[ignore = "requires JDK 21, a packaged daemon and the mixed Maven reactor"]
fn kotlin_draft_navigation_cancellation_releases_the_real_daemon_for_the_next_signature() {
    assert_read_cancellation_releases_the_daemon(DraftKind::Definition, false);
    assert_read_cancellation_releases_the_daemon(DraftKind::References, false);
}

#[cfg(target_os = "linux")]
#[test]
#[ignore = "requires JDK 21, a packaged daemon and the mixed Maven reactor"]
fn kotlin_draft_type_navigation_cancellation_releases_the_real_daemon_for_the_next_signature() {
    assert_read_cancellation_releases_the_daemon(DraftKind::Implementations, false);
    assert_read_cancellation_releases_the_daemon(DraftKind::TypeHierarchy, false);
}

#[cfg(target_os = "linux")]
#[test]
#[ignore = "requires JDK 21, a packaged daemon, the mixed Maven reactor and IDE_JAVA_CONTEXT_TRACE_PATH"]
fn kotlin_draft_outgoing_hierarchy_cancellation_releases_the_real_daemon_for_the_next_signature() {
    assert_read_cancellation_releases_the_daemon(DraftKind::CallHierarchy, false);
}

#[cfg(target_os = "linux")]
#[test]
#[ignore = "requires JDK 21, a packaged daemon, IDE_KOTLIN_SAVED_CANCELLATION_PROJECT and IDE_JAVA_CONTEXT_TRACE_PATH"]
fn kotlin_saved_navigation_cancellation_releases_the_real_daemon_for_the_next_signature() {
    for kind in [DraftKind::Definition, DraftKind::References, DraftKind::Implementations,
        DraftKind::TypeHierarchy, DraftKind::CallHierarchy]
    {
        assert_read_cancellation_releases_the_daemon(kind, true);
    }
}

#[cfg(target_os = "linux")]
#[test]
#[ignore = "requires JDK 21, the packaged script cancellation daemon and IDE_JAVA_CONTEXT_TRACE_PATH"]
fn cancels_a_running_standalone_script_worker_and_reads_again_in_the_same_session() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let sdk = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap()).unwrap();
    let trace = PathBuf::from(std::env::var_os("IDE_JAVA_CONTEXT_TRACE_PATH").unwrap());
    let offset = std::fs::metadata(&trace).map_or(0, |row| row.len() as usize);
    let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    let workspace = std::env::temp_dir().join(format!("ide-kotlin-script-cancel-{}-{nonce}", std::process::id()));
    std::fs::create_dir(&workspace).unwrap();
    let workspace = workspace.canonicalize().unwrap();
    let script = "Demo.kts";
    let saved = "fun answer(value: Int): Int = value + 1\nval reply = /* 😀 */ answer(41)\n";
    let draft = format!("{saved}val onlyInDraft = reply\n");
    std::fs::write(workspace.join(script), saved).unwrap();
    let request: Request = serde_json::from_value(json!({
        "workspaceId":"kotlin-script-cancel", "workspaceGeneration":1, "requestId":"script-outline-to-cancel",
        "projectPath":".", "sdkHome":sdk, "mavenRepository":"",
        "activeMavenProfiles":[], "inactiveMavenProfiles":[], "path":script, "text":saved,
    })).unwrap();
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let mut session = spawn_session(&request.workspace_id, 1, &workspace).unwrap();
    let pid = session.child.id();
    let registration = DraftCancellation::register_for_request(&request, &DraftKind::DocumentSymbols).unwrap();
    let id = DraftCancellationId::for_request(&request);
    let (cancelled, worker) = std::thread::scope(|scope| {
        let observer = scope.spawn(|| {
            let started = std::time::Instant::now();
            while started.elapsed() < Duration::from_secs(20) {
                if let Some(worker) = compiler_worker_pid(pid, b"org.refactorkit.kotlin.bridge.KotlinStandaloneScriptBridgeMain") {
                    cancel_draft(&id).unwrap();
                    return Some(worker);
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            None
        });
        let result = query_standalone_script_with_cancellation(&mut session, &request, script, toolchain.clone(),
            ScriptQuery::Outline { include_types: true, include_nested_types: true },
            Some((&draft, 3)), Some(registration.0.as_ref()));
        (result, observer.join().unwrap())
    });
    drop(registration);
    let worker_exited = worker.as_ref().is_some_and(|pid| !Path::new("/proc").join(pid).exists());
    let request = Request { request_id: "script-after-cancel".into(), ..request };
    let position = Position { line: 1, character: "val reply = /* 😀 */ ".encode_utf16().count() as u64 };
    let follow_up = query_standalone_script(&mut session, &request, script, toolchain, ScriptQuery::Definition(&position), None);
    terminate(&mut session.child);
    let source = read_saved_source(&workspace.join(script));
    std::fs::remove_dir_all(&workspace).unwrap();
    assert!(worker.is_some(), "The script compiler must start before cancellation: {cancelled:?}");
    assert_eq!(String::from(cancelled.unwrap_err()), DRAFT_CANCELLED);
    assert!(worker_exited);
    assert_eq!(source.unwrap(), saved);
    assert_eq!(follow_up.unwrap()["location"]["range"]["start"], json!({"line": 0, "character": 4}));
    let trace = std::fs::read_to_string(trace).unwrap();
    let rows: Vec<Value> = trace[offset..].lines().map(|line| serde_json::from_str(line).unwrap()).collect();
    let notification = rows.iter().find(|row| row["event"] == "refactorkit.daemon.rpc.cancel"
        && row["details"]["semanticRequestId"] == id.request_id).unwrap();
    assert_eq!(notification["details"]["method"], SCRIPT_QUERY);
    assert!(rows.iter().any(|row| row["event"] == "refactorkit.daemon.rpc.response"
        && row["details"]["requestId"] == notification["details"]["requestId"]
        && row["details"]["response"]["error"]["code"] == -32800));
}

#[cfg(target_os = "linux")]
#[test]
#[ignore = "requires JDK 21, the packaged dependency-source daemon, Maven fixture and IDE_JAVA_CONTEXT_TRACE_PATH"]
fn cancels_kotlin_definition_in_the_dependency_source_phase_and_reuses_the_session() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let project = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_DEPENDENCY_CANCELLATION_PROJECT").unwrap()).unwrap();
    let sdk = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap()).unwrap();
    let trace = PathBuf::from(std::env::var_os("IDE_JAVA_CONTEXT_TRACE_PATH").unwrap());
    let test_file = "app/src/main/kotlin/pkg/LibraryAnswers.kt";
    let saved = read_saved_source(&project.join(test_file)).unwrap();
    let draft = saved.replace("flag = true", "label = \"label\"");
    let call = saved.lines().nth(3).unwrap();
    let character = call[..call.find("assemble(").unwrap()].encode_utf16().count() as u64;
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let mut session = spawn_session("kotlin-attachment-cancellation", 1, &project).unwrap();
    let replay = (|| -> Result<(), String> {
        for (mode, draft_text, expected_position) in [
            ("saved", None, (2, 13)),
            ("draft", Some(draft.as_str()), (1, 4)),
        ] {
            let request = Request {
                workspace_id: "kotlin-attachment-cancellation".into(), workspace_generation: 1,
                project_path: ".".into(), sdk_home: sdk.to_string_lossy().into_owned(), path: test_file.into(),
                text: saved.clone(), maven_repository: std::env::var("IDE_KOTLIN_MIXED_MAVEN_REPOSITORY").unwrap(),
                active_maven_profiles: vec![], inactive_maven_profiles: vec![], gradle_context: None,
                request_id: format!("kotlin-attachment-cancel-{mode}"),
            };
            let registration = DraftCancellation::register_for_request(&request, &DraftKind::Definition)?;
            let id = DraftCancellationId::for_request(&request);
            let offset = std::fs::metadata(&trace).map_or(0, |row| row.len() as usize);
            let events = || -> Vec<Value> {
                let contents = std::fs::read_to_string(&trace).unwrap_or_default();
                contents.get(offset..).unwrap_or_default().lines()
                    .filter_map(|line| serde_json::from_str(line).ok()).collect()
            };
            let read_definition_at_cursor = |session: &mut Session, request: &Request, cancelled: Option<&AtomicBool>| {
                let position = Position { line: 3, character };
                if let Some(text) = draft_text {
                    read_draft_cancellable(session, request, test_file, toolchain.clone(), Draft {
                        kind: DraftKind::Definition, text: text.into(), version: 3,
                        position: Some(position), companions: vec![],
                    }, cancelled)
                } else {
                    read_definition(session, request, test_file, toolchain.clone(), position, cancelled).map_err(Into::into)
                }
            };
            let (cancelled, attachment_rpc) = std::thread::scope(|scope| {
                let observer = scope.spawn(|| {
                    let start = std::time::Instant::now();
                    while start.elapsed() < Duration::from_secs(30) {
                        if let Some(row) = events().into_iter().find(|row| row["event"] == "refactorkit.daemon.rpc.request"
                            && row["details"]["method"] == "kotlin.dependencySource"
                            && row["details"]["params"]["requestId"] == id.request_id)
                        {
                            cancel_draft(&id).unwrap();
                            return row["details"]["requestId"].as_u64();
                        }
                        std::thread::sleep(Duration::from_millis(20));
                    }
                    None
                });
                let reply = read_definition_at_cursor(&mut session, &request, Some(registration.0.as_ref()));
                (reply, observer.join().unwrap())
            });
            drop(registration);
            let Some(attachment_rpc) = attachment_rpc else {
                return Err(format!("The {mode} definition did not reach the dependency-source phase: {cancelled:?}"));
            };
            assert_eq!(cancelled.unwrap_err(), DRAFT_CANCELLED);
            assert!(events().iter().any(|row| row["event"] == "refactorkit.daemon.rpc.cancel"
                && row["details"]["method"] == "kotlin.dependencySource"
                && row["details"]["requestId"] == attachment_rpc));
            assert!(events().iter().any(|row| row["event"] == "refactorkit.daemon.rpc.response"
                && row["details"]["method"] == "kotlin.dependencySource"
                && row["details"]["requestId"] == attachment_rpc
                && row["details"]["response"]["error"]["code"] == -32800));
            session_call(&mut session, "kotlin.semantic.stop", json!({}))?;
            let retry = Request { request_id: format!("kotlin-attachment-retry-{mode}"), ..request };
            let reply = read_definition_at_cursor(&mut session, &retry, None)?;
            let source = &reply["dependencySource"];
            assert_eq!(source["sourceEntry"], "example/assist/BinarySignatures.kt");
            assert_eq!(source["range"]["start"], json!({
                "line": expected_position.0, "character": expected_position.1
            }));
            session_call(&mut session, "kotlin.semantic.stop", json!({}))?;
        }
        source_matches(&project.join(test_file), &saved)
    })();
    terminate(&mut session.child);
    replay.unwrap();
}

#[cfg(target_os = "linux")]
fn compiler_worker_pid(daemon: u32, main_class: &[u8]) -> Option<String> {
    let threads = PathBuf::from(format!("/proc/{daemon}/task"));
    let mut children = BTreeSet::new();
    for thread in std::fs::read_dir(threads).into_iter().flatten().flatten() {
        if let Ok(ids) = std::fs::read_to_string(thread.path().join("children")) {
            children.extend(ids.split_whitespace().map(str::to_owned));
        }
    }
    children.into_iter().find(|id| std::fs::read(format!("/proc/{id}/cmdline"))
        .is_ok_and(|argv| argv.split(|byte| *byte == 0).any(|word| word == main_class)))
}

#[cfg(target_os = "linux")]
fn assert_read_cancellation_releases_the_daemon(kind: DraftKind, saved: bool) {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let project_variable = if saved { "IDE_KOTLIN_SAVED_CANCELLATION_PROJECT" } else { "IDE_KOTLIN_MIXED_MAVEN_PROJECT" };
    let project = PathBuf::from(std::env::var_os(project_variable).unwrap())
        .canonicalize().unwrap();
    let sdk = PathBuf::from(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap())
        .canonicalize().unwrap();
    let file = "app/src/main/kotlin/pkg/Greeter.kt";
    let request = Request {
        workspace_id: "kotlin-cancellation-proof".into(),
        workspace_generation: 1,
        project_path: ".".into(),
        sdk_home: sdk.to_string_lossy().into_owned(),
        maven_repository: std::env::var("IDE_KOTLIN_MIXED_MAVEN_REPOSITORY").unwrap(),
        active_maven_profiles: vec![],
        inactive_maven_profiles: vec![],
        request_id: "kotlin-draft-read-to-cancel".into(),
        path: file.into(),
        text: read_saved_source(&project.join(file)).unwrap(),
        gradle_context: None,
    };
    let draft = |version, argument: &str| {
        let line = format!("    @JvmStatic fun message(): String = draftJoin(\"a\", {argument}) + Runner.fromJava()");
        let character = line[..line.find(", ").unwrap() + 2].encode_utf16().count() as u64;
        Draft {
            kind: DraftKind::SignatureHelp,
            text: format!(concat!(
                "package pkg\nobject Greeter {{\n{}\n}}\n",
                "private fun draftJoin(text: String, count: Int): String = text + draftCount(count)\n",
                "private fun draftCount(count: Int): Int = count\n",
                "private fun draftCaller(): String = draftJoin(\"b\", 2)\n",
                "interface DraftRoot\nclass DraftLeaf : DraftRoot\n"
            ), line),
            version,
            position: Some(Position { line: 2, character }),
            companions: vec![],
        }
    };
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let mut session = spawn_session(&request.workspace_id, 1, &project).unwrap();
    let pid = session.child.id();
    let registration = DraftCancellation::register_for_request(&request, &kind).unwrap();
    let cancellation_id = DraftCancellationId::for_request(&request);
    let outgoing_id = format!("{}-outgoing", request.request_id);
    let trace = matches!(kind, DraftKind::CallHierarchy).then(|| {
        let path = PathBuf::from(std::env::var_os("IDE_JAVA_CONTEXT_TRACE_PATH").unwrap());
        let offset = std::fs::metadata(&path).map_or(0, |metadata| metadata.len() as usize);
        (path, offset)
    });
    let traces = |event: &str, field: &str| {
        let Some((path, offset)) = &trace else { return false };
        let contents = std::fs::read_to_string(path).unwrap_or_default();
        contents.get(*offset..).unwrap_or_default().lines()
            .filter_map(|line| serde_json::from_str::<Value>(line).ok())
            .any(|row| row["event"] == event && row["details"]["method"] == "intelligence.query"
                && row["details"].pointer(field).and_then(Value::as_str) == Some(outgoing_id.as_str()))
    };
    let query = |version| {
        let mut query = draft(version, "7");
        query.kind = kind;
        let token = match kind {
            DraftKind::Definition | DraftKind::References => Some((2, "draftJoin")),
            DraftKind::CallHierarchy => Some((4, "draftJoin")),
            DraftKind::Implementations | DraftKind::TypeHierarchy => Some((7, "DraftRoot")),
            _ => None,
        };
        query.position = token.map(|(line, name)| {
            let source = query.text.lines().nth(line).unwrap();
            Position { line: line as u64, character: source[..source.find(name).unwrap()].encode_utf16().count() as u64 }
        });
        query
    };
    let run = |session: &mut Session, request: &Request, toolchain: Value, version, cancelled: Option<&AtomicBool>| {
        let query = query(version);
        if !saved {
            return read_draft_cancellable(session, request, file, toolchain, query, cancelled);
        }
        assert_eq!(request.text, query.text);
        let position = query.position.unwrap();
        let structural = match kind {
            DraftKind::Definition => return read_definition(session, request, file, toolchain, position, cancelled).map_err(Into::into),
            DraftKind::References => return read_references(session, request, file, toolchain, position, cancelled).map_err(Into::into),
            DraftKind::Implementations => KotlinNavigationQuery::Implementations,
            DraftKind::TypeHierarchy => KotlinNavigationQuery::TypeHierarchy,
            DraftKind::CallHierarchy => KotlinNavigationQuery::CallHierarchy,
            _ => unreachable!(),
        };
        read_saved_navigation(session, request, file, toolchain, position, structural, cancelled).map_err(Into::into)
    };
    let (cancelled, saw_worker) = std::thread::scope(|scope| {
        let observer = scope.spawn(|| {
            let started = std::time::Instant::now();
            while started.elapsed() < Duration::from_secs(20) {
                if trace.is_some() {
                    if traces("refactorkit.daemon.rpc.request", "/params/requestId") {
                        cancel_draft(&cancellation_id).unwrap();
                        return true;
                    }
                    std::thread::sleep(Duration::from_millis(10));
                    continue;
                }
                if compiler_worker_pid(pid, b"org.refactorkit.kotlin.bridge.KotlinCompilerBridgeMain").is_some() {
                    cancel_draft(&cancellation_id).unwrap();
                    return true;
                }
                std::thread::sleep(Duration::from_millis(30));
            }
            false
        });
        let result = run(&mut session, &request, toolchain.clone(), 1, Some(registration.0.as_ref()));
        (result, observer.join().unwrap())
    });
    drop(registration);
    let follow_up = (|| -> Result<(Value, Value), String> {
        session_call(&mut session, "kotlin.semantic.stop", json!({}))?;
        session_call(&mut session, "project.summary", json!({}))?;
        let request = Request { request_id: "kotlin-draft-after-cancel".into(), ..request };
        source_matches(&project.join(file), &request.text)?;
        let registration = DraftCancellation::register_for_request(&request, &DraftKind::SignatureHelp)?;
        let next = read_draft_cancellable(
            &mut session, &request, file, toolchain.clone(), draft(2, "7"), Some(registration.0.as_ref()),
        )?;
        drop(registration);
        session_call(&mut session, "kotlin.semantic.stop", json!({}))?;
        let request = Request { request_id: "kotlin-draft-read-retry".into(), ..request };
        let registration = DraftCancellation::register_for_request(&request, &kind)?;
        let retried = run(&mut session, &request, toolchain, 3, Some(registration.0.as_ref()))?;
        source_matches(&project.join(file), &request.text)?;
        Ok((next, retried))
    })();
    terminate(&mut session.child);
    assert!(saw_worker, "The selected query must have started before cancellation: {cancelled:?}");
    assert_eq!(cancelled.unwrap_err(), DRAFT_CANCELLED);
    if trace.is_some() {
        assert!(traces("refactorkit.daemon.rpc.cancel", "/semanticRequestId"),
            "The cancellation must name the outgoing request");
    }
    let (next, retried) = follow_up.unwrap();
    assert_eq!(next["version"], 2);
    assert_eq!(next["activeParameter"], 1);
    assert_eq!(next["signatures"][0]["parameters"][1]["label"], "count: Int");
    if !saved {
        assert_eq!(retried["version"], 3);
    }
    match kind {
        DraftKind::DocumentSymbols => assert!(retried["symbols"].as_array().unwrap()
            .iter().any(|row| row["name"] == "Greeter")),
        DraftKind::Definition => assert_eq!(retried["location"]["range"]["start"]["line"], 4),
        DraftKind::References => assert!(retried["references"].as_array().unwrap()
            .iter().any(|row| row["range"]["start"]["line"] == 2)),
        DraftKind::Implementations => assert_eq!(retried["implementations"][0]["name"], "DraftLeaf"),
        DraftKind::TypeHierarchy => assert_eq!(retried["subtypes"][0]["name"], "DraftLeaf"),
        DraftKind::CallHierarchy => {
            assert_eq!(retried["root"]["name"], "draftJoin");
            assert!(retried["callers"].as_array().unwrap().iter().any(|caller| caller["name"] == "draftCaller"));
            assert_eq!(retried["callees"][0]["name"], "draftCount");
        }
        _ => assert_eq!(retried["diagnostics"], json!([])),
    }
}

#[test]
fn kotlin_signature_help_preserves_the_utf16_range_of_repeated_parameter_labels() {
    let mut result = json!({
        "activeSignature": 0,
        "activeParameter": 1,
        "signatures": [{
            "label": "fun `😀`(Int, Int): Int",
            "parameters": [
                {"labelStart": 9, "labelEnd": 12},
                {"labelStart": 14, "labelEnd": 17}
            ]
        }]
    });
    let mut response = json!({});
    normalize_kotlin_signature_help(&result, &mut response).unwrap();
    assert_eq!(response["signatures"][0]["parameters"], json!([
        {"label": "Int", "labelRange": [9, 12]},
        {"label": "Int", "labelRange": [14, 17]}
    ]));
    assert_eq!(response["activeParameter"], 1);

    result["signatures"][0]["parameters"][1] = json!({"labelStart": 6, "labelEnd": 7});
    assert!(normalize_kotlin_signature_help(&result, &mut response).is_err());
}

#[test]
fn kotlin_signature_help_validates_active_parameter_for_each_overload() {
    let mut result = json!({
        "activeSignature": 0,
        "activeParameter": 0,
        "signatures": [
            {"label":"f(x, y)", "parameters":[{"labelStart":2,"labelEnd":3},{"labelStart":5,"labelEnd":6}], "activeParameter":0},
            {"label":"f(y, x)", "parameters":[{"labelStart":2,"labelEnd":3},{"labelStart":5,"labelEnd":6}], "activeParameter":1}
        ]
    });
    let mut response = json!({});
    normalize_kotlin_signature_help(&result, &mut response).unwrap();
    assert_eq!(response["signatures"][0]["activeParameter"], 0);
    assert_eq!(response["signatures"][1]["activeParameter"], 1);
    assert_eq!(response["signatures"][1]["parameters"][1]["label"], "x");

    result["signatures"][1]["activeParameter"] = json!(2);
    assert!(normalize_kotlin_signature_help(&result, &mut response).is_err());
    result["signatures"][1]["activeParameter"] = json!(1);
    result["activeParameter"] = json!(1);
    assert!(normalize_kotlin_signature_help(&result, &mut response).is_err());

    result["signatures"][0].as_object_mut().unwrap().remove("activeParameter");
    result["signatures"][1].as_object_mut().unwrap().remove("activeParameter");
    normalize_kotlin_signature_help(&result, &mut response).unwrap();
    assert_eq!(response["activeParameter"], 1);
    assert!(response["signatures"][1].get("activeParameter").is_none());
}

#[test]
fn script_format_requires_the_selected_overlay_and_buffer_write_authority() {
    let request: Request = serde_json::from_value(json!({
        "workspaceId":"workspace","workspaceGeneration":1,"requestId":"format",
        "projectPath":".","sdkHome":"/jdk","mavenRepository":"",
        "activeMavenProfiles":[],"inactiveMavenProfiles":[],
        "path":"build.gradle.kts","text":"println(42)\n",
    })).unwrap();
    let draft = "tasks.register(\"witness\")\n";
    let snapshot = json!("a".repeat(64));
    let authority = json!({
        "kind":"immutable-editor-overlay","baseSnapshotHash":snapshot,
        "baseContentSha256":digest(request.text.as_bytes()),"overlayHash":"b".repeat(64),
        "documents":[{"path":request.path,"version":3,"contentSha256":digest(draft.as_bytes())}],
    });
    let response = json!({
        "schemaVersion":1,"requestId":request.request_id,"kind":"format","status":"ready",
        "host":"gradle-kotlin-dsl","analysisMode":"ktlint-kotlin-syntax","snapshotHash":snapshot,
        "scriptContextHash":"c".repeat(64),"sourceAuthority":authority,"path":request.path,
        "writeAuthority":"editor-buffer","formattedText":draft,
    });
    let check = |result: &Value| normalize_standalone_script(
        result, &request, ScriptQuery::Format(None), &authority, &snapshot, Some((draft, 3)),
    );
    let verified = check(&response).unwrap();
    assert_eq!(verified["path"], request.path);
    assert_eq!(verified["version"], 3);
    assert_eq!(verified["formattedText"], draft);

    for (field, value) in [
        ("path", json!("Other.kts")),
        ("host", json!("standalone")),
        ("writeAuthority", json!("workspace")),
        ("analysisMode", json!("k2-psi-frontend-only")),
        ("formattedText", json!("println(42)\r\n")),
    ] {
        let mut invalid = response.clone();
        invalid[field] = value;
        assert!(check(&invalid).is_err(), "accepted invalid {field}");
    }
    let mut stale = response;
    stale["sourceAuthority"]["documents"][0]["version"] = json!(2);
    assert!(check(&stale).is_err());
}

#[test]
fn saved_script_definition_requires_a_same_file_digest_and_valid_utf16_range() {
    let request: Request = serde_json::from_value(json!({
        "workspaceId":"workspace","workspaceGeneration":1,"requestId":"script",
        "projectPath":".","sdkHome":"/jdk","mavenRepository":"",
        "activeMavenProfiles":[],"inactiveMavenProfiles":[],
        "path":"scripts/Example.kts","text":"/* 😀 */ val value = 42",
    })).unwrap();
    let digest = digest(request.text.as_bytes());
    let source = json!({"kind":"saved-snapshot","path":request.path,"contentSha256":digest});
    let snapshot = json!("a".repeat(64));
    let mut result = json!({
        "schemaVersion":1,"requestId":request.request_id,"kind":"definition","status":"ready",
        "host":"standalone","analysisMode":"k2-psi-frontend-only",
        "snapshotHash":snapshot,"sourceAuthority":source,"scriptContextHash":"b".repeat(64),
        "locations":[{"path":request.path,"range":{
            "start":{"line":0,"character":13},"end":{"line":0,"character":18},
        }}],
        "definitionContentSha256":{(&request.path):digest},
    });
    let position = Position { line: 0, character: 13 };
    let check = |result: &Value| normalize_standalone_script(result, &request, ScriptQuery::Definition(&position), &source, &snapshot, None);
    assert!(check(&result).is_ok());
    result["definitionTargetKind"] = json!("object");
    assert!(check(&result).is_ok());
    result["definitionTargetKind"] = json!("property");
    assert!(check(&result).is_err());
    result.as_object_mut().unwrap().remove("definitionTargetKind");
    result["locations"][0]["range"]["start"]["character"] = json!(4);
    assert!(check(&result).is_err());
    result["locations"][0]["range"]["start"]["character"] = json!(13);
    result["definitionContentSha256"][&request.path] = json!("c".repeat(64));
    assert!(check(&result).is_err());
    result["definitionContentSha256"][&request.path] = json!(digest);
    result["locations"][0]["path"] = json!("scripts/Other.kts");
    assert!(check(&result).is_err());
}

#[test]
fn script_outline_requires_an_attested_preceding_container() {
    let text = "class Alpha {\n    class /* 😀 */ Child\n}";
    let request: Request = serde_json::from_value(json!({
        "workspaceId":"workspace","workspaceGeneration":1,"requestId":"script",
        "projectPath":".","sdkHome":"/jdk","mavenRepository":"",
        "activeMavenProfiles":[],"inactiveMavenProfiles":[],
        "path":"Example.kts","text":text,
    })).unwrap();
    let authority = json!({"kind":"saved-snapshot","path":request.path,"contentSha256":digest(text.as_bytes())});
    let snapshot = json!("a".repeat(64));
    let owner = json!({"start":{"line":0,"character":6},"end":{"line":0,"character":11}});
    let column = "    class /* 😀 */ ".encode_utf16().count();
    let result = json!({
        "schemaVersion":1,"requestId":request.request_id,"kind":"outline","status":"ready",
        "host":"standalone","analysisMode":"k2-psi-frontend-only",
        "snapshotHash":snapshot,"sourceAuthority":authority,"scriptContextHash":"b".repeat(64),
        "symbols":[
            {"name":"Alpha","kind":"class","range":owner},
            {"name":"Child","kind":"class","containerRange":owner,"range":{
                "start":{"line":1,"character":column},"end":{"line":1,"character":column+5},
            }},
        ],
        "truncated":false,
    });
    let check = |result: &Value, include_nested_types| normalize_standalone_script(
        result, &request, ScriptQuery::Outline { include_types: true, include_nested_types }, &authority, &snapshot, None,
    );
    assert_eq!(check(&result, true).unwrap()["symbols"][1]["qualifiedName"], "Alpha.Child");
    assert!(check(&result, false).is_err());

    let mut absent = result.clone();
    absent["symbols"][1]["containerRange"]["end"]["character"] = json!(10);
    assert!(check(&absent, true).is_err());

    let mut reversed = result;
    reversed["symbols"].as_array_mut().unwrap().reverse();
    assert!(check(&reversed, true).is_err());
}

#[test]
#[ignore = "requires the packaged Kotlin script type outline and definition daemon, Kotlin compiler and JDK"]
fn analyzes_a_standalone_script_type_outline_and_definition_with_the_packaged_daemon() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let sdk = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap()).unwrap();
    let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    let workspace = std::env::temp_dir().join(format!("ide-kotlin-script-declarations-{}-{nonce}", std::process::id()));
    std::fs::create_dir(&workspace).unwrap();
    let workspace = workspace.canonicalize().unwrap();
    let sentinel = workspace.join("body-executed");
    let path = "Declarations.kts";
    let script = workspace.join(path);
    let text = format!(
        "interface Root\r\nclass /* 😀 */ Local(val n: Int) : Root\r\n\
         val item: Local = /* 😀 */ Local(7)\r\nval root: /* 😀 */ Root = item\r\n\
         java.nio.file.Files.writeString(java.nio.file.Path.of({}), \"unexpected\")\r\n",
        json!(sentinel),
    );
    std::fs::write(&script, &text).unwrap();
    let request: Request = serde_json::from_value(json!({
        "workspaceId":"workspace","workspaceGeneration":1,"requestId":"script-declarations",
        "projectPath":".","sdkHome":sdk,"mavenRepository":"",
        "activeMavenProfiles":[],"inactiveMavenProfiles":[],
        "path":path,"text":text,
    })).unwrap();
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let draft = text.replace("class /* 😀 */ Local", "\r\n\r\nclass /* 😀 */ Local")
        .replace("n: Int", "n: String").replace("Local(7)", "Local(\"draft\")");
    let mut session = spawn_session("workspace", 1, &workspace).unwrap();
    let result = (|| {
        let mut query = |kind, overlay| query_standalone_script(
            &mut session, &request, path, toolchain.clone(), kind, overlay,
        );
        let legacy = query(ScriptQuery::Outline { include_types: false, include_nested_types: false }, None)?;
        let outline = query(ScriptQuery::Outline { include_types: true, include_nested_types: true }, None)?;
        let overlay = Some((draft.as_str(), 12));
        let changed_outline = query(ScriptQuery::Outline { include_types: true, include_nested_types: true }, overlay)?;
        let class_use = Position { line: 2, character: "val item: ".len() as u64 };
        let supertype = Position { line: 1, character: "class /* 😀 */ Local(val n: Int) : ".encode_utf16().count() as u64 };
        let interface_use = Position { line: 3, character: "val root: /* 😀 */ ".encode_utf16().count() as u64 };
        let constructor_column = "val item: Local = /* 😀 */ ".encode_utf16().count() as u64;
        let saved_constructor = Position { line: 2, character: constructor_column };
        let draft_constructor = Position { line: 4, character: constructor_column };
        let class_definition = query(ScriptQuery::Definition(&class_use), None)?;
        let supertype_definition = query(ScriptQuery::Definition(&supertype), None)?;
        let interface_definition = query(ScriptQuery::Definition(&interface_use), None)?;
        let saved_constructor_definition = query(ScriptQuery::Definition(&saved_constructor), None)?;
        let constructor = query(ScriptQuery::Definition(&draft_constructor), overlay)?;
        Ok::<_, String>((legacy, outline, changed_outline, class_definition, supertype_definition,
            interface_definition, saved_constructor_definition, constructor))
    })();
    terminate(&mut session.child);
    let (legacy, outline, draft_outline, class_definition, supertype, interface_definition, saved_constructor, constructor) =
        result.unwrap();
    let symbols = |outline: &Value| outline["symbols"].as_array().unwrap().iter()
        .map(|symbol| (symbol["kind"].as_str().unwrap().to_owned(), symbol["name"].as_str().unwrap().to_owned()))
        .collect::<Vec<_>>();
    assert_eq!(symbols(&legacy), [("property".to_owned(), "item".to_owned()), ("property".to_owned(), "root".to_owned())]);
    let order = [("interface", "Root"), ("class", "Local"), ("property", "item"), ("property", "root")];
    let order = order.map(|(kind, name)| (kind.to_owned(), name.to_owned()));
    assert_eq!(symbols(&outline), order);
    assert_eq!(symbols(&draft_outline), order);
    let column = "class /* 😀 */ ".encode_utf16().count();
    let range = |line, start, length| json!({
        "start":{"line":line,"character":start},"end":{"line":line,"character":start+length},
    });
    assert_eq!(class_definition["location"], json!({"path":path,"range":range(1,column,5)}));
    assert_eq!(saved_constructor["location"], class_definition["location"]);
    assert_eq!(supertype["location"], json!({"path":path,"range":range(0,10,4)}));
    assert_eq!(interface_definition["location"], supertype["location"]);
    assert_eq!(constructor["location"], json!({"path":path,"version":12,"range":range(3,column,5)}));
    assert_eq!(constructor["version"], 12);
    assert_eq!(draft_outline["version"], 12);
    assert_eq!(draft_outline["symbols"][1]["range"], constructor["location"]["range"]);
    source_matches(&script, &text).unwrap();
    assert!(!sentinel.exists());
    assert!(std::fs::read_dir(&workspace).unwrap().all(|file| {
        file.is_ok_and(|file| file.file_name() == path || file.file_name() == ".refactorkit")
    }));
    std::fs::remove_dir_all(&workspace).unwrap();
}

#[test]
#[ignore = "requires the packaged Kotlin script type navigation daemon, Kotlin compiler and JDK"]
fn analyzes_a_standalone_script_type_navigation_with_the_packaged_daemon() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let sdk = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap()).unwrap();
    let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    let workspace = std::env::temp_dir().join(format!("ide-kotlin-script-types-{}-{nonce}", std::process::id()));
    std::fs::create_dir(&workspace).unwrap();
    let workspace = workspace.canonicalize().unwrap();
    let sentinel = workspace.join("body-executed");
    let path = "Types.kts";
    let script = workspace.join(path);
    let peer = workspace.join("Peer.kts");
    let text = format!(
        "interface Root : java.io.Serializable\r\ninterface Branch : Root\r\n\
         class /* 😀 */ Leaf : Branch\r\nclass Direct : Root\r\nabstract class Abstract : Root\r\n\
         class Container {{ class Nested : Root }}\r\ninterface Isolated\r\n\
         java.nio.file.Files.writeString(java.nio.file.Path.of({}), \"unexpected\")\r\n",
        json!(sentinel),
    );
    let peer_text = "interface Root\nclass Peer : Root\n";
    std::fs::write(&script, &text).unwrap();
    std::fs::write(&peer, peer_text).unwrap();
    let request: Request = serde_json::from_value(json!({
        "workspaceId":"workspace","workspaceGeneration":1,"requestId":"script-types",
        "projectPath":".","sdkHome":sdk,"mavenRepository":"",
        "activeMavenProfiles":[],"inactiveMavenProfiles":[],
        "path":path,"text":text,
    })).unwrap();
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let draft = text.replace("Leaf : Branch", "Leaf : Root");
    let mut session = spawn_session("workspace", 1, &workspace).unwrap();
    let result = (|| {
        let mut query = |kind, overlay| query_standalone_script(
            &mut session, &request, path, toolchain.clone(), kind, overlay,
        );
        let root_use = Position { line: 3, character: 15 };
        let root = Position { line: 0, character: 10 };
        let branch = Position { line: 1, character: 10 };
        let isolated = Position { line: 6, character: 10 };
        let overlay = Some((draft.as_str(), 12));
        let saved_implementations = query(ScriptQuery::Implementations(&root_use), None)?;
        let draft_implementations = query(ScriptQuery::Implementations(&root_use), overlay)?;
        let saved_hierarchy = query(ScriptQuery::TypeHierarchy(&root), None)?;
        let draft_hierarchy = query(ScriptQuery::TypeHierarchy(&branch), overlay)?;
        let empty = query(ScriptQuery::Implementations(&isolated), None)?;
        Ok::<_, String>((saved_implementations, draft_implementations, saved_hierarchy, draft_hierarchy, empty))
    })();
    terminate(&mut session.child);
    let (saved_implementations, draft_implementations, saved_hierarchy, draft_hierarchy, empty) = result.unwrap();
    let names = |rows: &Value| rows.as_array().unwrap().iter()
        .map(|row| row["name"].as_str().unwrap().to_owned()).collect::<BTreeSet<_>>();
    let expected = |names: &[&str]| names.iter().map(|name| (*name).to_owned()).collect::<BTreeSet<_>>();
    assert_eq!(saved_implementations["rootName"], "Root");
    assert_eq!(names(&saved_implementations["implementations"]), expected(&["Direct", "Nested"]));
    assert_eq!(names(&draft_implementations["implementations"]), expected(&["Direct", "Leaf", "Nested"]));
    let leaf = draft_implementations["implementations"].as_array().unwrap().iter()
        .find(|row| row["name"] == "Leaf").unwrap();
    let column = "class /* 😀 */ ".encode_utf16().count();
    assert_eq!(leaf["range"], json!({
        "start":{"line":2,"character":column},"end":{"line":2,"character":column+"Leaf".len()},
    }));
    assert_eq!(names(&saved_hierarchy["subtypes"]), expected(&["Branch", "Leaf", "Direct", "Abstract", "Nested"]));
    assert_eq!(saved_hierarchy["supertypes"], json!([]));
    assert_eq!(names(&draft_hierarchy["supertypes"]), expected(&["Root"]));
    assert_eq!(draft_hierarchy["subtypes"], json!([]));
    assert_eq!(draft_hierarchy["draftVersions"], json!({(path):12}));
    assert_eq!(draft_implementations["draftVersions"], json!({(path):12}));
    assert_eq!(saved_hierarchy["savedFiles"][path], text);
    assert_eq!(empty["rootName"], "Isolated");
    assert_eq!(empty["scopeComplete"], true);
    assert_eq!(empty["implementations"], json!([]));
    source_matches(&script, &text).unwrap();
    source_matches(&peer, peer_text).unwrap();
    assert!(!sentinel.exists());
    assert!(std::fs::read_dir(&workspace).unwrap().all(|file| {
        file.is_ok_and(|file| file.file_name() == path || file.file_name() == "Peer.kts"
            || file.file_name() == ".refactorkit")
    }));
    std::fs::remove_dir_all(&workspace).unwrap();
}

#[test]
fn script_call_hierarchy_requires_same_root_and_attested_call_sites() {
    let request: Request = serde_json::from_value(json!({
        "workspaceId":"workspace","workspaceGeneration":1,"requestId":"script-calls",
        "projectPath":".","sdkHome":"/jdk","mavenRepository":"",
        "activeMavenProfiles":[],"inactiveMavenProfiles":[],
        "path":"Calls.kts","text":"fun leaf() = 1\nfun middle() = /* 😀 */ leaf()",
    })).unwrap();
    let hash = digest(request.text.as_bytes());
    let source = json!({"path":request.path,"contentSha256":hash});
    let location = |line, start, end| json!({"path":request.path,"range":{
        "start":{"line":line,"character":start},"end":{"line":line,"character":end},
    }});
    let start = "fun middle() = /* 😀 */ ".encode_utf16().count();
    let mut site = location(1, start, start + "leaf".len());
    site["contentSha256"] = json!(hash);
    let root = json!({"id":"middle","name":"middle","location":location(1,4,10),"contentSha256":hash});
    let leaf = json!({"id":"leaf","name":"leaf","location":location(0,4,8),"contentSha256":hash});
    let incoming = json!({
        "direction":"incoming","scope":"same-script-kotlin-direct-calls","complete":false,
        "scopeComplete":true,"truncated":false,"returned":0,"total":0,
        "scriptContextHash":"context","root":root,"items":[],
    });
    let mut outgoing = incoming.clone();
    outgoing["direction"] = json!("outgoing");
    outgoing["returned"] = json!(1);
    outgoing["total"] = json!(1);
    outgoing["items"] = json!([{"method":leaf,"callSites":[site]}]);
    let check = |outgoing: &Value| normalize_script_call_hierarchy(&request, &source, None, &incoming, outgoing);
    assert_eq!(check(&outgoing).unwrap()["callees"][0]["name"], "leaf");
    outgoing["items"][0]["callSites"][0]["path"] = json!("Peer.kts");
    assert!(check(&outgoing).is_err());
    outgoing["items"][0]["callSites"][0]["path"] = json!(request.path);
    outgoing["items"][0]["callSites"][0]["contentSha256"] = json!("different");
    assert!(check(&outgoing).is_err());
    outgoing["items"][0]["callSites"][0]["contentSha256"] = json!(hash);
    outgoing["root"]["id"] = json!("different overload");
    assert!(check(&outgoing).is_err());
}

#[test]
#[ignore = "requires the packaged Kotlin script call hierarchy daemon, Kotlin compiler and JDK"]
fn analyzes_a_standalone_script_call_hierarchy_with_the_packaged_daemon() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let sdk = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap()).unwrap();
    let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    let workspace = std::env::temp_dir().join(format!("ide-kotlin-script-calls-{}-{nonce}", std::process::id()));
    std::fs::create_dir(&workspace).unwrap();
    let workspace = workspace.canonicalize().unwrap();
    let sentinel = workspace.join("body-executed");
    let path = "Calls.kts";
    let script = workspace.join(path);
    let peer = workspace.join("Peer.kts");
    let text = format!(
        "fun helper(value: Int): Int = value + 1\r\nfun other(value: Int): Int = value - 1\r\n\
         fun focus(value: Int): Int = /* 😀 */ helper(value) + helper(1)\r\n\
         fun focus(text: String): Int = other(text.length)\r\n\
         fun entry(): Int = /* 😀 */ focus(40) + focus(1)\r\nfun second(): Int = focus(2)\r\n\
         fun isolated(): Int = 0\r\nval topLevel = focus(3)\r\n\
         java.nio.file.Files.writeString(java.nio.file.Path.of({}), \"unexpected\")\r\n",
        json!(sentinel),
    );
    let peer_text = "fun focus(value: Int): Int = value\nfun peer(): Int = focus(4)\n";
    std::fs::write(&script, &text).unwrap();
    std::fs::write(&peer, peer_text).unwrap();
    let request: Request = serde_json::from_value(json!({
        "workspaceId":"workspace","workspaceGeneration":1,"requestId":"script-calls",
        "projectPath":".","sdkHome":sdk,"mavenRepository":"",
        "activeMavenProfiles":[],"inactiveMavenProfiles":[],
        "path":path,"text":text,
    })).unwrap();
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let draft = text.replace("focus(1)", "focus(\"draft\")");
    let mut session = spawn_session("workspace", 1, &workspace).unwrap();
    let result = (|| {
        let mut query = |position, overlay| query_standalone_script(
            &mut session, &request, path, toolchain.clone(), ScriptQuery::CallHierarchy(position), overlay,
        );
        let first = "fun entry(): Int = /* 😀 */ ".encode_utf16().count() as u64;
        let declaration = Position { line: 2, character: 4 };
        let call = Position { line: 4, character: first + 1 };
        let isolated = Position { line: 6, character: 4 };
        let saved = query(&declaration, None)?;
        let modified = query(&call, Some((&draft, 12)))?;
        let empty = query(&isolated, None)?;
        Ok::<_, String>((saved, modified, empty, first))
    })();
    terminate(&mut session.child);
    let (saved, modified, empty, first) = result.unwrap();
    let location = |line, character, length| json!({
        "path":path,"range":{"start":{"line":line,"character":character},
                            "end":{"line":line,"character":character + length}},
    });
    let entry_sites = |result: &Value| result["callers"].as_array().unwrap().iter()
        .find(|caller| caller["name"] == "entry").unwrap()["callSites"].clone();
    assert_eq!(saved["root"]["name"], "focus");
    assert_eq!(saved["callers"].as_array().unwrap().len(), 2);
    assert_eq!(saved["callees"].as_array().unwrap().len(), 1);
    assert_eq!(saved["callees"][0]["name"], "helper");
    assert_eq!(saved["callees"][0]["callSites"].as_array().unwrap().len(), 2);
    assert_eq!(saved["scopeComplete"], true);
    assert_eq!(entry_sites(&saved), json!([location(4, first, 5), location(4, first + "focus(40) + ".len() as u64, 5)]));
    assert_eq!(modified["root"], saved["root"]);
    assert_eq!(modified["callees"], saved["callees"]);
    assert_eq!(modified["callers"].as_array().unwrap().len(), 2);
    assert_eq!(entry_sites(&modified), json!([location(4, first, 5)]));
    assert_eq!(modified["draftVersions"], json!({(path):12}));
    assert_eq!(modified["savedFiles"], json!({}));
    assert_eq!(saved["savedFiles"][path], text);
    assert_eq!(empty["root"]["name"], "isolated");
    assert_eq!(empty["callers"], json!([]));
    assert_eq!(empty["callees"], json!([]));
    source_matches(&script, &text).unwrap();
    source_matches(&peer, peer_text).unwrap();
    assert!(!sentinel.exists());
    assert!(std::fs::read_dir(&workspace).unwrap().all(|file| {
        file.is_ok_and(|file| file.file_name() == path || file.file_name() == "Peer.kts"
            || file.file_name() == ".refactorkit")
    }));
    std::fs::remove_dir_all(&workspace).unwrap();
}

#[test]
#[ignore = "requires the packaged Kotlin script references daemon, Kotlin compiler and JDK"]
fn analyzes_a_standalone_script_references_with_the_packaged_daemon() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let sdk = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap()).unwrap();
    let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    let workspace = std::env::temp_dir().join(format!("ide-kotlin-script-references-{}-{nonce}", std::process::id()));
    std::fs::create_dir(&workspace).unwrap();
    let workspace = workspace.canonicalize().unwrap();
    let sentinel = workspace.join("body-executed");
    let path = "References.kts";
    let script = workspace.join(path);
    let peer = workspace.join("Peer.kts");
    let text = format!(
        "fun render(value: Int): Int = value + 1\r\nfun render(text: String): Int = text.length\r\n\
         fun unused(): Int = 0\r\nval first = /* 😀 */ render(value = 41)\r\nval second = render(value = 21)\r\nval third = render(\"x\")\r\n\
         java.nio.file.Files.writeString(java.nio.file.Path.of({}), \"unexpected\")\r\n",
        json!(sentinel),
    );
    let peer_text = "fun render(value: Int): Int = value + 7\nval peer = render(41)\n";
    std::fs::write(&script, &text).unwrap();
    std::fs::write(&peer, peer_text).unwrap();
    let request: Request = serde_json::from_value(json!({
        "workspaceId":"workspace","workspaceGeneration":1,"requestId":"script-references",
        "projectPath":".","sdkHome":sdk,"mavenRepository":"",
        "activeMavenProfiles":[],"inactiveMavenProfiles":[],
        "path":path,"text":text,
    })).unwrap();
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let draft = text.replace("render(value = 21)", "render(\"draft\")");
    let mut session = spawn_session("workspace", 1, &workspace).unwrap();
    let result = (|| {
        let mut query = |position, overlay| query_standalone_script(
            &mut session, &request, path, toolchain.clone(), ScriptQuery::References(position), overlay,
        );
        let first = "val first = /* 😀 */ ".encode_utf16().count() as u64;
        let declaration = Position { line: 0, character: 4 };
        let call = Position { line: 3, character: first + 1 };
        let no_usages = Position { line: 2, character: 4 };
        let saved = query(&declaration, None)?;
        let modified = query(&call, Some((&draft, 12)))?;
        let empty = query(&no_usages, None)?;
        let label = Position { line: 3, character: first + "render(".len() as u64 };
        let parameter_saved = query(&label, None)?;
        let parameter_modified = query(&label, Some((&draft, 12)))?;
        Ok::<_, String>((saved, modified, empty, first, parameter_saved, parameter_modified))
    })();
    terminate(&mut session.child);
    let (saved, modified, empty, first, parameter_saved, parameter_modified) = result.unwrap();
    let location = |line, character| json!({
        "path":path,"range":{"start":{"line":line,"character":character},
                            "end":{"line":line,"character":character + 6}},
    });
    assert_eq!(saved["references"], json!([location(3, first), location(4, 13)]));
    assert_eq!(saved["complete"], false);
    assert_eq!(saved["savedFiles"][path], text);
    assert_eq!(modified["references"], json!([location(3, first)]));
    assert_eq!(modified["version"], 12);
    assert_eq!(modified["draftVersions"], json!({(path):12}));
    assert_eq!(modified["savedFiles"], json!({}));
    assert_eq!(empty["total"], 0);
    assert_eq!(empty["references"], json!([]));
    assert_eq!(empty["savedFiles"], json!({}));
    let parameter_location = |line, character| json!({
        "path":path,"range":{"start":{"line":line,"character":character},
                            "end":{"line":line,"character":character + 5}},
    });
    for result in [&parameter_saved, &parameter_modified] {
        assert_eq!(result["scriptCoverage"], "same-script-kotlin-parameter-references");
    }
    let read = parameter_location(0, "fun render(value: Int): Int = ".len());
    let first_label = parameter_location(3, first as usize + "render(".len());
    let second_label = parameter_location(4, "val second = render(".len());
    assert_eq!(parameter_saved["references"], json!([read, first_label, second_label]));
    assert_eq!(parameter_modified["references"], json!([read, first_label]));
    assert_eq!(parameter_modified["draftVersions"], json!({(path):12}));
    source_matches(&script, &text).unwrap();
    source_matches(&peer, peer_text).unwrap();
    assert!(!sentinel.exists());
    assert!(std::fs::read_dir(&workspace).unwrap().all(|file| {
        file.is_ok_and(|file| file.file_name() == path || file.file_name() == "Peer.kts"
            || file.file_name() == ".refactorkit")
    }));
    std::fs::remove_dir_all(&workspace).unwrap();
}

#[test]
fn script_completion_only_replaces_the_verified_prefix_at_the_cursor() {
    let request: Request = serde_json::from_value(json!({
        "workspaceId":"workspace","workspaceGeneration":1,"requestId":"script-completion",
        "projectPath":".","sdkHome":"/jdk","mavenRepository":"",
        "activeMavenProfiles":[],"inactiveMavenProfiles":[],
        "path":"Demo.kts","text":"val result = /* 😀 */ ren(41, 1)",
    })).unwrap();
    let source = json!({
        "kind":"saved-snapshot","path":request.path,"contentSha256":digest(request.text.as_bytes()),
    });
    let snapshot = json!("a".repeat(64));
    let start = "val result = /* 😀 */ ".encode_utf16().count() as u64;
    let position = Position { line: 0, character: start + 3 };
    let mut result = json!({
        "schemaVersion":1,"requestId":request.request_id,"kind":"completion","status":"ready",
        "host":"standalone","analysisMode":"k2-psi-frontend-only",
        "snapshotHash":snapshot,"sourceAuthority":source,"scriptContextHash":"b".repeat(64),
        "incomplete":true,"items":[{
            "label":"render","insertText":"render","detail":"fun render(value: kotlin.Int, add: kotlin.Int)",
            "insertTextFormat":"plain-text","additionalTextEdits":[],"commitCharacters":[],
            "replacementRange":{"start":{"line":0,"character":start},"end":{"line":0,"character":start+3}},
        }],
    });
    let check = |result: &Value| normalize_standalone_script(
        result, &request, ScriptQuery::Completion(&position), &source, &snapshot, None,
    );
    assert_eq!(check(&result).unwrap()["items"][0]["newText"], "render");
    assert!(check(&result).unwrap()["items"][0].get("symbolKind").is_none());
    result["items"][0]["symbolKind"] = json!("function");
    assert_eq!(check(&result).unwrap()["items"][0]["symbolKind"], "function");
    result["items"][0]["symbolKind"] = json!("future-type");
    assert!(check(&result).unwrap()["items"][0].get("symbolKind").is_none());
    result["items"][0]["replacementRange"]["start"]["character"] = json!(start - 1);
    assert!(check(&result).is_err());
    result["items"][0]["replacementRange"]["start"]["character"] = json!(start);
    result["items"][0]["insertText"] = json!("render; other()");
    assert!(check(&result).is_err());
    result["items"] = json!([]);
    assert_eq!(check(&result).unwrap()["items"], json!([]));
}

#[test]
#[ignore = "requires the packaged Kotlin script completion and signature help daemon, Kotlin compiler and JDK"]
fn analyzes_a_standalone_script_completion_and_signature_with_the_packaged_daemon() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let sdk = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap()).unwrap();
    let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    let workspace = std::env::temp_dir().join(format!("ide-kotlin-script-assist-{}-{nonce}", std::process::id()));
    std::fs::create_dir(&workspace).unwrap();
    let workspace = workspace.canonicalize().unwrap();
    let sentinel = workspace.join("body-executed");
    let declarations = "fun render(value: Int, add: Int): Int = value + add\r\n\
                        fun render(text: String, count: Int): Int = text.length + count\r\n";
    let saved = |callee| format!(
        "{declarations}val result = /* 😀 */ {callee}(41, 1)\r\njava.nio.file.Files.writeString(java.nio.file.Path.of({}), \"unexpected\")\r\n",
        json!(sentinel),
    );
    let prefix_path = "Completion.kts";
    let signature_path = "Signature.kts";
    let argument_path = "Argument.kts";
    let completion = saved("ren");
    let signature = saved("render");
    let argument = saved("render").replace("render(41, 1)", "render(41, ad)");
    let empty_argument = argument.replace("render(41, ad)", "render(41, )");
    std::fs::write(workspace.join(prefix_path), &completion).unwrap();
    std::fs::write(workspace.join(signature_path), &signature).unwrap();
    std::fs::write(workspace.join(argument_path), &argument).unwrap();
    let request = |path, text: &str| -> Request { serde_json::from_value(json!({
        "workspaceId":"workspace","workspaceGeneration":1,"requestId":"script-assist",
        "projectPath":".","sdkHome":sdk,"mavenRepository":"",
        "activeMavenProfiles":[],"inactiveMavenProfiles":[],
        "path":path,"text":text,
    })).unwrap() };
    let completion_request = request(prefix_path, &completion);
    let signature_request = request(signature_path, &signature);
    let argument_request = request(argument_path, &argument);
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let string_completion = completion.replace("ren(41,", "ren(\"x\",");
    let string_signature = signature.replace("render(41,", "render(\"x\",");
    let mut session = spawn_session("workspace", 1, &workspace).unwrap();
    let result = (|| {
        let mut query = |request: &Request, kind, overlay| query_standalone_script(
            &mut session, request, &request.path, toolchain.clone(), kind, overlay,
        );
        let start = "val result = /* 😀 */ ".encode_utf16().count() as u64;
        let prefix = Position { line: 2, character: start + 3 };
        let int_parameter = Position { line: 2, character: start + "render(41, ".len() as u64 };
        let string_parameter = Position { line: 2, character: start + "render(\"x\", ".len() as u64 };
        let complete_saved = query(&completion_request, ScriptQuery::Completion(&prefix), None)?;
        let complete_draft = query(&completion_request, ScriptQuery::Completion(&prefix), Some((&string_completion, 12)))?;
        let signature_saved = query(&signature_request, ScriptQuery::SignatureHelp(&int_parameter), None)?;
        let signature_draft = query(&signature_request, ScriptQuery::SignatureHelp(&string_parameter), Some((&string_signature, 13)))?;
        let argument_prefix = Position { line: 2, character: start + "render(41, ad".len() as u64 };
        let argument_completion = query(&argument_request, ScriptQuery::Completion(&argument_prefix), None)?;
        let empty_position = Position { line: 2, character: start + "render(41, ".len() as u64 };
        let empty_completion = query(&argument_request, ScriptQuery::Completion(&empty_position), Some((&empty_argument, 14)))?;
        Ok::<_, String>((complete_saved, complete_draft, signature_saved, signature_draft, argument_completion, empty_completion, start))
    })();
    terminate(&mut session.child);
    let (complete_saved, complete_draft, signature_saved, signature_draft, argument_completion, empty_completion, start) = result.unwrap();
    for (response, expected) in [(&complete_saved, "value: kotlin.Int"), (&complete_draft, "text: kotlin.String")] {
        assert_eq!(response["kind"], "completion");
        assert_eq!(response["incomplete"], true);
        assert_eq!(response["items"].as_array().unwrap().len(), 1);
        assert_eq!(response["items"][0]["newText"], "render");
        assert_eq!(response["items"][0]["range"], json!({
            "start":{"line":2,"character":start},"end":{"line":2,"character":start+3},
        }));
        assert!(response["items"][0]["detail"].as_str().unwrap().contains(expected), "{response}");
    }
    for (response, expected) in [(&signature_saved, "add: kotlin.Int"), (&signature_draft, "count: kotlin.Int")] {
        assert_eq!(response["kind"], "signatureHelp");
        assert_eq!(response["activeSignature"], 0);
        assert_eq!(response["activeParameter"], 1);
        assert_eq!(response["signatures"][0]["parameters"][1]["label"], expected);
    }
    assert_eq!(argument_completion["items"].as_array().unwrap().len(), 1);
    assert_eq!(argument_completion["items"][0]["newText"], "add = ");
    assert_eq!(argument_completion["items"][0]["detail"], "add: kotlin.Int");
    assert_eq!(empty_completion["items"].as_array().unwrap().len(), 1);
    assert_eq!(empty_completion["items"][0]["newText"], "add = ");
    let insertion = &empty_completion["items"][0]["range"];
    assert_eq!(insertion["start"], insertion["end"]);
    assert_eq!(empty_completion["version"], 14);
    assert_eq!(complete_draft["version"], 12);
    assert_eq!(signature_draft["version"], 13);
    source_matches(&workspace.join(prefix_path), &completion).unwrap();
    source_matches(&workspace.join(signature_path), &signature).unwrap();
    source_matches(&workspace.join(argument_path), &argument).unwrap();
    assert!(!sentinel.exists());
    assert!(std::fs::read_dir(&workspace).unwrap().all(|file| {
        file.is_ok_and(|file| file.file_name() == prefix_path || file.file_name() == signature_path || file.file_name() == argument_path
            || file.file_name() == ".refactorkit")
    }));
    std::fs::remove_dir_all(&workspace).unwrap();
}

#[test]
#[ignore = "requires the packaged Kotlin script outline and hover daemon, Kotlin compiler and JDK"]
fn analyzes_a_standalone_script_outline_and_hover_with_the_packaged_daemon() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let sdk = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap()).unwrap();
    let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    let workspace = std::env::temp_dir().join(format!("ide-kotlin-script-outline-{}-{nonce}", std::process::id()));
    std::fs::create_dir(&workspace).unwrap();
    let workspace = workspace.canonicalize().unwrap();
    let sentinel = workspace.join("body-executed");
    let path = "Demo.kts";
    let script = workspace.join(path);
    let saved = format!(
        "fun answer(value: Int): Int = value + 1\r\nfun answer(value: String): Int = value.length\r\n\
         val result: Int = /* 😀 */ answer(41)\r\njava.nio.file.Files.writeString(java.nio.file.Path.of({}), \"unexpected\")\r\n",
        json!(sentinel),
    );
    std::fs::write(&script, &saved).unwrap();
    let request: Request = serde_json::from_value(json!({
        "workspaceId":"workspace","workspaceGeneration":1,"requestId":"script-outline-hover",
        "projectPath":".","sdkHome":sdk,"mavenRepository":"",
        "activeMavenProfiles":[],"inactiveMavenProfiles":[],
        "path":path,"text":saved,
    })).unwrap();
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let draft = saved.replace("answer(41)", "answer(\"x\")") + "val /* 😀 */ onlyInDraft = result\r\n";
    let mut session = spawn_session(&request.workspace_id, 1, &workspace).unwrap();
    let result = (|| {
        let mut query = |kind, overlay| query_standalone_script(
            &mut session, &request, path, toolchain.clone(), kind, overlay,
        );
        let position = Position { line: 2, character: "val result: Int = /* 😀 */ ".encode_utf16().count() as u64 + 1 };
        let saved_outline = query(ScriptQuery::Outline { include_types: true, include_nested_types: true }, None)?;
        let saved_hover = query(ScriptQuery::Hover(&position), None)?;
        let draft_outline = query(ScriptQuery::Outline { include_types: true, include_nested_types: true }, Some((&draft, 12)))?;
        let draft_hover = query(ScriptQuery::Hover(&position), Some((&draft, 12)))?;
        Ok::<_, String>((saved_outline, saved_hover, draft_outline, draft_hover))
    })();
    terminate(&mut session.child);
    let (saved_outline, saved_hover, draft_outline, draft_hover) = result.unwrap();
    assert_eq!(saved_outline["truncated"], false);
    let names = |outline: &Value| outline["symbols"].as_array().unwrap().iter()
        .map(|row| row["name"].as_str().unwrap().to_owned()).collect::<Vec<_>>();
    assert_eq!(names(&saved_outline), ["answer", "answer", "result"]);
    assert_eq!(names(&draft_outline), ["answer", "answer", "result", "onlyInDraft"]);
    let column = "val /* 😀 */ ".encode_utf16().count();
    assert_eq!(draft_outline["symbols"][3], json!({"name":"onlyInDraft","kind":"property","range":{
        "start":{"line":4,"character":column},"end":{"line":4,"character":column+"onlyInDraft".len()},
    }}));
    assert_eq!(draft_outline["version"], 12);
    assert_eq!(draft_hover["version"], 12);
    assert_eq!(draft_hover["kind"], "hover");
    assert!(saved_hover["text"].as_str().unwrap().contains("value: kotlin.Int"), "{saved_hover}");
    assert!(draft_hover["text"].as_str().unwrap().contains("value: kotlin.String"), "{draft_hover}");
    let column = "val result: Int = /* 😀 */ ".encode_utf16().count();
    assert_eq!(draft_hover["range"], json!({
        "start":{"line":2,"character":column},"end":{"line":2,"character":column+"answer".len()},
    }));
    assert_eq!(saved_hover["range"], draft_hover["range"]);
    source_matches(&script, &saved).unwrap();
    assert!(!sentinel.exists());
    assert!(std::fs::read_dir(&workspace).unwrap().all(|file| {
        file.is_ok_and(|file| file.file_name() == path || file.file_name() == ".refactorkit")
    }));
    std::fs::remove_dir_all(&workspace).unwrap();
}

#[test]
#[ignore = "requires the packaged Kotlin script daemon, Kotlin compiler and JDK"]
fn analyzes_a_standalone_script_with_the_packaged_daemon_without_evaluating_it() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let sdk = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap()).unwrap();
    let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    let workspace = std::env::temp_dir().join(format!("ide-kotlin-script-{}-{nonce}", std::process::id()));
    std::fs::create_dir(&workspace).unwrap();
    let workspace = workspace.canonicalize().unwrap();
    let sentinel = workspace.join("body-executed");
    let path = "Demo.kts";
    let script = workspace.join(path);
    let text = format!(
        "fun answer(value: Int): Int = value + 1\nfun answer(value: String): Int = value.length\n\
         val result: Int = /* 😀 */ answer(41)\njava.nio.file.Files.writeString(java.nio.file.Path.of({}), \"unexpected\")\n",
        json!(sentinel),
    );
    std::fs::write(&script, &text).unwrap();
    let mut request: Request = serde_json::from_value(json!({
        "workspaceId":"workspace","workspaceGeneration":1,"requestId":"script",
        "projectPath":".","sdkHome":sdk,"mavenRepository":"",
        "activeMavenProfiles":[],"inactiveMavenProfiles":[],
        "path":path,"text":text,
    })).unwrap();
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let mut session = spawn_session(&request.workspace_id, 1, &workspace).unwrap();
    let result = (|| {
        let clean = query_standalone_script(&mut session, &request, path, toolchain.clone(), ScriptQuery::Diagnostics, None)?;
        let position = Position {
            line: 2,
            character: "val result: Int = /* 😀 */ ".encode_utf16().count() as u64,
        };
        let definition = query_standalone_script(&mut session, &request, path, toolchain.clone(), ScriptQuery::Definition(&position), None)?;
        let broken_text = text.replace("answer(41)", "missingAnswer(41)");
        std::fs::write(&script, &broken_text).unwrap();
        let stale = query_standalone_script(&mut session, &request, path, toolchain.clone(), ScriptQuery::Diagnostics, None);
        request.text = broken_text;
        let broken = query_standalone_script(&mut session, &request, path, toolchain, ScriptQuery::Diagnostics, None)?;
        Ok::<_, String>((clean, definition, stale, broken))
    })();
    terminate(&mut session.child);
    let (clean, definition, stale, broken) = result.unwrap();
    assert_eq!(clean["diagnostics"], json!([]));
    assert!(stale.unwrap_err().contains("The saved Kotlin script changed."));
    assert_eq!(definition["location"], json!({
        "path":path,"range":{"start":{"line":0,"character":4},"end":{"line":0,"character":10}},
    }));
    let rows = broken["diagnostics"].as_array().unwrap();
    assert_eq!(rows.len(), 1);
    assert!(rows[0]["code"].as_str().unwrap().ends_with("UNRESOLVED_REFERENCE"));
    let start = "val result: Int = /* 😀 */ ".encode_utf16().count();
    assert_eq!(rows[0]["range"], json!({
        "start":{"line":2,"character":start},"end":{"line":2,"character":start+"missingAnswer".len()},
    }));
    source_matches(&script, &request.text).unwrap();
    assert!(!sentinel.exists());
    assert!(std::fs::read_dir(&workspace).unwrap().all(|file| {
        file.is_ok_and(|file| file.file_name() == path || file.file_name() == ".refactorkit")
    }));
    std::fs::remove_dir_all(&workspace).unwrap();
}

#[cfg(target_os = "linux")]
#[test]
#[ignore = "requires a packaged Kotlin script daemon with cancellation, Kotlin compiler and JDK"]
fn checks_gradle_kotlin_dsl_syntax_with_the_packaged_daemon() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let sdk = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap()).unwrap();
    let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    let workspace = std::env::temp_dir().join(format!("ide-gradle-dsl-syntax-{}-{nonce}", std::process::id()));
    std::fs::create_dir(&workspace).unwrap();
    let workspace = workspace.canonicalize().unwrap();
    let sentinel = workspace.join("body-executed");
    let path = "build.gradle.kts";
    let script = workspace.join(path);
    let prefix = "/* 😀 */ val value = ";
    let text = format!(
        "plugins {{ java }}\r\n{prefix}1\r\njava.io.File({}).writeText(\"unexpected\")\r\n",
        json!(sentinel),
    );
    std::fs::write(&script, &text).unwrap();
    let mut request: Request = serde_json::from_value(json!({
        "workspaceId":"workspace","workspaceGeneration":1,"requestId":"gradle-syntax",
        "projectPath":".","sdkHome":sdk,"mavenRepository":"",
        "activeMavenProfiles":[],"inactiveMavenProfiles":[],
        "path":path,"text":text,
    })).unwrap();
    let broken = text.replace("= 1", "= )");
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let mut session = spawn_session(&request.workspace_id, 1, &workspace).unwrap();
    let daemon = session.child.id();
    let mut cancel = |request: &Request, draft| {
        cancel_running_draft_worker(request, &DraftKind::Diagnostics, daemon,
            b"org.refactorkit.kotlin.bridge.KotlinStandaloneScriptBridgeMain", |flag| {
                query_standalone_script_with_cancellation(&mut session, request, path, toolchain.clone(),
                    ScriptQuery::Diagnostics, draft, Some(flag)).map_err(Into::into)
            })
    };
    request.request_id = "gradle-saved-syntax-to-cancel".into();
    let saved_cancelled = cancel(&request, None);
    request.request_id = "gradle-draft-syntax-to-cancel".into();
    let draft_cancelled = cancel(&request, Some((&broken, 3)));
    request.request_id = "gradle-saved-syntax-retry".into();
    let saved = query_standalone_script(
        &mut session, &request, path, toolchain.clone(), ScriptQuery::Diagnostics, None,
    );
    request.request_id = "gradle-draft-syntax-retry".into();
    let draft = query_standalone_script(
        &mut session, &request, path, toolchain, ScriptQuery::Diagnostics, Some((&broken, 4)),
    );
    assert_eq!(session.child.id(), daemon);
    terminate(&mut session.child);

    saved_cancelled.unwrap();
    draft_cancelled.unwrap();
    let saved = saved.unwrap();
    assert_eq!(saved["analysisMode"], "syntax-only");
    assert_eq!(saved["diagnostics"], json!([]));
    let draft = draft.unwrap();
    assert_eq!(draft["analysisMode"], "syntax-only");
    assert_eq!(draft["version"], 4);
    assert!(draft["diagnostics"].as_array().unwrap().iter().any(|row| {
        row["source"] == "Gradle script syntax" && row["code"] == "SYNTAX" && row["range"]["start"] ==
            json!({"line": 1, "character": prefix.encode_utf16().count()})
    }), "{draft}");
    source_matches(&script, &text).unwrap();
    assert!(!sentinel.exists());
    assert!(std::fs::read_dir(&workspace).unwrap().all(|file| {
        file.is_ok_and(|file| file.file_name() == path || file.file_name() == ".refactorkit")
    }));
    std::fs::remove_dir_all(&workspace).unwrap();
}

#[test]
#[ignore = "requires the packaged Kotlin script draft daemon, Kotlin compiler and JDK"]
fn analyzes_a_standalone_script_overlay_with_the_packaged_daemon_without_saving() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let sdk = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap()).unwrap();
    let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    let workspace = std::env::temp_dir().join(format!("ide-kotlin-script-overlay-{}-{nonce}", std::process::id()));
    std::fs::create_dir(&workspace).unwrap();
    let workspace = workspace.canonicalize().unwrap();
    let sentinel = workspace.join("body-executed");
    let path = "Demo.kts";
    let script = workspace.join(path);
    let base = format!(
        "fun answer(value: Int): Int = value + 1\nfun answer(value: String): Int = value.length\n\
         val result: Int = /* 😀 */ answer(41)\njava.nio.file.Files.writeString(java.nio.file.Path.of({}), \"unexpected\")\n",
        json!(sentinel),
    );
    std::fs::write(&script, &base).unwrap();
    let request: Request = serde_json::from_value(json!({
        "workspaceId":"workspace","workspaceGeneration":1,"requestId":"script-overlay",
        "projectPath":".","sdkHome":sdk,"mavenRepository":"",
        "activeMavenProfiles":[],"inactiveMavenProfiles":[],
        "path":path,"text":base,
    })).unwrap();
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let mut draft = Draft {
        kind: DraftKind::Definition,
        text: base.replace("fun answer(value: String)", "\n\nfun answer(value: String)")
            .replace("answer(41)", "answer(\"x\")"),
        version: 12,
        position: Some(Position { line: 4,
            character: "val result: Int = /* 😀 */ ".encode_utf16().count() as u64 }),
        companions: Vec::new(),
    };
    let mut session = spawn_session(&request.workspace_id, 1, &workspace).unwrap();
    let result = (|| {
        let definition = query_standalone_script(
            &mut session, &request, path, toolchain.clone(), ScriptQuery::Definition(draft.position.as_ref().unwrap()), Some((&draft.text, draft.version)),
        )?;
        draft.kind = DraftKind::Diagnostics;
        draft.position = None;
        draft.text = draft.text.replace("answer(\"x\")", "missingAnswer(\"x\")");
        draft.version = 13;
        let diagnostics = query_standalone_script(&mut session, &request, path, toolchain, ScriptQuery::Diagnostics, Some((&draft.text, draft.version)))?;
        Ok::<_, String>((definition, diagnostics))
    })();
    terminate(&mut session.child);
    let (definition, diagnostics) = result.unwrap();
    assert_eq!(definition["version"], 12);
    assert_eq!(definition["location"], json!({
        "path":path,"version":12,"range":{"start":{"line":3,"character":4},"end":{"line":3,"character":10}},
    }));
    assert_eq!(diagnostics["version"], 13);
    assert_eq!(diagnostics["total"], 1);
    assert!(diagnostics["diagnostics"][0]["code"].as_str().unwrap().ends_with("UNRESOLVED_REFERENCE"));
    let start = "val result: Int = /* 😀 */ ".encode_utf16().count();
    assert_eq!(diagnostics["diagnostics"][0]["range"], json!({
        "start":{"line":4,"character":start},"end":{"line":4,"character":start+"missingAnswer".len()},
    }));
    source_matches(&script, &base).unwrap();
    assert!(!sentinel.exists());
    assert!(std::fs::read_dir(&workspace).unwrap().all(|file| {
        file.is_ok_and(|file| file.file_name() == path || file.file_name() == ".refactorkit")
    }));
    std::fs::remove_dir_all(&workspace).unwrap();
}

#[test]
fn kotlin_test_source_requires_the_requested_lease_digest_and_method() {
    let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    let workspace = std::env::temp_dir().join(format!("ide-kotlin-test-source-{}-{nonce}", std::process::id()));
    std::fs::create_dir(&workspace).unwrap();
    let workspace = workspace.canonicalize().unwrap();
    let project = workspace.join("module");
    std::fs::create_dir(&project).unwrap();
    let text = "class Test { fun selected() {} }";
    std::fs::write(project.join("Test.kt"), text).unwrap();
    let request: TestSourceRequest = serde_json::from_value(json!({
        "workspaceId":"w","workspaceGeneration":1,"requestId":"test-source-1",
        "context":{"projectPath":"module","sdkHome":"/jdk","mavenRepository":"",
            "activeMavenProfiles":[],"inactiveMavenProfiles":[],"snapshotHash":"a".repeat(64),
            "contextHash":"b".repeat(64),"platformIdentities":["c".repeat(64)]},
        "providerId":"maven-effective-v1","moduleId":"module","sourceSetId":"test",
        "className":"pkg.Test","methodName":"selected"
    })).unwrap();
    let started = json!({"snapshotHash":"a".repeat(64),"semanticLease":"lease"});
    let authority = json!({"expectedContextHash":"b".repeat(64)});
    let location = |start: u64, end: u64| json!({
        "path":"Test.kt","contentSha256":digest(text.as_bytes()),
        "range":{"start":{"line":0,"character":start},"end":{"line":0,"character":end}}
    });
    let mut response = json!({"schemaVersion":1,"requestId":"test-source-1","status":"ready",
        "snapshotHash":started["snapshotHash"],"semanticLease":"lease","contextHash":authority["expectedContextHash"],
        "classLocation":location(6, 10),"methodLocation":location(17, 25)});
    let normalize = |response: &Value| normalize_test_source_response(response, &request, None, &started, &authority, &project, &workspace, &Value::Null);
    let ready = normalize(&response).unwrap();
    assert_eq!(ready["location"]["path"], "module/Test.kt");
    assert_eq!(ready["location"]["range"], response["methodLocation"]["range"]);
    response["semanticLease"] = json!("other");
    assert!(normalize(&response).is_err());
    response["semanticLease"] = json!("lease");
    response["methodLocation"]["contentSha256"] = json!("d".repeat(64));
    assert!(normalize(&response).is_err());
    response.as_object_mut().unwrap().remove("methodLocation");
    assert!(normalize(&response).is_err());
    let class_request = TestSourceRequest { method_name: None, ..request };
    {
        let mut class_reply = response.clone();
        class_reply["methodLocation"] = location(17, 25);
        class_reply["testIdentity"] = json!({"className":"pkg.Test","methodName":"selected",
            "methodDescriptor":"(I)V","framework":"junit-jupiter"});
        let proof = TestSourceMethodCandidate { method_name: "selected".into(), method_descriptor: "(I)V".into() };
        let normalize_class = |response: &Value| normalize_test_source_response(
            response, &class_request, Some(&proof), &started, &authority, &project, &workspace, &Value::Null,
        );
        let ready = normalize_class(&class_reply).unwrap();
        assert_eq!(ready["location"]["range"], class_reply["classLocation"]["range"]);
        class_reply["testIdentity"]["className"] = json!("pkg.PeerTest");
        assert!(normalize_class(&class_reply).is_err());
        class_reply["testIdentity"]["className"] = json!("pkg.Test");
        class_reply["classLocation"]["contentSha256"] = json!("d".repeat(64));
        assert!(normalize_class(&class_reply).is_err());
    }
    let cursor = TestSourceRequest {
        class_name: None, method_name: None,
        source_selection: Some(SavedKotlinSelection {
            path: "module/Test.kt".into(), content_sha256: digest(text.as_bytes()),
            position: Some(Position { line: 0, character: 18 }),
        }),
        ..class_request
    };
    response["methodLocation"] = location(17, 25);
    response["testIdentity"] = json!({"className":"pkg.Test","methodName":"selected",
        "methodDescriptor":"()V","framework":"junit-jupiter"});
    let normalize_cursor = |response: &Value, capabilities: &Value| normalize_test_source_response(
        response, &cursor, None, &started, &authority, &project, &workspace, capabilities,
    );
    let mut jupiter = json!({"methods":[{"name":TEST_SOURCE_METHOD,"requiresProject":true,"writesWorkspace":false,
        "features":{"savedJvmJupiterTestAtCursor":true}}]});
    assert!(normalize_cursor(&response, &Value::Null).is_err());
    let selected = normalize_cursor(&response, &jupiter).unwrap();
    assert_eq!(selected["testIdentity"], response["testIdentity"]);
    response["testIdentity"]["methodDescriptor"] = json!("(I)V");
    assert!(normalize_cursor(&response, &jupiter).is_err());
    jupiter["methods"][0]["features"]["savedJvmJupiterValueSourceTestAtCursor"] = json!(true);
    assert_eq!(normalize_cursor(&response, &jupiter).unwrap()["testIdentity"], response["testIdentity"]);
    response["testIdentity"]["methodDescriptor"] = json!("(Ljava/lang/Object;)V");
    assert!(normalize_cursor(&response, &jupiter).is_err());
    std::fs::remove_dir_all(workspace).unwrap();
}

#[test]
fn draft_companions_stay_within_the_selected_project_and_remain_distinct() {
    let nonce = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let workspace =
        std::env::temp_dir().join(format!("ide-kotlin-draft-{}-{nonce}", std::process::id()));
    std::fs::create_dir(&workspace).unwrap();
    let root = workspace.canonicalize().unwrap();
    let project = root.join("project");
    std::fs::create_dir(&project).unwrap();
    std::fs::write(project.join("Peer.kt"), "val saved = 1").unwrap();
    std::fs::write(root.join("Elsewhere.kt"), "val saved = 1").unwrap();
    let document = |path: &str| Document {
        path: path.into(),
        version: 2,
        text: "val draft = 2".into(),
    };
    let peers =
        draft_companion_paths(&root, &project, "Use.kt", &[".kt"], vec![document("project/Peer.kt")])
            .unwrap();
    assert_eq!(peers[0].path, "Peer.kt");
    assert!(draft_companion_paths(
        &root,
        &project,
        "Peer.kt",
        &[".kt"],
        vec![document("project/Peer.kt")]
    )
    .is_err());
    assert!(
        draft_companion_paths(&root, &project, "Use.kt", &[".kt"], vec![document("Elsewhere.kt")])
            .is_err()
    );
    std::fs::remove_dir_all(&workspace).unwrap();
}

#[test]
fn kotlin_type_alias_definition_checks_utf16_and_rejects_jvm_identity() {
    let text = "/* 😀 */ typealias ScoreWork = suspend () -> Int";
    let column = text[..text.find("ScoreWork").unwrap()].encode_utf16().count();
    let range = json!({"start":{"line":0,"character":column},"end":{"line":0,"character":column+9}});
    let drafts = [Document { path: "Aliases.kt".into(), version: 7, text: text.into() }];
    let mut result = json!({
        "locations":[{"path":"Aliases.kt","range":range}],
        "definitionOrigin":"same-source-set-kotlin-draft",
        "definitionTargetKind":"typeAlias",
        "sourceName":"ScoreWork"
    });
    let normalize = |result: &Value| {
        draft_definition_location(Path::new("."), result, "project/Use.kt", "Use.kt", &drafts,
            DraftDefinitionDestination::Overlay { class_target: false })
    };
    assert_eq!(normalize(&result).unwrap(), json!({"path":"project/Aliases.kt","range":range,"version":7}));
    result["sourceName"] = json!("AnotherAlias");
    assert!(normalize(&result).is_err());
    result["sourceName"] = json!("ScoreWork");
    result["jvmIdentity"] = json!({"kind":"type","ownerBinaryName":"pkg.ScoreWork"});
    assert!(normalize(&result).is_err());
}

#[test]
fn kotlin_generated_data_class_member_definition_checks_its_source_token() {
    let text = "/* 😀 */ data class Entry(val count: Int)";
    let column = text[..text.find("count").unwrap()].encode_utf16().count();
    let range = json!({"start":{"line":0,"character":column},"end":{"line":0,"character":column+5}});
    let drafts = [Document { path: "Entry.kt".into(), version: 3, text: text.into() }];
    let mut result = json!({
        "locations":[{"path":"Entry.kt","range":range}],
        "definitionOrigin":"same-source-set-kotlin-draft",
        "definitionTargetKind":"generatedDataClassMember",
        "sourceName":"count"
    });
    let normalize = |result: &Value| {
        draft_definition_location(Path::new("."), result, "project/Use.kt", "Use.kt", &drafts,
            DraftDefinitionDestination::Overlay { class_target: false })
    };
    assert_eq!(normalize(&result).unwrap(), json!({"path":"project/Entry.kt","range":range,"version":3}));
    result["sourceName"] = json!("component1");
    assert!(normalize(&result).is_err());
    result["sourceName"] = json!("count");
    result["jvmIdentity"] = json!({"kind":"callable","memberName":"component1"});
    assert!(normalize(&result).is_err());
}

#[cfg(target_os = "linux")]
#[test]
#[ignore = "requires packaged RefactorKit, a Kotlin compiler and the Maven data class navigation fixture"]
fn opens_generated_data_class_members_with_the_packaged_daemon() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let sdk = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap()).unwrap();
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let project = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_DATA_MEMBER_PROJECT").unwrap()).unwrap();
    let caller = "app/src/main/kotlin/pkg/Uses.kt";
    let model = "app/src/main/kotlin/pkg/Model.kt";
    let saved = read_saved_source(&project.join(caller)).unwrap();
    let original = read_saved_source(&project.join(model)).unwrap();
    let reordered = original.replace(
        "data class Entry(val count: Int, val title: String)",
        "\n\ndata class Entry(val title: String, val count: Int)",
    );
    let mut request = Request {
        workspace_id: "data-class-navigation".into(), workspace_generation: 1, project_path: ".".into(),
        sdk_home: sdk.to_string_lossy().into_owned(), path: caller.into(), text: saved.clone(),
        maven_repository: std::env::var("IDE_KOTLIN_MIXED_MAVEN_REPOSITORY").unwrap(),
        active_maven_profiles: vec![], inactive_maven_profiles: vec![], gradle_context: None,
        request_id: String::new(),
    };
    let mut session = spawn_session(&request.workspace_id, 1, &project).unwrap();
    for (index, (anchor, saved_name, draft_name, declaration)) in [
        ("copy(count", "Entry", "Entry", "data class Entry"),
        ("count =", "count", "count", "data class Entry"),
        ("component1(", "count", "title", "data class Entry"),
        ("copy(true)", "copy", "copy", "fun copy"),
    ].into_iter().enumerate() {
        let (line, call) = saved.lines().enumerate().find(|(_, line)| line.contains(anchor)).unwrap();
        let position = |call: &str| Position {
            line: line as u64,
            character: call.split_once(anchor).unwrap().0.encode_utf16().count() as u64,
        };
        let expected = |text: &str, name: &str| {
            let (line, declaration_line) = text.lines().enumerate()
                .find(|(_, line)| line.contains(declaration)).unwrap();
            let column = declaration_line.split_once(name).unwrap().0.encode_utf16().count();
            json!({"start":{"line":line,"character":column},
                   "end":{"line":line,"character":column+name.encode_utf16().count()}})
        };
        request.request_id = format!("data-class-saved-{index}");
        let result = read_definition(&mut session, &request, caller, toolchain.clone(), position(call), None).unwrap();
        assert_eq!(result["location"]["path"], model);
        assert_eq!(result["location"]["range"], expected(&original, saved_name));
        assert_eq!(result["location"]["savedText"], original);
        request.request_id = format!("data-class-draft-{index}");
        let result = read_draft(&mut session, &request, caller, toolchain.clone(), Draft {
            kind: DraftKind::Definition, text: saved.replace("count = 2", "count = 3"),
            version: 3, position: Some(position(call)),
            companions: vec![Document { path: model.into(), version: 4, text: reordered.clone() }],
        }).unwrap();
        assert_eq!(result["location"], json!({
            "path":model, "range":expected(&reordered, draft_name), "version":4,
        }));
    }
    terminate(&mut session.child);
    assert_eq!(read_saved_source(&project.join(caller)).unwrap(), saved);
    assert_eq!(read_saved_source(&project.join(model)).unwrap(), original);
}

#[test]
#[cfg(target_os = "linux")]
#[ignore = "requires packaged RefactorKit and the Maven TEST caller and MAIN data class fixture"]
fn opens_saved_and_draft_main_data_class_copy_argument_from_test_with_the_packaged_daemon() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let sdk = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap()).unwrap();
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let project = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_DATA_MEMBER_PROJECT").unwrap()).unwrap();
    let caller = "app/src/test/kotlin/pkg/Uses.kt";
    let model = "app/src/main/kotlin/pkg/Model.kt";
    let saved = read_saved_source(&project.join(caller)).unwrap();
    let declaration = read_saved_source(&project.join(model)).unwrap();
    let name_range = |text: &str, anchor: &str| {
        let (line, row) = text.lines().enumerate().find(|(_, row)| row.contains(anchor)).unwrap();
        let character = row[..row.find(anchor).unwrap()].encode_utf16().count();
        Position { line: line as u64, character: character as u64 }
    };
    let property_range = |model: &str| {
        let target = name_range(model, "count:");
        json!({
            "start": {"line": target.line, "character": target.character},
            "end": {"line": target.line, "character": target.character + "count".len() as u64},
        })
    };
    let mut request = Request {
        workspace_id: "data-class-test-to-main".into(), workspace_generation: 1, project_path: ".".into(),
        sdk_home: sdk.to_string_lossy().into_owned(), path: caller.into(), text: saved.clone(),
        maven_repository: std::env::var("IDE_KOTLIN_MIXED_MAVEN_REPOSITORY").unwrap(),
        active_maven_profiles: vec![], inactive_maven_profiles: vec![], gradle_context: None,
        request_id: "test-to-main-saved".into(),
    };
    let mut session = spawn_session(&request.workspace_id, 1, &project).unwrap();
    let saved_result = read_definition(&mut session, &request, caller, toolchain.clone(),
        name_range(&saved, "count = 2"), None).unwrap();
    request.request_id = "test-to-main-draft".into();
    let draft = saved.replace("title = \"sample\", count = 2", "count = 3, title = \"draft\"");
    assert_ne!(draft, saved);
    let draft_result = read_draft(&mut session, &request, caller, toolchain.clone(), Draft {
        kind: DraftKind::Definition, position: Some(name_range(&draft, "count = 3")), text: draft.clone(),
        version: 3, companions: vec![],
    }).unwrap();
    request.request_id = "test-to-main-captured-destination".into();
    let moved = format!("\n\n{}", declaration.replace(
        "val count: Int, val title: String", "val /* 😀 */ title: String, val count: Int",
    ));
    let draft_destination = read_draft(&mut session, &request, caller, toolchain, Draft {
        kind: DraftKind::Definition, position: Some(name_range(&draft, "count = 3")), text: draft,
        version: 3, companions: vec![Document { path: model.into(), version: 4, text: moved.clone() }],
    }).unwrap();
    terminate(&mut session.child);
    for result in [saved_result, draft_result] {
        assert_eq!(result["location"]["path"], model);
        assert_eq!(result["location"]["range"], property_range(&declaration));
        assert_eq!(result["location"]["savedText"], declaration);
    }
    assert_eq!(draft_destination["location"], json!({
        "path":model, "range":property_range(&moved), "version":4,
    }));
    assert_eq!(read_saved_source(&project.join(caller)).unwrap(), saved);
    assert_eq!(read_saved_source(&project.join(model)).unwrap(), declaration);
}

#[test]
fn kotlin_draft_definition_checks_source_name_for_a_lowered_jvm_function() {
    let text = "@JvmName(\"scoreText\") suspend fun /* 😀 */ score(value: String): Int = value.length";
    let offset = text.find("score(").unwrap();
    let column = text[..offset].encode_utf16().count();
    let range = json!({"start":{"line":0,"character":column},"end":{"line":0,"character":column+5}});
    let drafts = [Document { path: "Target.kt".into(), version: 2, text: text.into() }];
    let mut result = json!({
        "locations":[{"path":"Target.kt","range":range}],
        "definitionOrigin":"same-source-set-kotlin-draft",
        "sourceName":"score",
        "jvmIdentity":{
            "kind":"callable","ownerBinaryName":"TargetKt","memberName":"scoreText",
            "descriptor":"(Ljava/lang/String;Lkotlin/coroutines/Continuation;)Ljava/lang/Object;"
        }
    });
    let normalize = |result: &Value, destination| {
        draft_definition_location(Path::new("."), result, "project/Use.kt", "Use.kt", &drafts, destination)
    };
    assert_eq!(
        normalize(&result, DraftDefinitionDestination::Overlay { class_target: false }).unwrap(),
        json!({"path":"project/Target.kt","range":range,"version":2}),
    );
    assert!(normalize(&result, DraftDefinitionDestination::DependencyOverlay { class_target: false }).is_err());
    let mut previous_wire = result.clone();
    previous_wire.as_object_mut().unwrap().remove("sourceName");
    assert!(normalize(&previous_wire, DraftDefinitionDestination::Overlay { class_target: false }).is_err());
    for name in [json!("scoreText"), json!("wrong"), json!(null)] {
        result["sourceName"] = name;
        assert!(normalize(&result, DraftDefinitionDestination::Overlay { class_target: false }).is_err());
    }
}

#[test]
fn test_main_kotlin_definition_checks_digest_source_name_and_authority() {
    let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    let workspace = std::env::temp_dir().join(format!("ide-test-main-definition-{}-{nonce}", std::process::id()));
    std::fs::create_dir(&workspace).unwrap();
    let root = workspace.canonicalize().unwrap();
    let target = "Values.kt";
    let saved = "internal class Values { internal fun /* 😀 */ offset(): Int = 1 }\ninternal val bias: Int = 2\n";
    std::fs::write(root.join(target), saved).unwrap();
    let at = |line: usize, token: &str| {
        let text = saved.lines().nth(line).unwrap();
        let start = text[..text.find(token).unwrap()].encode_utf16().count();
        json!({"start":{"line":line,"character":start},
            "end":{"line":line,"character":start + token.encode_utf16().count()}})
    };
    let normalize = |result: &Value, supported, drafts: &[Document]| {
        let kind = test_main_kotlin_definition_destination(result, supported, supported).ok_or("Unsupported definition")?;
        draft_definition_location(&root, result, "module/Test.kt", "Test.kt", drafts, kind)
    };
    let mut result = json!({
        "definitionOrigin":"test-main-kotlin-saved","sourceSetKind":"test",
        "locations":[{"path":target,"range":at(0,"offset")}],
        "definitionContentSha256":{(target):digest(saved.as_bytes())},
        "sourceName":"offset",
        "jvmIdentity":{"kind":"callable","ownerBinaryName":"pkg.Values","memberName":"offset$app","descriptor":"()I"}
    });
    assert_eq!(normalize(&result, true, &[]).unwrap()["path"], "module/Values.kt");
    assert!(normalize(&result, false, &[]).is_err());
    let dirty = Document { path: target.into(), version: 4, text: saved.replace("Int = 1", "Int = 7") };
    assert!(normalize(&result, true, std::slice::from_ref(&dirty)).is_err());
    result["jvmIdentity"]["memberName"] = json!("other$app");
    assert!(normalize(&result, true, &[]).is_err());
    result.as_object_mut().unwrap().remove("sourceName");
    result["jvmIdentity"] = json!({"kind":"callable","ownerBinaryName":"pkg.Values","memberName":"<init>","descriptor":"()V"});
    result["locations"][0]["range"] = at(0,"Values");
    assert_eq!(normalize(&result, true, &[]).unwrap()["range"], at(0,"Values"));
    result.as_object_mut().unwrap().remove("jvmIdentity");
    result["kotlinPropertyIdentity"] = json!({"kind":"property","ownerBinaryName":"pkg.ValuesKt",
        "propertyName":"bias","descriptor":"I","symbolId":"property-bias"});
    result["locations"][0]["range"] = at(1,"bias");
    assert_eq!(normalize(&result, true, &[]).unwrap()["range"], at(1,"bias"));
    result["sourceSetKind"] = json!("main");
    assert!(normalize(&result, true, &[]).is_err());
    result["sourceSetKind"] = json!("test");
    result.as_object_mut().unwrap().remove("kotlinPropertyIdentity");
    result["definitionTargetKind"] = json!("generatedDataClassCopyArgument");
    result["sourceName"] = json!("bias");
    assert!(test_main_kotlin_definition_destination(&result, true, false).is_none());
    assert!(test_main_kotlin_definition_destination(&result, false, true).is_some());
    assert_eq!(normalize(&result, true, &[]).unwrap()["range"], at(1,"bias"));
    assert!(normalize(&result, true, &[dirty]).is_err());
    result["definitionTargetKind"] = json!("typeAlias");
    assert!(normalize(&result, true, &[]).is_err());
    result["definitionTargetKind"] = json!("generatedDataClassCopyArgument");
    std::fs::write(root.join(target), saved.replace("Int = 2", "Int = 3")).unwrap();
    assert!(normalize(&result, true, &[]).is_err());
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn test_main_reference_scope_requires_discovery_and_verified_test_evidence() {
    let mut mixed = mixed_context_for_source_tests();
    let provider = "kotlin-k2-fir-usages-v1";
    let mut result = json!({
        "providerId": provider, "sourceSetKind": "test", "javaEvidence": "saved-main-source-classes",
        "completeness": "partial", "complete": false, "total": 1, "returned": 1, "truncated": false,
        "references": [{"path": "src/main/kotlin/Owner.kt"}]
    });
    assert_eq!(verified_test_main_reference_scope(&result, &mixed, provider), Ok(false));
    result["testMainDeclarationAnalyzed"] = json!(true);
    assert!(verified_test_main_reference_scope(&result, &mixed, provider).is_err());
    mixed.test_main_kotlin_references = true;
    assert!(verified_test_main_reference_scope(&result, &mixed, provider).is_err());
    mixed.test_source_bootstrap = true;
    assert_eq!(verified_test_main_reference_scope(&result, &mixed, provider), Ok(true));
    result["javaEvidence"] = json!("attested-main-output");
    assert_eq!(verified_test_main_reference_scope(&result, &mixed, provider), Ok(true));
    for (field, invalid) in [
        ("sourceSetKind", json!("main")),
        ("testMainDeclarationAnalyzed", json!(false)),
        ("complete", json!(true)),
        ("providerId", json!("kotlin-k2-draft-assist-v1")),
        ("draftMainDependencyScope", json!({})),
        ("references", json!([{"path": "src/main/java/Owner.java"}])),
    ] {
        let mut forged = result.clone();
        forged[field] = invalid;
        assert!(verified_test_main_reference_scope(&forged, &mixed, provider).is_err(), "{field}");
    }
}

#[cfg(target_os = "linux")]
#[test]
#[ignore = "requires a packaged daemon and a Maven Kotlin TEST friend-path project"]
fn reports_verified_production_usages_from_saved_and_draft_kotlin_tests() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let project = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_FRIEND_REFERENCE_PROJECT").unwrap()).unwrap();
    let sdk = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap()).unwrap();
    let test_file = "app/src/test/kotlin/fixture/FriendTest.kt";
    let main_file = "app/src/main/kotlin/fixture/MainValues.kt";
    let test = read_saved_source(&project.join(test_file)).unwrap();
    let main = read_saved_source(&project.join(main_file)).unwrap();
    let request = Request {
        workspace_id: "kotlin-friend-reference-scope".into(), workspace_generation: 1, project_path: ".".into(),
        sdk_home: sdk.to_string_lossy().into_owned(), path: test_file.into(), text: test.clone(),
        maven_repository: std::env::var("IDE_KOTLIN_MIXED_MAVEN_REPOSITORY").unwrap(),
        active_maven_profiles: vec![], inactive_maven_profiles: vec![], gradle_context: None,
        request_id: "friend-reference-saved".into(),
    };
    let text = test.lines().nth(1).unwrap();
    let character = text[..text.find("offset").unwrap()].encode_utf16().count() as u64;
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let mut session = spawn_session(&request.workspace_id, 1, &project).unwrap();
    let replay = (|| -> Result<_, String> {
        let saved = read_references(&mut session, &request, test_file, toolchain.clone(),
            Position { line: 1, character }, None)?;
        session_call(&mut session, "kotlin.semantic.stop", json!({}))?;
        let request = Request { request_id: "friend-reference-draft".into(), ..request };
        let draft = read_draft_cancellable(&mut session, &request, test_file, toolchain, Draft {
            kind: DraftKind::References, text: format!("\n{test}"), version: 3, companions: vec![],
            position: Some(Position { line: 2, character }),
        }, None)?;
        Ok((saved, draft))
    })();
    terminate(&mut session.child);
    let (saved, draft) = replay.unwrap();
    for result in [&saved, &draft] {
        assert_eq!(result["testMainDeclarationAnalyzed"], true);
        assert_eq!(result["sourceSetKind"], "test");
        assert_eq!(result["complete"], false);
        assert_eq!(result["savedFiles"][main_file], main);
    }
    assert_eq!(saved["savedFiles"][test_file], test);
    assert_eq!(draft["draftVersions"][test_file], 3);
    assert!(draft["savedFiles"].get(test_file).is_none());
    let has_location = |result: &Value, path: &str, line, character| result["references"]
        .as_array().unwrap().iter().any(|row| row["path"] == path
            && row["range"]["start"] == json!({"line": line, "character": character}));
    let main_call = main.lines().nth(4).unwrap();
    let main_character = main_call[..main_call.find("offset").unwrap()].encode_utf16().count();
    assert!(has_location(&saved, main_file, 4, main_character as u64));
    assert!(has_location(&draft, main_file, 4, main_character as u64));
    assert!(has_location(&saved, test_file, 1, character));
    assert!(has_location(&draft, test_file, 2, character));
    assert_eq!(read_saved_source(&project.join(test_file)).unwrap(), test);
    assert_eq!(read_saved_source(&project.join(main_file)).unwrap(), main);
}

#[test]
fn saved_draft_definition_requires_matching_bytes_and_an_uncaptured_destination() {
    let nonce = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let workspace = std::env::temp_dir()
        .join(format!("ide-kotlin-draft-definition-{}-{nonce}", std::process::id()));
    std::fs::create_dir(&workspace).unwrap();
    let root = workspace.canonicalize().unwrap();
    let target = "Target.kt";
    let saved = "fun /* 😀 */ savedOffer() = 42\n";
    std::fs::write(root.join(target), saved).unwrap();
    let range = json!({"start":{"line":0,"character":13},"end":{"line":0,"character":23}});
    let mut result = json!({
        "locations":[{"path":target,"range":range}],
        "definitionContentSha256":{(target):digest(saved.as_bytes())},
        "jvmIdentity":{"kind":"callable","ownerBinaryName":"TargetKt","memberName":"savedOffer","descriptor":"()I"}
    });
    let normalize = |result: &Value, drafts: &[Document]| {
        draft_definition_location(
            &root, result, "project/Use.kt", "Use.kt", drafts, DraftDefinitionDestination::Saved { class_target: false },
        )
    };
    assert_eq!(normalize(&result, &[]).unwrap(),
        json!({"path":"project/Target.kt","range":range,"savedText":saved}));
    let draft = Document { path: target.into(), version: 2, text: saved.into() };
    assert!(normalize(&result, &[draft]).is_err());
    result["locations"][0]["range"]["start"]["character"] = json!(12);
    assert!(normalize(&result, &[]).is_err());
    result["locations"][0]["range"] = range;
    std::fs::write(root.join(target), saved.replace("42", "41")).unwrap();
    assert!(normalize(&result, &[]).is_err());

    let java = "class Target { public static String fromJava() { return \"ok\"; } }\n";
    let java_path = "Target.java";
    std::fs::write(root.join(java_path), java).unwrap();
    let column = java.find("fromJava").unwrap();
    let java_range = json!({"start":{"line":0,"character":column},"end":{"line":0,"character":column + "fromJava".len()}});
    let mut java_result = json!({
        "locations":[{"path":java_path,"range":java_range}],
        "definitionContentSha256":{(java_path):digest(java.as_bytes())},
        "jvmIdentity":{"kind":"callable","ownerBinaryName":"Target","memberName":"fromJava","descriptor":"()Ljava/lang/String;"}
    });
    let normalize_java = |result: &Value| {
        draft_definition_location(
            &root, result, "project/Use.kt", "Use.kt", &[], DraftDefinitionDestination::SavedJava,
        )
    };
    assert_eq!(normalize_java(&java_result).unwrap(),
        json!({"path":"project/Target.java","range":java_range,"savedText":java}));
    assert!(normalize(&java_result, &[]).is_err());
    let moved_java = format!("\n{java}");
    let captured = [Document { path: java_path.into(), text: moved_java.clone(), version: 12 }];
    let mut current = java_result.clone();
    current["locations"][0]["range"]["start"]["line"] = json!(1);
    current["locations"][0]["range"]["end"]["line"] = json!(1);
    let overlay_java = |result: &Value, documents: &[Document], destination| {
        draft_definition_location(&root, result, "project/Use.kt", "Use.kt", documents, destination)
    };
    assert!(overlay_java(&current, &captured, DraftDefinitionDestination::OverlayJava).is_err());
    current["definitionContentSha256"][java_path] = json!(digest(moved_java.as_bytes()));
    assert!(overlay_java(&current, &[], DraftDefinitionDestination::OverlayJava).is_err());
    assert!(overlay_java(&current, &captured, DraftDefinitionDestination::SavedJava).is_err());
    assert_eq!(overlay_java(&current, &captured, DraftDefinitionDestination::OverlayJava).unwrap(),
        json!({"path":"project/Target.java","range":current["locations"][0]["range"],"version":12}));
    java_result["definitionContentSha256"][java_path] = json!("d".repeat(64));
    assert!(normalize_java(&java_result).is_err());
    std::fs::remove_dir_all(workspace).unwrap();
}

#[test]
fn draft_jvm_static_usages_require_attested_saved_java_and_current_kotlin_bytes() {
    let workspace = std::env::temp_dir().join(format!("ide-jvm-static-usages-{}", std::process::id()));
    std::fs::create_dir(&workspace).unwrap();
    let root = workspace.canonicalize().unwrap();
    let java = "Caller.java";
    let saved = "class Caller { int call() { return /* 😀 */ Answer.score(1); } }\n";
    std::fs::write(root.join(java), saved).unwrap();
    let document = Document {
        path: "Use.kt".into(), version: 8,
        text: "val result = /* 😀 */ Answer.score(3)\n".into(),
    };
    let request: Request = serde_json::from_value(json!({
        "workspaceId":"project","workspaceGeneration":1,"requestId":"draft-jvm-usages",
        "projectPath":"project","sdkHome":"","mavenRepository":"","activeMavenProfiles":[],
        "inactiveMavenProfiles":[],"path":"project/Use.kt","text":"val result = Answer.score(2)\n",
    })).unwrap();
    let row = |path, text: &str| {
        let start = text[..text.find("score").unwrap()].encode_utf16().count();
        json!({"path":path,"range":{
            "start":{"line":0,"character":start},"end":{"line":0,"character":start+5},
        }})
    };
    let mut result = json!({
        "references":[row(java, saved), row(document.path.as_str(), &document.text)],
        "referenceContentSha256":{(java):digest(saved.as_bytes()),"Use.kt":digest(document.text.as_bytes())},
        "total":2,"returned":2,"truncated":false,"complete":false,"completeness":"partial",
        "sourceSetKind":"main","functionDeclarationKind":"companion","sameModuleSavedJavaCallersAnalyzed":true,
        "jvmIdentity":{"kind":"callable","ownerBinaryName":"Answer$Companion","memberName":"score","descriptor":"(I)I"},
        "jvmStaticBridgeIdentity":{"kind":"callable","ownerBinaryName":"Answer","memberName":"score","descriptor":"(I)I"},
    });
    let normalize = |result: &Value, drafts: &[Document]| {
        draft_references(&root, &request, "Use.kt", drafts, result, false, false)
    };
    let drafts = [document];
    let checked = normalize(&result, &drafts).unwrap();
    assert_eq!(checked["savedFiles"], json!({"project/Caller.java":saved}));
    assert_eq!(checked["draftVersions"], json!({"project/Use.kt":8}));
    assert_eq!(checked["sameModuleSavedJavaCallersAnalyzed"], true);
    let mut unmarked = result.clone();
    unmarked.as_object_mut().unwrap().remove("sameModuleSavedJavaCallersAnalyzed");
    assert!(normalize(&unmarked, &drafts).is_err());
    let mut wrong_bridge = result.clone();
    wrong_bridge["jvmStaticBridgeIdentity"]["descriptor"] = json!("(J)I");
    assert!(normalize(&wrong_bridge, &drafts).is_err());
    let mut wrong_token = result.clone();
    wrong_token["references"][0]["range"]["start"]["character"] = json!(0);
    assert!(normalize(&wrong_token, &drafts).is_err());
    let java_overlay = Document { path: java.into(), version: 9, text: saved.into() };
    assert!(normalize(&result, &[drafts[0].clone(), java_overlay]).is_err());
    let mut stale = result.clone();
    stale["referenceContentSha256"][java] = json!(digest(b"stale"));
    assert!(normalize(&stale, &drafts).is_err());

    std::fs::write(root.join("Use.kt"), &drafts[0].text).unwrap();
    let java_overlay = Document { path: java.into(), version: 9, text: saved.replace("score(1)", "score(9)") };
    result.as_object_mut().unwrap().remove("sameModuleSavedJavaCallersAnalyzed");
    result["sameModuleJavaDraftCallersAnalyzed"] = json!(true);
    result["referenceContentSha256"][java] = json!(digest(java_overlay.text.as_bytes()));
    let java_drafts = [drafts[0].clone(), java_overlay];
    let checked = normalize(&result, &java_drafts).unwrap();
    assert_eq!(checked["savedFiles"], json!({"project/Use.kt":drafts[0].text}));
    assert_eq!(checked["draftVersions"], json!({"project/Caller.java":9}));
    assert_eq!(checked["sameModuleJavaDraftCallersAnalyzed"], true);
    result["referenceContentSha256"][java] = json!(digest(saved.as_bytes()));
    assert!(normalize(&result, &java_drafts).is_err());

    let kotlin_overlay = Document {
        text: java_drafts[0].text.replace("score(3)", "score(7)"),
        version: 12,
        ..java_drafts[0].clone()
    };
    result.as_object_mut().unwrap().remove("sameModuleJavaDraftCallersAnalyzed");
    result["sameModuleMixedDraftCallersAnalyzed"] = json!(true);
    result["referenceContentSha256"][java] = json!(digest(java_drafts[1].text.as_bytes()));
    result["referenceContentSha256"]["Use.kt"] = json!(digest(kotlin_overlay.text.as_bytes()));
    let mixed = [kotlin_overlay, java_drafts[1].clone()];
    let checked = normalize(&result, &mixed).unwrap();
    assert_eq!(checked["savedFiles"], json!({}));
    assert_eq!(checked["draftVersions"], json!({"project/Use.kt":12,"project/Caller.java":9}));
    assert_eq!(checked["sameModuleMixedDraftCallersAnalyzed"], true);
    result["referenceContentSha256"]["Use.kt"] = json!(digest(java_drafts[0].text.as_bytes()));
    assert!(normalize(&result, &mixed).is_err());

    result["sameModuleJavaMethodReferencesAnalyzed"] = json!(true);
    result["referenceContentSha256"]["Use.kt"] = json!(digest(mixed[0].text.as_bytes()));
    assert!(normalize(&result, &mixed).is_err());
    for key in ["sameModuleMixedDraftCallersAnalyzed", "functionDeclarationKind", "jvmStaticBridgeIdentity"] {
        result.as_object_mut().unwrap().remove(key);
    }
    result["jvmIdentity"]["ownerBinaryName"] = json!("Answer");
    let checked = normalize(&result, &mixed).unwrap();
    assert_eq!(checked["sameModuleJavaMethodReferencesAnalyzed"], true);
    assert_eq!(checked["draftVersions"], json!({"project/Use.kt":12,"project/Caller.java":9}));
    let mut duplicate = result.clone();
    duplicate["references"] = json!([result["references"][0], result["references"][0]]);
    assert!(normalize(&duplicate, &mixed).is_err());
    let alias = Document {
        text: "val result = /* 😀 */ viaAlias(7)\n".into(), version: 13, ..mixed[0].clone()
    };
    let offset = alias.text[..alias.text.find("viaAlias").unwrap()].encode_utf16().count();
    let mut aliased = result.clone();
    aliased["references"][1]["range"] = json!({
        "start":{"line":0,"character":offset},"end":{"line":0,"character":offset+8},
    });
    aliased["referenceContentSha256"]["Use.kt"] = json!(digest(alias.text.as_bytes()));
    let alias_drafts = [alias, mixed[1].clone()];
    assert!(normalize(&aliased, &alias_drafts).is_err());
    aliased["references"][1]["sourceName"] = json!("viaAlias");
    assert_eq!(normalize(&aliased, &alias_drafts).unwrap()["draftVersions"]["project/Use.kt"], 13);
    let mut java_alias = aliased.clone();
    java_alias["references"][0]["sourceName"] = json!("viaAlias");
    assert!(normalize(&java_alias, &alias_drafts).is_err());
    aliased["references"][1]["sourceName"] = json!("wrongAlias");
    assert!(normalize(&aliased, &alias_drafts).is_err());
    result["referenceContentSha256"][java] = json!(digest(saved.as_bytes()));
    assert!(normalize(&result, &mixed).is_err());
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn draft_usages_validate_overlay_bytes_instead_of_the_saved_copy() {
    let document = Document {
        path: "Use.kt".into(),
        version: 3,
        text: "val result = /* 😀 */ target()\n".into(),
    };
    let request = Request {
        workspace_id: "project".into(),
        workspace_generation: 1,
        project_path: "project".into(),
        sdk_home: String::new(),
        maven_repository: String::new(),
        active_maven_profiles: vec![],
        inactive_maven_profiles: vec![],
        request_id: "usages".into(),
        path: "project/Use.kt".into(),
        text: "val result = target()\n".into(),
        gradle_context: None,
    };
    let range = json!({"start":{"line":0,"character":22},"end":{"line":0,"character":28}});
    let mut result = json!({
        "references": [{"path":"Use.kt","range":range}],
        "referenceContentSha256":{"Use.kt":digest(document.text.as_bytes())},
        "total":1,"returned":1,"truncated":false,"complete":false,"completeness":"partial"
    });
    let normalize = |result: &Value| {
        draft_references(Path::new("."), &request, "Use.kt", std::slice::from_ref(&document), result, false, false)
    };
    let normalized = normalize(&result).unwrap();
    assert_eq!(normalized["references"], json!([{"path":"project/Use.kt","range":range}]));
    assert_eq!(normalized["draftVersions"], json!({"project/Use.kt":3}));
    assert_eq!(normalized["savedFiles"], json!({}));

    result["references"][0]["accessKind"] = json!("write");
    assert!(normalize(&result).is_err(), "legacy references carry no access classification");
    result["propertyMutability"] = json!("var");
    assert_eq!(normalize(&result).unwrap()["references"][0]["accessKind"], "write");
    result["references"][0]["accessKind"] = json!("read-write");
    assert!(normalize(&result).is_err(), "compound access requires discovery");
    let normalized = draft_references(
        Path::new("."), &request, "Use.kt", std::slice::from_ref(&document), &result, true, false,
    ).unwrap();
    assert_eq!(normalized["references"][0]["accessKind"], "read-write");
    result["references"][0]["accessKind"] = json!("callable-reference");
    assert_eq!(normalize(&result).unwrap()["references"][0]["accessKind"], "callable-reference");
    result["references"][0]["accessKind"] = json!("declaration");
    assert!(normalize(&result).is_err(), "this request excludes the declaration");
    result["references"][0].as_object_mut().unwrap().remove("accessKind");
    assert!(normalize(&result).is_err(), "mutable-property references require an access classification");
    result.as_object_mut().unwrap().remove("propertyMutability");

    result["dataClassCopyArgumentName"] = json!("target");
    result["references"][0]["accessKind"] = json!("copy-argument");
    assert!(normalize(&result).is_err(), "copy arguments require discovery");
    let normalize_copy_argument = |result: &Value| {
        draft_references(Path::new("."), &request, "Use.kt", std::slice::from_ref(&document), result, false, true)
    };
    assert_eq!(normalize_copy_argument(&result).unwrap()["references"][0]["accessKind"], "copy-argument");
    result["dataClassCopyArgumentName"] = json!("other");
    assert!(normalize_copy_argument(&result).is_err(), "the label range must match the property name");
    result.as_object_mut().unwrap().remove("dataClassCopyArgumentName");
    result["references"][0].as_object_mut().unwrap().remove("accessKind");

    result["referenceContentSha256"]["Use.kt"] = json!(digest(request.text.as_bytes()));
    assert!(normalize(&result).is_err());
    result["referenceContentSha256"]["Use.kt"] = json!(digest(document.text.as_bytes()));
    result["referenceContentSha256"]["Unrelated.kt"] = json!(digest(b""));
    assert!(normalize(&result).is_err());
    result["referenceContentSha256"].as_object_mut().unwrap().remove("Unrelated.kt");
    result["references"][0]["range"]["start"]["character"] = json!(17);
    assert!(normalize(&result).is_err(), "a range cannot split the surrogate pair");
}

#[test]
fn draft_implementations_require_matching_symbol_digests_and_direct_relationships() {
    let document = Document {
        path: "Port.kt".into(),
        version: 4,
        text: "interface Port\nclass Draft : Port\n".into(),
    };
    let request = Request {
        workspace_id: "project".into(),
        workspace_generation: 1,
        project_path: "project".into(),
        sdk_home: String::new(),
        maven_repository: String::new(),
        active_maven_profiles: vec![],
        inactive_maven_profiles: vec![],
        request_id: "implementations".into(),
        path: "project/Port.kt".into(),
        text: "interface Port\n".into(),
        gradle_context: None,
    };
    let provenance = digest(b"implementation provenance");
    let symbol = |name: &str, line: u64, start: u64, end: u64| json!({
        "name":name, "languageId":"kotlin", "providerId":KOTLIN_IMPLEMENTATIONS_PROVIDER,
        "evidence":"compiler", "completeness":"semantic", "provenanceHash":provenance,
        "contentSha256":digest(document.text.as_bytes()),
        "location":{"path":document.path,"range":{
            "start":{"line":line,"character":start},"end":{"line":line,"character":end}
        }}
    });
    let mut result = json!({
        "root":symbol("Port", 0, 10, 14),
        "items":[{"relation":"concreteType","symbol":symbol("Draft", 1, 6, 11)}],
        "targetKind":"type", "scope":KOTLIN_IMPLEMENTATIONS_SCOPE, "provenanceHash":provenance,
        "complete":false, "completeness":"partial", "scopeComplete":true,
        "total":1, "returned":1, "truncated":false,
    });
    let normalize = |result: &Value| draft_structural_navigation(
        Path::new("."), &request, "Port.kt", std::slice::from_ref(&document), result,
        KotlinNavigationQuery::Implementations,
    );
    let checked = normalize(&result).unwrap();
    assert_eq!(checked["implementations"][0]["name"], "Draft");
    assert_eq!(checked["draftVersions"], json!({"project/Port.kt":4}));
    result["items"][0]["symbol"]["contentSha256"] = json!(digest(request.text.as_bytes()));
    assert!(normalize(&result).is_err());
    result["items"][0]["symbol"] = symbol("Draft", 1, 6, 11);
    result["items"][0]["relation"] = json!("subtype");
    assert!(normalize(&result).is_err());
}

#[test]
fn draft_call_hierarchy_only_joins_directions_for_the_same_callable() {
    let document = Document {
        path: "Target.kt".into(),
        version: 7,
        text: "fun target() = 0\n".into(),
    };
    let request: Request = serde_json::from_value(json!({
        "workspaceId":"project", "workspaceGeneration":1, "projectPath":"project",
        "sdkHome":"", "mavenRepository":"", "activeMavenProfiles":[], "inactiveMavenProfiles":[],
        "requestId":"hierarchy", "path":"project/Target.kt", "text":"fun target() = 1\n",
    })).unwrap();
    let provenance = digest(b"call hierarchy provenance");
    let incoming = json!({
        "direction":"incoming", "targetScope":"kotlin-source-set", "scope":KOTLIN_CALL_HIERARCHY_SCOPE,
        "complete":false, "completeness":"partial", "scopeComplete":true,
        "total":0, "returned":0, "truncated":false, "items":[], "provenanceHash":provenance,
        "root":{
            "id":"callable-target", "name":"target", "symbolKind":"function",
            "languageId":"kotlin", "providerId":KotlinNavigationQuery::CallHierarchy.provider(),
            "evidence":"compiler", "completeness":"semantic", "provenanceHash":provenance,
            "contentSha256":digest(document.text.as_bytes()),
            "location":{"path":"Target.kt","range":{
                "start":{"line":0,"character":4},"end":{"line":0,"character":10}
            }},
        },
    });
    let mut outgoing = incoming.clone();
    outgoing["direction"] = json!("outgoing");
    let combine = |outgoing: &Value| {
        draft_call_hierarchy(Path::new("."), &request, "Target.kt", std::slice::from_ref(&document), &incoming, outgoing)
    };
    let checked = combine(&outgoing).unwrap();
    assert_eq!(checked["root"]["name"], "target");
    assert_eq!(checked["draftVersions"], json!({"project/Target.kt":7}));
    outgoing["root"]["id"] = json!("different-callable");
    assert!(combine(&outgoing).is_err());
}

#[test]
fn kotlin_property_definition_requires_its_own_identity_and_name_range() {
    let document = Document {
        path: "Property.kt".into(),
        version: 3,
        text: "val /* 😀 */ amount: Int = 7\n".into(),
    };
    let start = "val /* 😀 */ ".encode_utf16().count();
    let mut result = json!({
        "locations":[{"path":"Property.kt","range":{
            "start":{"line":0,"character":start},"end":{"line":0,"character":start+6}
        }}],
        "kotlinPropertyIdentity":{
            "kind":"property","ownerBinaryName":"pkg.PropertyKt","propertyName":"amount",
            "descriptor":"I","symbolId":"property-amount"
        }
    });
    let normalize = |result: &Value| draft_definition_location(
        Path::new("."), result, "project/Use.kt", "Use.kt",
        std::slice::from_ref(&document), DraftDefinitionDestination::OverlayProperty,
    );
    assert_eq!(normalize(&result).unwrap()["version"], 3);
    result["kotlinPropertyIdentity"]["descriptor"] = json!("()I");
    assert!(normalize(&result).is_err());
    result["kotlinPropertyIdentity"]["descriptor"] = json!("I");
    result["kotlinPropertyIdentity"]["propertyName"] = json!("getAmount");
    assert!(normalize(&result).is_err());
    result["kotlinPropertyIdentity"]["propertyName"] = json!("amount");
    result["jvmIdentity"] = json!({"kind":"callable"});
    assert!(normalize(&result).is_err());
}

#[test]
fn companion_definition_requires_its_own_capability_for_each_source_set() {
    let mut result = json!({
        "definitionOrigin": "same-source-set-kotlin-saved",
        "functionDeclarationKind": "companion",
        "sourceSetKind": "main",
        "jvmIdentity": {"kind":"callable","ownerBinaryName":"pkg.Answer$Companion",
                        "memberName":"score","descriptor":"(I)I"}
    });
    let destination = |result: &Value| draft_companion_function_destination(result, true, false);
    assert!(matches!(destination(&result), Some(DraftDefinitionDestination::Saved { class_target: false })));
    assert!(draft_companion_function_destination(&result, false, false).is_none());
    assert!(draft_companion_function_destination(&result, true, true).is_none());

    result["definitionOrigin"] = json!("same-source-set-kotlin-draft");
    assert!(matches!(destination(&result), Some(DraftDefinitionDestination::Overlay { class_target: false })));
    let mut test_result = result.clone();
    test_result["sourceSetKind"] = json!("test");
    assert!(matches!(draft_companion_function_destination(&test_result, true, true),
        Some(DraftDefinitionDestination::Overlay { class_target: false })));
    assert!(draft_companion_function_destination(&test_result, false, true).is_none());
    for (field, value) in [
        ("sourceSetKind", json!("test")),
        ("definitionOrigin", json!("upstream-kotlin-draft")),
        ("draftMainDependencyScope", json!({})),
        ("functionDeclarationKind", json!("object")),
        ("kotlinPropertyIdentity", json!({})),
    ] {
        let mut unsupported = result.clone();
        unsupported[field] = value;
        assert!(destination(&unsupported).is_none(), "{unsupported}");
    }
    let mut static_result = result.clone();
    static_result["jvmStaticBridgeIdentity"] = json!({
        "kind":"callable","ownerBinaryName":"pkg.Answer","memberName":"score","descriptor":"(I)I"
    });
    assert!(valid_draft_companion_function(&static_result, true, false));
    assert!(!valid_draft_companion_function(&static_result, false, false));
    for (field, value) in [
        ("ownerBinaryName", json!("pkg.OtherAnswer")),
        ("memberName", json!("other")),
        ("descriptor", json!("(J)I")),
    ] {
        let mut unrelated_bridge = static_result.clone();
        unrelated_bridge["jvmStaticBridgeIdentity"][field] = value;
        assert!(!valid_draft_companion_function(&unrelated_bridge, true, false));
    }
    static_result["sourceSetKind"] = json!("test");
    assert!(!valid_draft_companion_function(&static_result, true, true));
    result["jvmIdentity"]["ownerBinaryName"] = json!("pkg.Answer");
    assert!(destination(&result).is_none());
}

#[test]
fn draft_class_definition_matches_the_class_token_for_type_and_constructor() {
    let document = Document {
        path: "Target.kt".into(),
        version: 3,
        text: "class /* 😀 */ LocalAnswer(val value: Int)\n".into(),
    };
    let range = json!({"start":{"line":0,"character":15},"end":{"line":0,"character":26}});
    let mut result = json!({
        "locations":[{"path":"Target.kt","range":range}],
        "jvmIdentity":{"kind":"type","ownerBinaryName":"pkg.LocalAnswer","memberName":"","descriptor":"Lpkg/LocalAnswer;"}
    });
    let normalize = |result: &Value, class_target: bool| {
        draft_definition_location(
            Path::new("."),
            result,
            "project/Use.kt",
            "Use.kt",
            std::slice::from_ref(&document),
            DraftDefinitionDestination::Overlay { class_target },
        )
    };
    let expected = json!({"path":"project/Target.kt","range":range,"version":3});
    assert_eq!(normalize(&result, true).unwrap(), expected);
    assert!(normalize(&result, false).is_err());
    let dependency_overlay = |result: &Value| draft_definition_location(
        Path::new("."),
        result,
        "project/Use.kt",
        "Use.kt",
        std::slice::from_ref(&document),
        DraftDefinitionDestination::DependencyOverlay { class_target: true },
    );
    assert_eq!(dependency_overlay(&result).unwrap(), expected);
    result["jvmIdentity"]["descriptor"] = json!("Lpeer/OtherAnswer;");
    assert!(dependency_overlay(&result).is_err());
    result["jvmIdentity"]["kind"] = json!("callable");
    result["jvmIdentity"]["memberName"] = json!("<init>");
    result["jvmIdentity"]["descriptor"] = json!("(I)V");
    assert_eq!(normalize(&result, true).unwrap(), expected);
    result["jvmIdentity"]["descriptor"] = json!("(Ljava/lang/String;)V");
    assert_eq!(normalize(&result, true).unwrap(), expected);
    result["jvmIdentity"]["descriptor"] = json!("(Ljava/lang/String;)I");
    assert!(normalize(&result, true).is_err());
}

#[test]
#[ignore = "requires the draft outline runtime and a Maven fixture with a TEST-only dependency"]
fn reads_draft_outline_for_the_maven_test_source_set() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let project = PathBuf::from(std::env::var_os("IDE_KOTLIN_DRAFT_OUTLINE_TEST_PROJECT").unwrap());
    let sdk = PathBuf::from(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap());
    let file = "app/src/test/kotlin/pkg/UsagesActive.kt";
    let saved = std::fs::read_to_string(project.join(file)).unwrap();
    let request: Request = serde_json::from_value(json!({
        "workspaceId": "maven-test-outline", "workspaceGeneration": 1, "requestId": "outline",
        "projectPath": ".", "sdkHome": sdk,
        "mavenRepository": std::env::var("IDE_KOTLIN_MIXED_MAVEN_REPOSITORY").unwrap(),
        "activeMavenProfiles": [], "inactiveMavenProfiles": [],
        "path": file, "text": saved,
    })).unwrap();
    let mut session = spawn_session(&request.workspace_id, 1, &project).unwrap();
    let draft = Draft {
        kind: DraftKind::DocumentSymbols,
        text: format!("{saved}\nfun /* 😀 */ draftMarker(): Int = 42\n"),
        version: 7,
        position: None,
        companions: Vec::new(),
    };
    let result = read_draft(&mut session, &request, file, configured_kotlin_toolchain(&sdk).unwrap().unwrap(), draft);
    terminate(&mut session.child);
    let outline = result.unwrap();
    assert_eq!(outline["version"], 7);
    assert_eq!(outline["path"], file);
    assert!(outline["symbols"].as_array().unwrap().iter().any(|symbol|
        symbol["name"] == "draftMarker" &&
        symbol["range"]["start"] == json!({"line": saved.lines().count() + 1, "character": 13})
    ));
    source_matches(&project.join(file), &saved).unwrap();
    assert!(!project.join("app/target/classes").exists());
}

#[test]
fn draft_outline_admits_only_bounded_declarations_in_the_selected_buffer() {
    let document = Document {
        path: "A.kt".into(), version: 7, text: "fun /* 😀 */ answer() = 42\nval value = answer()\n".into(),
    };
    let result = json!({
        "path": document.path, "coverage": "compiler-declarations",
        "total": 1, "returned": 1, "truncated": false, "complete": true,
        "items": [{
            "name": "answer", "kind": "function",
            "location": {"path": document.path, "range": {
                "start": {"line": 0, "character": 13}, "end": {"line": 0, "character": 19}
            }}
        }]
    });
    assert_eq!(draft_outline(&result, &document, false).unwrap()["symbols"][0]["name"], "answer");
    for (key, change) in [
        ("/items/0/location/path", json!("Peer.kt")),
        ("/items/0/location/range/end/character", json!(80)),
        ("/items/0/location/range/start/character", json!(8)),
        ("/total", json!(2)),
        ("/complete", json!(false)),
    ] {
        let mut invalid = result.clone();
        *invalid.pointer_mut(key).unwrap() = change;
        assert!(draft_outline(&invalid, &document, false).is_err(), "{key}");
    }
    let mut highlighting = result;
    highlighting["referenceTotal"] = json!(1);
    highlighting["references"] = json!([{
        "name": "answer", "kind": "function",
        "location": {"path": "A.kt", "range": {
            "start": {"line": 1, "character": 12}, "end": {"line": 1, "character": 18}
        }}
    }]);
    assert_eq!(draft_outline(&highlighting, &document, true).unwrap()["references"][0]["name"], "answer");
    assert!(draft_outline(&highlighting, &document, false).unwrap().get("references").is_none());
    highlighting["references"][0]["name"] = json!("value");
    assert!(draft_outline(&highlighting, &document, true).is_err());
}

#[cfg(target_os = "linux")]
#[test]
#[ignore = "requires packaged RefactorKit with Kotlin reference highlighting and a mixed Maven fixture with saved enum accessors and escaped properties"]
fn reads_kotlin_highlighting_references_in_main_and_test_from_the_packaged_daemon() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let sdk = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap()).unwrap();
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let project = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_DRAFT_IMPORTS_PROJECT").unwrap()).unwrap();
    let repository = std::env::var("IDE_KOTLIN_MIXED_MAVEN_REPOSITORY").unwrap();
    for source_set in ["main", "test"] {
        let path = format!("app/src/{source_set}/kotlin/fixture/MyImports.kt");
        let saved = read_saved_source(&project.join(&path)).unwrap();
        let peer = if source_set == "main" { "MainValues.kt" } else { "FriendTest.kt" };
        let peer = format!("app/src/{source_set}/kotlin/fixture/{peer}");
        let saved_peer = read_saved_source(&project.join(&peer)).unwrap();
        let companion = Document {
            path: peer.clone(), version: 4,
            text: format!("{saved_peer}\nfun highlightedPeer(): Int = 0\n\
                fun highlightedAliasTarget(): Int = 1\n\
                class HighlightBox(val value: Int)\n\
                val highlightHostedValue: Int = 42\n"),
        };
        let draft_with_import = saved.replacen(
            "package fixture",
            "package fixture\n\nimport java.time.Instant.EPOCH as originInstant\n\
             import fixture.highlightedAliasTarget as callAlias\n\
             import fixture.HighlightBox as AliasBox\n\
             import fixture.highlightHostedValue as quantità\n\
             import kotlin.jvm.JvmName as GetterName",
            1,
        );
        let text = format!("{draft_with_import}\nprivate fun highlightedStep(): Int = 1\n\
            private val highlightedValue: Int = 41\n\
            fun highlightExternalField(): String = java.time.Instant.EPOCH.toString()\n\
            fun highlightAliasedField(): String = originInstant.toString()\n\
            fun highlightInstanceField(): Int = java.awt.Point(41, 1).x\n\
            fun highlightExternalEnum(): Thread.State = Thread.State.NEW\n\
            enum class HighlightState {{ ACTIVE }}\n\
            fun highlightLocalEnum(): HighlightState = HighlightState.ACTIVE\n\
            fun highlightingProbe(): Int = /* 😀 */ highlightedStep() + highlightedValue + highlightedPeer()\n\
            fun highlightAliases(): `AliasBox` = /* 😀 */ `AliasBox`(`callAlias`() + quantità)\n\
            private val /* 😀 */ `draft total`: Int = 2\n\
            fun highlightEscapedProperty(): Int = /* 😀 */ `draft total`\n\
            val outlineLazy: Int by lazy {{ 42 }}\n\
            val outlineComputed: Int get() = 7\n\
            class OutlineAccessors {{ val computedMember: Int get() = 3; val lazyMember: Int by lazy {{ 2 }} }}\n\
            @Target(AnnotationTarget.PROPERTY_GETTER) annotation class JvmName(val name: String)\n\
            @get:GetterName(\"renamedProperty\") val explicitGetter: Int get() = 1\n\
            @get:JvmName(\"notAJvmName\") val lookalikeGetter: Int get() = 2\n\
            fun renamedProperty(value: Int): Int = value + 1\n\
            val `unproved getter`: Int get() = 4\n\
            fun highlightAccessors(): Int = /* 😀 */ outlineLazy + outlineComputed + OutlineAccessors().computedMember + OutlineAccessors().lazyMember + explicitGetter + lookalikeGetter + renamedProperty(1) + `unproved getter`\n");
        let request = Request {
            workspace_id: "kotlin-highlighting".into(), workspace_generation: 1, project_path: ".".into(),
            sdk_home: sdk.to_string_lossy().into_owned(), path: path.clone(), text: saved.clone(),
            maven_repository: repository.clone(), active_maven_profiles: vec![], inactive_maven_profiles: vec![],
            gradle_context: None, request_id: format!("highlighting-{source_set}"),
        };
        let mut session = spawn_session(&request.workspace_id, 1, &project).unwrap();
        let result = read_draft(&mut session, &request, &path, toolchain.clone(), Draft {
            kind: DraftKind::Highlighting, text: text.clone(), version: 3, position: None, companions: vec![companion],
        });
        let saved_outline = read_symbols(&mut session, &request, &path, toolchain.clone());
        terminate(&mut session.child);
        let result = result.unwrap_or_else(|error| panic!("{source_set}: {error}"));
        assert_eq!(result["version"], 3);
        let declarations = result["symbols"].as_array().unwrap();
        for name in ["draft total", "outlineLazy", "outlineComputed", "computedMember", "lazyMember", "explicitGetter", "lookalikeGetter"] {
            assert!(declarations.iter().any(|symbol|
                symbol["name"] == name && symbol["kind"] == "property"
            ), "{source_set}: missing declaration {name}");
        }
        assert!(declarations.iter().all(|symbol| symbol["name"] != "unproved getter"));
        let references = result["references"].as_array().unwrap();
        for name in ["EPOCH", "originInstant", "x", "NEW", "ACTIVE", "unproved getter"] {
            assert!(references.iter().all(|reference| reference["name"] != name));
        }
        assert!(references.iter().any(|reference|
            reference["name"] == "HighlightState" && reference["kind"] == "enum"
        ));
        for (function, names) in [
            ("fun highlightingProbe", &[("highlightedStep", "function"), ("highlightedValue", "property"), ("highlightedPeer", "function")][..]),
            ("fun highlightAliases", &[("`AliasBox`", "class"), ("`callAlias`", "function"), ("quantità", "property")][..]),
            ("fun highlightEscapedProperty", &[("`draft total`", "property")][..]),
            ("fun highlightAccessors", &[("outlineLazy", "property"), ("outlineComputed", "property"), ("computedMember", "property"), ("lazyMember", "property"), ("explicitGetter", "property"), ("lookalikeGetter", "property"), ("renamedProperty", "function")][..]),
        ] {
            let (line, call) = text.lines().enumerate().find(|(_, text)| text.starts_with(function)).unwrap();
            for (spelling, kind) in names {
                let name = spelling.trim_matches('`');
                let length = spelling.encode_utf16().count();
                for (offset, _) in call.match_indices(*spelling) {
                    let start = call[..offset].encode_utf16().count();
                    let expected = json!({
                        "start":{"line":line,"character":start},
                        "end":{"line":line,"character":start + length},
                    });
                    assert!(references.iter().any(|reference| reference["name"] == name &&
                        reference["kind"] == *kind && reference["range"] == expected),
                        "{source_set}: missing {name} at {expected} in {references:?}");
                }
            }
        }
        let saved_outline = saved_outline.unwrap_or_else(|error| panic!("{source_set} saved outline: {}", String::from(error)));
        let function = if source_set == "main" { "savedEnumMain" } else { "savedEnumTest" };
        let property = format!("`saved {source_set} amount`");
        for (spelling, kind) in [(function, "function"), (property.as_str(), "property")] {
            let (line, declaration) = saved.lines().enumerate()
                .find(|(_, line)| line.contains(spelling)).expect("fixture must define the saved declaration");
            let start = declaration[..declaration.find(spelling).unwrap()].encode_utf16().count();
            let expected = json!({
                "start":{"line":line,"character":start},
                "end":{"line":line,"character":start + spelling.encode_utf16().count()},
            });
            assert!(saved_outline["symbols"].as_array().unwrap().iter().any(|symbol|
                symbol["name"] == spelling.trim_matches('`') && symbol["kind"] == kind && symbol["range"] == expected
            ));
        }
        assert_eq!(read_saved_source(&project.join(path)).unwrap(), saved);
        assert_eq!(read_saved_source(&project.join(peer)).unwrap(), saved_peer);
    }
}

#[cfg(target_os = "linux")]
#[test]
#[ignore = "requires packaged RefactorKit and a mixed Maven fixture with Java outline helpers"]
fn reads_kotlin_outline_with_java_drafts_in_main_and_test_from_the_packaged_daemon() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let sdk = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap()).unwrap();
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let project = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_DRAFT_IMPORTS_PROJECT").unwrap()).unwrap();
    let repository = std::env::var("IDE_KOTLIN_MIXED_MAVEN_REPOSITORY").unwrap();
    for (source_set, helper) in [("main", "MainOutlineHelper"), ("test", "TestOutlineHelper")] {
        let path = format!("app/src/{source_set}/kotlin/fixture/MyImports.kt");
        let saved = read_saved_source(&project.join(&path)).unwrap();
        let java_path = format!("app/src/{source_set}/java/fixture/{helper}.java");
        let saved_java = read_saved_source(&project.join(&java_path)).unwrap();
        let draft_java = saved_java.replace("savedOnly()", "draftOnly()");
        assert_ne!(saved_java, draft_java);
        let text = format!("{saved}\nfun /* 😀 */ overlayValue(): Int = {helper}.draftOnly()\n\
            fun outlineUse(): Int = /* 😀 */ overlayValue()\n");
        let mut session = spawn_session("kotlin-mixed-outline", 1, &project).unwrap();
        let query = |session: &mut Session, label, kind, version, companions| {
            let request = Request {
                workspace_id: "kotlin-mixed-outline".into(), workspace_generation: 1, project_path: ".".into(),
                sdk_home: sdk.to_string_lossy().into_owned(), path: path.clone(), text: saved.clone(),
                maven_repository: repository.clone(), active_maven_profiles: vec![], inactive_maven_profiles: vec![],
                gradle_context: None, request_id: format!("mixed-outline-{source_set}-{label}"),
            };
            read_draft(session, &request, &path, toolchain.clone(), Draft {
                kind, text: text.clone(), version, position: None, companions,
            })
        };
        let companion = |version, text| Document { path: java_path.clone(), version, text };
        let outline = query(&mut session, "outline", DraftKind::DocumentSymbols, 3, vec![companion(3, draft_java.clone())]);
        let missing = query(&mut session, "missing", DraftKind::DocumentSymbols, 4, vec![companion(4, saved_java.clone())]);
        let highlighting = query(&mut session, "highlighting", DraftKind::Highlighting, 5, vec![companion(5, draft_java.clone())]);
        let outside = if source_set == "main" {
            "app/src/test/java/fixture/TestOutlineHelper.java"
        } else {
            "app/src/main/java/fixture/MainOutlineHelper.java"
        };
        let outside_text = read_saved_source(&project.join(outside)).unwrap();
        let outside_scope = query(&mut session, "outside", DraftKind::DocumentSymbols, 6, vec![
            companion(5, draft_java),
            Document { path: outside.into(), version: 6, text: outside_text },
        ]);
        terminate(&mut session.child);
        assert!(missing.is_err(), "{source_set}: declarations survived a missing method");
        assert_eq!(outside_scope.unwrap_err(), "Kotlin Structure requires draft files from the same module and source set.");
        for (result, version, key, prefix) in [
            (outline, 3, "symbols", "fun /* 😀 */ overlayValue"),
            (highlighting, 5, "references", "fun outlineUse"),
        ] {
            let result = result.unwrap_or_else(|error| panic!("{source_set}: {error}"));
            assert_eq!(result["version"], version);
            let (line, row) = text.lines().enumerate().find(|(_, line)| line.starts_with(prefix)).unwrap();
            let start = row[..row.find("overlayValue").unwrap()].encode_utf16().count();
            let range = json!({"start":{"line":line,"character":start},
                "end":{"line":line,"character":start + "overlayValue".len()}});
            assert!(result[key].as_array().unwrap().iter().any(|entry|
                entry["name"] == "overlayValue" && entry["kind"] == "function" && entry["range"] == range
            ), "{source_set}: missing {key} at {range}: {result}");
        }
        assert_eq!(read_saved_source(&project.join(path)).unwrap(), saved);
        assert_eq!(read_saved_source(&project.join(java_path)).unwrap(), saved_java);
    }
}

#[cfg(target_os = "linux")]
#[test]
#[ignore = "requires packaged RefactorKit and a mixed Maven fixture with Kotlin hierarchy and Java helpers"]
fn reads_kotlin_hierarchies_against_captured_java_in_main_and_test() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let sdk = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap()).unwrap();
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let project = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_DRAFT_IMPORTS_PROJECT").unwrap()).unwrap();
    let repository = std::env::var("IDE_KOTLIN_MIXED_MAVEN_REPOSITORY").unwrap();
    for (source_set, suffix) in [("main", "Main"), ("test", "Test")] {
        let path = format!("app/src/{source_set}/kotlin/fixture/MyImports.kt");
        let java_path = format!("app/src/{source_set}/java/fixture/{suffix}OutlineHelper.java");
        let saved = read_saved_source(&project.join(&path)).unwrap();
        let saved_java = read_saved_source(&project.join(&java_path)).unwrap();
        let draft_java = saved_java.replace("int savedOnly() { return 42; }", "String savedOnly() { return \"draft\"; }");
        assert_ne!(saved_java, draft_java);
        let contract = format!("{suffix}Contract");
        let direct = format!("{suffix}Direct");
        let middle = format!("middle{suffix}");
        let leaf = format!("leaf{suffix}");
        let locate = |line_start: &str, name: &str| {
            let (line, row) = saved.lines().enumerate().find(|(_, line)| line.starts_with(line_start)).unwrap();
            let start = row[..row.find(name).unwrap()].encode_utf16().count();
            Position { line: line as u64, character: start as u64 }
        };
        let query = |session: &mut Session, label, name, kind, query, companion| {
            let request = Request {
                workspace_id: "mixed-kotlin-hierarchy".into(), workspace_generation: 1, project_path: ".".into(),
                sdk_home: sdk.to_string_lossy().into_owned(), path: path.clone(), text: saved.clone(),
                maven_repository: repository.clone(), active_maven_profiles: vec![], inactive_maven_profiles: vec![],
                gradle_context: None, request_id: format!("mixed-hierarchy-{source_set}-{label}"),
            };
            let position = locate(name, if label == "call" { &middle } else { &contract });
            if companion {
                read_draft(session, &request, &path, toolchain.clone(), Draft {
                    kind, text: saved.clone(), version: 3, position: Some(position), companions: vec![Document {
                        path: java_path.clone(), version: 4, text: draft_java.clone(),
                    }],
                })
            } else {
                read_saved_navigation(session, &request, &path, toolchain.clone(), position, query, None).map_err(Into::into)
            }
        };
        let mut session = spawn_session("mixed-kotlin-hierarchy", 1, &project).unwrap();
        let test = (|| -> Result<_, String> {
            for (draft, expected_leaf) in [(false, "(value: Int"), (true, "(value: String")] {
                let implementations = query(&mut session, "implementations", "interface ",
                    DraftKind::Implementations, KotlinNavigationQuery::Implementations, draft)?;
                assert_eq!(implementations["rootName"], contract);
                assert_eq!(implementations["implementations"][0]["name"], direct);
                let hierarchy = query(&mut session, "type", "interface ",
                    DraftKind::TypeHierarchy, KotlinNavigationQuery::TypeHierarchy, draft)?;
                assert_eq!(hierarchy["root"]["name"], contract);
                assert_eq!(hierarchy["subtypes"][0]["name"], direct);
                let calls = query(&mut session, "call", "fun /*",
                    DraftKind::CallHierarchy, KotlinNavigationQuery::CallHierarchy, draft)?;
                assert_eq!(calls["root"]["name"], middle);
                assert_eq!(calls["callees"][0]["name"], leaf);
                let destination = locate(&format!("fun {leaf}{expected_leaf}"), &leaf);
                assert_eq!(calls["callees"][0]["range"]["start"], json!({
                    "line":destination.line, "character":destination.character
                }));
                assert_eq!(calls["callees"][0]["callSites"].as_array().unwrap().len(), 1);
            }
            Ok(())
        })();
        terminate(&mut session.child);
        test.unwrap_or_else(|error| panic!("{source_set}: {error}"));
        assert_eq!(read_saved_source(&project.join(path)).unwrap(), saved);
        assert_eq!(read_saved_source(&project.join(java_path)).unwrap(), saved_java);
    }
}

#[cfg(target_os = "linux")]
#[test]
#[ignore = "requires packaged RefactorKit and the mixed Maven Kotlin hierarchy fixture"]
fn reads_kotlin_test_navigation_with_java_sources_and_drafts() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let project = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_DRAFT_IMPORTS_PROJECT").unwrap()).unwrap();
    let sdk = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap()).unwrap();
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let colliding_path = "app/src/test/kotlin/fixture/MyImports.kt";
    let collision = project.join(colliding_path).is_file();
    let path = if collision { colliding_path } else { "app/src/test/kotlin/fixture/MixedTests.kt" };
    let java_path = "app/src/test/java/fixture/TestOutlineHelper.java";
    let saved = read_saved_source(&project.join(path)).unwrap();
    let saved_java = read_saved_source(&project.join(java_path)).unwrap();
    let draft_java = saved_java.replace("int savedOnly() { return 42; }", "String savedOnly() { return \"draft\"; }");
    assert_ne!(saved_java, draft_java);
    let locate_token = |prefix: &str, name: &str| {
        let (line, row) = saved.lines().enumerate().find(|(_, row)| row.starts_with(prefix)).unwrap();
        let character = row[..row.find(name).unwrap()].encode_utf16().count();
        Position { line: line as u64, character: character as u64 }
    };
    let locate = |prefix: &str| locate_token(prefix, "leafTest");
    let location_start = |position: Position| json!({"line":position.line,"character":position.character});
    let anchor = locate("fun /*");
    let java_anchor = locate_token("fun /*", "savedOnly");
    let request = Request {
        workspace_id: "mixed-kotlin-test-navigation".into(), workspace_generation: 1, project_path: ".".into(),
        sdk_home: sdk.to_string_lossy().into_owned(), path: path.into(), text: saved.clone(),
        maven_repository: std::env::var("IDE_KOTLIN_MIXED_MAVEN_REPOSITORY").unwrap(),
        active_maven_profiles: vec![], inactive_maven_profiles: vec![], gradle_context: None,
        request_id: "mixed-kotlin-test-navigation".into(),
    };
    let mut session = spawn_session(&request.workspace_id, 1, &project).unwrap();
    let test = (|| -> Result<_, String> {
        let definition = read_definition(&mut session, &request, path, toolchain.clone(), anchor.clone(), None)?;
        let references = read_references(&mut session, &request, path, toolchain.clone(), anchor.clone(), None)?;
        assert_eq!(definition["location"]["range"]["start"], location_start(locate("fun leafTest(value: Int")));
        assert!(references["references"].as_array().unwrap().iter().any(|reference|
            reference["range"]["start"] == location_start(anchor.clone())
        ), "{references}");
        let ambiguity = "RefactorKit found competing definitions for a JVM class in the selected source set.";
        let java_definition = read_definition(&mut session, &request, path, toolchain.clone(), java_anchor.clone(), None);
        let java_references = read_references(&mut session, &request, path, toolchain.clone(), java_anchor.clone(), None);
        let check_java_navigation = |definition: Result<Value, String>, references: Result<Value, String>, java_source: &str| {
            if collision {
                assert_eq!(definition.unwrap_err(), ambiguity);
                assert_eq!(references.unwrap_err(), ambiguity);
                return Ok(());
            }
            let definition = definition?;
            let column = java_source[..java_source.find("savedOnly").unwrap()].encode_utf16().count();
            assert_eq!(definition["location"]["path"], java_path);
            assert_eq!(definition["location"]["range"]["start"], json!({"line":0,"character":column}));
            let references = references?;
            assert_eq!(references["references"].as_array().unwrap().len(), 1);
            assert_eq!(references["references"][0]["range"]["start"], location_start(java_anchor.clone()));
            Ok::<_, String>(())
        };
        check_java_navigation(java_definition.map_err(Into::into), java_references.map_err(Into::into), &saved_java)?;
        for (companions, overload) in [(vec![], "Int"), (vec![Document {
            path: java_path.into(), version: 4, text: draft_java,
        }], "String")] {
            let draft = |kind| Draft {
                kind, text: saved.clone(), version: 3, position: Some(anchor.clone()),
                companions: companions.iter().map(|doc| Document {
                    path: doc.path.clone(), version: doc.version, text: doc.text.clone(),
                }).collect(),
            };
            let definition = read_draft(&mut session, &request, path, toolchain.clone(), draft(DraftKind::Definition))?;
            assert_eq!(definition["location"]["range"]["start"],
                location_start(locate(&format!("fun leafTest(value: {overload}"))));
            let references = read_draft(&mut session, &request, path, toolchain.clone(), draft(DraftKind::References))?;
            assert_eq!(references["sourceSetKind"], "test");
            assert_eq!(references["references"].as_array().unwrap().len(), 1);
            assert_eq!(references["references"][0]["range"]["start"], location_start(anchor.clone()));
            if let Some(java) = companions.first() {
                let mut read_java = |kind| {
                    let mut selection = draft(kind);
                    selection.position = Some(java_anchor.clone());
                    read_draft(&mut session, &request, path, toolchain.clone(), selection)
                };
                check_java_navigation(read_java(DraftKind::Definition), read_java(DraftKind::References), &java.text)?;
            }
        }
        Ok(())
    })();
    terminate(&mut session.child);
    test.unwrap();
    assert_eq!(read_saved_source(&project.join(path)).unwrap(), saved);
    assert_eq!(read_saved_source(&project.join(java_path)).unwrap(), saved_java);
}

#[test]
#[ignore = "requires packaged RefactorKit and a pure Kotlin Maven fixture with escaped names and JVM accessors"]
fn reads_escaped_properties_from_the_saved_kotlin_document_outline() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let project = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_ESCAPED_OUTLINE_PURE_PROJECT").unwrap()).unwrap();
    let sdk = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap()).unwrap();
    let path = "app/src/main/kotlin/fixture/MyImports.kt";
    let saved = read_saved_source(&project.join(path)).unwrap();
    let request = Request {
        workspace_id: "kotlin-source-outline".into(), workspace_generation: 1, project_path: ".".into(),
        sdk_home: sdk.to_string_lossy().into_owned(), path: path.into(), text: saved.clone(),
        maven_repository: std::env::var("IDE_KOTLIN_MIXED_MAVEN_REPOSITORY").unwrap(),
        active_maven_profiles: vec![], inactive_maven_profiles: vec![],
        gradle_context: None, request_id: "escaped-property-outline".into(),
    };
    let mut session = spawn_session(&request.workspace_id, 1, &project).unwrap();
    let outline = read_symbols(&mut session, &request, path, configured_kotlin_toolchain(&sdk).unwrap().unwrap());
    terminate(&mut session.child);
    let outline = outline.unwrap();
    assert!(outline["symbols"].as_array().unwrap().iter().any(|symbol|
        symbol["name"] == "quoted amount" && symbol["kind"] == "property" &&
        symbol["range"] == json!({"start":{"line":2,"character":13},"end":{"line":2,"character":28}})
    ));
    for name in ["savedLazy", "savedComputed", "savedJvmName"] {
        assert!(outline["symbols"].as_array().unwrap().iter().any(|symbol|
            symbol["name"] == name && symbol["kind"] == "property"
        ));
    }
    assert_eq!(read_saved_source(&project.join(path)).unwrap(), saved);
    assert!(!project.join("app/target").exists());
}

#[test]
fn requires_operation_specific_discovery_to_apply_test_edits() {
    let mut catalog = json!({"methods": [
        {"name": "refactor.preview", "requiresProject": true, "writesWorkspace": false,
         "features": {"kotlinSavedPrivateCursorRename": true,
                      "kotlinSavedPrivateRenameLeaseRebind": true,
                      "kotlinSavedPrivateFunctionSafeDelete": true,
                      "kotlinSavedPrivateFunctionSafeDeleteLeaseRebind": true,
                      "kotlinSavedOrganizeImports": true,
                      "kotlinSavedOrganizeImportsLeaseRebind": true,
                      "kotlinSavedFormatDocument": true,
                      "kotlinSavedFormatDocumentLeaseRebind": true,
                      "kotlinSavedExtractVariableLocalInitializer": true,
                      "kotlinSavedExtractVariableLocalInitializerLeaseRebind": true,
                      "kotlinSavedInlineVariableLocalInitializer": true,
                      "kotlinSavedInlineVariableLocalInitializerLeaseRebind": true,
                      "kotlinSavedExtractMethodIntExpression": true,
                      "kotlinSavedExtractMethodIntExpressionLeaseRebind": true,
                      "kotlinSavedInlineMethodIntExpression": true,
                      "kotlinSavedInlineMethodIntExpressionLeaseRebind": true,
                      "kotlinSavedReorderIntParameters": true,
                      "kotlinSavedReorderIntParametersLeaseRebind": true,
                      "kotlinSavedAddIntParameter": true,
                      "kotlinSavedAddIntParameterLeaseRebind": true,
                      "kotlinSavedRemoveIntParameter": true,
                      "kotlinSavedRemoveIntParameterLeaseRebind": true,
                      "kotlinSavedChangeIntToLongParameterType": true,
                      "kotlinSavedChangeIntToLongParameterTypeLeaseRebind": true,
                      "kotlinSavedChangeIntToLongReturnType": true,
                      "kotlinSavedChangeIntToLongReturnTypeLeaseRebind": true}},
        {"name": "refactor.apply", "requiresProject": true, "writesWorkspace": true,
         "features": {"kotlinSavedPrivateRenameVerifiedApply": true,
                      "kotlinSavedPrivateFunctionSafeDeleteVerifiedApply": true,
                      "kotlinSavedOrganizeImportsVerifiedApply": true,
                      "kotlinSavedFormatDocumentVerifiedApply": true,
                      "kotlinSavedExtractVariableLocalInitializerVerifiedApply": true,
                      "kotlinSavedInlineVariableLocalInitializerVerifiedApply": true,
                      "kotlinSavedExtractMethodIntExpressionVerifiedApply": true,
                      "kotlinSavedInlineMethodIntExpressionVerifiedApply": true,
                      "kotlinSavedReorderIntParametersVerifiedApply": true,
                      "kotlinSavedAddIntParameterVerifiedApply": true,
                      "kotlinSavedRemoveIntParameterVerifiedApply": true,
                      "kotlinSavedChangeIntToLongParameterTypeVerifiedApply": true,
                      "kotlinSavedChangeIntToLongReturnTypeVerifiedApply": true}},
        {"name": "patch.rollback", "requiresProject": true, "writesWorkspace": true}
    ]});
    let test_preview = json!({"sourceSetKind": "test"});
    for edit in [
        SavedEdit::Rename,
        SavedEdit::OrganizeImports,
        SavedEdit::Format,
        SavedEdit::SafeDelete,
        SavedEdit::ExtractVariable,
        SavedEdit::InlineVariable,
        SavedEdit::ExtractMethod,
        SavedEdit::InlineMethod,
        SavedEdit::ReorderParameters,
        SavedEdit::AddParameter,
        SavedEdit::RemoveParameter,
        SavedEdit::ChangeParameterType,
        SavedEdit::ChangeReturnType,
    ] {
        assert!(edit.can_apply(&catalog, &json!({})));
        assert!(edit.can_apply(&catalog, &json!({"sourceSetKind": "main"})));
        assert!(!edit.can_apply(&catalog, &json!({"sourceSetKind": "custom"})));
        assert!(!edit.can_apply(&catalog, &json!({"sourceSetKind": ["test"]})));
        assert!(!edit.can_apply(&catalog, &test_preview));
        let (preview, apply) = edit.test_capabilities().unwrap();
        catalog["methods"][0]["features"][preview] = json!(true);
        assert!(!edit.can_apply(&catalog, &test_preview));
        catalog["methods"][1]["features"][apply] = json!(true);
        assert!(edit.can_apply(&catalog, &test_preview));
    }
    let mixed = json!({"affectedFiles": ["src/Counter.kt", "src/Caller.java"]});
    assert!(!SavedEdit::ChangeParameterType.can_apply(&catalog, &mixed));
    catalog["methods"][0]["features"][CHANGE_PARAMETER_TYPE_JAVA_CALLERS] = json!(true);
    assert!(SavedEdit::ChangeParameterType.can_apply(&catalog, &mixed));
}

#[test]
fn normalizes_only_supported_kotlin_edit_source_sets() {
    let mut mixed = mixed_context_for_source_tests();
    mixed.authority = json!({"expectedContextHash": "context"});
    mixed.test_features.push("kotlinSavedTestOrganizeImports");
    let file = "src/Probe.kt";
    let request: Request = serde_json::from_value(json!({
        "workspaceId": "workspace", "workspaceGeneration": 1, "requestId": "review",
        "projectPath": ".", "sdkHome": "/jdk", "mavenRepository": "",
        "activeMavenProfiles": [], "inactiveMavenProfiles": [], "path": file, "text": "val value = 42",
    })).unwrap();
    let started = json!({"snapshotHash": "snapshot", "toolchainProjectionHash": "toolchain"});
    let mut plan = json!({
        "operation": "organizeImports", "status": "PREVIEW", "managedWriteAuthority": "managed-stable",
        "snapshot": {"hash": "snapshot", "validatedOnApply": true}, "contextHash": "context",
        "diffTruncated": false, "diffTruncationReasons": [], "affectedFiles": [file],
        "structuredDiff": [{"type": "modifyFile", "path": file}], "warnings": [],
        "diagnosticsAfterPreview": [], "planId": "plan-imports", "renderedDiff": "diff",
    });
    let normalize = |plan: &Value| {
        normalize_edit_preview(SavedEdit::OrganizeImports, &request, file, &started, &mixed, plan)
    };
    assert!(normalize(&plan).is_ok());
    plan["sourceSetKind"] = json!("main");
    assert!(normalize(&plan).is_ok());
    plan["sourceSetKind"] = json!("test");
    assert!(normalize(&plan).is_err());
    plan["javaEvidence"] = json!("attested-main-output");
    assert_eq!(normalize(&plan).unwrap()["sourceSetKind"], "test");
    plan["sourceSetKind"] = json!("custom");
    assert!(normalize(&plan).is_err());
    plan["sourceSetKind"] = json!(false);
    assert!(normalize(&plan).is_err());
    plan["sourceSetKind"] = json!("main");
    assert!(normalize(&plan).is_err());
    plan.as_object_mut().unwrap().remove("sourceSetKind");
    assert!(normalize(&plan).is_err());
}

#[test]
fn private_extension_rename_requires_matching_jvm_bindings_and_apply_capability() {
    let mut catalog = json!({"methods":[
        {"name":"refactor.preview","requiresProject":true,"writesWorkspace":false,
         "features":{"kotlinSavedPrivateCursorRename":true,"kotlinSavedPrivateRenameLeaseRebind":true,
                     "kotlinSavedTestPrivateCursorRename":true}},
        {"name":"refactor.apply","requiresProject":true,"writesWorkspace":true,
         "features":{"kotlinSavedPrivateRenameVerifiedApply":true,"kotlinSavedTestPrivateRenameVerifiedApply":true}},
        {"name":"patch.rollback","requiresProject":true,"writesWorkspace":true},
    ]});
    let mut preview = json!({
        "renameTargetKind":"function","functionDeclarationKind":"top-level-extension",
        "newName":"renderStringScore","jvmCallableBindings":{
            "before":{"kind":"callable","ownerBinaryName":"pkg.ExtensionRenameKt",
                      "memberName":"renderScore","descriptor":"(Ljava/lang/String;I)I"},
            "after":{"kind":"callable","ownerBinaryName":"pkg.ExtensionRenameKt",
                     "memberName":"renderStringScore","descriptor":"(Ljava/lang/String;I)I"},
        },
    });
    let can_apply = |catalog: &Value, preview: &Value| SavedEdit::Rename.can_apply(catalog, preview);
    assert!(!can_apply(&catalog, &preview));
    catalog["methods"][0]["features"][PRIVATE_EXTENSION_FUNCTION_RENAME_PREVIEW] = json!(true);
    assert!(!can_apply(&catalog, &preview));
    catalog["methods"][1]["features"][PRIVATE_EXTENSION_FUNCTION_RENAME_APPLY] = json!(true);
    assert!(can_apply(&catalog, &preview));

    preview["jvmCallableBindings"]["after"]["descriptor"] = json!("(II)I");
    assert!(!can_apply(&catalog, &preview));
    preview["jvmCallableBindings"]["after"]["descriptor"] = json!("(Ljava/lang/String;I)I");
    preview["jvmCallableBindings"]["after"]["ownerBinaryName"] = json!("peer.ExtensionRenameKt");
    assert!(!can_apply(&catalog, &preview));
    preview["jvmCallableBindings"]["after"]["ownerBinaryName"] = json!("pkg.ExtensionRenameKt");
    preview["newName"] = json!("unreviewedName");
    assert!(!can_apply(&catalog, &preview));
    preview["newName"] = json!("renderStringScore");
    preview["sourceSetKind"] = json!("test");
    assert!(!can_apply(&catalog, &preview));
    preview["javaEvidence"] = json!("saved-main-source-classes");
    assert!(!can_apply(&catalog, &preview));
    let (test_read, test_write) = private_extension_function_rename_features(true);
    catalog["methods"][0]["features"][test_read] = json!(true);
    assert!(!can_apply(&catalog, &preview));
    catalog["methods"][1]["features"][test_write] = json!(true);
    assert!(can_apply(&catalog, &preview));
    preview["javaEvidence"] = json!("attested-main-output");
    assert!(can_apply(&catalog, &preview));
    preview["javaEvidence"] = json!("unqualified");
    assert!(!can_apply(&catalog, &preview));
    preview.as_object_mut().unwrap().remove("sourceSetKind");
    preview.as_object_mut().unwrap().remove("functionDeclarationKind");
    assert!(!can_apply(&catalog, &preview));
}

#[test]
fn private_type_alias_rename_requires_the_owning_source_set_capabilities() {
    let mut catalog = json!({"methods": [
        {"name": "refactor.preview", "requiresProject": true, "writesWorkspace": false,
         "features": {"kotlinSavedPrivateCursorRename": true, "kotlinSavedPrivateRenameLeaseRebind": true,
                      "kotlinSavedTestPrivateCursorRename": true}},
        {"name": "refactor.apply", "requiresProject": true, "writesWorkspace": true,
         "features": {"kotlinSavedPrivateRenameVerifiedApply": true,
                      "kotlinSavedTestPrivateRenameVerifiedApply": true}},
        {"name": "patch.rollback", "requiresProject": true, "writesWorkspace": true}
    ]});
    for (test_scope, source_set) in [(false, "main"), (true, "test")] {
        let preview = json!({"renameTargetKind": "typeAlias", "sourceSetKind": source_set});
        let (read, write) = private_type_alias_rename_features(test_scope);
        assert!(!SavedEdit::Rename.can_apply(&catalog, &preview));
        catalog["methods"][0]["features"][read] = json!(true);
        assert!(!SavedEdit::Rename.can_apply(&catalog, &preview));
        catalog["methods"][1]["features"][write] = json!(true);
        assert!(SavedEdit::Rename.can_apply(&catalog, &preview));
    }
}

#[test]
fn private_member_function_rename_requires_the_specific_preview_and_apply_capabilities() {
    let mut catalog = json!({"methods": [
        {"name": "refactor.preview", "requiresProject": true, "writesWorkspace": false,
         "features": {"kotlinSavedPrivateCursorRename": true, "kotlinSavedPrivateRenameLeaseRebind": true,
                      "kotlinSavedTestPrivateCursorRename": true}},
        {"name": "refactor.apply", "requiresProject": true, "writesWorkspace": true,
         "features": {"kotlinSavedPrivateRenameVerifiedApply": true,
                      "kotlinSavedTestPrivateRenameVerifiedApply": true}},
        {"name": "patch.rollback", "requiresProject": true, "writesWorkspace": true}
    ]});
    let mut preview = json!({"renameTargetKind": "function", "functionDeclarationKind": "member"});
    for source_set in ["main", "test"] {
        preview["sourceSetKind"] = json!(source_set);
        let (read, write) = private_member_function_rename_features(source_set == "test");
        assert!(!SavedEdit::Rename.can_apply(&catalog, &preview));
        catalog["methods"][0]["features"][read] = json!(true);
        assert!(!SavedEdit::Rename.can_apply(&catalog, &preview));
        catalog["methods"][1]["features"][write] = json!(true);
        assert!(SavedEdit::Rename.can_apply(&catalog, &preview));
    }
}

#[test]
fn private_property_rename_requires_discovery_in_the_owning_source_set() {
    let mut capabilities = json!({"methods": [
        {"name": "refactor.preview", "requiresProject": true, "writesWorkspace": false,
         "features": {"kotlinSavedPrivateCursorRename": true, "kotlinSavedPrivateRenameLeaseRebind": true,
                      "kotlinSavedTestPrivateCursorRename": true}},
        {"name": "refactor.apply", "requiresProject": true, "writesWorkspace": true,
         "features": {"kotlinSavedPrivateRenameVerifiedApply": true,
                      "kotlinSavedTestPrivateRenameVerifiedApply": true}},
        {"name": "patch.rollback", "requiresProject": true, "writesWorkspace": true}
    ]});
    let main = json!({"renameTargetKind": "property", "propertyDeclarationKind": "top-level", "propertyMutability": "var"});
    let mut test = main.clone();
    test["sourceSetKind"] = json!("test");
    assert!(!SavedEdit::Rename.can_apply(&capabilities, &main));
    assert!(!SavedEdit::Rename.can_apply(&capabilities, &test));

    capabilities["methods"][0]["features"][PRIVATE_PROPERTY_RENAME_PREVIEW] = json!(true);
    assert!(SavedEdit::Rename.can_apply(&capabilities, &main));
    assert!(!SavedEdit::Rename.can_apply(&capabilities, &test));

    capabilities["methods"][0]["features"][TEST_PRIVATE_PROPERTY_RENAME_PREVIEW] = json!(true);
    assert!(SavedEdit::Rename.can_apply(&capabilities, &test));
    capabilities["methods"][1]["features"]["kotlinSavedTestPrivateRenameVerifiedApply"] = json!(false);
    assert!(!SavedEdit::Rename.can_apply(&capabilities, &test));
    assert!(SavedEdit::Rename.can_apply(&capabilities, &main));

    capabilities["methods"][1]["features"]["kotlinSavedTestPrivateRenameVerifiedApply"] = json!(true);
    for (test_scope, mut callable) in [(false, main), (true, test)] {
        callable["provenCallableReferenceTokenCount"] = json!(1);
        let (read, write) = private_property_callable_rename_features(test_scope);
        assert!(!SavedEdit::Rename.can_apply(&capabilities, &callable));
        capabilities["methods"][0]["features"][read] = json!(true);
        assert!(!SavedEdit::Rename.can_apply(&capabilities, &callable));
        capabilities["methods"][1]["features"][write] = json!(true);
        assert!(SavedEdit::Rename.can_apply(&capabilities, &callable));
        callable["provenCallableReferenceTokenCount"] = json!(0);
        assert!(!SavedEdit::Rename.can_apply(&capabilities, &callable));

        callable["provenCallableReferenceTokenCount"] = json!(1);
        callable["propertyDelegateKind"] = json!("standard-lazy");
        callable["propertyMutability"] = json!("val");
        let (read, write) = private_standard_lazy_rename_features(test_scope);
        assert!(!SavedEdit::Rename.can_apply(&capabilities, &callable));
        capabilities["methods"][0]["features"][read] = json!(true);
        assert!(!SavedEdit::Rename.can_apply(&capabilities, &callable));
        capabilities["methods"][1]["features"][write] = json!(true);
        assert!(SavedEdit::Rename.can_apply(&capabilities, &callable));
        callable["propertyMutability"] = json!("var");
        assert!(!SavedEdit::Rename.can_apply(&capabilities, &callable));
    }

    for (kind, declaration, mutability, read_write, named) in [
        (PrivatePropertyRename::TopLevelReadWrite, "top-level", "var", Some(3), None),
        (PrivatePropertyRename::Member, "member", "val", None, None),
        (PrivatePropertyRename::MemberReadWrite, "member", "var", Some(3), None),
        (PrivatePropertyRename::Constructor, "constructor", "var", None, Some(1)),
        (PrivatePropertyRename::ConstructorReadWrite, "constructor", "var", Some(3), Some(1)),
    ] {
        for source_set in ["main", "test"] {
            let test_scope = source_set == "test";
            capabilities["methods"][1]["features"]["kotlinSavedTestPrivateRenameVerifiedApply"] = json!(true);
            let mut preview = json!({"renameTargetKind": "property", "sourceSetKind": source_set,
                "propertyDeclarationKind": declaration, "propertyMutability": mutability});
            if let Some(count) = read_write {
                preview["provenReadWriteTokenCount"] = json!(count);
            }
            if let Some(count) = named {
                preview["provenNamedArgumentTokenCount"] = json!(count);
            }
            let (read, write) = kind.capabilities(test_scope);
            assert!(!SavedEdit::Rename.can_apply(&capabilities, &preview));
            capabilities["methods"][0]["features"][read] = json!(true);
            assert!(!SavedEdit::Rename.can_apply(&capabilities, &preview));
            capabilities["methods"][1]["features"][write.unwrap()] = json!(true);
            assert!(SavedEdit::Rename.can_apply(&capabilities, &preview));
            let mut unsupported = preview.clone();
            unsupported["propertyDeclarationKind"] = json!("delegate");
            assert!(!SavedEdit::Rename.can_apply(&capabilities, &unsupported));
            if named.is_some() {
                let mut positional_only = preview.clone();
                positional_only["provenNamedArgumentTokenCount"] = json!(0);
                assert!(SavedEdit::Rename.can_apply(&capabilities, &positional_only));
                positional_only["provenNamedArgumentTokenCount"] = json!(-1);
                assert!(!SavedEdit::Rename.can_apply(&capabilities, &positional_only));
                let mut no_named_proof = preview.clone();
                no_named_proof.as_object_mut().unwrap().remove("provenNamedArgumentTokenCount");
                assert!(!SavedEdit::Rename.can_apply(&capabilities, &no_named_proof));
                if read_write.is_none() {
                    let mut compound_constructor = preview.clone();
                    compound_constructor["provenReadWriteTokenCount"] = json!(1);
                    assert!(!SavedEdit::Rename.can_apply(&capabilities, &compound_constructor));
                }
            }
            preview["propertyMutability"] = json!("invalid");
            assert!(!SavedEdit::Rename.can_apply(&capabilities, &preview));
        }
    }
}

#[test]
fn rejects_unreviewed_paths_in_a_public_jvm_rename() {
    let mut capabilities = json!({"methods": [
        {"name": "refactor.preview", "requiresProject": true, "writesWorkspace": false,
         "features": {"kotlinSavedPrivateCursorRename": true, "kotlinSavedPrivateRenameLeaseRebind": true}},
        {"name": "refactor.apply", "requiresProject": true, "writesWorkspace": true,
         "features": {"kotlinSavedPrivateRenameVerifiedApply": true}},
        {"name": "patch.rollback", "requiresProject": true, "writesWorkspace": true}
    ]});
    let scope = json!({"renameScope": "public-jvm"});
    assert!(!SavedEdit::Rename.can_apply(&capabilities, &scope));
    capabilities["methods"][0]["features"][PUBLIC_JVM_RENAME_PREVIEW] = json!(true);
    assert!(!SavedEdit::Rename.can_apply(&capabilities, &scope));
    capabilities["methods"][1]["features"][PUBLIC_JVM_RENAME_APPLY] = json!(true);
    assert!(SavedEdit::Rename.can_apply(&capabilities, &scope));
    let mut member = json!({
        "renameScope": "public-jvm", "renameTargetKind": "function",
        "functionDeclarationKind": "member",
    });
    assert!(!SavedEdit::Rename.can_apply(&capabilities, &member));
    capabilities["methods"][0]["features"][PUBLIC_JVM_MEMBER_RENAME_PREVIEW] = json!(true);
    assert!(!SavedEdit::Rename.can_apply(&capabilities, &member));
    capabilities["methods"][1]["features"][PUBLIC_JVM_MEMBER_RENAME_APPLY] = json!(true);
    assert!(SavedEdit::Rename.can_apply(&capabilities, &member));
    member["sourceSetKind"] = json!("test");
    assert!(!SavedEdit::Rename.can_apply(&capabilities, &member));
    let mut extension = json!({
        "renameScope":"public-jvm","renameTargetKind":"function",
        "functionDeclarationKind":"top-level-extension","newName":"renderRenamed",
        "jvmCallableBindings":{
            "before":{"kind":"callable","ownerBinaryName":"pkg.PublicAnswersKt",
                      "memberName":"renderScore","descriptor":"(Ljava/lang/String;I)I"},
            "after":{"kind":"callable","ownerBinaryName":"pkg.PublicAnswersKt",
                     "memberName":"renderRenamed","descriptor":"(Ljava/lang/String;I)I"},
        },
    });
    assert!(!SavedEdit::Rename.can_apply(&capabilities, &extension));
    capabilities["methods"][0]["features"][PUBLIC_JVM_EXTENSION_RENAME_PREVIEW] = json!(true);
    assert!(!SavedEdit::Rename.can_apply(&capabilities, &extension));
    capabilities["methods"][1]["features"][PUBLIC_JVM_EXTENSION_RENAME_APPLY] = json!(true);
    assert!(SavedEdit::Rename.can_apply(&capabilities, &extension));
    for (field, value) in [
        ("sourceSetKind", json!("test")),
        ("newName", json!("different")),
        ("downstreamMainScope", json!({})),
        ("jvmCallableBindings", json!({})),
    ] {
        let mut invalid = extension.clone();
        invalid[field] = value;
        assert!(!SavedEdit::Rename.can_apply(&capabilities, &invalid));
    }
    extension["jvmCallableBindings"]["before"]["descriptor"] = json!("(II)I");
    extension["jvmCallableBindings"]["after"]["descriptor"] = json!("(II)I");
    assert!(!SavedEdit::Rename.can_apply(&capabilities, &extension));
    for descriptor in [
        "(Ljava/lang/String;ILkotlin/coroutines/Continuation;)Ljava/lang/Object;",
        "(IILkotlin/coroutines/Continuation;)Ljava/lang/Object;",
    ] {
        extension["jvmCallableBindings"]["before"]["descriptor"] = json!(descriptor);
        extension["jvmCallableBindings"]["after"]["descriptor"] = json!(descriptor);
        assert!(SavedEdit::Rename.can_apply(&capabilities, &extension));
        extension["jvmCallableBindings"]["after"]["descriptor"] = json!("(Ljava/lang/String;I)I");
        assert!(!SavedEdit::Rename.can_apply(&capabilities, &extension));
    }
    let type_scope = json!({"renameScope": "public-jvm", "renameTargetKind": "type"});
    assert!(!SavedEdit::Rename.can_apply(&capabilities, &type_scope));
    capabilities["methods"][0]["features"][PUBLIC_JVM_TYPE_RENAME_PREVIEW] = json!(true);
    assert!(!SavedEdit::Rename.can_apply(&capabilities, &type_scope));
    capabilities["methods"][1]["features"][PUBLIC_JVM_TYPE_RENAME_APPLY] = json!(true);
    assert!(SavedEdit::Rename.can_apply(&capabilities, &type_scope));
    let mut property_scope = json!({
        "renameScope": "public-jvm", "renameTargetKind": "property",
        "propertyDeclarationKind": "top-level", "propertyMutability": "var",
        "jvmAccessorBindings": [
            {"role": "getter", "ownerBinaryName": "pkg.AnswersKt", "memberName": "getValue",
             "descriptor": "()I", "newMemberName": "getScore"},
            {"role": "setter", "ownerBinaryName": "pkg.AnswersKt", "memberName": "setValue",
             "descriptor": "(I)V", "newMemberName": "setScore"},
        ],
    });
    assert!(!SavedEdit::Rename.can_apply(&capabilities, &property_scope));
    capabilities["methods"][0]["features"][PUBLIC_JVM_PROPERTY_RENAME_PREVIEW] = json!(true);
    assert!(!SavedEdit::Rename.can_apply(&capabilities, &property_scope));
    capabilities["methods"][1]["features"][PUBLIC_JVM_PROPERTY_RENAME_APPLY] = json!(true);
    assert!(SavedEdit::Rename.can_apply(&capabilities, &property_scope));
    let mut wrong_owner = property_scope.clone();
    wrong_owner["jvmAccessorBindings"][1]["ownerBinaryName"] = json!("pkg.PeerKt");
    assert!(!SavedEdit::Rename.can_apply(&capabilities, &wrong_owner));
    let mut getter_only = property_scope.clone();
    getter_only["jvmAccessorBindings"].as_array_mut().unwrap().pop();
    assert!(!SavedEdit::Rename.can_apply(&capabilities, &getter_only));
    getter_only["propertyMutability"] = json!("val");
    assert!(SavedEdit::Rename.can_apply(&capabilities, &getter_only));
    let mut downstream = property_scope.clone();
    downstream["downstreamMainScope"] = json!({
        "buildModelProviderId": "gradle", "ownerModuleId": ":lib", "ownerSourceSetId": "lib-main",
        "consumerModuleId": ":app", "javaSourceSetId": "app-java-main", "kotlinSourceSetId": "app-kotlin-main",
    });
    assert!(!SavedEdit::Rename.can_apply(&capabilities, &downstream));
    capabilities["methods"][0]["features"][DOWNSTREAM_PUBLIC_JVM_PROPERTY_RENAME_PREVIEW] = json!(true);
    assert!(!SavedEdit::Rename.can_apply(&capabilities, &downstream));
    capabilities["methods"][1]["features"][DOWNSTREAM_PUBLIC_JVM_PROPERTY_RENAME_APPLY] = json!(true);
    assert!(SavedEdit::Rename.can_apply(&capabilities, &downstream));
    downstream["downstreamMainScope"]["consumerModuleId"] = json!(":lib");
    assert!(!SavedEdit::Rename.can_apply(&capabilities, &downstream));
    property_scope["sourceSetKind"] = json!("test");
    assert!(!SavedEdit::Rename.can_apply(&capabilities, &property_scope));
    property_scope["sourceSetKind"] = json!("main");
    property_scope["propertyDeclarationKind"] = json!("member");
    assert!(!SavedEdit::Rename.can_apply(&capabilities, &property_scope));
    assert!(!SavedEdit::Rename.can_apply(&capabilities, &json!({
        "renameScope": "public-jvm", "renameTargetKind": "unknown",
    })));

    let source = "src/main/kotlin/Answers.kt";
    let caller = "src/main/java/Caller.java";
    let mut preview = json!({
        "affectedFiles": [caller, source],
        "structuredDiff": [
            {"type": "modifyFile", "path": source},
            {"type": "modifyFile", "path": caller},
        ],
    });
    assert!(managed_modified_paths(&preview, source));
    preview["structuredDiff"][1]["path"] = json!(source);
    assert!(!managed_modified_paths(&preview, source));
    preview["structuredDiff"][1] = json!({"type": "renameFile", "path": caller, "newPath": "Other.java"});
    assert!(!managed_modified_paths(&preview, source));

    let expected = BTreeSet::from([source, caller]);
    let mut applied = json!({
        "snapshotHash": "a".repeat(64),
        "diagnosticsTruncated": false,
        "changedFilePaths": [caller, source],
        "changedFiles": [
            {"change": "modify", "path": source},
            {"change": "modify", "path": caller},
        ],
    });
    assert!(modified_files(&applied, &expected));
    applied["changedFiles"][1]["path"] = json!("src/main/java/Other.java");
    assert!(!modified_files(&applied, &expected));
}

#[test]
fn preserves_diagnostics_from_a_verified_rename_rollback() {
    let diagnostics = json!([{"severity": "error", "message": "An unresolved type remains."}]);
    assert_eq!(
        edit_diagnostics(
            SavedEdit::Rename,
            &diagnostics,
            EditDiagnosticPhase::Rollback
        ),
        Some(vec!["An unresolved type remains."])
    );
    assert!(
        edit_diagnostics(SavedEdit::Rename, &diagnostics, EditDiagnosticPhase::Apply).is_none()
    );
}

fn mixed_context_for_source_tests() -> MixedContext {
    MixedContext {
        dependency_source_modules: None,
        upstream_expression_type_definition: false,
        upstream_draft_expression_type_definition: false,
        local_java_expression_type_definition: false,
        test_main_java_expression_type_definition: false,
        upstream_java_expression_type_definition: false,
        test_upstream_java_expression_type_definition: false,
        test_java_overlay_expression_type_definition: false,
        expression_type_dependency_sources: false,
        expression_type_platform_context: None,
        dependency_source_cancellation: false,
        java_dependency_sources: false,
        kotlin_dependency_properties: false,
        authority: json!({}),
        platform_identities: json!([]),
        draft_cancellation: false,
        test_source_sets: true,
        test_source_bootstrap: false,
        main_to_test_references: false,
        downstream_main_type_references: false,
        downstream_main_type_reference_graph: false,
        downstream_main_function_reference_graph: false,
        downstream_function_import_aliases: false,
        downstream_function_callable_references: false,
        downstream_function_java_method_references: false,
        downstream_main_property_references: false,
        saved_jvm_static_companion_references: false,
        saved_named_function_references: false,
        saved_type_alias_definition: false,
        draft_type_alias_definition: false,
        saved_data_class_member_definition: false,
        draft_data_class_member_definition: false,
        saved_data_class_copy_argument_definition: false,
        draft_data_class_copy_argument_definition: false,
        saved_test_local_java_method_definition: false,
        saved_test_local_java_method_references: false,
        draft_test_local_java_method_definition: false,
        draft_test_local_java_method_references: false,
        saved_local_java_method_definition: false,
        saved_local_java_method_references: false,
        saved_java_method_downstream_references: false,
        draft_java_method_downstream_references: false,
        saved_object_alias_property_references: false,
        draft_named_function_references: false,
        draft_property_callable_references: false,
        data_class_copy_argument_references: false,
        draft_jvm_static_companion_java_references: false,
        saved_kotlin_java_draft_references: false,
        mixed_kotlin_java_draft_references: false,
        local_java_draft_references: false,
        kotlin_only_draft_java_method_references: false,
        downstream_main_draft_type_references: false,
        downstream_main_draft_type_reference_graph: false,
        downstream_main_draft_function_reference_graph: false,
        mixed_downstream_main_draft_function_reference_graph: false,
        single_document_downstream_main_draft_function_reference_graph: false,
        main_dependency_draft_diagnostics: false,
        main_dependency_draft_completion: false,
        main_dependency_draft_hover: false,
        main_dependency_draft_signature_help: false,
        main_dependency_draft_add_missing_import: false,
        main_dependency_draft_definition: false,
        main_dependency_saved_definition: false,
        main_dependency_type_definition: false,
        upstream_constructor_definition: false,
        main_dependency_saved_java_definition: false,
        source_set_draft_definition: false,
        source_set_saved_definition: false,
        source_set_companion_function_definition: false,
        source_set_companion_function_references: false,
        source_set_jvm_static_companion_definition: false,
        source_set_jvm_static_companion_references: false,
        test_draft_companion_function_definition: false,
        test_draft_companion_function_references: false,
        test_draft_saved_definition: false,
        source_set_type_definition: false,
        test_draft_type_definition: false,
        source_set_property_definition: false,
        test_draft_property_definition: false,
        source_set_member_property_definition: false,
        test_draft_member_property_definition: false,
        source_set_constructor_property_definition: false,
        test_draft_constructor_property_definition: false,
        source_set_mutable_property_definition: false,
        test_draft_mutable_property_definition: false,
        source_set_mutable_property_references: false,
        test_draft_mutable_property_references: false,
        source_set_mutable_constructor_property_definition: false,
        source_set_mutable_top_level_property_definition: false,
        test_draft_mutable_constructor_property_definition: false,
        test_draft_mutable_top_level_property_definition: false,
        source_set_mutable_constructor_property_references: false,
        source_set_mutable_top_level_property_references: false,
        test_draft_mutable_constructor_property_references: false,
        test_draft_mutable_top_level_property_references: false,
        source_set_read_write_property_definition: false,
        test_draft_read_write_property_definition: false,
        source_set_read_write_property_references: false,
        test_draft_read_write_property_references: false,
        source_set_read_write_constructor_property_definition: false,
        source_set_read_write_top_level_property_definition: false,
        test_draft_read_write_constructor_property_definition: false,
        test_draft_read_write_top_level_property_definition: false,
        source_set_read_write_constructor_property_references: false,
        source_set_read_write_top_level_property_references: false,
        test_draft_read_write_constructor_property_references: false,
        test_draft_read_write_top_level_property_references: false,
        draft_local_java_definition: false,
        test_draft_main_java_definition: false,
        test_main_kotlin_definition: false,
        test_main_generated_data_class_definition: false,
        test_main_draft_generated_data_class_definition: false,
        test_main_kotlin_references: false,
        test_source_references: false,
        private_property_renames: Vec::new(),
        private_property_callable_rename: [false; 2],
        private_standard_lazy_rename: [false; 2],
        private_extension_function_rename: false,
        test_private_extension_function_rename: false,
        private_member_function_rename: false,
        test_private_member_function_rename: false,
        private_type_alias_rename: [false; 2],
        change_parameter_type_java_callers: false,
        public_return_type_java_callers: false,
        public_return_type_local_kotlin_callers: false,
        reorder_constructor_targets: false,
        edit_constructor_parameters: false,
        test_features: Vec::new(),
    }
}

#[test]
fn validates_kotlin_dependency_source_scope_overlay_and_utf16_range() {
    let mut mixed = mixed_context_for_source_tests();
    let project = std::env::current_dir().unwrap();
    let binary = project.join("dependency.jar");
    let archive = project.join("dependency-sources.jar");
    mixed.authority = json!({"expectedContextHash": "b".repeat(64), "contextSchemaVersion": "java-project-context-v3"});
    mixed.dependency_source_modules = Some(json!([{
        "id": "app",
        "sourceSets": [{"id":"main","compileClasspath":[{"providerId":"maven-effective-v1","path":binary}]}],
    }]));
    let saved = "fun preview() = dependency()";
    let doc = Document { path: "Caller.kt".into(), version: 2, text: saved.into() };
    let content = "package example\n/* 😀 */ fun dependency(): Int = 42\n";
    let start = content.lines().nth(1).unwrap().split("dependency").next().unwrap().encode_utf16().count();
    let association = "a".repeat(64);
    let overlay = draft_outline_overlay_hash(std::slice::from_ref(&doc));
    let request = json!({"requestId":"source","expectedSnapshotHash":"c".repeat(64),
        "expectedIndexGeneration":11,"expectedOverlayHash":overlay,"path":doc.path});
    let reply = json!({
        "schemaVersion":1,"requestId":"source","status":"ready","readOnly":true,
        "snapshotHash":request["expectedSnapshotHash"],"indexGeneration":11,
        "contextHash":mixed.authority["expectedContextHash"],"contextSchemaVersion":"java-project-context-v3",
        "sourceAuthority":{"kind":"immutable-editor-overlay","baseSnapshotHash":request["expectedSnapshotHash"],
            "overlayHash":overlay,"documents":[{"path":doc.path,"version":2,"contentSha256":digest(saved.as_bytes())}]},
        "resourceUri":format!("refactorkit-kotlin-source://{association}/example%2FLibrary.kt"),
        "associationHash":association,"sourceEntry":"example/Library.kt","componentId":"example:library:1",
        "buildModelProviderId":"maven-effective-v1","moduleId":"app","sourceSetId":"main",
        "binaryPath":binary,"binarySha256":"d".repeat(64),"sourceArchivePath":archive,"sourceArchiveSha256":"e".repeat(64),
        "content":content,"contentSha256":digest(content.as_bytes()),
        "range":{"start":{"line":1,"character":start},"end":{"line":1,"character":start+10}},
        "jvmIdentity":{"kind":"callable","ownerBinaryName":"example.LibraryKt","memberName":"dependency","descriptor":"()I"},
    });
    let check = |answer: &Value| checked_dependency_source(&mixed, &project, &request, saved,
        Some(std::slice::from_ref(&doc)), answer);
    assert_eq!(check(&reply).unwrap()["content"], content);
    for (field, value) in [("moduleId", json!("other")), ("content", json!("edited")), ("readOnly", json!(false)),
        ("range", json!({"start":{"line":1,"character":start-1},"end":{"line":1,"character":start+10}}))] {
        let mut bad = reply.clone();
        bad[field] = value;
        assert!(check(&bad).is_err(), "{field}");
    }
    let mut stale = reply.clone();
    stale["sourceAuthority"]["documents"][0]["version"] = json!(3);
    assert!(check(&stale).is_err());

    let mut property = reply.clone();
    let property_text = "package example\n/* 😀 */ var dependency: Int = 42\n";
    property["content"] = json!(property_text);
    property["contentSha256"] = json!(digest(property_text.as_bytes()));
    property["jvmIdentity"]["memberName"] = json!("getDependency");
    property["declarationName"] = json!("dependency");
    assert!(check(&property).is_err());
    mixed.kotlin_dependency_properties = true;
    let check_property = |request: &Value, reply: &Value| checked_dependency_source(&mixed, &project, request, saved,
        Some(std::slice::from_ref(&doc)), reply);
    assert!(check_property(&request, &property).is_err());
    let mut property_opt_in = request.clone();
    property_opt_in["includeKotlinProperties"] = json!(true);
    assert_eq!(check_property(&property_opt_in, &property).unwrap()["content"], property_text);
    property["jvmIdentity"]["memberName"] = json!("setDependency");
    assert!(check_property(&property_opt_in, &property).is_err());

    let mut java = reply;
    let java_text = "package example;\n/* 😀 */ class Library { int dependency() { return 42; } }\n";
    let java_start = java_text.lines().nth(1).unwrap().split("dependency").next().unwrap().encode_utf16().count();
    java["resourceUri"] = json!(format!("refactorkit-java-source://{association}/example%2FLibrary.java"));
    java["sourceEntry"] = json!("example/Library.java");
    java["content"] = json!(java_text);
    java["contentSha256"] = json!(digest(java_text.as_bytes()));
    java["jvmIdentity"]["ownerBinaryName"] = json!("example.Library");
    java["range"] = json!({"start":{"line":1,"character":java_start},"end":{"line":1,"character":java_start+10}});
    assert!(checked_dependency_source(&mixed, &project, &request, saved,
        Some(std::slice::from_ref(&doc)), &java).is_err());
    mixed.java_dependency_sources = true;
    let check_java = |request: &Value, reply: &Value| checked_dependency_source(&mixed, &project, request, saved,
        Some(std::slice::from_ref(&doc)), reply);
    assert!(check_java(&request, &java).is_err());
    let mut opt_in = request.clone();
    opt_in["includeJavaAttachments"] = json!(true);
    assert_eq!(check_java(&opt_in, &java).unwrap()["content"], java_text);
    let mut field = java.clone();
    field["jvmIdentity"]["kind"] = json!("field");
    field["jvmIdentity"]["descriptor"] = json!("I");
    let field_text = "package example;\n/* 😀 */ class Library { int dependency = 42; }\n";
    field["content"] = json!(field_text);
    field["contentSha256"] = json!(digest(field_text.as_bytes()));
    assert_eq!(check_java(&opt_in, &field).unwrap()["content"], field_text);
    for descriptor in ["V", "()I", "L;", "Ljava//lang/String;", "Ljava.lang.String;"] {
        field["jvmIdentity"]["descriptor"] = json!(descriptor);
        assert!(check_java(&opt_in, &field).is_err(), "{descriptor}");
    }
    java["resourceUri"] = json!(format!("refactorkit-kotlin-source://{association}/example%2FLibrary.java"));
    assert!(check_java(&opt_in, &java).is_err());
}

#[test]
fn admits_kotlin_test_source_evidence_only_when_advertised() {
    let mut context = mixed_context_for_source_tests();
    let compiled = json!("attested-main-output");
    let saved = json!("saved-main-source-classes");
    assert!(context.accepts_test_java_evidence(&compiled));
    assert!(!context.accepts_test_java_evidence(&saved));
    context.test_source_bootstrap = true;
    assert!(context.accepts_test_java_evidence(&compiled));
    assert!(context.accepts_test_java_evidence(&saved));
    assert!(!context.accepts_test_java_evidence(&Value::Null));
    context.test_source_sets = false;
    assert!(!context.accepts_test_java_evidence(&compiled));
    assert!(!context.accepts_test_java_evidence(&saved));
}

#[test]
fn validates_saved_upstream_java_method_bytes_and_utf16_range() {
    let path = "upstream/src/main/java/example/JavaOrigin.java";
    let saved = "class JavaOrigin { static String /* 😀 */ label(int n) { return \"\"; } }";
    let start_character = saved.split("label").next().unwrap().encode_utf16().count() as u64;
    let start = Position {
        line: 0,
        character: start_character,
    };
    let end = Position {
        line: 0,
        character: start_character + 5,
    };
    let result = json!({
        "definitionContentSha256": { (path): digest(saved.as_bytes()) },
        "jvmIdentity": {
            "kind": "callable", "ownerBinaryName": "example.JavaOrigin",
            "memberName": "label", "descriptor": "(I)Ljava/lang/String;"
        }
    });
    assert!(verify_saved_java_destination(&result, path, saved, &start, &end).is_ok());
    let changed = saved.replace("return", "/* changed */ return");
    assert!(
        verify_saved_java_destination(&result, path, &changed, &start, &end)
            .unwrap_err()
            .contains("destination changed")
    );
    let wrong_start = Position {
        line: 0,
        character: start_character - 1,
    };
    assert!(
        verify_saved_java_destination(&result, path, saved, &wrong_start, &end).is_err()
    );
    assert!(verify_saved_java_destination(
        &result,
        "other/JavaOrigin.java",
        saved,
        &start,
        &end
    )
    .is_err());
}

#[test]
fn validates_upstream_kotlin_jvm_identity_at_the_class_name() {
    let path = "lib/src/main/kotlin/pkg/Models.kt";
    let saved = "package pkg\n/* 😀 */ class PublicAnswer(private val number: Int)";
    let start = Position {
        line: 1,
        character: 15,
    };
    let end = Position {
        line: 1,
        character: 27,
    };
    let mut result = json!({
        "definitionContentSha256": { (path): digest(saved.as_bytes()) },
        "jvmIdentity": {
            "kind": "callable", "ownerBinaryName": "pkg.PublicAnswer",
            "memberName": "<init>", "descriptor": "(I)V"
        }
    });
    assert!(verify_upstream_kotlin_destination(&result, path, saved, &start, &end, false).is_ok());

    result["jvmIdentity"]["ownerBinaryName"] = json!("pkg.OtherAnswer");
    assert!(verify_upstream_kotlin_destination(&result, path, saved, &start, &end, false).is_err());
    result["jvmIdentity"]["ownerBinaryName"] = json!("pkg.PublicAnswer");
    result["jvmIdentity"]["descriptor"] = json!("(J)V");
    assert!(verify_upstream_kotlin_destination(&result, path, saved, &start, &end, false).is_err());
    for valid in ["()V", "(J)V", "(Ljava/lang/String;)V", "([I[[Ljava/lang/String;)V"] {
        result["jvmIdentity"]["descriptor"] = json!(valid);
        assert!(verify_upstream_kotlin_destination(&result, path, saved, &start, &end, true).is_ok());
    }
    for invalid in ["(V)V", "(L;)V", "([)V", "(I)I", "(Ljava/lang/String)V", "(😀)V"] {
        result["jvmIdentity"]["descriptor"] = json!(invalid);
        assert!(verify_upstream_kotlin_destination(&result, path, saved, &start, &end, true).is_err());
    }


    result["jvmIdentity"] = json!({
        "kind": "type", "ownerBinaryName": "pkg.PublicAnswer",
        "memberName": "", "descriptor": "Lpkg/PublicAnswer;"
    });
    assert!(verify_upstream_kotlin_destination(&result, path, saved, &start, &end, false).is_ok());
    result["jvmIdentity"]["descriptor"] = json!("Lpkg/OtherAnswer;");
    assert!(verify_upstream_kotlin_destination(&result, path, saved, &start, &end, false).is_err());
}

#[test]
fn dependent_reference_graph_requires_distinct_consumers_and_one_owner() {
    let mut graph = json!([
        {"buildModelProviderId":"maven-effective-v1", "ownerModuleId":"lib", "ownerSourceSetId":"main",
         "consumerModuleId":"app", "javaSourceSetId":"main", "kotlinSourceSetId":null, "compileModuleIds":["lib"]},
        {"buildModelProviderId":"maven-effective-v1", "ownerModuleId":"lib", "ownerSourceSetId":"main",
         "consumerModuleId":"leaf", "javaSourceSetId":"main", "kotlinSourceSetId":"main", "compileModuleIds":["app","lib"]},
    ]);
    assert_eq!(verified_dependent_module_count(&graph), Some(2));
    let direct = json!([graph[0]]);
    assert_eq!(verified_dependent_module_count(&direct), None);
    assert_eq!(verified_java_method_dependent_module_count(&direct), Some(1));
    graph[1]["compileModuleIds"] = json!(["app","lib","other"]);
    assert_eq!(verified_dependent_module_count(&graph), None);
    graph[1]["compileModuleIds"] = json!(["lib"]);
    graph[1]["consumerModuleId"] = json!("app");
    assert_eq!(verified_dependent_module_count(&graph), None);
}

#[test]
fn validates_upstream_kotlin_function_name_and_saved_bytes() {
    let path = "lib/src/main/kotlin/pkg/Navigation.kt";
    let saved = "package pkg\n/* 😀 */ fun calculate(value: Int): Int = value + 1";
    let start = Position { line: 1, character: 13 };
    let end = Position { line: 1, character: 22 };
    let mut result = json!({
        "definitionContentSha256": { (path): digest(saved.as_bytes()) },
        "functionDeclarationKind": "top-level",
        "jvmIdentity": {
            "kind": "callable", "ownerBinaryName": "pkg.NavigationKt",
            "memberName": "calculate", "descriptor": "(I)I"
        }
    });
    assert!(verify_upstream_kotlin_destination(&result, path, saved, &start, &end, false).is_ok());
    assert!(verify_upstream_kotlin_destination(&result, path, &format!("{saved}\n"), &start, &end, false).is_err());
    result["jvmIdentity"]["memberName"] = json!("other");
    assert!(verify_upstream_kotlin_destination(&result, path, saved, &start, &end, false).is_err());
    result["jvmIdentity"]["memberName"] = json!("calculate");
    result["functionDeclarationKind"] = json!("member");
    assert!(verify_upstream_kotlin_destination(&result, path, saved, &start, &end, false).is_err());
}

#[test]
fn downstream_property_navigation_requires_a_distinct_owner_and_valid_access() {
    let mut result = json!({
        "propertyDeclarationKind": "top-level", "propertyMutability": "var",
        "kotlinPropertyIdentity": {"kind": "property", "ownerBinaryName": "pkg.PublicPropertiesKt",
            "propertyName": "publicCounter", "descriptor": "I", "symbolId": "counter"},
        "downstreamMainScope": {"buildModelProviderId": "gradle", "ownerModuleId": ":lib",
            "ownerSourceSetId": "main", "consumerModuleId": ":app",
            "javaSourceSetId": "main", "kotlinSourceSetId": "main"},
    });
    assert_eq!(downstream_kotlin_property_name(&result), Some("publicCounter"));
    assert!(saved_property_access(&json!("write"), &result));
    assert!(!saved_property_access(&json!("read-write"), &result));
    assert!(!saved_property_access(&json!("declaration"), &result));
    result["propertyMutability"] = json!("val");
    assert!(saved_property_access(&json!("read"), &result));
    assert!(!saved_property_access(&json!("write"), &result));
    result["downstreamMainScope"]["consumerModuleId"] = json!(":lib");
    assert_eq!(downstream_kotlin_property_name(&result), None);
}

#[test]
#[ignore = "requires the packaged Kotlin rename daemon and the saved private rename Maven fixture"]
fn previews_private_kotlin_rename_without_writing_the_source() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let project =
        std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_RENAME_MAVEN_PROJECT").unwrap())
            .unwrap();
    let sdk = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap())
        .unwrap();
    let path = "app/src/main/kotlin/pkg/Greeter.kt";
    let saved = project.join(path);
    let request = Request {
        workspace_id: "kotlin-test".into(),
        workspace_generation: 1,
        project_path: ".".into(),
        sdk_home: sdk.to_string_lossy().into_owned(),
        maven_repository: std::env::var("IDE_KOTLIN_MIXED_MAVEN_REPOSITORY").unwrap(),
        active_maven_profiles: vec![],
        inactive_maven_profiles: vec![],
        request_id: "kotlin-rename-preview".into(),
        path: path.into(),
        text: read_saved_source(&saved).unwrap(),
        gradle_context: None,
    };
    let line = request.text.lines().nth(6).unwrap();
    let byte = line.find("hidden(").unwrap() + 2;
    let position = Position {
        line: 6,
        character: line[..byte].encode_utf16().count() as u64,
    };
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let mut session = spawn_session(&request.workspace_id, 1, &project).unwrap();
    let result =
        read_rename_preview(&mut session, &request, path, toolchain, position, "renamed", false);
    terminate(&mut session.child);
    let preview = result.unwrap();
    assert_eq!(preview["path"], path);
    assert_eq!(preview["newName"], "renamed");
    assert_eq!(preview["occurrences"], 2);
    let diff = preview["diff"].as_str().unwrap();
    assert!(
        diff.contains("private fun renamed(") && diff.contains("+ renamed() + Other.hidden()")
    );
    source_matches(&saved, &request.text).unwrap();
}

#[test]
#[ignore = "requires the packaged Kotlin rename daemon and a mixed Maven fixture with NumberBox"]
fn previews_a_private_member_rename_with_the_packaged_daemon() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let project = std::fs::canonicalize(
        std::env::var_os("IDE_KOTLIN_MEMBER_RENAME_MAVEN_PROJECT").unwrap(),
    )
    .unwrap();
    let sdk = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap())
        .unwrap();
    let (path, source_set) = [
        ("app/src/main/kotlin/pkg/PropertyRename.kt", Value::Null),
        ("app/src/test/kotlin/pkg/PropertyRename.kt", json!("test")),
    ]
    .into_iter()
    .find(|(path, _)| project.join(path).is_file())
    .unwrap();
    let saved = project.join(path);
    let request = Request {
        workspace_id: "kotlin-test".into(),
        workspace_generation: 1,
        project_path: ".".into(),
        sdk_home: sdk.to_string_lossy().into_owned(),
        maven_repository: std::env::var("IDE_KOTLIN_MIXED_MAVEN_REPOSITORY").unwrap(),
        active_maven_profiles: vec![],
        inactive_maven_profiles: vec![],
        request_id: "kotlin-member-rename-preview".into(),
        path: path.into(),
        text: read_saved_source(&saved).unwrap(),
        gradle_context: None,
    };
    let (line, text) = request
        .text
        .lines()
        .enumerate()
        .find(|(_, text)| text.contains("this.calculate(20)"))
        .unwrap();
    let byte = text.find("calculate(20)").unwrap();
    let position = Position {
        line: line as u64,
        character: text[..byte].encode_utf16().count() as u64,
    };
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let mut session = spawn_session(&request.workspace_id, 1, &project).unwrap();
    let result = (|| {
        let catalog = session_call(&mut session, "server.capabilities", json!({}))?;
        let preview = read_rename_preview(
            &mut session, &request, path, toolchain, position, "calculateNumber", false,
        )?;
        Ok::<_, String>((catalog, preview))
    })();
    terminate(&mut session.child);
    let (catalog, preview) = result.unwrap();
    assert_eq!(preview["renameTargetKind"], "function");
    assert_eq!(preview["functionDeclarationKind"], "member");
    assert_eq!(preview["sourceSetKind"], source_set);
    assert_eq!(preview["occurrences"], 3);
    assert!(SavedEdit::Rename.can_apply(&catalog, &preview));
    let diff = preview["diff"].as_str().unwrap();
    assert!(diff.contains("this.calculateNumber(20) + calculateNumber(20) + this.calculate(\"x\")"));
    source_matches(&saved, &request.text).unwrap();
}

#[test]
#[ignore = "requires the packaged Kotlin daemon and the public member rename Maven story fixture"]
fn previews_public_member_rename_with_the_packaged_daemon_and_explicit_consent() {
    check_public_callable_rename(false);
}

#[test]
#[ignore = "requires the packaged Kotlin daemon and the public extension rename Maven story fixture"]
fn reviews_public_extension_rename_with_the_packaged_daemon_and_explicit_consent() {
    check_public_callable_rename(true);
}

fn check_public_callable_rename(extension: bool) {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let (project_key, call, new_name, declaration_kind) = if extension {
        ("IDE_KOTLIN_PUBLIC_EXTENSION_RENAME_MAVEN_PROJECT", "renderScore(40)", "renderRenamed", "top-level-extension")
    } else {
        ("IDE_KOTLIN_PUBLIC_MEMBER_RENAME_MAVEN_PROJECT", "calculatePublic(40)", "calculateRenamed", "member")
    };
    let template = std::fs::canonicalize(
        std::env::var_os(project_key).unwrap(),
    )
    .unwrap();
    let sdk = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap())
        .unwrap();
    let paths = [
        "app/src/main/kotlin/pkg/PublicAnswers.kt",
        "app/src/main/kotlin/pkg/KotlinPublicCaller.kt",
        "app/src/main/java/pkg/JavaPublicCaller.java",
    ];
    let project = if extension {
        let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        let project = std::env::temp_dir().join(format!("ide-kotlin-public-extension-{}-{nonce}", std::process::id()));
        for path in paths.into_iter().chain(["pom.xml", "app/pom.xml"]) {
            let destination = project.join(path);
            std::fs::create_dir_all(destination.parent().unwrap()).unwrap();
            std::fs::copy(template.join(path), destination).unwrap();
        }
        project.canonicalize().unwrap()
    } else {
        template
    };
    let before = paths.map(|path| read_saved_source(&project.join(path)).unwrap());
    let request = Request {
        workspace_id: "kotlin-test".into(),
        workspace_generation: 1,
        project_path: ".".into(),
        sdk_home: sdk.to_string_lossy().into_owned(),
        maven_repository: std::env::var("IDE_KOTLIN_MIXED_MAVEN_REPOSITORY").unwrap(),
        active_maven_profiles: vec![],
        inactive_maven_profiles: vec![],
        request_id: "kotlin-public-callable-rename-preview".into(),
        path: paths[1].into(),
        text: before[1].clone(),
        gradle_context: None,
    };
    let (line, text) = request.text.lines().enumerate()
        .find(|(_, line)| line.contains(call)).unwrap();
    let byte = text.find(call).unwrap();
    let position = Position { line: line as u64, character: text[..byte].encode_utf16().count() as u64 };
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let mut session = spawn_session(&request.workspace_id, 1, &project).unwrap();
    let result = (|| {
        let catalog = session_call(&mut session, "server.capabilities", json!({}))?;
        let refusal = read_rename_preview(&mut session, &request, paths[1], toolchain.clone(),
            position.clone(), new_name, false);
        let preview = read_rename_preview(&mut session, &request, paths[1], toolchain.clone(),
            position, new_name, true)?;
        if !SavedEdit::Rename.can_apply(&catalog, &preview) {
            return Err("The packaged daemon did not advertise verified Apply for the preview".into());
        }
        for (path, content) in paths.into_iter().zip(&before) {
            source_matches(&project.join(path), content)?;
        }
        let transaction = if extension {
            let applied = apply_rename_with_rebound_lease(&mut session, toolchain, &catalog, &preview)?;
            let transaction = transaction_id(&applied).ok_or("Rename did not return a transaction")?;
            let changed = paths.map(|path| read_saved_source(&project.join(path)));
            let rollback = session_call(&mut session, "patch.rollback", json!({"transactionId":transaction}))?;
            Some((applied, changed, rollback))
        } else {
            None
        };
        Ok::<_, String>((refusal, preview, transaction))
    })();
    terminate(&mut session.child);
    let (refusal, preview, transaction) = result.unwrap();
    assert!(String::from(refusal.unwrap_err()).contains("Acknowledge the impact on callers outside this workspace"));
    assert_eq!(preview["renameScope"], "public-jvm");
    assert_eq!(preview["renameTargetKind"], "function");
    assert_eq!(preview["functionDeclarationKind"], declaration_kind);
    assert_eq!(preview["occurrences"], 3);
    assert_eq!(path_set(&preview["affectedFiles"]), Some(BTreeSet::from(paths)));
    if let Some((applied, changed, rollback)) = transaction {
        assert_eq!(applied["status"], "applied");
        assert_eq!(applied["planId"], preview["planId"]);
        assert_eq!(applied["diagnostics"], json!([]));
        assert!(modified_files(&applied, &BTreeSet::from(paths)), "{applied}");
        assert_eq!(rollback["status"], "rolledBack");
        assert_eq!(rollback["transactionId"], applied["transactionId"]);
        assert_eq!(rollback["diagnostics"], json!([]));
        assert!(modified_files(&rollback, &BTreeSet::from(paths)), "{rollback}");
        assert_eq!(changed.map(Result::unwrap), [
            before[0].replace("fun String.renderScore", "fun String.renderRenamed"),
            before[1].replace("\"x\".renderScore(40)", "\"x\".renderRenamed(40)"),
            before[2].replace("PublicAnswersKt.renderScore(\"x\", 40)", "PublicAnswersKt.renderRenamed(\"x\", 40)"),
        ]);
        assert_eq!(preview["jvmCallableBindings"], json!({
            "before":{"kind":"callable","ownerBinaryName":"pkg.PublicAnswersKt",
                      "memberName":"renderScore","descriptor":"(Ljava/lang/String;I)I"},
            "after":{"kind":"callable","ownerBinaryName":"pkg.PublicAnswersKt",
                     "memberName":new_name,"descriptor":"(Ljava/lang/String;I)I"},
        }));
        let rendered = preview["diff"].as_str().unwrap();
        assert!(rendered.contains("fun String.renderRenamed(value: Int)"));
        assert!(rendered.contains("\"x\".renderRenamed(40) + 1.renderScore(0) + renderScore(false)"));
        assert!(rendered.contains("PublicAnswersKt.renderRenamed(\"x\", 40) + PublicAnswersKt.renderScore(1, 0)"));
    }
    for (path, content) in paths.into_iter().zip(before) {
        source_matches(&project.join(path), &content).unwrap();
    }
    if extension {
        assert!(!project.join("app/target").exists());
        std::fs::remove_dir_all(project).unwrap();
    }
}

fn apply_rename_with_rebound_lease(
    session: &mut Session,
    toolchain: Value,
    catalog: &Value,
    preview: &Value,
) -> Result<Value, String> {
    session_call(session, "kotlin.semantic.stop", json!({}))?;
    let sdk_home = toolchain["jdkHome"].clone();
    let started = start_open_semantic(session, toolchain)?;
    let context = mixed_context(session, &started, sdk_home, "refactor.preview", catalog, false)?;
    assert_eq!(preview["snapshotHash"], started["snapshotHash"]);
    assert_eq!(preview["contextHash"], context.authority["expectedContextHash"]);
    let generation = index_generation(session, &started["snapshotHash"])?;
    session_call_until_shutdown(session, "refactor.apply", json!({
        "planId":preview["planId"],"expectedSnapshotHash":started["snapshotHash"],
        "expectedIndexGeneration":generation,"semanticLease":started["semanticLease"],
        "javaContext":context.authority,
    }), VERIFIED_RENAME_TIMEOUT, &SHUTDOWN)
}

fn mixed_maven_assistance_fixture() -> (PathBuf, PathBuf, Request) {
    let project =
        std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_MIXED_MAVEN_PROJECT").unwrap())
            .unwrap();
    let sdk = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap())
        .unwrap();
    let path = "app/src/main/kotlin/pkg/Greeter.kt";
    let saved = project.join(path);
    let request = Request {
        workspace_id: "kotlin-test".into(),
        workspace_generation: 1,
        project_path: ".".into(),
        sdk_home: sdk.to_string_lossy().into_owned(),
        maven_repository: std::env::var("IDE_KOTLIN_MIXED_MAVEN_REPOSITORY").unwrap(),
        active_maven_profiles: vec![],
        inactive_maven_profiles: vec![],
        request_id: "kotlin-draft-proof".into(),
        path: path.into(),
        text: read_saved_source(&saved).unwrap(),
        gradle_context: None,
    };
    (project, sdk, request)
}

#[test]
#[ignore = "requires the packaged Kotlin draft daemon and the mixed Maven reactor"]
fn reads_generated_data_class_copy_assistance_with_the_packaged_daemon() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let (project, sdk, request) = mixed_maven_assistance_fixture();
    let path = request.path.as_str();
    let mut session = spawn_session(&request.workspace_id, 1, &project).unwrap();
    let query = |session: &mut Session, kind, version, call: &str| {
        let (before, after) = call.split_once('|').unwrap();
        let text = format!(
            "{}\n\ndata class Entry(val count: Int, val title: String) {{\n    fun copy(count: Boolean): Int = if (count) 1 else 0\n}}\n{}{}\n",
            request.text, before, after
        );
        let position = Position {
            line: (text.lines().count() - 1) as u64,
            character: before.encode_utf16().count() as u64,
        };
        read_draft(
            session, &request, path, configured_kotlin_toolchain(&sdk).unwrap().unwrap(),
            Draft { kind, text, version, position: Some(position), companions: Vec::new() },
        )
    };
    let completion = query(&mut session, DraftKind::Completion, 1,
        "fun generated(e: Entry): Entry = /* 😀 */ e.copy(title = \"one\", co| = 2)");
    let signature = query(&mut session, DraftKind::SignatureHelp, 2,
        "fun generated(e: Entry): Entry = /* 😀 */ e.copy(title = \"one\", count = |2)");
    let explicit = query(&mut session, DraftKind::SignatureHelp, 3,
        "fun declared(e: Entry): Int = /* 😀 */ e.copy(count = |true)");
    terminate(&mut session.child);

    let completion = completion.unwrap();
    let items = completion["items"].as_array().unwrap();
    let count = items.iter().find(|item| item["label"] == "count").unwrap();
    assert_eq!(count["newText"], "count");
    assert!(count["detail"].as_str().unwrap().contains("Int"), "{count}");
    let signature = signature.unwrap();
    assert_eq!(signature["activeParameter"], 0);
    assert!(signature["signatures"][0]["label"].as_str().unwrap().contains("title:"), "{signature}");
    let explicit = explicit.unwrap();
    assert_eq!(explicit["signatures"][0]["label"], "fun copy(count: Boolean): Int");
    source_matches(&project.join(path), &request.text).unwrap();
}

#[test]
#[ignore = "requires the packaged Kotlin draft daemon and the mixed Maven reactor"]
fn reads_kotlin_draft_assistance_without_writing_the_saved_source() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let (project, sdk, request) = mixed_maven_assistance_fixture();
    let path = request.path.as_str();
    let saved = project.join(path);
    let draft = concat!(
        "package pkg\nobject Greeter {\n    @JvmStatic fun message(): String {\n",
        "        val marker = \"😀\"; val built: String = draftJoin(\"a\", 7)\n",
        "        return built + Runner.fromJava() + marker\n",
        "    }\n    private fun draftJoin(text: String, count: Int): String = text + count\n",
        "    private fun draftJoinWrong(text: String): String = text\n}\n",
    );
    let line = draft.lines().nth(3).unwrap();
    let column =
        |marker: &str| line[..line.find(marker).unwrap()].encode_utf16().count() as u64;
    let start = column("draftJoin");
    for (version, kind, text, character) in [
        (
            17,
            DraftKind::Completion,
            draft.replace("draftJoin(\"a\", 7)", "draftJo(\"a\", 7)"),
            start + 7,
        ),
        (18, DraftKind::Hover, draft.into(), start + 1),
        (
            19,
            DraftKind::SignatureHelp,
            draft.into(),
            column(", 7") + 2,
        ),
    ] {
        let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
        let mut session = spawn_session(&request.workspace_id, 1, &project).unwrap();
        let response = read_draft(
            &mut session,
            &request,
            path,
            toolchain,
            Draft {
                kind,
                text,
                version,
                position: Some(Position { line: 3, character }),
                companions: Vec::new(),
            },
        );
        terminate(&mut session.child);
        let response = response.unwrap();
        assert_eq!(response["version"], version);
        match version {
            17 => {
                assert_eq!(response["items"].as_array().unwrap().len(), 1);
                assert_eq!(response["items"][0]["newText"], "draftJoin");
                assert_eq!(
                    response["items"][0]["range"],
                    json!({
                        "start":{"line":3,"character":start}, "end":{"line":3,"character":start+7},
                    })
                );
            }
            18 => assert_eq!(
                response["text"],
                "fun draftJoin(text: String, count: Int): String"
            ),
            _ => {
                assert_eq!(response["activeParameter"], 1);
                assert_eq!(
                    response["signatures"][0]["parameters"][1]["label"],
                    "count: Int"
                );
            }
        }
        source_matches(&saved, &request.text).unwrap();
    }
}

#[test]
#[ignore = "requires the packaged daemon and the cold three-module Kotlin Maven assistance fixture"]
fn reads_single_buffer_assistance_from_a_saved_transitive_kotlin_dependency() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let project = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_UPSTREAM_ASSISTANCE_MAVEN_PROJECT").unwrap()).unwrap();
    let sdk = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap()).unwrap();
    let path = "secondary/src/main/kotlin/leaf/User.kt";
    let saved = project.join(path);
    let request = Request {
        workspace_id: "kotlin-test".into(),
        workspace_generation: 1,
        project_path: ".".into(),
        sdk_home: sdk.to_string_lossy().into_owned(),
        maven_repository: std::env::var("IDE_KOTLIN_MIXED_MAVEN_REPOSITORY").unwrap(),
        active_maven_profiles: vec![],
        inactive_maven_profiles: vec![],
        request_id: "kotlin-upstream-single-buffer".into(),
        path: path.into(),
        text: read_saved_source(&saved).unwrap(),
        gradle_context: None,
    };
    let draft = "package leaf\n\nfun render(): String = /* 😀 */ pkg.renderSaved(2, \"x\")\n";
    let line = draft.lines().nth(2).unwrap();
    let character = |token| line[..line.find(token).unwrap()].encode_utf16().count() as u64;
    let incomplete = "package leaf\n\nval answer: Int = /* 😀 */ pkg.CompletionAnswer().va\n";
    let completion_line = incomplete.lines().nth(2).unwrap();
    let start = completion_line[..completion_line.rfind("va").unwrap()].encode_utf16().count() as u64;
    let end = start + 2;
    let cases = [
        (DraftKind::Completion, incomplete, end, "items", "value"),
        (DraftKind::Hover, draft, character("renderSaved") + 1, "text", "renderSaved"),
        (DraftKind::SignatureHelp, draft, character("\"x\"") + 1, "signatures", "renderSaved"),
    ];
    for (index, (kind, text, character, field, expected)) in cases.into_iter().enumerate() {
        let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
        let mut session = spawn_session(&request.workspace_id, 1, &project).unwrap();
        let response = read_draft(&mut session, &request, path, toolchain, Draft {
            kind, text: text.into(), version: index as u64 + 1,
            position: Some(Position { line: 2, character }), companions: Vec::new(),
        });
        terminate(&mut session.child);
        let response = response.unwrap();
        assert!(response[field].to_string().contains(expected), "{field}: {response}");
        if field == "items" {
            let items = response[field].as_array().unwrap();
            assert_eq!(items.len(), 1, "{response}");
            assert_eq!(items[0]["label"], "value");
            assert_eq!(items[0]["newText"], "value()");
            assert_eq!(items[0]["range"], json!({
                "start":{"line":2,"character":start}, "end":{"line":2,"character":end},
            }));
        }
        if field == "signatures" {
            assert_eq!(response["activeParameter"], 1);
        }
        source_matches(&saved, &request.text).unwrap();
    }
}

#[test]
#[ignore = "requires a packaged RefactorKit daemon with Kotlin string-operand completion and the mixed Maven reactor"]
fn reads_kotlin_completion_in_string_concatenation_with_the_packaged_daemon() {
    check_kotlin_completion_in_string_expressions(&[
        (
            "draftJo(\"a\", 7) + \"-tail\"",
            "draftJo",
            "draftJo",
            Some(("draftJoin", "function")),
        ),
        (
            "draftJoinZZ(\"a\", 7) + Runner.fromJava()",
            "draftJoinZZ",
            "draftJo",
            Some(("draftJoin", "function")),
        ),
        ("draftJo(true, 7) + Runner.fromJava()", "draftJo", "draftJo", None),
        ("title + Runner.fromJava()", "title", "title", Some(("titleText", "property"))),
        ("TextSource().title + \"-tail\"", "title", "title", Some(("titleMember", "property"))),
        (
            "TextSource().conv(\"x\") + Runner.fromJava()",
            "conv",
            "conv",
            Some(("convertText", "function")),
        ),
        ("TextSource().conv(41) + \"-tail\"", "conv", "conv", None),
    ]);
}

#[test]
#[ignore = "requires packaged Java static field completion and the mixed Maven reactor with titleText, titleNumber, titlePrivate and titleInstance fields"]
fn reads_java_static_field_completion_in_kotlin_with_the_packaged_daemon() {
    check_kotlin_completion_in_string_expressions(&[
        ("Runner.tit", "tit", "tit", Some(("titleText", "property"))),
        (
            "Runner.titleTZZ + \"-tail\"",
            "titleTZZ",
            "titleT",
            Some(("titleText", "property")),
        ),
        ("Runner.titleN", "titleN", "titleN", None),
        ("Runner.titleP", "titleP", "titleP", None),
        ("Runner.titleI", "titleI", "titleI", None),
    ]);
}

#[test]
#[ignore = "requires packaged Java instance field completion and the mixed Maven reactor with titleInstance, titleText, labelMutable, labelPrivate and labelNumber fields"]
fn reads_java_instance_field_completion_in_kotlin_with_the_packaged_daemon() {
    check_kotlin_completion_in_string_expressions(&[
        ("Runner().titleI", "titleI", "titleI", Some(("titleInstance", "property"))),
        (
            "Runner().titleIZZ + \"-tail\"",
            "titleIZZ",
            "titleI",
            Some(("titleInstance", "property")),
        ),
        ("Runner().labelMu", "labelMu", "labelMu", Some(("labelMutable", "property"))),
        ("Runner().labelP", "labelP", "labelP", None),
        ("Runner().labelN", "labelN", "labelN", None),
        ("Runner().titleT", "titleT", "titleT", None),
    ]);
}

#[test]
#[ignore = "requires packaged Java accessor completion and the mixed Maven reactor with heading, footer, hiddenText, staticOnly and argumentOnly accessor controls"]
fn reads_java_accessor_completion_in_kotlin_with_the_packaged_daemon() {
    check_kotlin_completion_in_string_expressions(&[
        ("Runner().head", "head", "head", Some(("heading", "property"))),
        (
            "Runner().headingZZ + \"-tail\"",
            "headingZZ",
            "heading",
            Some(("heading", "property")),
        ),
        ("Runner().foot", "foot", "foot", Some(("footer", "property"))),
        ("Runner().hiddenT", "hiddenT", "hiddenT", None),
        ("Runner().staticO", "staticO", "staticO", None),
        ("Runner().argumentO", "argumentO", "argumentO", None),
    ]);
}

type StringCompletionCase<'a> = (&'a str, &'a str, &'a str, Option<(&'a str, &'a str)>);

fn check_kotlin_completion_in_string_expressions(cases: &[StringCompletionCase<'_>]) {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let (project, sdk, request) = mixed_maven_assistance_fixture();
    let path = request.path.as_str();
    let saved = project.join(path);
    for (index, &(expression, token, prefix, expected)) in cases.iter().enumerate() {
        let version = 20 + index as u64;
        let text = format!(
            "package pkg\nobject Greeter {{\n    @JvmStatic fun message(): String = /* 😀 */ {expression}\n}}\n\
             private fun draftJoin(text: String, count: Int): String = text + count\n\
             private fun draftJoinWrong(text: String): String = text\n\
             private val titleText = \"title\"\n\
             private class TextSource {{\n\
                 val titleMember = \"title\"\n\
                 fun convertText(value: String): String = value\n\
                 fun convertText(value: Int): Int = value\n\
             }}\n"
        );
        let line = text.lines().nth(2).unwrap();
        let start = line[..line.find(token).unwrap()].encode_utf16().count() as u64;
        let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
        let mut session = spawn_session(&request.workspace_id, 1, &project).unwrap();
        let response = read_draft(
            &mut session,
            &request,
            path,
            toolchain,
            Draft {
                kind: DraftKind::Completion,
                text,
                version,
                position: Some(Position {
                    line: 2,
                    character: start + prefix.encode_utf16().count() as u64,
                }),
                companions: Vec::new(),
            },
        );
        terminate(&mut session.child);
        let response = response.unwrap_or_else(|error| panic!("{expression}: {error}"));
        assert_eq!(response["version"], version, "{expression}: {response}");
        let items = response["items"].as_array().unwrap();
        if let Some((name, kind)) = expected {
            assert_eq!(items.len(), 1, "{expression}: {items:?}");
            assert_eq!(items[0]["label"], name);
            assert_eq!(items[0]["newText"], name);
            assert_eq!(items[0]["symbolKind"], kind);
            assert_eq!(
                items[0]["range"],
                json!({
                    "start":{"line":2,"character":start},
                    "end":{"line":2,"character":start + token.encode_utf16().count() as u64}
                })
            );
        } else {
            assert!(items.is_empty(), "{items:?}");
        }
        source_matches(&saved, &request.text).unwrap();
    }
}

#[test]
#[ignore = "requires the packaged RefactorKit daemon and the parameterless Kotlin Maven fixture"]
fn reviews_kotlin_first_parameter_with_the_packaged_daemon() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let project = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_FIRST_PARAMETER_MAVEN_PROJECT").unwrap()).unwrap();
    let sdk = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap()).unwrap();
    let repository = std::env::var("IDE_KOTLIN_MIXED_MAVEN_REPOSITORY").unwrap();
    let cases = [
        ("app/src/main/kotlin/fixture/ReturnMain.kt", "returnScore", false),
        ("app/src/test/kotlin/fixture/ReturnTest.kt", "testReturnScore", true),
    ];
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let mut session = spawn_session("workspace", 1, &project).unwrap();
    let result: Result<(), KotlinEditorReadError> = (|| {
        for (file, function_name, test_scope) in cases {
            let saved = project.join(file);
            let text = read_saved_source(&saved).unwrap();
            let position = Position { line: 1, character: "private fun ".len() as u64 };
            let request: Request = serde_json::from_value(json!({
                "workspaceId":"workspace","workspaceGeneration":1,"requestId":"first-parameter",
                "projectPath":".","sdkHome":sdk,"mavenRepository":repository,
                "activeMavenProfiles":[],"inactiveMavenProfiles":[],"path":file,"text":text,
            })).unwrap();
            let parameters = read_change_signature_parameters(
                &mut session, &request, file, toolchain.clone(), position.clone(), KotlinParameterOperation::Add,
            )?;
            assert_eq!(parameters["functionName"], function_name);
            assert_eq!(parameters["parameters"], json!([]));
            let preview = read_file_edit_preview(
                &mut session, &request, file, toolchain.clone(), SavedEdit::AddParameter,
                FileEditSelection::AddedParameter {
                    position, name: "extra".into(), default_argument: i32::MIN,
                },
            )?;
            assert_eq!(saved_edit_test_scope(&preview), Some(test_scope));
            let diff = preview["diff"].as_str().unwrap();
            assert!(diff.contains(&format!("fun {function_name}(extra: Int")));
            assert!(diff.contains(&format!("{function_name}(-2147483648)")));
            source_matches(&saved, &text)?;
        }
        Ok(())
    })();
    terminate(&mut session.child);
    result.unwrap();
}

#[test]
#[ignore = "requires the packaged RefactorKit daemon and the Kotlin return type Maven fixture"]
fn reviews_kotlin_return_type_with_the_packaged_daemon() {
    check_kotlin_return_type_preview(
        "IDE_KOTLIN_RETURN_TYPE_MAVEN_PROJECT",
        "src/main/kotlin/fixture/Answers.kt",
        false,
    );
}

#[test]
#[ignore = "requires the packaged RefactorKit daemon and a cold Kotlin TEST return type Maven fixture"]
fn reviews_kotlin_test_return_type_with_the_packaged_daemon() {
    check_kotlin_return_type_preview(
        "IDE_KOTLIN_RETURN_TYPE_TEST_MAVEN_PROJECT",
        "src/test/kotlin/fixture/Answers.kt",
        true,
    );
}

fn check_kotlin_return_type_preview(project_env: &str, path: &str, test_scope: bool) {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let project = std::fs::canonicalize(std::env::var_os(project_env).unwrap()).unwrap();
    let sdk = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap()).unwrap();
    let saved = project.join(path);
    let text = read_saved_source(&saved).unwrap();
    let request: Request = serde_json::from_value(json!({
        "workspaceId":"workspace","workspaceGeneration":1,"requestId":"return-type-preview",
        "projectPath":".","sdkHome":sdk,
        "mavenRepository":std::env::var("IDE_KOTLIN_MIXED_MAVEN_REPOSITORY").unwrap(),
        "activeMavenProfiles":[],"inactiveMavenProfiles":[],
        "path":path,"text":text,
    })).unwrap();
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let mut session = spawn_session(&request.workspace_id, 1, &project).unwrap();
    let result = read_file_edit_preview(
        &mut session, &request, path, toolchain, SavedEdit::ChangeReturnType,
        FileEditSelection::Declaration(Position { line: 5, character: 30 }),
    );
    let catalog = session_call(&mut session, "server.capabilities", json!({}));
    terminate(&mut session.child);

    let preview = result.unwrap();
    assert_eq!(preview["operation"], "changeSignature.changeReturnType");
    assert_eq!(saved_edit_test_scope(&preview), Some(test_scope));
    assert!(SavedEdit::ChangeReturnType.can_apply(&catalog.unwrap(), &preview));
    assert!(preview["diff"].as_str().unwrap().contains("Long = (value * 2).toLong()"));
    assert!(preview["diff"].as_str().unwrap().contains("Math.toIntExact(score("));
    assert!(preview["warnings"][0].as_str().unwrap().contains("ArithmeticException"));
    source_matches(&saved, &text).unwrap();
}

#[test]
#[ignore = "requires a packaged RefactorKit daemon and the mixed Kotlin extension rename Maven fixture"]
fn reviews_applies_and_undoes_a_private_kotlin_extension_rename_with_the_packaged_daemon() {
    check_private_kotlin_extension_rename(None);
}

#[test]
#[ignore = "requires a packaged RefactorKit daemon, a mixed Kotlin TEST Maven fixture and offline Maven"]
fn reviews_applies_and_undoes_a_private_kotlin_extension_rename_in_test() {
    check_private_kotlin_extension_rename(Some(false));
    check_private_kotlin_extension_rename(Some(true));
}

fn check_private_kotlin_extension_rename(test_build: Option<bool>) {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let (template_key, path) = if test_build.is_some() {
        ("IDE_KOTLIN_TEST_EXTENSION_RENAME_MAVEN_PROJECT", "app/src/test/kotlin/pkg/ExtensionRename.kt")
    } else {
        ("IDE_KOTLIN_EXTENSION_RENAME_MAVEN_PROJECT", "app/src/main/kotlin/pkg/ExtensionRename.kt")
    };
    let template = PathBuf::from(std::env::var_os(template_key).unwrap());
    let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    let project = std::env::temp_dir().join(format!("ide-kotlin-extension-rename-{}-{nonce}", std::process::id()));
    let sdk = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap()).unwrap();
    let java_peer = "app/src/main/java/pkg/JavaPeer.java";
    let main_peer = "app/src/main/kotlin/pkg/ExtensionMainPeer.kt";
    let mut inputs = vec!["pom.xml", "app/pom.xml", java_peer, path];
    if test_build.is_some() {
        inputs.push(main_peer);
    }
    for relative in inputs {
        let destination = project.join(relative);
        std::fs::create_dir_all(destination.parent().unwrap()).unwrap();
        std::fs::copy(template.join(relative), destination).unwrap();
    }
    let project = project.canonicalize().unwrap();
    let maven_repository = std::env::var("IDE_KOTLIN_MIXED_MAVEN_REPOSITORY").unwrap();
    let main_output = project.join("app/target/classes/pkg/ExtensionMainPeerKt.class");
    let original_class = if test_build == Some(true) {
        let output = std::process::Command::new(std::env::var_os("IDE_KOTLIN_EXTENSION_RENAME_MAVEN").unwrap())
            .env("JAVA_HOME", &sdk)
            .current_dir(&project)
            .args(["-o", "-q", &format!("-Dmaven.repo.local={maven_repository}"), "compile"])
            .output().unwrap();
        assert!(output.status.success(), "{}\n{}", String::from_utf8_lossy(&output.stdout), String::from_utf8_lossy(&output.stderr));
        Some(std::fs::read(&main_output).unwrap())
    } else {
        None
    };
    let saved = project.join(path);
    let text = read_saved_source(&saved).unwrap();
    let request: Request = serde_json::from_value(json!({
        "workspaceId":"workspace","workspaceGeneration":1,"requestId":"extension-rename-preview",
        "projectPath":".","sdkHome":sdk,
        "mavenRepository":maven_repository,
        "activeMavenProfiles":[],"inactiveMavenProfiles":[],
        "path":path,"text":text,
    })).unwrap();
    let (line, row) = text.lines().enumerate().find(|(_, row)| row.contains("\"s\".renderScore(40)")).unwrap();
    let position = Position {
        line: line as u64, character: row[..row.find("renderScore(40)").unwrap()].encode_utf16().count() as u64,
    };
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let mut session = spawn_session(&request.workspace_id, 1, &project).unwrap();
    let result = (|| {
        let catalog = session_call(&mut session, "server.capabilities", json!({}))?;
        let preview = read_rename_preview(
            &mut session, &request, path, toolchain.clone(), position, "renderStringScore", false,
        )?;
        assert!(SavedEdit::Rename.can_apply(&catalog, &preview));
        source_matches(&saved, &text)?;
        let applied = apply_rename_with_rebound_lease(&mut session, toolchain, &catalog, &preview)?;
        let transaction = transaction_id(&applied).ok_or("Rename did not return a transaction")?;
        let changed = read_saved_source(&saved)?;
        source_matches(&project.join(java_peer), &read_saved_source(&template.join(java_peer))?)?;
        if test_build.is_some() {
            source_matches(&project.join(main_peer), &read_saved_source(&template.join(main_peer))?)?;
        }
        let rollback = session_call(&mut session, "patch.rollback", json!({"transactionId":transaction}))?;
        Ok::<_, String>((preview, applied, changed, rollback))
    })();
    terminate(&mut session.child);
    source_matches(&saved, &text).unwrap();
    let (preview, applied, changed, rollback) = result.unwrap();
    assert_eq!(applied["status"], "applied");
    assert!(edit_changes(&applied, path));
    assert_eq!(applied["diagnostics"], json!([]));
    assert_eq!(rollback["status"], "rolledBack");
    assert_eq!(rollback["transactionId"], applied["transactionId"]);
    assert_eq!(rollback["diagnostics"], json!([]));
    let expected = text.replace("private fun String.renderScore", "private fun String.renderStringScore")
        .replace("\"s\".renderScore(40)", "\"s\".renderStringScore(40)")
        .replace("\"x\".renderScore(1)", "\"x\".renderStringScore(1)");
    assert_eq!(changed, expected);
    assert_eq!(preview["occurrences"], 3);
    assert_eq!(preview["renameTargetKind"], "function");
    assert_eq!(preview["functionDeclarationKind"], "top-level-extension");
    assert_eq!(preview["jvmCallableBindings"], json!({
        "before":{"kind":"callable","ownerBinaryName":"pkg.ExtensionRenameKt",
                  "memberName":"renderScore","descriptor":"(Ljava/lang/String;I)I"},
        "after":{"kind":"callable","ownerBinaryName":"pkg.ExtensionRenameKt",
                 "memberName":"renderStringScore","descriptor":"(Ljava/lang/String;I)I"},
    }));
    let diff = preview["diff"].as_str().unwrap();
    assert!(diff.contains("private fun String.renderStringScore(value: Int)"));
    assert!(diff.contains(
        "\"s\".renderStringScore(40) + \"x\".renderStringScore(1) + 7.renderScore(2) + Member().renderScore(5) + renderScore(false)",
    ));
    if let Some(warm) = test_build {
        assert_eq!(preview["sourceSetKind"], "test");
        assert_eq!(preview["javaEvidence"], if warm { "attested-main-output" } else { "saved-main-source-classes" });
        source_matches(&project.join(main_peer), &read_saved_source(&template.join(main_peer)).unwrap()).unwrap();
    }
    source_matches(&project.join(java_peer), &read_saved_source(&template.join(java_peer)).unwrap()).unwrap();
    if let Some(original_class) = original_class {
        assert_eq!(std::fs::read(main_output).unwrap(), original_class);
        assert!(!project.join("app/target/test-classes").exists());
    } else {
        assert!(!project.join("app/target").exists());
    }
    source_matches(&template.join(path), &text).unwrap();
    std::fs::remove_dir_all(project).unwrap();
}

#[test]
#[ignore = "requires the packaged companion definition daemon and an offline mixed Maven Kotlin template"]
fn opens_the_exact_companion_function_from_saved_source_and_draft() {
    check_companion_navigation(false, None, CompanionMode::Ordinary);
}

#[test]
#[ignore = "requires the packaged companion references daemon and an offline mixed Maven Kotlin template"]
fn finds_companion_usages_across_current_drafts_and_saved_source() {
    check_companion_navigation(true, None, CompanionMode::Ordinary);
}

#[test]
#[ignore = "requires the packaged TEST companion daemon and an offline mixed Maven Kotlin TEST template"]
fn navigates_companion_functions_in_test_before_and_after_building_main() {
    check_companion_navigation(true, Some(false), CompanionMode::Ordinary);
    check_companion_navigation(true, Some(true), CompanionMode::Ordinary);
}

#[test]
#[ignore = "requires the packaged JVM static companion daemon and an offline mixed Maven Kotlin template"]
fn navigates_jvm_static_companion_functions_from_kotlin_drafts() {
    check_companion_navigation(true, None, CompanionMode::JvmStatic);
}

#[test]
#[ignore = "requires a packaged JVM static draft reference daemon and buildable offline mixed Maven template"]
fn finds_saved_java_bridge_from_kotlin_drafts_before_and_after_build() {
    check_companion_navigation(true, None, CompanionMode::JvmStaticWithSavedJava { warm: false });
    check_companion_navigation(true, None, CompanionMode::JvmStaticWithSavedJava { warm: true });
}

#[derive(Clone, Copy)]
enum CompanionMode {
    Ordinary,
    JvmStatic,
    JvmStaticWithSavedJava { warm: bool },
}

fn check_companion_navigation(check_references: bool, test_build: Option<bool>, mode: CompanionMode) {
    let jvm_static = !matches!(mode, CompanionMode::Ordinary);
    let with_saved_java = matches!(mode, CompanionMode::JvmStaticWithSavedJava { .. });
    let warm_main = matches!(mode, CompanionMode::JvmStaticWithSavedJava { warm: true });
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let test_scope = test_build.is_some();
    let template_key = if test_scope {
        "IDE_KOTLIN_TEST_EXTENSION_RENAME_MAVEN_PROJECT"
    } else {
        "IDE_KOTLIN_MIXED_MAVEN_PROJECT"
    };
    let template = PathBuf::from(std::env::var_os(template_key).unwrap());
    let sdk = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap()).unwrap();
    let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    let root = std::env::temp_dir().join(format!("ide-kotlin-companion-definition-{}-{nonce}", std::process::id()));
    let [source, target, peer, saved_caller] = if test_scope {
        ["app/src/test/kotlin/pkg/Calls.kt", "app/src/test/kotlin/pkg/Answer.kt",
            "app/src/test/kotlin/pkg/Peer.kt", "app/src/test/kotlin/pkg/SavedCaller.kt"]
    } else {
        ["app/src/main/kotlin/pkg/Calls.kt", "app/src/main/kotlin/pkg/Answer.kt",
            "app/src/main/kotlin/pkg/Peer.kt", "app/src/main/kotlin/pkg/SavedCaller.kt"]
    };
    let java = "app/src/main/java/pkg/JavaPeer.java";
    std::fs::create_dir_all(root.join(source).parent().unwrap()).unwrap();
    std::fs::create_dir_all(root.join(java).parent().unwrap()).unwrap();
    let root = root.canonicalize().unwrap();
    for path in ["pom.xml", "app/pom.xml"] {
        std::fs::copy(template.join(path), root.join(path)).unwrap();
    }
    let answer = concat!(
        "package pkg\n",
        "class Answer {\n",
        "    fun score(value: Int): Int = value - 1\n",
        "    companion object {\n",
        "        fun /* 😀 */ score(value: Int): Int = value\n",
        "        fun score(text: String): Int = text.length\n",
        "    }\n",
        "}\n",
        "class OtherAnswer { companion object { fun score(value: Int) = value + 10 } }\n",
    );
    let static_answer;
    let answer = if jvm_static {
        static_answer = answer
            .replace("fun score(value: Int): Int = value - 1", "fun score(value: Long): Int = value.toInt() - 1")
            .replace("fun /* 😀 */ score", "@JvmStatic fun /* 😀 */ score");
        static_answer.as_str()
    } else {
        answer
    };
    let saved = if test_scope {
        concat!("package pkg\nval reply = /* 😀 */ Answer.score(41) + JavaPeer.value()\n",
            "val testOnly = org.apache.commons.lang3.StringUtils.trim(\" test \")\n")
    } else {
        "package pkg\nval reply = /* 😀 */ Answer.score(41) + JavaPeer.value()\n"
    };
    let (changed, moved, draft_line, overlay_line, int_line) = if jvm_static {
        (saved.replace("Answer.score(41)", "Answer.Companion.score(41)"),
            answer.replace("        @JvmStatic fun", "\n\n        @JvmStatic fun"), 4, 6, 6)
    } else {
        (saved.replace("score(41)", "score(\"abc\")"),
            answer.replace("        fun score(text:", "\n\n        fun score(text:"), 5, 7, 4)
    };
    let peer_saved = if jvm_static {
        "package pkg\nval peerCall = Answer.Companion.score(23)\n"
    } else {
        "package pkg\nval peerCall = Answer.score(23)\n"
    };
    let peer_draft = peer_saved.replace("val peerCall", "\nval peerCall");
    let peer_edited = peer_draft.replace("score(23)", "score(\"other\")");
    let saved_text = concat!(
        "package pkg\n",
        "val fixed = /* 😀 */ Answer.score(7)\n",
        "val decoys = Answer().score(7) + OtherAnswer.score(7) + Answer.score(\"x\")\n",
    );
    let static_saved_text;
    let saved_text = if jvm_static {
        static_saved_text = saved_text.replace("Answer().score(7)", "Answer().score(7L)");
        static_saved_text.as_str()
    } else {
        saved_text
    };
    std::fs::write(root.join(source), saved).unwrap();
    std::fs::write(root.join(target), answer).unwrap();
    std::fs::write(root.join(peer), peer_saved).unwrap();
    std::fs::write(root.join(saved_caller), saved_text).unwrap();
    let java_source = if jvm_static {
        concat!(
            "package pkg;\n",
            "public class JavaPeer {\n",
            "    public static int value() { return 1; }\n",
            "    public static int bridge() { return /* 😀 */ Answer.score(41); }\n",
            "    public static int elsewhere() { return JavaPeer.score(41); }\n",
            "    private static int score(int value) { return value; }\n",
            "}\n",
        )
    } else {
        "package pkg; public class JavaPeer { public static int value() { return 1; } }\n"
    };
    std::fs::write(root.join(java), java_source).unwrap();
    let maven_repository = std::env::var("IDE_KOTLIN_MIXED_MAVEN_REPOSITORY").unwrap();
    let main_file = "app/src/main/kotlin/prod/Answer.kt";
    let main_text = "package prod\nclass Answer { companion object { fun score(value: Int) = value + 10 } }\n";
    let main_output = root.join("app/target/classes/prod/Answer.class");
    let mut original_class = None;
    if let Some(warm) = test_build {
        std::fs::create_dir_all(root.join(main_file).parent().unwrap()).unwrap();
        std::fs::write(root.join(main_file), main_text).unwrap();
        if warm {
            let output = std::process::Command::new(std::env::var_os("IDE_KOTLIN_EXTENSION_RENAME_MAVEN").unwrap())
                .env("JAVA_HOME", &sdk).current_dir(&root)
                .args(["-o", "-q", &format!("-Dmaven.repo.local={maven_repository}"), "compile"])
                .output().unwrap();
            assert!(output.status.success(), "{}\n{}", String::from_utf8_lossy(&output.stdout), String::from_utf8_lossy(&output.stderr));
            original_class = Some(std::fs::read(&main_output).unwrap());
        }
    }
    let compiled_companion = root.join("app/target/classes/pkg/Answer$Companion.class");
    let compiled_before = if warm_main {
        let output = std::process::Command::new(std::env::var_os("IDE_KOTLIN_EXTENSION_RENAME_MAVEN").unwrap())
            .env("JAVA_HOME", &sdk).current_dir(&root)
            .args(["-o", "-q", &format!("-Dmaven.repo.local={maven_repository}"), "compile"])
            .output().unwrap();
        assert!(output.status.success(), "{}\n{}", String::from_utf8_lossy(&output.stdout), String::from_utf8_lossy(&output.stderr));
        Some(std::fs::read(&compiled_companion).unwrap())
    } else {
        None
    };
    let request: Request = serde_json::from_value(json!({
        "workspaceId":"workspace","workspaceGeneration":1,"requestId":"companion-definition",
        "projectPath":".","sdkHome":sdk,"mavenRepository":maven_repository,
        "activeMavenProfiles":[],"inactiveMavenProfiles":[],"path":source,"text":saved,
    })).unwrap();
    let position = |text: &str, line: usize| {
        let row = text.lines().nth(line).unwrap();
        Position {
            line: line as u64,
            character: row[..row.find("score").unwrap()].encode_utf16().count() as u64,
        }
    };
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let mut session = spawn_session(&request.workspace_id, 1, &root).unwrap();
    let workspace_env = crate::workspace::WORKSPACE_ROOT_ENV;
    let previous_root = std::env::var_os(workspace_env);
    std::env::set_var(workspace_env, &root);
    let result = (|| {
        let definition = read_definition(&mut session, &request, source, toolchain.clone(), position(saved, 1), None)?;
        session_call(&mut session, "kotlin.semantic.stop", json!({}))?;
        let draft = read_draft(&mut session, &request, source, toolchain.clone(), Draft {
            kind: DraftKind::Definition, position: Some(position(&changed, 1)),
            text: changed.clone(), version: 12, companions: Vec::new(),
        })?;
        session_call(&mut session, "kotlin.semantic.stop", json!({}))?;
        let overlay = read_draft(&mut session, &request, source, toolchain.clone(), Draft {
            kind: DraftKind::Definition, position: Some(position(&changed, 1)),
            text: changed, version: 12,
            companions: vec![Document { path: target.into(), text: moved.clone(), version: 18 }],
        })?;
        let references = if check_references {
            session_call(&mut session, "kotlin.semantic.stop", json!({}))?;
            let caller_draft = format!("{saved}\n// Unsaved caller\n");
            let mut companions = vec![Document { path: peer.into(), text: peer_draft.clone(), version: 21 }];
            if jvm_static && !with_saved_java {
                companions.push(Document { path: target.into(), text: moved.clone(), version: 18 });
            }
            let selected = read_draft(&mut session, &request, source, toolchain.clone(), Draft {
                kind: DraftKind::References, position: Some(position(&caller_draft, 1)),
                text: caller_draft.clone(), version: 13,
                companions,
            })?;
            session_call(&mut session, "kotlin.semantic.stop", json!({}))?;
            let mut target_request = request;
            target_request.path = target.into();
            target_request.text = answer.into();
            let updated = read_draft(&mut session, &target_request, target, toolchain.clone(), Draft {
                kind: DraftKind::References,
                position: Some(if with_saved_java { position(answer, 4) } else { position(&moved, int_line) }),
                text: if with_saved_java { answer.into() } else { moved.clone() }, version: 18,
                companions: vec![
                    Document { path: source.into(), text: caller_draft, version: 13 },
                    Document { path: peer.into(), text: peer_edited, version: 22 },
                ],
            })?;
            if test_scope {
                target_request.path = source.into();
                target_request.text = saved.into();
                for kind in [DraftKind::Definition, DraftKind::References] {
                    session_call(&mut session, "kotlin.semantic.stop", json!({}))?;
                    let mixed = read_draft(&mut session, &target_request, source, toolchain.clone(), Draft {
                        kind, position: Some(position(saved, 1)), text: saved.into(), version: 13,
                        companions: vec![Document { path: main_file.into(), text: main_text.into(), version: 8 }],
                    });
                    if !mixed.as_ref().is_err_and(|error| error.contains("same")
                        && error.contains("source set"))
                    {
                        return Err(format!("Expected the provider to refuse a MAIN buffer in the TEST overlay: {mixed:?}"));
                    }
                }
            }
            Some((selected, updated))
        } else {
            None
        };
        Ok::<_, String>((definition, draft, overlay, references))
    })();
    match previous_root {
        Some(path) => std::env::set_var(workspace_env, path),
        None => std::env::remove_var(workspace_env),
    }
    terminate(&mut session.child);
    let (definition, draft, overlay, references) = result.unwrap();
    let range = |point: Position| json!({
        "start":{"line":point.line,"character":point.character},
        "end":{"line":point.line,"character":point.character+5},
    });
    for (result, line) in [(definition, 4), (draft, draft_line)] {
        assert_eq!(result["location"], json!({
            "path":target,"savedText":answer,"range":range(position(answer, line)),
        }));
    }
    assert_eq!(overlay["location"], json!({
        "path":target,"version":18,"range":range(position(&moved, overlay_line)),
    }));
    if let Some((selected, updated)) = references {
        let row = |path, text, line| json!({"path":path,"range":range(position(text, line))});
        let caller = row(source, saved, 1);
        let fixed = row(saved_caller, saved_text, 1);
        let peer_call = row(peer, &peer_draft, 2);
        let java_call = if with_saved_java { Some(row(java, java_source, 3)) } else { None };
        for (response, mut wanted) in [
            (&selected, vec![&caller, &fixed, &peer_call]),
            (&updated, vec![&caller, &fixed]),
        ] {
            if let Some(java_call) = &java_call {
                wanted.push(java_call);
                assert_eq!(response["sameModuleSavedJavaCallersAnalyzed"], true);
                assert_eq!(response["savedFiles"][java], java_source);
            } else {
                assert!(response.get("sameModuleSavedJavaCallersAnalyzed").is_none());
            }
            let actual = response["references"].as_array().unwrap();
            assert_eq!(actual.len(), wanted.len(), "{response}");
            assert!(wanted.iter().all(|expected| actual.contains(expected)), "{response}");
            assert_eq!(response["total"], wanted.len());
            assert_eq!(response["complete"], false);
        }
        assert_eq!(selected["draftVersions"], json!({(source):13,(peer):21}));
        assert_eq!(updated["draftVersions"], json!({(source):13}));
        if test_scope {
            assert_eq!(selected["sourceSetKind"], "test");
            assert_eq!(updated["sourceSetKind"], "test");
        }
    }
    source_matches(&root.join(source), saved).unwrap();
    source_matches(&root.join(target), answer).unwrap();
    source_matches(&root.join(peer), peer_saved).unwrap();
    source_matches(&root.join(saved_caller), saved_text).unwrap();
    source_matches(&root.join(java), java_source).unwrap();
    if test_scope {
        source_matches(&root.join(main_file), main_text).unwrap();
    }
    if let Some(original_class) = original_class {
        assert_eq!(std::fs::read(main_output).unwrap(), original_class);
        assert!(!root.join("app/target/test-classes").exists());
    } else if let Some(bytes) = compiled_before {
        assert_eq!(std::fs::read(compiled_companion).unwrap(), bytes);
    } else {
        assert!(!root.join("app/target").exists());
    }
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
#[ignore = "requires a packaged daemon and an offline mixed Maven Kotlin template"]
fn resolves_saved_jvm_static_companion_calls_to_the_kotlin_declaration() {
    check_saved_jvm_static_companion_navigation(SavedCompanionQuery::Definitions, false);
}

#[test]
#[ignore = "requires a packaged daemon with cross-language companion references and an offline mixed Maven Kotlin template"]
fn finds_saved_jvm_static_companion_calls_in_java_and_kotlin() {
    check_saved_jvm_static_companion_navigation(SavedCompanionQuery::References, false);
}

#[test]
#[ignore = "requires a packaged daemon with companion references and a buildable offline mixed Maven template"]
fn finds_saved_jvm_static_companion_calls_in_java_and_kotlin_after_build() {
    check_saved_jvm_static_companion_navigation(SavedCompanionQuery::References, true);
}

#[test]
#[ignore = "requires the packaged daemon with saved Kotlin references over Java drafts and offline Maven"]
fn finds_java_draft_usages_from_saved_kotlin_before_and_after_build() {
    check_saved_jvm_static_companion_navigation(SavedCompanionQuery::JavaDraftReferences, false);
    check_saved_jvm_static_companion_navigation(SavedCompanionQuery::JavaDraftReferences, true);
}

#[test]
#[ignore = "requires packaged JVM static references across Kotlin and Java drafts and offline Maven"]
fn finds_jvm_static_usages_across_combined_kotlin_and_java_drafts() {
    check_saved_jvm_static_companion_navigation(SavedCompanionQuery::MixedDraftReferences, false);
    check_saved_jvm_static_companion_navigation(SavedCompanionQuery::MixedDraftReferences, true);
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum SavedCompanionQuery {
    Definitions,
    References,
    JavaDraftReferences,
    MixedDraftReferences,
}

fn check_saved_jvm_static_companion_navigation(query: SavedCompanionQuery, warm: bool) {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let template = PathBuf::from(std::env::var_os("IDE_KOTLIN_MIXED_MAVEN_PROJECT").unwrap());
    let sdk = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap()).unwrap();
    let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    let root = std::env::temp_dir().join(format!("ide-kotlin-jvm-static-{}-{nonce}", std::process::id()));
    let caller = "app/src/main/kotlin/pkg/Calls.kt";
    let target = "app/src/main/kotlin/pkg/Answer.kt";
    let java = "app/src/main/java/pkg/JavaCaller.java";
    let peer = "app/src/main/java/pkg/JavaPeer.java";
    let peer_saved = "package pkg; public class JavaPeer { static String input() { return \"saved\"; } }\n";
    let peer_draft = peer_saved.replace("String input() { return \"saved\";", "int input() { return 7;");
    let mixed_drafts = query == SavedCompanionQuery::MixedDraftReferences;
    let java_drafts = mixed_drafts || query == SavedCompanionQuery::JavaDraftReferences;
    std::fs::create_dir_all(root.join(caller).parent().unwrap()).unwrap();
    std::fs::create_dir_all(root.join(java).parent().unwrap()).unwrap();
    let root = root.canonicalize().unwrap();
    for path in ["pom.xml", "app/pom.xml"] {
        std::fs::copy(template.join(path), root.join(path)).unwrap();
    }
    let answer = concat!(
        "package pkg\n",
        "class Answer {\n",
        "    companion object {\n",
        "        @JvmStatic fun /* 😀 */ score(value: Int): Int = value + 1\n",
        "        fun score(text: String): Int = text.length\n",
        "    }\n",
        "    fun score(value: Long): Int = value.toInt() + 100\n",
        "}\n",
        "class OtherAnswer { companion object { @JvmStatic fun score(value: Int) = value + 2 } }\n",
    );
    let static_answer;
    let answer = if java_drafts {
        static_answer = answer.replace("        fun score(text:", "        @JvmStatic fun score(text:");
        std::fs::write(root.join(peer), peer_saved).unwrap();
        static_answer.as_str()
    } else {
        answer
    };
    let calls = concat!(
        "package pkg\n",
        "val direct = /* 😀 */ Answer.score(41)\n",
        "val explicit = Answer.Companion.score(21)\n",
        "val overload = Answer.score(\"text\")\n",
        "val member = Answer().score(3L)\n",
        "val other = OtherAnswer.score(5)\n",
    );
    let java_source = concat!(
        "package pkg;\n",
        "public class JavaCaller {\n",
        "    int value() { return /* 😀 */ Answer.score(41); }\n",
        "    int other() { return OtherAnswer.score(41); }\n",
        "    int ordinary() { return JavaCaller.score(41); }\n",
        "    static int score(int value) { return value; }\n",
        "}\n",
    );
    for (path, content) in [(caller, calls), (target, answer), (java, java_source)] {
        std::fs::write(root.join(path), content).unwrap();
    }
    let repository = std::env::var("IDE_KOTLIN_MIXED_MAVEN_REPOSITORY").unwrap();
    let compiled_class = root.join("app/target/classes/pkg/Answer.class");
    let class_bytes = if warm {
        let output = std::process::Command::new(
            std::env::var_os("IDE_KOTLIN_EXTENSION_RENAME_MAVEN").unwrap(),
        )
        .env("JAVA_HOME", &sdk)
        .current_dir(&root)
        .args(["-o", "-q", &format!("-Dmaven.repo.local={repository}"), "compile"])
        .output()
        .unwrap();
        assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stdout));
        Some(std::fs::read(&compiled_class).unwrap())
    } else {
        None
    };
    let request: Request = serde_json::from_value(json!({
        "workspaceId":"workspace","workspaceGeneration":1,"requestId":"jvm-static-definition",
        "projectPath":".","sdkHome":sdk,"mavenRepository":repository,
        "activeMavenProfiles":[],"inactiveMavenProfiles":[],"path":caller,"text":calls,
    })).unwrap();
    let position = |text: &str, line: usize| {
        let row = text.lines().nth(line).unwrap();
        Position { line: line as u64,
            character: row[..row.find("score").unwrap()].encode_utf16().count() as u64 }
    };
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let mut session = spawn_session(&request.workspace_id, 1, &root).unwrap();
    let workspace_env = crate::workspace::WORKSPACE_ROOT_ENV;
    let previous_root = std::env::var_os(workspace_env);
    if java_drafts {
        std::env::set_var(workspace_env, &root);
    }
    let java_draft = java_source.replacen("Answer.score(41)", "Answer.score(JavaPeer.input())", 1);
    let kotlin_draft = calls.replace("val direct", "\nval direct");
    let kotlin_changed = kotlin_draft.replace("score(21)", "score(\"draft\")");
    let result = (|| {
        if java_drafts {
            let mut selected = request;
            let mut results = Vec::new();
            let searches = if mixed_drafts {
                vec![
                    (caller, calls, kotlin_draft.as_str(), 2, peer_draft.as_str(), 10, false),
                    (target, answer, answer, 3, peer_draft.as_str(), 10, true),
                    (caller, calls, kotlin_changed.as_str(), 2, peer_saved, 11, false),
                ]
            } else {
                vec![
                    (target, answer, answer, 3, peer_draft.as_str(), 10, false),
                    (caller, calls, calls, 1, peer_saved, 10, false),
                ]
            };
            for (index, (path, saved, text, line, peer_text, version, kotlin_companion)) in searches.into_iter().enumerate() {
                selected.path = path.into();
                selected.text = saved.into();
                selected.request_id = format!("mixed-draft-{index}");
                let mut companions = vec![
                    Document { path: java.into(), text: java_draft.clone(), version: 21 },
                    Document { path: peer.into(), text: peer_text.into(),
                        version: if peer_text == peer_saved { 32 } else { 31 } },
                ];
                if kotlin_companion {
                    companions.push(Document { path: caller.into(), text: kotlin_changed.clone(), version: 11 });
                }
                results.push(read_draft(&mut session, &selected, path, toolchain.clone(), Draft {
                    kind: DraftKind::References,
                    position: Some(position(text, line)),
                    text: text.into(),
                    version,
                    companions,
                }).map_err(|error| format!("Java capture {}: {error}", index + 1))?);
                session_call(&mut session, "kotlin.semantic.stop", json!({}))?;
            }
            return Ok((Vec::new(), results));
        }
        if query == SavedCompanionQuery::References {
            let mut declaration = request;
            declaration.path = target.into();
            declaration.text = answer.into();
            return read_references(&mut session, &declaration, target, toolchain, position(answer, 3), None)
                .map(|references| (Vec::new(), vec![references])).map_err(Into::into);
        }
        let mut definitions = Vec::new();
        for (line, declaration) in [(1,3), (2,3), (3,4), (4,6), (5,8)] {
            let result = read_definition(&mut session, &request, caller, toolchain.clone(), position(calls, line), None)?;
            definitions.push((result, declaration));
            session_call(&mut session, "kotlin.semantic.stop", json!({}))?;
        }
        let references = read_references(&mut session, &request, caller, toolchain, position(calls, 1), None)?;
        Ok::<_, String>((definitions, vec![references]))
    })();
    if java_drafts {
        match previous_root {
            Some(path) => std::env::set_var(workspace_env, path),
            None => std::env::remove_var(workspace_env),
        }
    }
    terminate(&mut session.child);
    let (definitions, references) = result.unwrap_or_else(|error| panic!("warm={warm}: {error}"));
    let range = |point: Position| json!({
        "start":{"line":point.line,"character":point.character},
        "end":{"line":point.line,"character":point.character+5},
    });
    for (result, line) in definitions {
        assert_eq!(result["location"], json!({"path":target,"savedText":answer,"range":range(position(answer, line))}));
    }
    let kotlin_references = [1, 2].map(|line| json!({"path":caller,"range":range(position(calls, line))}));
    if mixed_drafts {
        assert_eq!(references.len(), 3);
        let java_row = json!({"path":java,"range":range(position(&java_draft, 2))});
        for (index, response) in references.iter().enumerate() {
            let text = if index == 0 { &kotlin_draft } else { &kotlin_changed };
            let mut expected = vec![json!({"path":caller,"range":range(position(text, 2))})];
            if index == 0 {
                expected.push(json!({"path":caller,"range":range(position(text, 3))}));
            }
            if index < 2 {
                expected.push(java_row.clone());
            }
            let rows = response["references"].as_array().unwrap();
            assert_eq!(response["sameModuleMixedDraftCallersAnalyzed"], true, "{response}");
            assert_eq!(response["complete"], false, "{response}");
            assert_eq!(response["total"], expected.len(), "{response}");
            assert_eq!(rows.len(), expected.len(), "{response}");
            assert!(expected.iter().all(|row| rows.contains(row)), "{response}");
            let versions = match index {
                0 => json!({(caller):10,(java):21}),
                1 => json!({(caller):11,(java):21}),
                _ => json!({(caller):11}),
            };
            assert_eq!(response["draftVersions"], versions);
            assert_eq!(response["savedFiles"], json!({}));
        }
        source_matches(&root.join(peer), peer_saved).unwrap();
    } else if java_drafts {
        for (index, response) in references.iter().enumerate() {
            let returned = response["references"].as_array().unwrap();
            assert_eq!(response["sameModuleJavaDraftCallersAnalyzed"], true, "{response}");
            assert_eq!(response["complete"], false, "{response}");
            assert_eq!(response["total"], if index == 0 { 3 } else { 2 }, "{response}");
            assert_eq!(returned.len(), if index == 0 { 3 } else { 2 }, "{response}");
            assert!(kotlin_references.iter().all(|row| returned.contains(row)), "{response}");
            assert_eq!(returned.contains(&json!({"path":java,"range":range(position(&java_draft, 2))})),
                index == 0, "{response}");
            assert_eq!(response["draftVersions"], if index == 0 { json!({(java):21}) } else { json!({}) });
            assert_eq!(response["savedFiles"], json!({(caller):calls}));
        }
        source_matches(&root.join(peer), peer_saved).unwrap();
    } else {
        let references = &references[0];
        let returned = references["references"].as_array().unwrap();
        if query == SavedCompanionQuery::References {
            assert_eq!(references["total"], 3, "{references}");
            assert_eq!(references["complete"], false);
            assert_eq!(references["truncated"], false);
            for expected in kotlin_references.into_iter()
                .chain([json!({"path":java,"range":range(position(java_source, 2))})])
            {
                assert!(returned.contains(&expected), "Missing {expected}: {references}");
            }
            assert_eq!(references["savedFiles"], json!({(caller):calls,(java):java_source}));
        } else {
            assert_eq!(returned.iter()
                .filter(|location| location["path"] == caller)
                .cloned().collect::<Vec<_>>(), kotlin_references);
        }
    }
    for (path, content) in [(caller, calls), (target, answer), (java, java_source)] {
        source_matches(&root.join(path), content).unwrap();
    }
    if let Some(bytes) = class_bytes {
        assert_eq!(std::fs::read(compiled_class).unwrap(), bytes);
    } else {
        assert!(!root.join("app/target").exists());
    }
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
#[ignore = "requires a packaged RefactorKit daemon, JDK 21 and offline Maven Kotlin dependencies"]
fn resolves_kotlin_extension_definitions_and_usages_in_a_mixed_maven_source_set() {
    check_kotlin_extension_navigation(false);
}

#[test]
#[ignore = "requires a packaged RefactorKit daemon, JDK 21 and an offline Gradle Kotlin project template"]
fn resolves_kotlin_extension_definitions_and_usages_in_a_mixed_gradle_source_set() {
    check_kotlin_extension_navigation(true);
}

fn check_kotlin_extension_navigation(gradle: bool) {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let (template_key, build_inputs): (_, &[&str]) = if gradle {
        ("IDE_KOTLIN_MIXED_GRADLE_PROJECT", &["settings.gradle", "gradle.properties", "app/build.gradle"])
    } else {
        ("IDE_KOTLIN_MIXED_MAVEN_PROJECT", &["pom.xml", "app/pom.xml"])
    };
    let template = PathBuf::from(std::env::var_os(template_key).unwrap());
    let sdk = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap()).unwrap();
    let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    let workspace = std::env::temp_dir().join(format!("ide-kotlin-extensions-{}-{nonce}", std::process::id()));
    let kotlin_root = workspace.join("app/src/main/kotlin/pkg");
    let java_root = workspace.join("app/src/main/java/pkg");
    std::fs::create_dir_all(&kotlin_root).unwrap();
    std::fs::create_dir_all(&java_root).unwrap();
    let workspace = workspace.canonicalize().unwrap();
    for path in build_inputs {
        std::fs::copy(template.join(path), workspace.join(path)).unwrap();
    }
    let destination = "app/src/main/kotlin/pkg/Extensions.kt";
    let source = "app/src/main/kotlin/pkg/ExtensionUses.kt";
    let definitions = concat!(
        "package pkg\n",
        "fun String.renderExtension(): String = this + Runner.tag()\n",
        "fun Int.renderExtension(): String = toString()\n",
        "fun renderExtension(value: Boolean): String = value.toString()\n",
        "class Member { fun renderExtension(): String = \"member\" }\n",
    );
    let saved = concat!(
        "package pkg\n",
        "fun first(): String = /* 😀 */ \"s\".renderExtension()\n",
        "fun second(): String = \"other\".renderExtension()\n",
        "fun integer(): String = 7.renderExtension()\n",
        "fun member(): String = Member().renderExtension()\n",
        "fun ordinary(): String = renderExtension(true)\n",
    );
    let java = "package pkg; public class Runner { public static String tag() { return \"java\"; } }\n";
    std::fs::write(workspace.join(destination), definitions).unwrap();
    std::fs::write(workspace.join(source), saved).unwrap();
    std::fs::write(java_root.join("Runner.java"), java).unwrap();
    let mut request: Request = serde_json::from_value(json!({
        "workspaceId":"workspace","workspaceGeneration":1,"requestId":"extension-navigation",
        "projectPath":".","sdkHome":sdk,
        "mavenRepository":if gradle { String::new() } else { std::env::var("IDE_KOTLIN_MIXED_MAVEN_REPOSITORY").unwrap() },
        "activeMavenProfiles":[],"inactiveMavenProfiles":[],
        "path":source,"text":saved,
    })).unwrap();
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let position = |text: &str, line: usize| {
        let row = text.lines().nth(line).unwrap();
        Position { line: line as u64, character: row[..row.find("renderExtension").unwrap()].encode_utf16().count() as u64 }
    };
    let mut session = spawn_session(&request.workspace_id, 1, &workspace).unwrap();
    if gradle {
        let executable = std::env::var("IDE_JAVA_CONTEXT_TEST_GRADLE").unwrap();
        let user_home = std::env::var("IDE_KOTLIN_MIXED_GRADLE_USER_HOME").unwrap();
        let opened = session_call(&mut session, "project.open", json!({
            "root":workspace,"resolveDependencies":false,
        })).unwrap();
        let sync = session_call_until_shutdown(&mut session, "project.sync", json!({
            "buildSystem":"gradle","expectedSnapshotHash":opened["snapshotHash"],
            "sdkHome":sdk,"gradleExecutable":executable,"gradleUserHome":user_home,
            "gradleRuntimeHome":sdk,"allowBuildExecution":true,"projectProperties":{},
        }), Duration::from_secs(135), &SHUTDOWN).unwrap();
        assert_eq!(sync["status"], "synchronized", "{sync}");
        let summary = session_call(&mut session, "project.summary", json!({})).unwrap();
        let context = session_call(&mut session, "project.context.aggregate", json!({
            "sdkHome":sdk,"expectedSnapshotHash":summary["snapshotHash"],
        })).unwrap();
        assert_eq!(context["status"], "available", "{context}");
        assert_eq!(context["snapshotHash"], summary["snapshotHash"]);
        let identities: Vec<_> = context["sdk"].as_array().unwrap().iter()
            .map(|sdk| sdk["identitySha256"].clone()).collect();
        request.gradle_context = Some(serde_json::from_value(json!({
            "projectPath":".","sdkHome":sdk,"mavenRepository":"","activeMavenProfiles":[],
            "inactiveMavenProfiles":[],"snapshotHash":context["snapshotHash"],
            "contextHash":context["contextHash"],"contextSchemaVersion":context["schemaVersion"],
            "platformIdentities":identities,"gradle":{
                "executable":executable,"userHome":user_home,"gradleRuntimeHome":sdk,"projectProperties":{},
            },
        })).unwrap());
    }
    let mut run = |query: &dyn Fn(&mut Session) -> Result<Value, String>| {
        let result = query(&mut session);
        let stopped = session_call(&mut session, "kotlin.semantic.stop", json!({}))?;
        assert_eq!(stopped["languageId"], "kotlin", "{stopped}");
        result
    };
    let changed = saved.replace("\"other\".renderExtension()", "21.renderExtension()");
    let saved_definition = run(&|session| {
        read_definition(session, &request, source, toolchain.clone(), position(saved, 1), None)
            .map_err(Into::into)
    });
    let saved_references = run(&|session| {
        read_references(session, &request, source, toolchain.clone(), position(saved, 1), None).map_err(Into::into)
    });
    let mut draft_query = |kind, line| run(&|session| {
        read_draft(session, &request, source, toolchain.clone(), Draft {
            kind: match kind { "definition" => DraftKind::Definition, _ => DraftKind::References },
            text: changed.clone(), version: 12,
            position: Some(position(&changed, line)), companions: Vec::new(),
        })
    });
    let draft_definition = draft_query("definition", 2);
    let draft_references = draft_query("references", 1);
    let moved = definitions.replacen("\n", "\n\n\n", 1);
    let previous_root = std::env::var_os(crate::workspace::WORKSPACE_ROOT_ENV);
    std::env::set_var(crate::workspace::WORKSPACE_ROOT_ENV, &workspace);
    let companion_definition = run(&|session| {
        read_draft(session, &request, source, toolchain.clone(), Draft {
            kind: DraftKind::Definition, text: saved.into(), version: 12,
            position: Some(position(saved, 1)),
            companions: vec![Document {
                path: destination.into(), version: 13, text: moved.clone(),
            }],
        })
    });
    if let Some(previous_root) = previous_root {
        std::env::set_var(crate::workspace::WORKSPACE_ROOT_ENV, previous_root);
    } else {
        std::env::remove_var(crate::workspace::WORKSPACE_ROOT_ENV);
    }
    terminate(&mut session.child);
    let (Ok(saved_definition), Ok(saved_references), Ok(draft_definition), Ok(draft_references)) =
        (&saved_definition, &saved_references, &draft_definition, &draft_references)
    else {
        panic!("saved definition {saved_definition:?}, saved references {saved_references:?}, draft definition {draft_definition:?}, draft references {draft_references:?}");
    };
    let range = |point: Position| json!({
        "start":{"line":point.line,"character":point.character},
        "end":{"line":point.line,"character":point.character + "renderExtension".len() as u64},
    });
    assert_eq!(saved_definition["location"]["path"], destination);
    assert_eq!(saved_definition["location"]["range"], range(position(definitions, 1)));
    assert_eq!(saved_definition["location"]["savedText"], definitions);
    assert_eq!(draft_definition["location"]["path"], destination);
    assert_eq!(draft_definition["location"]["range"], range(position(definitions, 2)));
    assert_eq!(draft_definition["location"]["savedText"], definitions);
    assert_eq!(draft_definition["version"], 12);
    let companion_definition = companion_definition.expect("definition from the clean caller");
    assert_eq!(companion_definition["location"]["path"], destination);
    assert_eq!(companion_definition["location"]["range"], range(position(&moved, 3)));
    assert_eq!(companion_definition["location"]["version"], 13);
    assert!(companion_definition["location"].get("savedText").is_none());
    assert_eq!(saved_references["references"], json!([
        {"path":source,"range":range(position(saved, 1))},
        {"path":source,"range":range(position(saved, 2))},
    ]));
    assert_eq!(draft_references["references"], json!([{"path":source,"range":range(position(&changed, 1))}]));
    assert_eq!(draft_references["draftVersions"], json!({(source):12}));
    source_matches(&workspace.join(source), saved).unwrap();
    source_matches(&workspace.join(destination), definitions).unwrap();
    source_matches(&java_root.join("Runner.java"), java).unwrap();
    assert!(!workspace.join("app/target").exists());
    assert!(!workspace.join("app/build").exists());
    std::fs::remove_dir_all(&workspace).unwrap();
}

#[test]
#[ignore = "requires a packaged RefactorKit daemon and the compiled mixed Maven references reactor"]
fn reads_kotlin_usages_with_saved_java_and_kotlin_bytes() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let project =
        std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_REFERENCES_MAVEN_PROJECT").unwrap())
            .unwrap();
    let sdk = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap())
        .unwrap();
    let source = "app/src/main/kotlin/pkg/Greeter.kt";
    let request = Request {
        workspace_id: "kotlin-test".into(),
        workspace_generation: 1,
        project_path: ".".into(),
        sdk_home: sdk.to_string_lossy().into_owned(),
        maven_repository: std::env::var("IDE_KOTLIN_MIXED_MAVEN_REPOSITORY").unwrap(),
        active_maven_profiles: vec![],
        inactive_maven_profiles: vec![],
        request_id: "kotlin-mixed-references".into(),
        path: source.into(),
        text: read_saved_source(&project.join(source)).unwrap(),
        gradle_context: None,
    };
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let mut session = spawn_session(&request.workspace_id, 1, &project).unwrap();
    let result = read_references(
        &mut session,
        &request,
        source,
        toolchain,
        Position {
            line: 2,
            character: 19,
        },
        None,
    );
    terminate(&mut session.child);
    let result = result.unwrap();
    assert_eq!(result["complete"], false);
    assert_eq!(result["total"], 3);
    let rows = result["references"].as_array().unwrap();
    assert_eq!(rows.len(), 3);
    for (row, (path, line, character)) in rows.iter().zip([
        ("app/src/main/java/pkg/Runner.java", 3, 60),
        (source, 3, 29),
        ("consumer/src/main/java/other/Consumer.java", 0, 117),
    ]) {
        assert_eq!(row["path"], path);
        assert_eq!(
            row["range"],
            json!({
                "start": {"line": line, "character": character},
                "end": {"line": line, "character": character + 7},
            })
        );
        assert_eq!(
            result["savedFiles"][path],
            read_saved_source(&project.join(path)).unwrap()
        );
    }
}

#[test]
#[ignore = "requires a packaged RefactorKit daemon and the offline mixed Maven type-definition fixture"]
fn opens_inferred_kotlin_source_types_with_packaged_daemon() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let project = PathBuf::from(std::env::var_os("IDE_KOTLIN_TYPE_DEFINITION_MAVEN_PROJECT").unwrap())
        .canonicalize().unwrap();
    let sdk = PathBuf::from(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap())
        .canonicalize().unwrap();
    let file = "app/src/main/kotlin/fixture/AppSymbols.kt";
    let target = "app/src/main/kotlin/fixture/Answer.kt";
    let saved = read_saved_source(&project.join(file)).unwrap();
    let declaration = read_saved_source(&project.join(target)).unwrap();
    let request: Request = serde_json::from_value(json!({
        "workspaceId": "kotlin-type-definition", "workspaceGeneration": 1,
        "requestId": "type-definition", "projectPath": ".", "sdkHome": sdk,
        "mavenRepository": std::env::var("IDE_KOTLIN_MIXED_MAVEN_REPOSITORY").unwrap(),
        "activeMavenProfiles": [], "inactiveMavenProfiles": [],
        "path": file, "text": saved,
    })).unwrap();
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let mut session = spawn_session(&request.workspace_id, 1, &project).unwrap();
    let position = || {
        let (before, _) = saved.lines().nth(4).unwrap().rsplit_once("answer").unwrap();
        Position { line: 4, character: before.encode_utf16().count() as u64 }
    };
    let saved_result = read_expression_type_definition(
        &mut session, &request, file, toolchain.clone(), position(), None, None,
    );
    let overlay = TypeDefinitionDraft {
        text: saved.replace("= InferredAnswer()", "= OtherAnswer()"), version: 3, companions: vec![],
    };
    let draft_result = read_expression_type_definition(
        &mut session, &request, file, toolchain, position(), Some(overlay), None,
    );
    terminate(&mut session.child);
    for (result, (line, character, width)) in [(saved_result, (2, 15, 14)), (draft_result, (3, 6, 11))] {
        let result = result.unwrap();
        assert_eq!(result["location"], json!({
            "path":target, "savedText":declaration, "range":{
                "start":{"line":line,"character":character},"end":{"line":line,"character":character+width},
            },
        }));
    }
    source_matches(&project.join(file), &saved).unwrap();
    source_matches(&project.join(target), &declaration).unwrap();
    assert!(!project.join("app/target").exists());
}

#[test]
#[ignore = "requires a packaged RefactorKit daemon and the offline Maven reactor for upstream type definitions"]
fn opens_inferred_upstream_kotlin_source_types_with_packaged_daemon() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let project = PathBuf::from(std::env::var_os("IDE_KOTLIN_TYPE_DEFINITION_MAVEN_PROJECT").unwrap())
        .canonicalize().unwrap();
    let sdk = PathBuf::from(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap())
        .canonicalize().unwrap();
    let file = "app/src/main/kotlin/fixture/AppSymbols.kt";
    let target = "upstream/src/main/kotlin/upstream/LibrarySymbols.kt";
    let saved = read_saved_source(&project.join(file)).unwrap();
    let declaration = read_saved_source(&project.join(target)).unwrap();
    let request: Request = serde_json::from_value(json!({
        "workspaceId": "kotlin-upstream-type-definition", "workspaceGeneration": 1,
        "requestId": "upstream-type-definition", "projectPath": ".", "sdkHome": sdk,
        "mavenRepository": std::env::var("IDE_KOTLIN_MIXED_MAVEN_REPOSITORY").unwrap(),
        "activeMavenProfiles": [], "inactiveMavenProfiles": [],
        "path": file, "text": saved,
    })).unwrap();
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let mut session = spawn_session(&request.workspace_id, 1, &project).unwrap();
    let position = || {
        let (before, _) = saved.lines().nth(9).unwrap().rsplit_once("answer").unwrap();
        Position { line: 9, character: before.encode_utf16().count() as u64 }
    };
    let saved_result = read_expression_type_definition(
        &mut session, &request, file, toolchain.clone(), position(), None, None,
    );
    let overlay = TypeDefinitionDraft {
        text: saved.replace("= upstream.RemoteAnswer()", "= upstream.AlternateAnswer()"),
        version: 3, companions: vec![],
    };
    let draft_result = read_expression_type_definition(
        &mut session, &request, file, toolchain, position(), Some(overlay), None,
    );
    terminate(&mut session.child);
    for (result, (line, width)) in [(saved_result, (3, 12)), (draft_result, (4, 15))] {
        let result = result.unwrap();
        assert_eq!(result["location"], json!({
            "path":target, "savedText":declaration, "range":{
                "start":{"line":line,"character":15},"end":{"line":line,"character":15+width},
            },
        }));
    }
    source_matches(&project.join(file), &saved).unwrap();
    source_matches(&project.join(target), &declaration).unwrap();
    assert!(!project.join("upstream/target").exists());
}

#[test]
#[ignore = "requires the packaged draft dependency expression-type provider and the offline Maven reactor"]
fn opens_inferred_kotlin_type_in_a_draft_dependency_with_packaged_daemon() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let project = PathBuf::from(std::env::var_os("IDE_KOTLIN_TYPE_DEFINITION_MAVEN_PROJECT").unwrap())
        .canonicalize().unwrap();
    let sdk = PathBuf::from(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap())
        .canonicalize().unwrap();
    let file = "app/src/main/kotlin/fixture/AppSymbols.kt";
    let target = "upstream/src/main/kotlin/upstream/LibrarySymbols.kt";
    let factory = "upstream/src/main/kotlin/upstream/Factories.kt";
    let saved = read_saved_source(&project.join(file)).unwrap();
    let declaration = read_saved_source(&project.join(target)).unwrap();
    let factory_text = read_saved_source(&project.join(factory)).unwrap();
    let request: Request = serde_json::from_value(json!({
        "workspaceId": "kotlin-draft-dependency-type-definition", "workspaceGeneration": 1,
        "requestId": "draft-dependency-type-definition", "projectPath": ".", "sdkHome": sdk,
        "mavenRepository": std::env::var("IDE_KOTLIN_MIXED_MAVEN_REPOSITORY").unwrap(),
        "activeMavenProfiles": [], "inactiveMavenProfiles": [],
        "path": file, "text": saved,
    })).unwrap();
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let mut session = spawn_session(&request.workspace_id, 1, &project).unwrap();
    let (before, _) = saved.lines().nth(9).unwrap().rsplit_once("answer").unwrap();
    let position = Position { line: 9, character: before.encode_utf16().count() as u64 };
    let overlay = TypeDefinitionDraft {
        text: saved.clone(), version: 3,
        companions: vec![
            Document { path: target.into(), version: 6, text: declaration.replace(
                "class /* 😀 */ AlternateAnswer : RemoteValue",
                "\n\nclass /* 😀 */ AlternateAnswer(val marker: Int) : RemoteValue",
            ) },
            Document { path: factory.into(), version: 5, text: factory_text.replace("RemoteAnswer()", "AlternateAnswer(43)") },
        ],
    };
    let result = read_expression_type_definition(
        &mut session, &request, file, toolchain, position, Some(overlay), None,
    );
    terminate(&mut session.child);
    let result = result.unwrap();
    assert_eq!(result["version"], 3);
    assert_eq!(result["location"], json!({
        "path":target, "version":6, "range":{
            "start":{"line":6,"character":15},"end":{"line":6,"character":30},
        },
    }));
    source_matches(&project.join(file), &saved).unwrap();
    source_matches(&project.join(target), &declaration).unwrap();
    source_matches(&project.join(factory), &factory_text).unwrap();
}

#[test]
#[ignore = "requires the packaged Java expression-type provider and the offline mixed Maven fixture"]
fn opens_inferred_java_source_types_from_kotlin_with_packaged_daemon() {
    check_java_expression_type_definition(false);
}

#[test]
#[ignore = "requires the packaged upstream Java expression-type provider and the offline Maven reactor"]
fn opens_inferred_upstream_java_source_types_from_kotlin_with_packaged_daemon() {
    check_java_expression_type_definition(true);
}

#[test]
#[ignore = "requires the packaged mixed-draft provider and the offline Maven fixture as IDE_WORKSPACE_ROOT"]
fn opens_inferred_java_draft_type_from_kotlin_with_packaged_daemon() {
    check_java_draft_expression_type_definition(false);
}

#[test]
#[ignore = "requires the packaged mixed TEST draft provider and the offline Maven fixture as IDE_WORKSPACE_ROOT"]
fn opens_inferred_java_test_draft_type_from_kotlin_with_packaged_daemon() {
    check_java_draft_expression_type_definition(true);
}

#[test]
#[ignore = "requires the packaged attachment provider and the offline Maven fixture as IDE_WORKSPACE_ROOT"]
fn opens_attached_types_inferred_from_kotlin_expressions_with_packaged_daemon() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let project = canonical_workspace().unwrap();
    let sdk = PathBuf::from(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap())
        .canonicalize().unwrap();
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    for file in ["app/src/main/kotlin/fixture/AppSymbols.kt", "app/src/test/kotlin/fixture/TestSymbols.kt"] {
        let saved = read_saved_source(&project.join(file)).unwrap();
        let request: Request = serde_json::from_value(json!({
            "workspaceId": "kotlin-attached-type-definition", "workspaceGeneration": 1,
            "requestId": "attached-type-definition", "projectPath": ".", "sdkHome": sdk,
            "mavenRepository": std::env::var("IDE_KOTLIN_MIXED_MAVEN_REPOSITORY").unwrap(),
            "activeMavenProfiles": [], "inactiveMavenProfiles": [],
            "path": file, "text": saved,
        })).unwrap();
        let mut session = spawn_session(&request.workspace_id, 1, &project).unwrap();
        let position = |text: &str| {
            let (prefix, _) = text.lines().nth(3).unwrap().rsplit_once("answer").unwrap();
            Position { line: 3, character: prefix.encode_utf16().count() as u64 }
        };
        let kotlin = read_expression_type_definition(&mut session, &request, file, toolchain.clone(),
            position(&saved), None, None).unwrap();
        let draft = saved.replace("example.attachment.makeAnswer()", "example.attachment.JavaAnswer.create()");
        let java = read_expression_type_definition(&mut session, &request, file, toolchain.clone(), position(&draft),
            Some(TypeDefinitionDraft { text: draft, version: 5, companions: vec![] }), None).unwrap();
        terminate(&mut session.child);
        assert_eq!(java["kind"], "typeDefinition");
        assert_eq!(java["version"], 5);
        for (result, (entry, scheme, start, end)) in [
            (kotlin, ("KotlinAnswer.kt", "refactorkit-kotlin-source://", 15, 27)),
            (java, ("JavaAnswer.java", "refactorkit-java-source://", 23, 33)),
        ] {
            assert!(result["location"].is_null());
            let attachment = &result["dependencySource"];
            assert!(attachment["uri"].as_str().unwrap().starts_with(scheme));
            assert_eq!(attachment["sourceEntry"], format!("example/attachment/{entry}"));
            assert_eq!(attachment["range"], json!({
                "start":{"line":2,"character":start}, "end":{"line":2,"character":end},
            }));
        }
        source_matches(&project.join(file), &saved).unwrap();
    }
}

#[test]
#[ignore = "requires the packaged platform source provider and an offline Maven fixture as IDE_WORKSPACE_ROOT"]
fn opens_jdk_types_inferred_from_kotlin_with_packaged_daemon() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let project = canonical_workspace().unwrap();
    let sdk = PathBuf::from(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap())
        .canonicalize().unwrap();
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    for file in ["app/src/main/kotlin/fixture/AppSymbols.kt", "app/src/test/kotlin/fixture/TestSymbols.kt"] {
        let saved = read_saved_source(&project.join(file)).unwrap();
        let request: Request = serde_json::from_value(json!({
            "workspaceId": "kotlin-platform-type-definition", "workspaceGeneration": 1,
            "requestId": "platform-type-definition", "projectPath": ".", "sdkHome": sdk,
            "mavenRepository": std::env::var("IDE_KOTLIN_MIXED_MAVEN_REPOSITORY").unwrap(),
            "activeMavenProfiles": [], "inactiveMavenProfiles": [],
            "path": file, "text": saved,
        })).unwrap();
        let mut session = spawn_session(&request.workspace_id, 1, &project).unwrap();
        let position = |text: &str| {
            let (prefix, _) = text.lines().nth(5).unwrap().rsplit_once("stream").unwrap();
            Position { line: 5, character: prefix.encode_utf16().count() as u64 }
        };
        let initial = read_expression_type_definition(&mut session, &request, file, toolchain.clone(),
            position(&saved), None, None);
        let draft = saved.replace("ByteArrayInputStream(byteArrayOf(1))", "StringReader(\"x\")");
        let edited = read_expression_type_definition(&mut session, &request, file, toolchain.clone(),
            position(&draft), Some(TypeDefinitionDraft { text: draft, version: 5, companions: vec![] }), None);
        terminate(&mut session.child);
        let edited = edited.unwrap();
        assert_eq!(edited["kind"], "typeDefinition");
        assert_eq!(edited["version"], 5);
        for (result, name) in [(initial.unwrap(), "ByteArrayInputStream"), (edited, "StringReader")] {
            assert!(result["location"].is_null());
            assert!(result["dependencySource"].is_null());
            let source = &result["platformSource"];
            let association = &source["association"];
            assert_eq!(association["readOnly"], true);
            assert_eq!(association["platformModule"], "java.base");
            assert_eq!(association["platformRelease"], 21);
            assert_eq!(association["jvmIdentity"]["ownerBinaryName"], format!("java.io.{name}"));
            assert_eq!(association["sourceEntry"], format!("java.base/java/io/{name}.java"));
            assert!(association["resourceUri"].as_str().unwrap().starts_with("refactorkit-java-platform-source://"));
            let content = source["content"].as_str().unwrap();
            let range = checked_source_range(content, &source["range"], true).unwrap();
            assert!(definition_range_matches_name(content, &range.start, &range.end, name));
        }
        source_matches(&project.join(file), &saved).unwrap();
    }
}

fn check_java_draft_expression_type_definition(test: bool) {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let project = canonical_workspace().unwrap();
    let sdk = PathBuf::from(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap())
        .canonicalize().unwrap();
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let (file, peer, java_folder, type_name) = if test {
        ("app/src/test/kotlin/fixture/TestSymbols.kt", "app/src/test/java/fixture/TestPeer.java",
            "app/src/test/java/fixture", "TestOtherAnswer")
    } else {
        ("app/src/main/kotlin/fixture/AppSymbols.kt", "app/src/main/java/fixture/Peer.java",
            "app/src/main/java/fixture", "OtherAnswer")
    };
    let target = format!("{java_folder}/{type_name}.java");
    let saved = read_saved_source(&project.join(file)).unwrap();
    let saved_peer = read_saved_source(&project.join(peer)).unwrap();
    let saved_target = read_saved_source(&project.join(&target)).unwrap();
    let peer_text = saved_peer.replace(
        "JavaAnswer answer() { return new JavaAnswer(); }",
        &format!("{type_name} answer() {{ return new {type_name}(43); }}"),
    );
    assert_ne!(peer_text, saved_peer);
    let request: Request = serde_json::from_value(json!({
        "workspaceId": "kotlin-java-draft-type-definition", "workspaceGeneration": 1,
        "requestId": "mixed-type-definition", "projectPath": ".", "sdkHome": sdk,
        "mavenRepository": std::env::var("IDE_KOTLIN_MIXED_MAVEN_REPOSITORY").unwrap(),
        "activeMavenProfiles": [], "inactiveMavenProfiles": [],
        "path": file, "text": saved,
    })).unwrap();
    let mut session = spawn_session(&request.workspace_id, 1, &project).unwrap();
    let (before, _) = saved.lines().nth(3).unwrap().rsplit_once("answer").unwrap();
    let result = read_expression_type_definition(
        &mut session, &request, file, toolchain,
        Position { line: 3, character: before.encode_utf16().count() as u64 },
        Some(TypeDefinitionDraft { text: saved.clone(), version: 5, companions: vec![
            Document { path: peer.into(), version: 9, text: peer_text },
            Document { path: target.clone(), version: 11, text: format!("\n\n{saved_target}") },
        ] }), None,
    );
    terminate(&mut session.child);
    assert_eq!(result.unwrap()["location"], json!({
        "path": target, "version": 11, "range": {
            "start": {"line": 4, "character": 23}, "end": {"line": 4, "character": 23 + type_name.len()},
        },
    }));
    source_matches(&project.join(file), &saved).unwrap();
    source_matches(&project.join(peer), &saved_peer).unwrap();
    source_matches(&project.join(target), &saved_target).unwrap();
}

fn check_java_expression_type_definition(upstream: bool) {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let project = PathBuf::from(std::env::var_os("IDE_KOTLIN_TYPE_DEFINITION_MAVEN_PROJECT").unwrap())
        .canonicalize().unwrap();
    let sdk = PathBuf::from(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap())
        .canonicalize().unwrap();
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    for file in ["app/src/main/kotlin/fixture/AppSymbols.kt", "app/src/test/kotlin/fixture/TestSymbols.kt"] {
        let saved = read_saved_source(&project.join(file)).unwrap();
        let request: Request = serde_json::from_value(json!({
            "workspaceId": "kotlin-java-type-definition", "workspaceGeneration": 1,
            "requestId": "java-type-definition", "projectPath": ".", "sdkHome": sdk,
            "mavenRepository": std::env::var("IDE_KOTLIN_MIXED_MAVEN_REPOSITORY").unwrap(),
            "activeMavenProfiles": [], "inactiveMavenProfiles": [],
            "path": file, "text": saved,
        })).unwrap();
        let mut session = spawn_session(&request.workspace_id, 1, &project).unwrap();
        let position = |text: &str| {
            let (before, _) = text.lines().nth(3).unwrap().rsplit_once("answer").unwrap();
            Position { line: 3, character: before.encode_utf16().count() as u64 }
        };
        let saved_answer = read_expression_type_definition(
            &mut session, &request, file, toolchain.clone(), position(&saved), None, None,
        );
        let text = if upstream {
            saved.replace("remote.JavaFactory.answer()", "remote.JavaFactory.other()")
        } else {
            saved.replace("Peer.answer()", "Peer.other()")
        };
        let draft_position = position(&text);
        let draft_answer = read_expression_type_definition(
            &mut session, &request, file, toolchain.clone(), draft_position,
            Some(TypeDefinitionDraft { text, version: 5, companions: vec![] }), None,
        );
        terminate(&mut session.child);
        for (result, (name, start, end)) in [(saved_answer, ("JavaAnswer", 22, 32)), (draft_answer, ("OtherAnswer", 23, 34))] {
            let folder = if upstream { "upstream/src/main/java/remote" } else { "app/src/main/java/fixture" };
            let target = format!("{folder}/{name}.java");
            assert_eq!(result.unwrap()["location"], json!({
                "path":target, "savedText":read_saved_source(&project.join(&target)).unwrap(), "range":{
                    "start":{"line":2,"character":start},"end":{"line":2,"character":end},
                },
            }));
        }
        source_matches(&project.join(file), &saved).unwrap();
    }
}

#[test]
#[ignore = "requires packaged Kotlin-to-Java overlay definitions and an offline Maven template"]
fn kotlin_f12_opens_the_bound_java_overload_in_saved_and_draft_sources() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    for warm in [false, true] {
        check_java_overlay_navigation(warm, false);
    }
}

#[test]
#[ignore = "requires packaged Kotlin-to-Java overlay references and an offline Maven template"]
fn kotlin_find_usages_tracks_java_overloads_in_saved_and_draft_sources() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    for warm in [false, true] {
        check_java_overlay_navigation(warm, true);
    }
}

fn check_java_overlay_navigation(warm: bool, references: bool) {
    use std::fs;

    let template = PathBuf::from(std::env::var_os("IDE_KOTLIN_MIXED_MAVEN_PROJECT").unwrap());
    let sdk = fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap()).unwrap();
    let repository = std::env::var("IDE_KOTLIN_MIXED_MAVEN_REPOSITORY").unwrap();
    let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    let root = std::env::temp_dir().join(format!("ide-kotlin-java-overlay-{}-{nonce}", std::process::id()));
    let caller = "app/src/main/kotlin/pkg/Calls.kt";
    let target = "app/src/main/java/pkg/Target.java";
    let helper = "app/src/main/java/pkg/Input.java";
    let kotlin_peer = "app/src/main/kotlin/pkg/Peer.kt";
    let java_peer = "app/src/main/java/pkg/Peer.java";
    fs::create_dir_all(root.join(caller).parent().unwrap()).unwrap();
    fs::create_dir_all(root.join(target).parent().unwrap()).unwrap();
    let root = root.canonicalize().unwrap();
    for path in ["pom.xml", "app/pom.xml"] {
        fs::copy(template.join(path), root.join(path)).unwrap();
    }
    let calls = "package pkg\nval result = /* 😀 */ Target.label(Input.value())\n";
    let java = concat!(
        "package pkg;\npublic final class Target {\n",
        "    public static String /* 😀 */ label(int value) { return \"int\"; }\n",
        "    public static String /* 😀 */ label(String value) { return value; }\n",
        "}\n",
    );
    let input = "package pkg; public final class Input { public static int value() { return 7; } }\n";
    let peer_kt = concat!(
        "package pkg\nimport pkg.Target.label as viaLabel\n",
        "val asInt = viaLabel(42)\nval asString = /* 😀 */ viaLabel(\"saved\")\n",
    );
    let peer_java = concat!(
        "package pkg;\npublic class Peer {\n",
        "  String fromInt() { return Target.label(9); }\n",
        "  String fromString() { return /* 😀 */ Target.label(\"saved\"); }\n",
        "  String label(String value) { return value; }\n",
        "  String decoy() { return label(\"ordinary\"); }\n",
        "}\n",
    );
    let sources = [(caller, calls), (target, java), (helper, input), (kotlin_peer, peer_kt), (java_peer, peer_java)];
    for (path, text) in sources {
        fs::write(root.join(path), text).unwrap();
    }
    let compiled = ["Target.class", "Input.class", "CallsKt.class", "Peer.class", "PeerKt.class"]
        .map(|name| root.join("app/target/classes/pkg").join(name));
    let before = if warm {
        let output = std::process::Command::new(std::env::var_os("IDE_KOTLIN_EXTENSION_RENAME_MAVEN").unwrap())
            .env("JAVA_HOME", &sdk).current_dir(&root)
            .args(["-o", "-q", &format!("-Dmaven.repo.local={repository}"), "compile"])
            .output().unwrap();
        assert!(output.status.success(), "{}\n{}", String::from_utf8_lossy(&output.stdout), String::from_utf8_lossy(&output.stderr));
        Some(compiled.each_ref().map(|path| fs::read(path).unwrap()))
    } else { None };
    let mut request: Request = serde_json::from_value(json!({
        "workspaceId":"kotlin-java-overlay","workspaceGeneration":1,"requestId":"java-overlay-definition",
        "projectPath":".","sdkHome":sdk,"mavenRepository":repository,"activeMavenProfiles":[],
        "inactiveMavenProfiles":[],"path":caller,"text":calls,
    })).unwrap();
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let mut session = spawn_session(&request.workspace_id, 1, &root).unwrap();
    let workspace_env = crate::workspace::WORKSPACE_ROOT_ENV;
    let previous_root = std::env::var_os(workspace_env);
    std::env::set_var(workspace_env, &root);
    let dirty_calls = format!("\n{calls}");
    let int_input = format!("{input}// int draft\n");
    let string_input = input.replace("int value() { return 7;", "String value() { return \"draft\";");
    let moved_java = format!("\n\n{java}");
    let moved_peer = format!("\n{peer_java}");
    let updated_peer = moved_peer.replace("Target.label(\"saved\")", "Target.label(8)");
    let token_position = |text: &str, line: usize, token: &str| {
        let row = text.lines().nth(line).unwrap();
        let start = row.find(token).unwrap();
        Position { line: line as u64, character: row[..start].encode_utf16().count() as u64 }
    };
    let position = |text, line| token_position(text, line, "label");
    let result = (|| {
        let kotlin_only = read_draft(&mut session, &request, caller, toolchain.clone(), Draft {
            kind: DraftKind::Definition, text: dirty_calls.clone(), version: 6,
            position: Some(position(&dirty_calls, 2)), companions: vec![],
        })?;
        session_call(&mut session, "kotlin.semantic.stop", json!({}))?;
        let mut rows = Vec::new();
        let mut from_alias = None;
        for (index, (source, helper_text, line)) in [
            (calls, int_input.as_str(), 1),
            (calls, string_input.as_str(), 1),
            (dirty_calls.as_str(), string_input.as_str(), 2),
        ].into_iter().enumerate() {
            let mut companions = vec![Document {
                path: helper.into(), text: helper_text.into(), version: if index == 0 { 11 } else { 12 },
            }];
            if index == 2 {
                companions.push(Document { path: target.into(), text: moved_java.clone(), version: 21 });
            }
            if references && index > 0 {
                let (text, version) = if index == 1 { (&moved_peer, 31) } else { (&updated_peer, 32) };
                companions.push(Document { path: java_peer.into(), text: text.clone(), version });
            }
            request.request_id = format!("java-overlay-navigation-{index}");
            let alias_companions = (references && index == 1).then(|| companions.clone());
            rows.push(read_draft(&mut session, &request, caller, toolchain.clone(), Draft {
                kind: if references { DraftKind::References } else { DraftKind::Definition },
                text: source.into(), version: if index == 2 { 8 } else { 7 },
                position: Some(position(source, line)), companions,
            })?);
            session_call(&mut session, "kotlin.semantic.stop", json!({}))?;
            if let Some(companions) = alias_companions {
                request.path = kotlin_peer.into();
                request.text = peer_kt.into();
                request.request_id = "java-overlay-navigation-alias".into();
                from_alias = Some(read_draft(&mut session, &request, kotlin_peer, toolchain.clone(), Draft {
                    kind: DraftKind::References, text: peer_kt.into(), version: 14,
                    position: Some(token_position(peer_kt, 3, "viaLabel")), companions,
                })?);
                session_call(&mut session, "kotlin.semantic.stop", json!({}))?;
                request.path = caller.into();
                request.text = calls.into();
            }
        }
        Ok::<_, String>((kotlin_only, rows, from_alias))
    })();
    match previous_root {
        Some(path) => std::env::set_var(workspace_env, path),
        None => std::env::remove_var(workspace_env),
    }
    terminate(&mut session.child);
    let (kotlin_only, rows, from_alias) = result.unwrap_or_else(|error| panic!("warm={warm}: {error}"));
    let location = |path, text, line, token: &str| {
        let point = token_position(text, line, token);
        json!({"path":path,"range":{
            "start":{"line":point.line,"character":point.character},
            "end":{"line":point.line,"character":point.character+token.encode_utf16().count() as u64},
        }})
    };
    if references {
        let from_alias = from_alias.unwrap();
        let alias_references = from_alias["references"].as_array().unwrap();
        let qualified_references = rows[1]["references"].as_array().unwrap();
        assert_eq!(alias_references.len(), qualified_references.len());
        assert!(qualified_references.iter().all(|row| alias_references.contains(row)));
        assert_eq!(from_alias["sameModuleJavaMethodReferencesAnalyzed"], true);
        assert_eq!(from_alias["draftVersions"][kotlin_peer], 14);
        assert_eq!(from_alias["savedFiles"][caller], calls);
        for (index, row) in rows.iter().enumerate() {
            let mut expected = vec![
                if index == 2 { location(caller, &dirty_calls, 2, "label") } else { location(caller, calls, 1, "label") },
                location(kotlin_peer, peer_kt, if index == 0 { 2 } else { 3 }, "viaLabel"),
            ];
            if index == 0 { expected.push(location(java_peer, peer_java, 2, "label")); }
            if index == 1 { expected.push(location(java_peer, &moved_peer, 4, "label")); }
            assert_eq!(row["sameModuleJavaMethodReferencesAnalyzed"], true);
            assert_eq!(row["complete"], false);
            assert_eq!(row["total"], expected.len());
            let actual = row["references"].as_array().unwrap();
            assert_eq!(actual.len(), expected.len());
            assert!(expected.iter().all(|location| actual.contains(location)), "{row}");
            assert_eq!(row["savedFiles"][kotlin_peer], peer_kt);
            assert_eq!(row["draftVersions"][caller], if index == 2 { 8 } else { 7 });
            if index == 0 { assert_eq!(row["savedFiles"][java_peer], peer_java); }
            if index == 1 { assert_eq!(row["draftVersions"][java_peer], 31); }
        }
    } else {
        assert_eq!(kotlin_only["location"], rows[0]["location"]);
        for (index, line) in [2, 3, 5].into_iter().enumerate() {
            let mut expected = location(target, if index == 2 { &moved_java } else { java }, line, "label");
            if index == 2 { expected["version"] = json!(21); }
            else { expected["savedText"] = json!(java); }
            assert_eq!(rows[index]["location"], expected);
        }
    }
    for (path, text) in sources {
        assert_eq!(fs::read_to_string(root.join(path)).unwrap(), text);
    }
    if let Some(before) = before {
        assert_eq!(compiled.map(|path| fs::read(path).unwrap()), before);
    } else {
        assert!(!root.join("app/target").exists());
    }
    fs::remove_dir_all(root).unwrap();
}

#[test]
#[ignore = "requires a packaged daemon and a Maven fixture with reciprocal TEST calls"]
fn reads_reciprocal_test_assistance_and_import_from_the_packaged_daemon() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let sdk = PathBuf::from(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap())
        .canonicalize().unwrap();
    let root = PathBuf::from(std::env::var_os("IDE_KOTLIN_RECIPROCAL_TEST_ASSISTANCE_PROJECT").unwrap())
        .canonicalize().unwrap();
    let repository = std::env::var("IDE_KOTLIN_MIXED_MAVEN_REPOSITORY").unwrap();
    let source = "app/src/test/kotlin/fixture/FriendTest.kt";
    let bridge = "app/src/test/java/fixture/TestPeer.java";
    let kotlin = read_saved_source(&root.join(source)).unwrap();
    let java = read_saved_source(&root.join(bridge)).unwrap();
    let changed = java.replace("String label) { return count + label.length();",
        "CharSequence text) { return count + text.length() + 1;");
    assert_ne!(changed, java);
    let java_with_import_target = changed.replace(
        "public static int value(String",
        "public static int draftOnlyInspect(int count, CharSequence text) { return count + text.length(); }\n    public static int value(String",
    );
    assert_ne!(java_with_import_target, changed);
    let request: Request = serde_json::from_value(json!({
        "workspaceId":"reciprocal-test-assistance","workspaceGeneration":1,"requestId":"reciprocal-test-assistance",
        "projectPath":".","sdkHome":sdk,"mavenRepository":repository,"activeMavenProfiles":[],
        "inactiveMavenProfiles":[],"path":source,"text":kotlin,
    })).unwrap();
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let mut session = spawn_session(&request.workspace_id, 1, &root).unwrap();
    let workspace_env = crate::workspace::WORKSPACE_ROOT_ENV;
    let previous = std::env::var_os(workspace_env);
    std::env::set_var(workspace_env, &root);
    let results = (|| {
        let completion = kotlin.replace("TestPeer.inspect(", "TestPeer.ins(");
        let open = kotlin.replace("TestPeer.inspect(41, \"label\")", "TestPeer.inspect(41, )");
        let unqualified = kotlin.replace("TestPeer.inspect(", "draftOnlyInspect(");
        let mut rows = Vec::new();
        for (index, (kind, text, anchor, shift)) in [
            (DraftKind::Hover, kotlin.as_str(), "inspect", 2),
            (DraftKind::Completion, completion.as_str(), "ins", 3),
            (DraftKind::SignatureHelp, open.as_str(), "41, ", 4),
        ].into_iter().enumerate() {
            let (line, row) = text.lines().enumerate().find(|(_, line)| line.contains("fun sampleHelp")).unwrap();
            let column = row[..row.find(anchor).unwrap() + shift].encode_utf16().count();
            let version = 21 + index as u64;
            let result = read_draft(&mut session, &request, source, toolchain.clone(), Draft {
                kind, text: text.into(), position: Some(Position { line: line as u64, character: column as u64 }),
                version, companions: vec![Document { path: bridge.into(), text: changed.clone(), version }],
            })?;
            rows.push(result);
        }
        let (line, row) = unqualified.lines().enumerate()
            .find(|(_, line)| line.contains("fun sampleHelp")).unwrap();
        let character = row[..row.find("draftOnlyInspect").unwrap() + 4].encode_utf16().count();
        rows.push(read_draft(&mut session, &request, source, toolchain.clone(), Draft {
            kind: DraftKind::QuickFix, text: unqualified,
            position: Some(Position { line: line as u64, character: character as u64 }),
            version: 24,
            companions: vec![Document { path: bridge.into(), text: java_with_import_target, version: 24 }],
        })?);
        let overloaded = changed.replace(
            "public static int value(String",
            "public static int inspect(int count, boolean flag) { return flag ? count : 0; }\n    public static int value(String",
        );
        assert_ne!(overloaded, changed);
        let (line, row) = open.lines().enumerate()
            .find(|(_, line)| line.contains("fun sampleHelp")).unwrap();
        let character = row[..row.find("41, ").unwrap() + 4].encode_utf16().count();
        rows.push(read_draft(&mut session, &request, source, toolchain.clone(), Draft {
            kind: DraftKind::SignatureHelp, text: open,
            position: Some(Position { line: line as u64, character: character as u64 }),
            version: 25,
            companions: vec![Document { path: bridge.into(), text: overloaded, version: 25 }],
        })?);
        Ok::<_, String>(rows)
    })();
    terminate(&mut session.child);
    match previous {
        Some(path) => std::env::set_var(workspace_env, path),
        None => std::env::remove_var(workspace_env),
    }
    let rows = results.unwrap();
    assert_eq!(rows[0]["text"], "fixture.TestPeer#inspect(ILjava/lang/CharSequence;)I");
    assert_eq!(rows[1]["items"][0]["newText"], "inspect");
    assert!(rows[1]["items"][0]["detail"].as_str().unwrap().contains("CharSequence"));
    assert_eq!(rows[2]["activeParameter"], 1);
    assert!(rows[2]["signatures"][0]["label"].as_str().unwrap().contains("CharSequence"));
    assert_eq!(rows[3]["qualifiedName"], "fixture.TestPeer.draftOnlyInspect");
    assert_eq!(rows[3]["edit"], json!({
        "range": {"start": {"line": 1, "character": 0}, "end": {"line": 1, "character": 0}},
        "newText": "\nimport fixture.TestPeer.draftOnlyInspect\n",
    }));
    assert_eq!(rows[4]["activeParameter"], 1);
    let signatures = rows[4]["signatures"].as_array().unwrap();
    assert_eq!(signatures.len(), 2);
    assert_eq!(signatures[0]["parameters"][1]["label"], "Boolean");
    assert_eq!(signatures[1]["parameters"][1]["label"], "CharSequence");
    assert_eq!(signatures[0]["parameters"][1]["labelRange"], json!([17, 24]));
    assert_eq!(signatures[1]["parameters"][1]["labelRange"], json!([17, 29]));
    source_matches(&root.join(source), &kotlin).unwrap();
    source_matches(&root.join(bridge), &java).unwrap();
}

#[test]
#[ignore = "requires the packaged daemon, compiler toolchain and reciprocal Maven TEST fixtures"]
fn reads_reciprocal_test_diagnostics_from_the_packaged_daemon() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let sdk = PathBuf::from(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap())
        .canonicalize().unwrap();
    let repository = std::env::var("IDE_KOTLIN_MIXED_MAVEN_REPOSITORY").unwrap();
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let source = "app/src/test/kotlin/fixture/FriendTest.kt";
    let bridge = "app/src/test/java/fixture/TestPeer.java";
    let workspace_env = crate::workspace::WORKSPACE_ROOT_ENV;
    let previous = std::env::var_os(workspace_env);
    for project_env in ["IDE_KOTLIN_RECIPROCAL_TEST_COLD_PROJECT", "IDE_KOTLIN_RECIPROCAL_TEST_WARM_PROJECT"] {
        let root = PathBuf::from(std::env::var_os(project_env).unwrap()).canonicalize().unwrap();
        let kotlin = read_saved_source(&root.join(source)).unwrap();
        let java = read_saved_source(&root.join(bridge)).unwrap();
        let broken = java.replace("int value(String input) { return input.length(); }",
            "String value(String input) { return input; }");
        let repaired = java.replace("return input.length();", "return input.length() + 1;");
        assert_ne!(broken, java);
        assert_ne!(repaired, java);
        let request: Request = serde_json::from_value(json!({
            "workspaceId":"reciprocal-test-diagnostics","workspaceGeneration":1,"requestId":"reciprocal-test-diagnostics",
            "projectPath":".","sdkHome":sdk,"mavenRepository":repository,"activeMavenProfiles":[],
            "inactiveMavenProfiles":[],"path":source,"text":kotlin,
        })).unwrap();
        std::env::set_var(workspace_env, &root);
        let mut session = spawn_session(&request.workspace_id, 1, &root).unwrap();
        let results = (|| {
            let saved = read_diagnostics(&mut session, &request, source, toolchain.clone())?;
            let clean_overlay = read_draft(&mut session, &request, source, toolchain.clone(), Draft {
                kind: DraftKind::Diagnostics, text: kotlin.clone(), position: None, version: 6,
                companions: Vec::new(),
            })?;
            let mut drafts = Vec::new();
            for (version, java) in [(7, &broken), (8, &repaired)] {
                drafts.push(read_draft(&mut session, &request, source, toolchain.clone(), Draft {
                    kind: DraftKind::Diagnostics, text: kotlin.clone(), position: None, version,
                    companions: vec![Document { path: bridge.into(), text: java.clone(), version }],
                })?);
            }
            Ok::<_, String>((saved, clean_overlay, drafts))
        })();
        terminate(&mut session.child);
        match &previous {
            Some(path) => std::env::set_var(workspace_env, path),
            None => std::env::remove_var(workspace_env),
        }
        let (saved, clean_overlay, drafts) = results.unwrap();
        assert_eq!(saved["diagnostics"], json!([]));
        assert_eq!(clean_overlay["diagnostics"], saved["diagnostics"]);
        assert_eq!(clean_overlay["version"], 6);
        let (line, row) = kotlin.lines().enumerate().find(|(_, line)| line.contains("fun otherOverloadTest")).unwrap();
        let call = "viaValue(\"overload\")";
        let start = row[..row.find(call).unwrap()].encode_utf16().count();
        let diagnostic = &drafts[0]["diagnostics"][0];
        assert_eq!(diagnostic["code"], "KOTLIN_RETURN_TYPE_MISMATCH");
        assert_eq!(diagnostic["range"], json!({"start":{"line":line,"character":start},
            "end":{"line":line,"character":start+call.len()}}));
        assert_eq!(drafts[1]["diagnostics"], json!([]));
        source_matches(&root.join(source), &kotlin).unwrap();
        source_matches(&root.join(bridge), &java).unwrap();
    }
}

#[test]
#[ignore = "requires a packaged RefactorKit daemon and a compiled mixed Maven reference"]
fn reads_maven_kotlin_to_java_definition_and_diagnostics() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let project =
        std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_MIXED_MAVEN_PROJECT").unwrap())
            .unwrap();
    let sdk = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap())
        .unwrap();
    let path = "app/src/main/kotlin/pkg/Greeter.kt";
    let target = "app/src/main/java/pkg/Runner.java";
    let request = Request {
        workspace_id: "kotlin-test".into(),
        workspace_generation: 1,
        project_path: ".".into(),
        sdk_home: sdk.to_string_lossy().into_owned(),
        maven_repository: std::env::var("IDE_KOTLIN_MIXED_MAVEN_REPOSITORY").unwrap(),
        active_maven_profiles: vec![],
        inactive_maven_profiles: vec![],
        request_id: "kotlin-mixed-maven".into(),
        path: path.into(),
        text: std::fs::read_to_string(project.join(path)).unwrap(),
        gradle_context: None,
    };
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let mut session = spawn_session(&request.workspace_id, 1, &project).unwrap();
    let definition = read_definition(
        &mut session,
        &request,
        path,
        toolchain.clone(),
        Position {
            line: 2,
            character: 46,
        },
        None,
    );
    terminate(&mut session.child);
    let definition = definition.unwrap();
    assert_eq!(definition["location"]["path"], target);
    assert_eq!(
        definition["location"]["range"]["start"],
        json!({"line": 5, "character": 18})
    );
    assert_eq!(
        definition["location"]["savedText"],
        read_saved_source(&project.join(target)).unwrap()
    );
    let mut session = spawn_session(&request.workspace_id, 1, &project).unwrap();
    let diagnostics = read_diagnostics(&mut session, &request, path, toolchain);
    terminate(&mut session.child);
    assert_eq!(diagnostics.unwrap()["diagnostics"], json!([]));
    source_matches(&project.join(path), &request.text).unwrap();
}

#[test]
#[ignore = "requires a packaged RefactorKit daemon, K2 JARs, JDK and a Maven project with a loose .kt file"]
fn surfaces_the_packaged_daemons_kotlin_source_ownership_refusal() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let project = std::fs::canonicalize(
        std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_UNOWNED_PROJECT").unwrap(),
    )
    .unwrap();
    let sdk = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap())
        .unwrap();
    let path = "Loose.kt";
    let request = Request {
        workspace_id: "kotlin-test".into(),
        workspace_generation: 1,
        project_path: ".".into(),
        sdk_home: sdk.to_string_lossy().into_owned(),
        maven_repository: String::new(),
        active_maven_profiles: vec![],
        inactive_maven_profiles: vec![],
        request_id: "kotlin-unowned-source".into(),
        path: path.into(),
        text: std::fs::read_to_string(project.join(path)).unwrap(),
        gradle_context: None,
    };
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let mut session = spawn_session(&request.workspace_id, 1, &project).unwrap();
    let result = read_symbols(&mut session, &request, path, toolchain);
    terminate(&mut session.child);
    assert_eq!(
        String::from(result.unwrap_err()),
        "The JVM project model does not assign a Kotlin source to a supported source set."
    );
    source_matches(&project.join(path), &request.text).unwrap();
}

#[test]
fn mixed_outline_requires_matching_context_and_saved_file() {
    let request: Request = serde_json::from_value(json!({
        "workspaceId": "test", "workspaceGeneration": 1, "requestId": "outline",
        "projectPath": ".", "sdkHome": "/jdk", "mavenRepository": "",
        "activeMavenProfiles": [], "inactiveMavenProfiles": [],
        "path": "src/Greeter.kt", "text": "fun greet() = 42",
    })).unwrap();
    let started = json!({
        "snapshotHash": "a".repeat(64), "semanticLease": "lease",
        "toolchainProjectionHash": "b".repeat(64), "buildProjectionHash": "c".repeat(64),
    });
    let digest = digest(request.text.as_bytes());
    let authority = json!({"expectedContextHash": "d".repeat(64)});
    let result = json!({
        "schemaVersion": 1, "requestId": request.request_id, "languageId": "kotlin",
        "status": "ready", "snapshotHash": started["snapshotHash"], "semanticLease": "lease",
        "toolchainProjectionHash": started["toolchainProjectionHash"],
        "buildProjectionHash": "e".repeat(64), "providerSnapshotHash": "f".repeat(64),
        "contextHash": authority["expectedContextHash"], "javaEvidence": "saved-source-classes",
        "sourceAuthority": {"kind": "saved-snapshot", "path": request.path, "contentSha256": digest},
        "backend": "kotlin-compiler-jvm-declarations-k2-v1", "failure": null,
        "process": {"executableSha256": "a".repeat(64), "argumentsSha256": "b".repeat(64), "processId": 1},
        "symbols": [], "truncated": false,
    });
    let validate = |result: &Value| validate_mixed_symbols(
        result, &request, &request.path, &started, &authority, &digest,
    );
    assert!(validate(&result).is_ok());
    for (key, value) in [
        ("/contextHash", json!("0".repeat(64))),
        ("/sourceAuthority/path", json!("src/Peer.kt")),
        ("/sourceAuthority/contentSha256", json!("0".repeat(64))),
        ("/semanticLease", json!("replaced-lease")),
        ("/javaEvidence", json!("kotlin-errors-before-java")),
        ("/providerSnapshotHash", json!(null)),
    ] {
        let mut stale = result.clone();
        *stale.pointer_mut(key).unwrap() = value;
        assert_eq!(validate(&stale).unwrap_err(), INVALID_RESPONSE, "{key}");
    }
}

#[test]
#[ignore = "requires a packaged RefactorKit daemon, JDK 21 and an offline Gradle Kotlin fixture"]
fn reads_kotlin_outline_from_an_evaluated_gradle_snapshot() {
    check_gradle_outline(
        "IDE_KOTLIN_GRADLE_OUTLINE_PROJECT",
        "lib/src/main/kotlin/fixture/ExtensionTarget.kt",
        "score",
        (1, 11),
        false,
    );
}

#[test]
#[ignore = "requires the mixed outline runtime and an offline reciprocal Gradle fixture"]
fn reads_reciprocal_gradle_kotlin_outline_with_packaged_daemon() {
    check_gradle_outline(
        "IDE_KOTLIN_RECIPROCAL_GRADLE_PROJECT",
        "lib/src/main/kotlin/fixture/Greeter.kt",
        "outlineMarker",
        (3, 17),
        false,
    );
}

#[test]
#[ignore = "requires an offline Gradle Kotlin fixture, packaged daemon and unsupported toolchain fixtures"]
fn gradle_kotlin_editor_recovers_after_packaged_toolchain_refusals() {
    check_gradle_outline(
        "IDE_KOTLIN_TOOLCHAIN_GRADLE_PROJECT",
        "src/main/kotlin/fixture/Greeter.kt",
        "message",
        (2, 19),
        true,
    );
}

fn check_gradle_outline(
    project_env: &str,
    path: &str,
    expected_name: &str,
    expected_start: (u64, u64),
    verify_toolchain_refusals: bool,
) {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let project = PathBuf::from(std::env::var_os(project_env).unwrap());
    let sdk = PathBuf::from(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap());
    let executable = std::env::var("IDE_JAVA_CONTEXT_TEST_GRADLE").unwrap();
    let user_home = std::env::var("IDE_KOTLIN_MIXED_GRADLE_USER_HOME").unwrap();
    let text = std::fs::read_to_string(project.join(path)).unwrap();
    let mut session = spawn_session("gradle-outline", 1, &project).unwrap();
    let result = (|| -> Result<_, String> {
        let opened = session_call(&mut session, "project.open", json!({
            "root": project, "resolveDependencies": false,
        }))?;
        let sync = session_call_until_shutdown(&mut session, "project.sync", json!({
            "buildSystem": "gradle", "expectedSnapshotHash": opened["snapshotHash"],
            "sdkHome": sdk, "gradleExecutable": executable, "gradleUserHome": user_home,
            "allowBuildExecution": true,
        }), Duration::from_secs(135), &SHUTDOWN)?;
        assert_eq!(sync["status"], "synchronized", "{sync}");
        let summary = session_call(&mut session, "project.summary", json!({}))?;
        let context = session_call(&mut session, "project.context.aggregate", json!({
            "sdkHome": sdk, "expectedSnapshotHash": summary["snapshotHash"],
        }))?;
        assert_eq!(context["status"], "available", "{context}");
        let request: Request = serde_json::from_value(json!({
            "workspaceId": "gradle-outline", "workspaceGeneration": 1,
            "requestId": "outline", "projectPath": ".", "sdkHome": sdk,
            "mavenRepository": "", "activeMavenProfiles": [], "inactiveMavenProfiles": [],
            "path": path, "text": text,
            "gradleContext": {
                "projectPath": ".", "sdkHome": sdk, "mavenRepository": "",
                "activeMavenProfiles": [], "inactiveMavenProfiles": [],
                "snapshotHash": context["snapshotHash"], "contextHash": context["contextHash"],
                "contextSchemaVersion": context["schemaVersion"],
                "platformIdentities": context["sdk"].as_array().unwrap().iter()
                    .map(|sdk| sdk["identitySha256"].clone()).collect::<Vec<_>>(),
                "gradle": {"executable": executable, "userHome": user_home, "projectProperties": {}},
            },
        })).unwrap();
        let toolchain = configured_kotlin_toolchain(&sdk)?.unwrap();
        if verify_toolchain_refusals {
            for (field, fixture, code) in [
                ("compilerJar", "IDE_KOTLIN_UNSUPPORTED_COMPILER_JAR", "kotlin.compilerSettingsRequired"),
                ("jdkHome", "IDE_KOTLIN_UNSUPPORTED_JDK", "kotlin.projectJdkRequired"),
            ] {
                let mut incompatible = toolchain.clone();
                incompatible[field] = json!(PathBuf::from(std::env::var_os(fixture).unwrap()));
                let outline = read_symbols(&mut session, &request, path, incompatible.clone());
                let diagnostics = read_diagnostics(&mut session, &request, path, incompatible);
                for error in [outline.unwrap_err(), diagnostics.unwrap_err()] {
                    assert_eq!(serde_json::to_value(error).unwrap()["code"], code);
                }
                let stopped = session_call(&mut session, "kotlin.semantic.stop", json!({}))?;
                assert_eq!(stopped["stopped"], false, "{stopped}");
                assert_eq!(session_call(&mut session, "project.summary", json!({}))?["snapshotHash"], summary["snapshotHash"]);
            }
        }
        let result = read_symbols(&mut session, &request, path, toolchain);
        let stopped = session_call(&mut session, "kotlin.semantic.stop", json!({}))?;
        assert_eq!(stopped["stopped"], true);
        let restored = session_call(&mut session, "project.summary", json!({}))?;
        assert_eq!(restored["snapshotHash"], summary["snapshotHash"]);
        result.map_err(Into::into)
    })();
    terminate(&mut session.child);
    let outline = result.unwrap();
    assert_eq!(outline["path"], path);
    assert!(outline["symbols"].as_array().unwrap().iter().any(|symbol|
        symbol["name"] == expected_name &&
        symbol["range"]["start"] == json!({"line": expected_start.0, "character": expected_start.1})
    ));
    source_matches(&project.join(path), &text).unwrap();
    assert!(!project.join("lib/build/classes").exists());
}

#[test]
#[ignore = "requires the mixed outline runtime and an offline reciprocal Maven fixture"]
fn reads_reciprocal_maven_kotlin_outline_with_packaged_daemon() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let project = PathBuf::from(std::env::var_os("IDE_KOTLIN_RECIPROCAL_MAVEN_PROJECT").unwrap());
    let sdk = PathBuf::from(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap());
    let file = "app/src/main/kotlin/pkg/Greeter.kt";
    let text = std::fs::read_to_string(project.join(file)).unwrap();
    let request: Request = serde_json::from_value(json!({
        "workspaceId": "maven-outline", "workspaceGeneration": 1,
        "requestId": "outline", "projectPath": ".", "sdkHome": sdk,
        "mavenRepository": std::env::var("IDE_KOTLIN_MIXED_MAVEN_REPOSITORY").unwrap(),
        "activeMavenProfiles": [], "inactiveMavenProfiles": [],
        "path": file, "text": text,
    })).unwrap();
    let mut session = spawn_session(&request.workspace_id, 1, &project).unwrap();
    let result = read_symbols(&mut session, &request, file, configured_kotlin_toolchain(&sdk).unwrap().unwrap());
    terminate(&mut session.child);
    let outline = result.unwrap();
    assert_eq!(outline["path"], file);
    assert!(outline["symbols"].as_array().unwrap().iter().any(|symbol|
        symbol["name"] == "outlineMarker" && symbol["range"]["start"] == json!({"line": 3, "character": 17})
    ));
    source_matches(&project.join(file), &text).unwrap();
    assert!(!project.join("app/target").exists());
}

#[test]
#[ignore = "requires a packaged RefactorKit daemon, K2 JARs, JDK and a real Maven Kotlin fixture"]
fn reads_kotlin_editor_results_with_the_packaged_daemon() {
    let _env = crate::commands::refactorkit_daemon::daemon_env_test_lock();
    let project =
        std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_PROJECT").unwrap())
            .unwrap();
    let sdk = std::fs::canonicalize(std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_JDK").unwrap())
        .unwrap();
    let path = "src/main/kotlin/fixture/Greeter.kt".to_string();
    let file = project.join(&path);
    let text = std::fs::read_to_string(&file).unwrap();
    let mut request = Request {
        workspace_id: "kotlin-test".into(),
        workspace_generation: 1,
        project_path: ".".into(),
        sdk_home: sdk.to_string_lossy().into_owned(),
        maven_repository: String::new(),
        active_maven_profiles: vec![],
        inactive_maven_profiles: vec![],
        request_id: "kotlin-real-outline".into(),
        path: path.clone(),
        text,
        gradle_context: None,
    };
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let mut session = spawn_session(&request.workspace_id, 1, &project).unwrap();
    let result = read_symbols(&mut session, &request, &path, toolchain);
    terminate(&mut session.child);
    let result = result.unwrap();
    assert_eq!(result["requestId"], request.request_id);
    assert_eq!(result["path"], path);
    assert_eq!(result["truncated"], false);
    assert!(result["symbols"].as_array().unwrap().iter().any(|symbol| {
        symbol["name"] == "suffix"
            && symbol["range"]["start"] == json!({"line": 3, "character": 16})
    }));
    let call = request.text.lines().nth(2).unwrap();
    let position = Position {
        line: 2,
        character: call.find("suffix()").unwrap() as u64 + 1,
    };
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let mut session = spawn_session(&request.workspace_id, 1, &project).unwrap();
    let definition = read_definition(&mut session, &request, &path, toolchain, position, None);
    terminate(&mut session.child);
    let definition = definition.unwrap();
    assert_eq!(definition["requestId"], request.request_id);
    assert_eq!(definition["path"], path);
    assert_eq!(
        definition["location"]["range"]["start"],
        json!({"line": 3, "character": 16})
    );
    source_matches(&file, &request.text).unwrap();

    let cross = std::fs::canonicalize(
        std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_CROSS_PROJECT").unwrap(),
    )
    .unwrap();
    request.text = std::fs::read_to_string(cross.join(&path)).unwrap();
    let target = "src/main/kotlin/fixture/Remote.kt";
    let saved = std::fs::read_to_string(cross.join(target)).unwrap();
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let mut session = spawn_session(&request.workspace_id, 1, &cross).unwrap();
    let point = Position {
        line: 2,
        character: request
            .text
            .lines()
            .nth(2)
            .unwrap()
            .find("suffix()")
            .unwrap() as u64
            + 1,
    };
    let definition = read_definition(&mut session, &request, &path, toolchain, point, None);
    terminate(&mut session.child);
    assert_eq!(
        definition.unwrap()["location"],
        json!({
            "path": target, "savedText": saved,
            "range": {"start": {"line": 1, "character": 13}, "end": {"line": 1, "character": 19}}
        })
    );
    source_matches(&cross.join(target), &saved).unwrap();

    let broken = std::fs::canonicalize(
        std::env::var_os("IDE_KOTLIN_STRUCTURE_TEST_BROKEN_PROJECT").unwrap(),
    )
    .unwrap();
    let broken_file = broken.join(&path);
    request.text = std::fs::read_to_string(&broken_file).unwrap();
    let toolchain = configured_kotlin_toolchain(&sdk).unwrap().unwrap();
    let mut session = spawn_session(&request.workspace_id, 1, &broken).unwrap();
    let diagnostics = read_diagnostics(&mut session, &request, &path, toolchain);
    terminate(&mut session.child);
    let diagnostics = diagnostics.unwrap();
    let diagnostic = &diagnostics["diagnostics"][0];
    assert_eq!(diagnostic["severity"], "error");
    assert_eq!(diagnostic["source"], "Kotlin compiler (line only)");
    let message = diagnostic["message"].as_str().unwrap();
    assert_eq!(
        message
            .strip_prefix("[UNRESOLVED_REFERENCE] ")
            .unwrap_or(message),
        "Unresolved reference 'missingKotlinCall'."
    );
    assert_eq!(
        diagnostic["range"],
        json!({
            "start": {"line": 2, "character": 0},
            "end": {"line": 2, "character": request.text.lines().nth(2).unwrap().len()}
        })
    );
    source_matches(&broken_file, &request.text).unwrap();
}
