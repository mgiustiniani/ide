//! Standalone Kotlin script and pre-evaluation Gradle Kotlin DSL requests.
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};

use serde_json::{json, Value};

use super::{
    advertised, advertises_draft_cancellation, cancellable_editor_read, check_editor_cancellation,
    digest, hash, saved_source_with_extension, session_call, spawn_session, terminate,
    KotlinEditorReadError, LineRange, Position, Request, Session, MAX_REFERENCES, QUERY, SHUTDOWN,
    TIMEOUT,
};
use response::{
    normalize_script_call_hierarchy, normalize_standalone_script,
    validate_standalone_script_response, INVALID_SCRIPT_ANALYSIS,
};

mod response;
#[cfg(test)]
pub(super) use response::{
    normalize_script_call_hierarchy as test_normalize_call_hierarchy,
    normalize_standalone_script as test_normalize,
    validate_standalone_script_response as test_validate_response,
    INVALID_SCRIPT_ANALYSIS as TEST_INVALID_RESPONSE,
};

pub(super) const SCRIPT_QUERY: &str = "kotlin.script.query";

#[derive(Clone, Copy)]
pub(super) enum ScriptQuery<'a> {
    Diagnostics,
    Format(Option<LineRange>),
    Definition(&'a Position),
    References(&'a Position),
    CallHierarchy(&'a Position),
    Implementations(&'a Position),
    TypeHierarchy(&'a Position),
    Outline {
        include_types: bool,
        include_nested_types: bool,
    },
    Hover(&'a Position),
    Completion(&'a Position),
    SignatureHelp(&'a Position),
    ParameterHints(LineRange),
}

impl<'a> ScriptQuery<'a> {
    fn host(self, path: &str) -> &'static str {
        if matches!(self, Self::Format(_) | Self::Diagnostics) && path.ends_with(".gradle.kts") {
            "gradle-kotlin-dsl"
        } else {
            "standalone"
        }
    }

    fn parameters(
        self,
        path: &str,
    ) -> (
        &'static str,
        &'static str,
        &'static str,
        Option<&'a Position>,
    ) {
        match self {
            Self::Diagnostics if path.ends_with(".gradle.kts") => (
                "diagnostics",
                "gradleDslSavedSyntaxDiagnostics",
                "gradleDslDraftSyntaxDiagnostics",
                None,
            ),
            Self::Diagnostics => (
                "diagnostics",
                "standaloneSavedDiagnostics",
                "standaloneDraftDiagnostics",
                None,
            ),
            Self::Format(_) => ("format", "editorBufferFormat", "editorBufferFormat", None),
            Self::Definition(position) => (
                "definition",
                "standaloneSavedDefinition",
                "standaloneDraftDefinition",
                Some(position),
            ),
            Self::References(position) => (
                "references",
                "standaloneSavedReferences",
                "standaloneDraftReferences",
                Some(position),
            ),
            Self::CallHierarchy(position) => (
                "callHierarchy",
                "standaloneSavedCallHierarchy",
                "standaloneDraftCallHierarchy",
                Some(position),
            ),
            Self::Implementations(position) => (
                "implementations",
                "standaloneSavedImplementations",
                "standaloneDraftImplementations",
                Some(position),
            ),
            Self::TypeHierarchy(position) => (
                "typeHierarchy",
                "standaloneSavedTypeHierarchy",
                "standaloneDraftTypeHierarchy",
                Some(position),
            ),
            Self::Outline { .. } => (
                "outline",
                "standaloneSavedOutline",
                "standaloneDraftOutline",
                None,
            ),
            Self::Hover(position) => (
                "hover",
                "standaloneSavedHover",
                "standaloneDraftHover",
                Some(position),
            ),
            Self::ParameterHints(_) => (
                "parameterHints",
                "standaloneSavedParameterHints",
                "standaloneDraftParameterHints",
                None,
            ),
            Self::Completion(position) => (
                "completion",
                "standaloneSavedCompletion",
                "standaloneDraftCompletion",
                Some(position),
            ),
            Self::SignatureHelp(position) => (
                "signatureHelp",
                "standaloneSavedSignatureHelp",
                "standaloneDraftSignatureHelp",
                Some(position),
            ),
        }
    }
}

pub(super) fn read_standalone_script(
    mut request: Request,
    query: ScriptQuery<'_>,
    draft: Option<(&str, u64)>,
    cancelled: Option<&AtomicBool>,
) -> Result<Value, KotlinEditorReadError> {
    check_editor_cancellation(cancelled)?;
    let _query = QUERY
        .try_lock()
        .map_err(|_| "A Kotlin analysis request is already running.")?;
    if SHUTDOWN.load(Ordering::SeqCst) {
        return Err("The IDE is closing.".into());
    }
    // The project settings validator represents the workspace root with an empty path.
    request.project_path.clear();
    request.gradle_context = None;
    request.maven_repository.clear();
    request.active_maven_profiles.clear();
    request.inactive_maven_profiles.clear();
    let saved = saved_source_with_extension(&request, ".kts")?;
    check_editor_cancellation(cancelled)?;
    let mut session = spawn_session(
        &request.workspace_id,
        request.workspace_generation,
        &saved.root,
    )?;
    let result = query_standalone_script_with_cancellation(
        &mut session,
        &request,
        &saved.project_file,
        saved.toolchain.clone(),
        query,
        draft,
        cancelled,
    );
    terminate(&mut session.child);
    check_editor_cancellation(cancelled)?;
    saved.verify(&request.text)?;
    result
}

#[cfg(test)]
pub(super) fn query_standalone_script(
    session: &mut Session,
    request: &Request,
    path: &str,
    toolchain: Value,
    query: ScriptQuery<'_>,
    draft: Option<(&str, u64)>,
) -> Result<Value, String> {
    query_standalone_script_with_cancellation(session, request, path, toolchain, query, draft, None)
        .map_err(Into::into)
}

pub(super) fn query_standalone_script_with_cancellation(
    session: &mut Session,
    request: &Request,
    path: &str,
    toolchain: Value,
    query: ScriptQuery<'_>,
    draft: Option<(&str, u64)>,
    cancelled: Option<&AtomicBool>,
) -> Result<Value, KotlinEditorReadError> {
    check_editor_cancellation(cancelled)?;
    let (kind, saved_feature, draft_feature, position) = query.parameters(path);
    let feature = if draft.is_some() {
        draft_feature
    } else {
        saved_feature
    };
    let caps = session_call(session, "server.capabilities", json!({}))?;
    if caps["apiVersion"] != "0.2" || !advertised(&caps, SCRIPT_QUERY, &[feature]) {
        return Err(
            "This RefactorKit runtime does not offer the requested Kotlin script analysis.".into(),
        );
    }
    let can_cancel = advertised(&caps, SCRIPT_QUERY, &["cooperativeCancellation"])
        && advertises_draft_cancellation(&caps);
    let read = |session: &mut Session, params| {
        cancellable_editor_read(
            session,
            SCRIPT_QUERY,
            params,
            TIMEOUT,
            can_cancel,
            cancelled,
        )
    };
    let query = admit_requested_outline(query, &caps, draft.is_some());
    check_editor_cancellation(cancelled)?;
    let snapshot = &open_script_workspace(session)?;
    let mut params = json!({
        "requestId": request.request_id, "kind": kind, "path": path, "host": query.host(path),
        "expectedSnapshotHash": snapshot, "toolchain": toolchain,
    });
    let source = bind_script_source(&mut params, &request.text, snapshot, path, draft);
    if let Some(position) = position {
        params["position"] = json!({"line": position.line, "character": position.character});
    }
    let include_overloads = matches!(query, ScriptQuery::SignatureHelp(_))
        && advertised(&caps, SCRIPT_QUERY, &["standaloneSignatureOverloads"]);
    set_query_options(
        &mut params,
        query,
        &caps,
        &request.text,
        draft,
        include_overloads,
    )?;
    if matches!(query, ScriptQuery::CallHierarchy(_)) {
        let mut read_direction = |direction| {
            let id = format!("{}-{direction}", request.request_id);
            if id.len() > 128 {
                return Err("The Kotlin script call hierarchy request is invalid.".into());
            }
            params["requestId"] = json!(id);
            params["direction"] = json!(direction);
            let result = read(session, params.clone())?;
            validate_standalone_script_response(
                &result,
                &id,
                kind,
                query.host(path),
                &source,
                snapshot,
            )?;
            Ok::<_, KotlinEditorReadError>(result)
        };
        let incoming = read_direction("incoming")?;
        let outgoing = read_direction("outgoing")?;
        return normalize_script_call_hierarchy(request, &source, draft, &incoming, &outgoing)
            .map_err(Into::into);
    }
    let result = read(session, params)?;
    if matches!(query, ScriptQuery::Definition(_)) && result.get("definitionTargetKind").is_some() {
        let feature = if draft.is_some() {
            "standaloneDraftTypeDefinition"
        } else {
            "standaloneSavedTypeDefinition"
        };
        if !advertised(&caps, SCRIPT_QUERY, &[feature]) {
            return Err(INVALID_SCRIPT_ANALYSIS.into());
        }
    }
    if matches!(query, ScriptQuery::SignatureHelp(_))
        && result["signatures"]
            .as_array()
            .is_some_and(|rows| rows.len() > 1)
        && !include_overloads
    {
        return Err(INVALID_SCRIPT_ANALYSIS.into());
    }
    normalize_standalone_script(&result, request, query, &source, snapshot, draft)
}

fn admit_requested_outline<'a>(
    query: ScriptQuery<'a>,
    caps: &Value,
    draft: bool,
) -> ScriptQuery<'a> {
    match query {
        ScriptQuery::Outline {
            include_types: true,
            include_nested_types,
        } => {
            let feature = if draft {
                "standaloneDraftTypeOutline"
            } else {
                "standaloneSavedTypeOutline"
            };
            let nested_feature = if draft {
                "standaloneDraftNestedTypeOutline"
            } else {
                "standaloneSavedNestedTypeOutline"
            };
            let include_types = advertised(caps, SCRIPT_QUERY, &[feature]);
            ScriptQuery::Outline {
                include_types,
                include_nested_types: include_types
                    && include_nested_types
                    && advertised(caps, SCRIPT_QUERY, &[nested_feature]),
            }
        }
        _ => query,
    }
}

fn open_script_workspace(session: &mut Session) -> Result<Value, KotlinEditorReadError> {
    let opened = session_call(
        session,
        "project.open",
        json!({
            "root": session.root, "resolveDependencies": false,
        }),
    )?;
    if opened["root"]
        .as_str()
        .and_then(|root| Path::new(root).canonicalize().ok())
        .as_ref()
        != Some(&session.root)
        || !hash(&opened["snapshotHash"])
    {
        return Err("RefactorKit did not confirm the Kotlin script workspace.".into());
    }
    Ok(opened["snapshotHash"].clone())
}

fn bind_script_source(
    params: &mut Value,
    saved_text: &str,
    snapshot: &Value,
    path: &str,
    draft: Option<(&str, u64)>,
) -> Value {
    let base_digest = digest(saved_text.as_bytes());
    if let Some((text, version)) = draft {
        let draft_digest = digest(text.as_bytes());
        let overlay_hash = digest(format!("{path}\0{}\0{}\0", version, text).as_bytes());
        params["sourceAuthority"] = json!({"kind":"immutable-editor-overlay",
            "documents":[{"path":path,"version":version,"content":text}]});
        params["expectedBaseContentSha256"] = json!(base_digest);
        params["expectedDocumentVersion"] = json!(version);
        params["expectedDocumentSha256"] = json!(draft_digest);
        params["expectedOverlayHash"] = json!(overlay_hash);
        json!({"kind":"immutable-editor-overlay", "baseSnapshotHash":snapshot, "baseContentSha256":base_digest,
            "overlayHash":overlay_hash, "documents":[{"path":path,"version":version,"contentSha256":draft_digest}]})
    } else {
        let authority = json!({"kind":"saved-snapshot", "path":path, "contentSha256":base_digest});
        params["sourceAuthority"] = authority.clone();
        authority
    }
}

fn set_query_options(
    params: &mut Value,
    query: ScriptQuery<'_>,
    caps: &Value,
    saved_text: &str,
    draft: Option<(&str, u64)>,
    include_overloads: bool,
) -> Result<(), KotlinEditorReadError> {
    match query {
        ScriptQuery::Format(lines) => {
            if draft.is_none() {
                return Err("Kotlin script formatting requires an editor buffer.".into());
            }
            params["formatterJar"] = json!(super::super::kotlin_toolchain::formatter_jar()
                .map_err(KotlinEditorReadError::formatter_settings)?);
            if let Some(lines) = lines {
                if !advertised(caps, SCRIPT_QUERY, &["editorBufferFormatSelection"]) {
                    return Err("This RefactorKit runtime does not offer Kotlin script selection formatting.".into());
                }
                params["formatLines"] = json!(lines);
            }
        }
        ScriptQuery::Outline {
            include_types,
            include_nested_types,
        } => {
            if include_types {
                params["includeTypes"] = json!(true);
            }
            if include_nested_types {
                params["includeNestedTypes"] = json!(true);
            }
        }
        ScriptQuery::ParameterHints(lines) => {
            let text = draft.map_or(saved_text, |(text, _)| text);
            if lines.start_line > lines.end_line || lines.end_line >= text.split('\n').count() {
                return Err(
                    "The Kotlin script parameter hint lines are outside the buffer.".into(),
                );
            }
            params["parameterHintLines"] = json!(lines);
        }
        ScriptQuery::SignatureHelp(_) if include_overloads => {
            params["includeOverloads"] = json!(true);
        }
        ScriptQuery::References(_) => {
            params["includeDeclaration"] = json!(false);
            params["limit"] = json!(MAX_REFERENCES);
        }
        ScriptQuery::Implementations(_) | ScriptQuery::CallHierarchy(_) => {
            params["limit"] = json!(MAX_REFERENCES);
        }
        ScriptQuery::TypeHierarchy(_) => {
            params["limit"] = json!(MAX_REFERENCES);
            params["direction"] = json!("both");
        }
        _ => {}
    }
    Ok(())
}
