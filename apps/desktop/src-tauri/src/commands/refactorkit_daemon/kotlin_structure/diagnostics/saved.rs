use super::super::{
    compiler_process_attested, hash, kotlin_refusal, session_call_until_shutdown, start_semantic,
    KotlinEditorReadError, MixedContext, Position, Request, Session, KOTLIN_DRAFT_WORKER_TIMEOUT,
    SHUTDOWN, TIMEOUT,
};
use super::markers::{marker, SourceLines};
use serde_json::{json, Value};

const INVALID: &str = "RefactorKit returned invalid Kotlin diagnostics.";

pub(in crate::commands::refactorkit_daemon::kotlin_structure) fn read_diagnostics(
    session: &mut Session,
    request: &Request,
    project_file: &str,
    toolchain: Value,
) -> Result<Value, KotlinEditorReadError> {
    let (started, mixed) = start_semantic(
        session,
        request,
        toolchain,
        "kotlin.diagnostics",
        &["compilerBacked", "semanticLease", "processAttestation"],
    )?;
    let mut params = json!({
        "requestId": request.request_id, "expectedSnapshotHash": started["snapshotHash"],
        "semanticLease": started["semanticLease"],
    });
    if let Some(mixed) = &mixed {
        params["path"] = json!(project_file);
        params["javaContext"] = mixed.authority.clone();
    }
    let timeout = if mixed.as_ref().is_some_and(|context| {
        context
            .test_features
            .contains(&"kotlinSavedTestLocalJavaDiagnostics")
    }) {
        KOTLIN_DRAFT_WORKER_TIMEOUT
    } else {
        TIMEOUT
    };
    let result =
        session_call_until_shutdown(session, "kotlin.diagnostics", params, timeout, &SHUTDOWN)?;
    verify_report(&result, &request.request_id, &started, mixed.as_ref())?;
    project_report(&result, request, project_file).map_err(Into::into)
}

fn verify_report(
    result: &Value,
    request_id: &str,
    started: &Value,
    mixed: Option<&MixedContext>,
) -> Result<(), KotlinEditorReadError> {
    if result["schemaVersion"] != 1
        || result["languageId"] != "kotlin"
        || result["requestId"] != request_id
        || result["snapshotHash"] != started["snapshotHash"]
        || result["semanticLease"] != started["semanticLease"]
    {
        return Err(INVALID.into());
    }
    if result["status"] != "ready" {
        return Err(refusal(result["failure"]["code"].as_str()).into());
    }
    let build_projection_matches = if mixed.is_some() {
        hash(&result["buildProjectionHash"])
    } else {
        result["buildProjectionHash"] == started["buildProjectionHash"]
    };
    if result["backend"] != "kotlin-compiler-diagnostics-k2-v1"
        || result["toolchainProjectionHash"] != started["toolchainProjectionHash"]
        || !build_projection_matches
        || result.get("failure") != Some(&Value::Null)
        || !compiler_process_attested(result)
    {
        return Err(INVALID.into());
    }
    if let Some(mixed) = &mixed {
        if result["contextHash"] != mixed.authority["expectedContextHash"]
            || !hash(&result["providerSnapshotHash"])
        {
            return Err(INVALID.into());
        }
    }
    if result["sourceSetKind"] == "test"
        && (!mixed
            .is_some_and(|context| context.accepts_test_java_evidence(&result["javaEvidence"]))
            || !hash(&result["ephemeralClasspathHash"]))
    {
        return Err(INVALID.into());
    }
    Ok(())
}

fn refusal(code: Option<&str>) -> &'static str {
    match code {
        Some("kotlin.diagnosticsSnapshotStale" | "kotlin.diagnosticsSessionStale") => {
            "The saved Kotlin analysis changed. Run Check saved Kotlin again."
        }
        Some("java.context.contextStale" | "java.context.snapshotStale") => {
            "The Kotlin project context changed. Synchronize the project and run the check again."
        }
        _ => {
            kotlin_refusal(code).unwrap_or("RefactorKit could not check this saved Kotlin project.")
        }
    }
}

fn project_report(
    result: &Value,
    request: &Request,
    project_file: &str,
) -> Result<Value, &'static str> {
    let rows = result["diagnostics"]
        .as_array()
        .filter(|rows| rows.len() <= 2000)
        .ok_or(INVALID)?;
    let lines = SourceLines::new(&request.text);
    let diagnostics = rows
        .iter()
        .filter(|row| row["file"] == project_file)
        .map(|row| saved_marker(row, &lines).ok_or(INVALID))
        .collect::<Result<Vec<_>, _>>()?;
    Ok(
        json!({"requestId": request.request_id, "path": request.path,
        "otherDiagnostics": rows.len() - diagnostics.len(), "diagnostics": diagnostics}),
    )
}

fn saved_marker(row: &Value, lines: &SourceLines<'_>) -> Option<Value> {
    let line = row["line"].as_u64()?;
    let (start, end, source) = match row["locationPrecision"].as_str()? {
        "line-only" => {
            let (start, end) = lines.line_range(line)?;
            (start, end, "Kotlin compiler (line only)")
        }
        "exact-range" => (
            Position {
                line,
                character: row["character"].as_u64()?,
            },
            Position {
                line: row["endLine"].as_u64()?,
                character: row["endCharacter"].as_u64()?,
            },
            "Kotlin compiler",
        ),
        _ => return None,
    };
    if !lines.contains_range(&start, &end) {
        return None;
    }
    marker(row, source, start, end)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn projects_only_the_selected_file_and_preserves_location_precision() {
        let request: Request = serde_json::from_value(json!({
            "workspaceId":"workspace", "workspaceGeneration":1, "projectPath":".",
            "sdkHome":"/sdk", "mavenRepository":"", "activeMavenProfiles":[],
            "inactiveMavenProfiles":[], "requestId":"read-one", "path":"app/Probe.kt",
            "text":"first\r\nab😀xyz\r\n",
        }))
        .unwrap();
        let mut result = json!({"diagnostics":[
            {"file":"Probe.kt", "line":1, "locationPrecision":"line-only", "severity":"error", "message":"Line"},
            {"file":"Other.kt", "line":0, "locationPrecision":"line-only", "severity":"info", "message":"Other"},
            {"file":"Probe.kt", "line":1, "character":4, "endLine":1, "endCharacter":7,
             "locationPrecision":"exact-range", "severity":"info", "message":"Range"},
        ]});
        let report = project_report(&result, &request, "Probe.kt").unwrap();
        assert_eq!(report["path"], "app/Probe.kt");
        assert_eq!(report["otherDiagnostics"], 1);
        assert_eq!(
            report["diagnostics"][0]["source"],
            "Kotlin compiler (line only)"
        );
        assert_eq!(
            report["diagnostics"][0]["range"],
            json!({
                "start":{"line":1,"character":0}, "end":{"line":1,"character":7},
            })
        );
        assert_eq!(report["diagnostics"][1]["severity"], "information");
        assert_eq!(report["diagnostics"][1]["range"]["start"]["character"], 4);
        result["diagnostics"][2]["character"] = json!(3);
        assert_eq!(
            project_report(&result, &request, "Probe.kt").unwrap_err(),
            INVALID
        );
    }

    #[test]
    fn explains_correlated_refusals_and_rejects_replies_for_other_leases() {
        let started = json!({"snapshotHash":"snapshot", "semanticLease":"current-lease"});
        let mut report = json!({
            "schemaVersion":1, "languageId":"kotlin", "requestId":"read-one",
            "status":"refused", "snapshotHash":"snapshot", "semanticLease":"current-lease",
            "failure":{"code":"kotlin.diagnosticsSessionStale"},
        });
        assert!(
            String::from(verify_report(&report, "read-one", &started, None).unwrap_err())
                .contains("Run Check saved Kotlin again")
        );
        report["failure"]["code"] = json!("java.context.contextStale");
        assert!(
            String::from(verify_report(&report, "read-one", &started, None).unwrap_err())
                .contains("Synchronize the project")
        );
        report["semanticLease"] = json!("previous-lease");
        assert_eq!(
            String::from(verify_report(&report, "read-one", &started, None).unwrap_err()),
            INVALID
        );
    }
}
