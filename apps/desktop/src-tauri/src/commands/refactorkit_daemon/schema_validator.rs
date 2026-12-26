//! Zero-dependency JSON Schema (Draft 2020-12 subset) validator for pinned
//! RefactorKit API contracts (`schemas/`).
//!
//! Schemas are synced at build/CI time from RefactorKit's official export
//! (`scripts/export-api-schemas.py`). Runtime validation never trusts a schema
//! returned by the daemon itself. Dynamic session correlation (`requestId`,
//! `semanticLease`, `snapshotHash`, unsaved editor buffers, path safety, user
//! approval) remains in explicit Rust policy guards alongside schema validation.

use regex::Regex;
use serde_json::Value;

const SAFE_RELATIVE_POSIX_PATH_PATTERN: &str =
    r"^(?!/)(?![A-Za-z]:)(?!.*\\)(?!.*(?:^|/)\.\.(?:/|$)).+$";

pub(super) const KOTLIN_SYMBOLS_SCHEMA_JSON: &str =
    include_str!("schemas/api-0.2-kotlin-symbols-schema.json");
pub(super) const WORKSPACE_REFRESH_SCHEMA_JSON: &str =
    include_str!("schemas/api-0.2-workspace-refresh-schema.json");
pub(super) const DIAGNOSTICS_V2_SCHEMA_JSON: &str =
    include_str!("schemas/api-0.2-diagnostics-v2-schema.json");
pub(super) const JAVA_GRADLE_SYNC_SCHEMA_JSON: &str =
    include_str!("schemas/api-0.2-java-gradle-sync-schema.json");
pub(super) const JAVA_DECLARED_PROJECT_SCHEMA_JSON: &str =
    include_str!("schemas/java-declared-project-v1-schema.json");
pub(super) const PROJECT_CONTEXT_REQUEST_SCHEMA_JSON: &str =
    include_str!("schemas/api-0.2-project-context-request-schema.json");
pub(super) const INTELLIGENCE_QUERY_SCHEMA_JSON: &str =
    include_str!("schemas/api-0.2-intelligence-query-schema.json");
#[cfg(test)]
pub(super) const PROJECT_CONTEXT_V1_SCHEMA_JSON: &str =
    include_str!("schemas/api-0.2-project-context-schema.json");
#[cfg(test)]
pub(super) const PROJECT_CONTEXT_V2_SCHEMA_JSON: &str =
    include_str!("schemas/api-0.2-project-context-v2-schema.json");
#[cfg(test)]
pub(super) const PROJECT_CONTEXT_V3_SCHEMA_JSON: &str =
    include_str!("schemas/api-0.2-project-context-v3-schema.json");
#[cfg(test)]
pub(super) const PROJECT_CONTEXT_V4_SCHEMA_JSON: &str =
    include_str!("schemas/api-0.2-project-context-v4-schema.json");
#[cfg(test)]
pub(super) const PROJECT_CONTEXT_V5_SCHEMA_JSON: &str =
    include_str!("schemas/api-0.2-project-context-v5-schema.json");
#[cfg(test)]
pub(super) const PROJECT_CONTEXT_V6_SCHEMA_JSON: &str =
    include_str!("schemas/api-0.2-project-context-v6-schema.json");
#[cfg(test)]
pub(super) const PROJECT_CONTEXT_V7_SCHEMA_JSON: &str =
    include_str!("schemas/api-0.2-project-context-v7-schema.json");
#[cfg(test)]
pub(super) const JAVA_CONTEXT_AUTHORITY_SCHEMA_JSON: &str =
    include_str!("schemas/api-0.2-java-context-authority-schema.json");

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct SchemaError {
    pub path: String,
    pub message: String,
}

impl std::fmt::Display for SchemaError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.path, self.message)
    }
}

pub(super) fn validate_kotlin_symbols_response(instance: &Value) -> Result<(), SchemaError> {
    validate_embedded(KOTLIN_SYMBOLS_SCHEMA_JSON, None, instance)
}

pub(super) fn validate_workspace_refresh_response(instance: &Value) -> Result<(), SchemaError> {
    validate_embedded(WORKSPACE_REFRESH_SCHEMA_JSON, None, instance)
}

pub(super) fn validate_diagnostics_v2_request(instance: &Value) -> Result<(), SchemaError> {
    validate_embedded(DIAGNOSTICS_V2_SCHEMA_JSON, Some("request"), instance)
}

pub(super) fn validate_diagnostics_v2_response(instance: &Value) -> Result<(), SchemaError> {
    validate_embedded(DIAGNOSTICS_V2_SCHEMA_JSON, Some("response"), instance)
}

pub(super) fn validate_java_gradle_sync_request(instance: &Value) -> Result<(), SchemaError> {
    validate_embedded(JAVA_GRADLE_SYNC_SCHEMA_JSON, Some("request"), instance)
}

pub(super) fn validate_java_gradle_sync_result(instance: &Value) -> Result<(), SchemaError> {
    validate_embedded(JAVA_GRADLE_SYNC_SCHEMA_JSON, Some("result"), instance)
}

pub(crate) fn validate_java_declared_project(instance: &Value) -> Result<(), SchemaError> {
    validate_embedded(JAVA_DECLARED_PROJECT_SCHEMA_JSON, None, instance)
}

pub(super) fn validate_project_context_request(instance: &Value) -> Result<(), SchemaError> {
    validate_embedded(PROJECT_CONTEXT_REQUEST_SCHEMA_JSON, None, instance)
}

pub(super) fn validate_c_saved_position_navigation_response(
    instance: &Value,
) -> Result<(), SchemaError> {
    validate_embedded(
        INTELLIGENCE_QUERY_SCHEMA_JSON,
        Some("cSavedPositionNavigation"),
        instance,
    )
}

pub(super) fn validate_entry_points_response(
    modern: bool,
    instance: &Value,
) -> Result<(), SchemaError> {
    let def_name = if modern { "entryPointsV2" } else { "entryPoints" };
    validate_embedded(INTELLIGENCE_QUERY_SCHEMA_JSON, Some(def_name), instance)
}

pub(super) fn validate_signature_help_response(instance: &Value) -> Result<(), SchemaError> {
    validate_embedded(
        INTELLIGENCE_QUERY_SCHEMA_JSON,
        Some("signatureHelp"),
        instance,
    )
}

pub(super) fn validate_completion_response(instance: &Value) -> Result<(), SchemaError> {
    validate_embedded(INTELLIGENCE_QUERY_SCHEMA_JSON, Some("completion"), instance)
}

pub(super) fn validate_definition_response(instance: &Value) -> Result<(), SchemaError> {
    validate_embedded(INTELLIGENCE_QUERY_SCHEMA_JSON, Some("definition"), instance)
}

pub(super) fn validate_references_response(instance: &Value) -> Result<(), SchemaError> {
    validate_embedded(INTELLIGENCE_QUERY_SCHEMA_JSON, Some("references"), instance)
}

pub(super) fn validate_hover_response(instance: &Value) -> Result<(), SchemaError> {
    validate_embedded(INTELLIGENCE_QUERY_SCHEMA_JSON, Some("hover"), instance)
}

pub(super) fn validate_kotlin_quick_fix_response(instance: &Value) -> Result<(), SchemaError> {
    validate_embedded(
        INTELLIGENCE_QUERY_SCHEMA_JSON,
        Some("kotlinQuickFix"),
        instance,
    )
}

pub(super) fn validate_mutation_selection_response(instance: &Value) -> Result<(), SchemaError> {
    validate_embedded(
        INTELLIGENCE_QUERY_SCHEMA_JSON,
        Some("mutationSelection"),
        instance,
    )
}

pub(super) fn validate_editor_mutation_selection_response(
    instance: &Value,
) -> Result<(), SchemaError> {
    validate_embedded(
        INTELLIGENCE_QUERY_SCHEMA_JSON,
        Some("editorMutationSelection"),
        instance,
    )
}

pub(super) fn validate_java_editor_compiler_diagnostics_response(
    instance: &Value,
) -> Result<(), SchemaError> {
    validate_embedded(
        INTELLIGENCE_QUERY_SCHEMA_JSON,
        Some("javaEditorCompilerDiagnostics"),
        instance,
    )
}

pub(super) fn validate_java_navigation_response(
    kind: &str,
    instance: &Value,
) -> Result<(), SchemaError> {
    let def_name = match kind {
        "typeDefinition" => "typeDefinition",
        "typeHierarchy" => "typeHierarchy",
        "callHierarchy" => "callHierarchy",
        "implementations" => "implementations",
        "hover" => "javaHover",
        _ => return Err(err("$", format!("unsupported java navigation kind '{kind}'"))),
    };
    validate_embedded(INTELLIGENCE_QUERY_SCHEMA_JSON, Some(def_name), instance)
}

#[cfg(test)]
pub(super) fn validate_project_context_response_for_version(
    schema_version: &str,
    instance: &Value,
) -> Result<(), SchemaError> {
    let schema = match schema_version {
        "java-project-context-v1" => PROJECT_CONTEXT_V1_SCHEMA_JSON,
        "java-project-context-v2" => PROJECT_CONTEXT_V2_SCHEMA_JSON,
        "java-project-context-v3" => PROJECT_CONTEXT_V3_SCHEMA_JSON,
        "java-project-context-v4" => PROJECT_CONTEXT_V4_SCHEMA_JSON,
        "java-project-context-v5" => PROJECT_CONTEXT_V5_SCHEMA_JSON,
        "java-project-context-v6" => PROJECT_CONTEXT_V6_SCHEMA_JSON,
        "java-project-context-v7" => PROJECT_CONTEXT_V7_SCHEMA_JSON,
        _ => return Err(err("$", format!("unknown schema version '{schema_version}'"))),
    };
    validate_embedded(schema, None, instance)
}

#[cfg(test)]
pub(super) fn validate_project_context_v7_response(instance: &Value) -> Result<(), SchemaError> {
    validate_embedded(PROJECT_CONTEXT_V7_SCHEMA_JSON, None, instance)
}

#[cfg(test)]
pub(super) fn validate_java_context_authority(instance: &Value) -> Result<(), SchemaError> {
    validate_embedded(JAVA_CONTEXT_AUTHORITY_SCHEMA_JSON, None, instance)
}

fn validate_embedded(
    schema_json: &str,
    def_name: Option<&str>,
    instance: &Value,
) -> Result<(), SchemaError> {
    let root: Value = serde_json::from_str(schema_json).map_err(|err| SchemaError {
        path: "$".into(),
        message: format!("failed to parse embedded schema: {err}"),
    })?;
    let target = match def_name {
        Some(name) => root
            .pointer(&format!("/$defs/{name}"))
            .ok_or_else(|| err("$", format!("missing $defs/{name} in embedded schema")))?,
        None => &root,
    };
    validate_node(&root, target, instance, "$")
}

fn err(path: &str, message: impl Into<String>) -> SchemaError {
    SchemaError {
        path: path.to_string(),
        message: message.into(),
    }
}

fn resolve_ref<'a>(root: &'a Value, reference: &str) -> Result<&'a Value, String> {
    let Some(pointer) = reference.strip_prefix('#') else {
        return Err(format!("unsupported external schema ref '{reference}'"));
    };
    if pointer.is_empty() {
        return Ok(root);
    }
    root.pointer(pointer)
        .ok_or_else(|| format!("unresolved schema ref '{reference}'"))
}

fn matches_type(value: &Value, expected: &str) -> bool {
    match expected {
        "null" => value.is_null(),
        "boolean" => value.is_boolean(),
        "integer" => value.as_i64().is_some() || value.as_u64().is_some(),
        "number" => value.is_number(),
        "string" => value.is_string(),
        "array" => value.is_array(),
        "object" => value.is_object(),
        _ => false,
    }
}

fn is_safe_relative_posix_path(s: &str) -> bool {
    if s.is_empty() || s.starts_with('/') || s.contains('\\') {
        return false;
    }
    let bytes = s.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        return false;
    }
    !s.split('/').any(|seg| seg == "..")
}

fn matches_pattern(s: &str, pattern: &str, path: &str) -> Result<(), SchemaError> {
    if pattern == SAFE_RELATIVE_POSIX_PATH_PATTERN {
        return if is_safe_relative_posix_path(s) {
            Ok(())
        } else {
            Err(err(path, "string must be a safe relative POSIX path"))
        };
    }
    let regex = Regex::new(pattern)
        .map_err(|e| err(path, format!("unsupported schema pattern '{pattern}': {e}")))?;
    if regex.is_match(s) {
        Ok(())
    } else {
        Err(err(path, format!("string does not match pattern '{pattern}'")))
    }
}

fn validate_node(
    root: &Value,
    schema: &Value,
    instance: &Value,
    path: &str,
) -> Result<(), SchemaError> {
    let Some(obj) = schema.as_object() else {
        if let Some(allowed) = schema.as_bool() {
            return if allowed {
                Ok(())
            } else {
                Err(err(path, "value disallowed by false schema"))
            };
        }
        return Err(err(path, "schema node must be an object or boolean"));
    };

    if let Some(reference) = obj.get("$ref").and_then(Value::as_str) {
        let target = resolve_ref(root, reference).map_err(|m| err(path, m))?;
        validate_node(root, target, instance, path)?;
    }

    if let Some(expected_const) = obj.get("const") {
        if instance != expected_const {
            return Err(err(path, format!("expected constant {expected_const}")));
        }
    }

    if let Some(enum_values) = obj.get("enum").and_then(Value::as_array) {
        if !enum_values.iter().any(|candidate| candidate == instance) {
            return Err(err(path, "value is not in allowed enum"));
        }
    }

    if let Some(type_spec) = obj.get("type") {
        let ok = match type_spec {
            Value::String(t) => matches_type(instance, t),
            Value::Array(list) => list
                .iter()
                .filter_map(Value::as_str)
                .any(|t| matches_type(instance, t)),
            _ => false,
        };
        if !ok {
            return Err(err(path, format!("expected type {type_spec}")));
        }
    }

    if let Some(s) = instance.as_str() {
        let char_len = s.chars().count();
        if let Some(min) = obj.get("minLength").and_then(Value::as_u64) {
            if (char_len as u64) < min {
                return Err(err(path, format!("string shorter than minLength {min}")));
            }
        }
        if let Some(max) = obj.get("maxLength").and_then(Value::as_u64) {
            if (char_len as u64) > max {
                return Err(err(path, format!("string longer than maxLength {max}")));
            }
        }
        if let Some(pattern) = obj.get("pattern").and_then(Value::as_str) {
            matches_pattern(s, pattern, path)?;
        }
    }

    if let Some(num) = instance.as_f64() {
        if let Some(min) = obj.get("minimum").and_then(Value::as_f64) {
            if num < min {
                return Err(err(path, format!("number {num} below minimum {min}")));
            }
        }
        if let Some(max) = obj.get("maximum").and_then(Value::as_f64) {
            if num > max {
                return Err(err(path, format!("number {num} above maximum {max}")));
            }
        }
    }

    if let Some(items_arr) = instance.as_array() {
        if let Some(min) = obj.get("minItems").and_then(Value::as_u64) {
            if (items_arr.len() as u64) < min {
                return Err(err(path, format!("array has fewer than minItems {min}")));
            }
        }
        if let Some(max) = obj.get("maxItems").and_then(Value::as_u64) {
            if (items_arr.len() as u64) > max {
                return Err(err(path, format!("array exceeds maxItems {max}")));
            }
        }
        if obj.get("uniqueItems").and_then(Value::as_bool) == Some(true) {
            for i in 0..items_arr.len() {
                for j in (i + 1)..items_arr.len() {
                    if items_arr[i] == items_arr[j] {
                        return Err(err(path, "array items must be unique"));
                    }
                }
            }
        }
        if let Some(item_schema) = obj.get("items") {
            for (idx, item) in items_arr.iter().enumerate() {
                let child_path = format!("{path}[{idx}]");
                validate_node(root, item_schema, item, &child_path)?;
            }
        }
    }

    if let Some(map) = instance.as_object() {
        if let Some(max_props) = obj.get("maxProperties").and_then(Value::as_u64) {
            if (map.len() as u64) > max_props {
                return Err(err(path, format!("object exceeds maxProperties {max_props}")));
            }
        }
        if let Some(required) = obj.get("required").and_then(Value::as_array) {
            for key in required.iter().filter_map(Value::as_str) {
                if !map.contains_key(key) {
                    return Err(err(path, format!("missing required property '{key}'")));
                }
            }
        }
        if let Some(dep_req) = obj.get("dependentRequired").and_then(Value::as_object) {
            for (trigger, needed) in dep_req {
                if map.contains_key(trigger) {
                    if let Some(list) = needed.as_array() {
                        for req_key in list.iter().filter_map(Value::as_str) {
                            if !map.contains_key(req_key) {
                                return Err(err(
                                    path,
                                    format!("property '{trigger}' requires '{req_key}'"),
                                ));
                            }
                        }
                    }
                }
            }
        }
        let props = obj.get("properties").and_then(Value::as_object);
        let property_names_schema = obj.get("propertyNames");
        let additional = obj.get("additionalProperties");
        for (key, value) in map {
            let child_path = format!("{path}.{key}");
            if let Some(name_schema) = property_names_schema {
                validate_node(root, name_schema, &Value::String(key.clone()), &child_path)?;
            }
            if let Some(prop_schema) = props.and_then(|p| p.get(key)) {
                validate_node(root, prop_schema, value, &child_path)?;
            } else if let Some(add_schema) = additional {
                validate_node(root, add_schema, value, &child_path)?;
            }
        }
    }

    if let Some(all_of) = obj.get("allOf").and_then(Value::as_array) {
        for sub in all_of {
            validate_node(root, sub, instance, path)?;
        }
    }

    if let Some(any_of) = obj.get("anyOf").and_then(Value::as_array) {
        if !any_of
            .iter()
            .any(|sub| validate_node(root, sub, instance, path).is_ok())
        {
            return Err(err(path, "value did not match any branch in anyOf"));
        }
    }

    if let Some(one_of) = obj.get("oneOf").and_then(Value::as_array) {
        let matches = one_of
            .iter()
            .filter(|sub| validate_node(root, sub, instance, path).is_ok())
            .count();
        if matches != 1 {
            return Err(err(
                path,
                format!("value matched {matches} branches in oneOf (expected 1)"),
            ));
        }
    }

    if let Some(not_schema) = obj.get("not") {
        if validate_node(root, not_schema, instance, path).is_ok() {
            return Err(err(path, "value matched forbidden 'not' schema"));
        }
    }

    if let Some(if_schema) = obj.get("if") {
        if validate_node(root, if_schema, instance, path).is_ok() {
            if let Some(then_schema) = obj.get("then") {
                validate_node(root, then_schema, instance, path)?;
            }
        } else if let Some(else_schema) = obj.get("else") {
            validate_node(root, else_schema, instance, path)?;
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn valid_kotlin_symbols_ready() -> Value {
        json!({
            "schemaVersion": 1,
            "requestId": "req-1",
            "languageId": "kotlin",
            "status": "ready",
            "semanticLease": "lease-1",
            "snapshotHash": "a".repeat(64),
            "backend": "kotlin-compiler-jvm-declarations-k2-v1",
            "toolchainProjectionHash": "b".repeat(64),
            "buildProjectionHash": "c".repeat(64),
            "kotlinVersion": "2.0.21",
            "javaVersion": "21",
            "process": {
                "executableSha256": "d".repeat(64),
                "argumentsSha256": "e".repeat(64),
                "processId": 1234
            },
            "failure": null,
            "symbols": [{
                "id": format!("kotlin-jvm-type-v1:{}", "f".repeat(64)),
                "name": "Greeter",
                "kind": "class",
                "file": "src/main/kotlin/Greeter.kt",
                "startLine": 1,
                "startCharacter": 0,
                "endLine": 1,
                "endCharacter": 13
            }],
            "truncated": false
        })
    }

    #[test]
    fn accepts_valid_kotlin_symbols_payload() {
        assert!(validate_kotlin_symbols_response(&valid_kotlin_symbols_ready()).is_ok());
    }

    #[test]
    fn rejects_extra_fields_and_conditional_failure_mismatch() {
        let mut extra = valid_kotlin_symbols_ready();
        extra["unexpected"] = json!(true);
        assert!(validate_kotlin_symbols_response(&extra).is_err());

        let mut bad_ready = valid_kotlin_symbols_ready();
        bad_ready["failure"] = json!({"code": "kotlin.timeout", "message": "oops"});
        assert!(validate_kotlin_symbols_response(&bad_ready).is_err());

        let mut bad_error = valid_kotlin_symbols_ready();
        bad_error["status"] = json!("error");
        bad_error["failure"] = json!(null);
        assert!(validate_kotlin_symbols_response(&bad_error).is_err());
    }

    #[test]
    fn rejects_unsafe_paths_and_oversized_symbols_array() {
        let mut traversal = valid_kotlin_symbols_ready();
        traversal["symbols"][0]["file"] = json!("../secret/Greeter.kt");
        assert!(validate_kotlin_symbols_response(&traversal).is_err());

        let mut win_abs = valid_kotlin_symbols_ready();
        win_abs["symbols"][0]["file"] = json!("C:/src/Greeter.kt");
        assert!(validate_kotlin_symbols_response(&win_abs).is_err());

        let mut too_many = valid_kotlin_symbols_ready();
        let sym = too_many["symbols"][0].clone();
        too_many["symbols"] = Value::Array(vec![sym; 201]);
        let err = validate_kotlin_symbols_response(&too_many).unwrap_err();
        assert!(err.message.contains("maxItems 200"));
    }

    #[test]
    fn validates_workspace_refresh_and_context_authority_schemas() {
        let valid_refresh = json!({
            "status": "ready",
            "snapshotHash": "a".repeat(64),
            "generation": 1,
            "invalidatedProviders": ["java"],
            "stoppedSemanticLanguages": []
        });
        assert!(validate_workspace_refresh_response(&valid_refresh).is_ok());

        let mut bad_refresh = valid_refresh.clone();
        bad_refresh["generation"] = json!(0);
        assert!(validate_workspace_refresh_response(&bad_refresh).is_err());

        let mut dup_refresh = valid_refresh.clone();
        dup_refresh["invalidatedProviders"] = json!(["java", "java"]);
        assert!(validate_workspace_refresh_response(&dup_refresh).is_err());

        let valid_ctx = json!({
            "sdkHome": "/usr/lib/jvm/java-21",
            "expectedContextHash": "b".repeat(64),
            "contextSchemaVersion": "java-project-context-v7"
        });
        assert!(validate_java_context_authority(&valid_ctx).is_ok());

        let mut bad_ctx = valid_ctx.clone();
        bad_ctx["contextSchemaVersion"] = json!("java-project-context-v99");
        assert!(validate_java_context_authority(&bad_ctx).is_err());
    }

    #[test]
    fn validates_diagnostics_v2_request_and_response_defs() {
        let req = json!({
            "requestId": "req-1",
            "languageId": "typescript",
            "expectedSnapshotHash": "a".repeat(64),
            "semanticLease": "semantic-00000000-0000-0000-0000-000000000001",
            "sourceAuthority": { "kind": "saved-disk" }
        });
        assert!(validate_diagnostics_v2_request(&req).is_ok());

        let mut bad_req = req.clone();
        bad_req["languageId"] = json!("python");
        assert!(validate_diagnostics_v2_request(&bad_req).is_err());

        let resp = json!({
            "schemaVersion": 2,
            "requestId": "req-1",
            "languageId": "typescript",
            "status": "ready",
            "provider": {},
            "backend": "typescript-compiler-exact-v1",
            "semanticLease": "semantic-00000000-0000-0000-0000-000000000001",
            "projectSnapshotHash": "a".repeat(64),
            "providerSnapshotHash": "b".repeat(64),
            "sourceAuthority": { "kind": "saved-disk" },
            "rangeEncoding": "utf-16",
            "rangeCapability": "exact-utf16-or-explicit-partial",
            "runtime": {},
            "compilerAttestation": null,
            "failure": null,
            "diagnostics": [],
            "diagnosticsTotal": 0,
            "diagnosticsReturned": 0,
            "truncated": false,
            "responseBytes": 128
        });
        assert!(validate_diagnostics_v2_response(&resp).is_ok());

        let mut bad_resp = resp.clone();
        bad_resp["responseBytes"] = json!(0);
        assert!(validate_diagnostics_v2_response(&bad_resp).is_err());
    }

    #[test]
    fn validates_java_gradle_sync_request_and_result_including_property_names() {
        let req = json!({
            "buildSystem": "gradle",
            "expectedSnapshotHash": "a".repeat(64),
            "sdkHome": "/usr/lib/jvm/java-21",
            "gradleExecutable": "/opt/gradle/bin/gradle",
            "allowBuildExecution": true,
            "projectProperties": {
                "org.example.flag": "true"
            }
        });
        assert!(validate_java_gradle_sync_request(&req).is_ok());

        let mut bad_prop_name = req.clone();
        bad_prop_name["projectProperties"] = json!({"-invalid": "true"});
        assert!(validate_java_gradle_sync_request(&bad_prop_name).is_err());

        let mut rel_sdk = req.clone();
        rel_sdk["sdkHome"] = json!("jdk-21");
        assert!(validate_java_gradle_sync_request(&rel_sdk).is_err());

        let ok_result = json!({
            "schemaVersion": "java-gradle-sync-v1",
            "status": "synchronized",
            "snapshotHash": "b".repeat(64),
            "providerId": "gradle-effective-v1",
            "gradleVersion": "9.8.1",
            "sdkHome": "/usr/lib/jvm/java-21"
        });
        assert!(validate_java_gradle_sync_result(&ok_result).is_ok());

        let mut bad_result = ok_result.clone();
        bad_result["extra"] = json!(true);
        assert!(validate_java_gradle_sync_result(&bad_result).is_err());

        let refused_with_cause = json!({
            "schemaVersion": "java-gradle-sync-v1",
            "status": "refused",
            "error": {
                "code": "gradle.sync.exportFailed",
                "message": "Export failed",
                "cause": {
                    "code": "gradle.sync.cause.cacheReadOnly",
                    "message": "Read-only cache",
                    "evidence": "process-output"
                }
            }
        });
        assert!(validate_java_gradle_sync_result(&refused_with_cause).is_ok());

        let mut bad_cause = refused_with_cause.clone();
        bad_cause["error"]["cause"]["code"] = json!("gradle.sync.cause.invented");
        assert!(validate_java_gradle_sync_result(&bad_cause).is_err());
    }

    #[test]
    fn validates_java_declared_project_v1_schema() {
        let valid = json!({
            "schemaVersion": "java-declared-project-v1",
            "sdkHome": "/usr/lib/jvm/java-21",
            "modules": [{
                "id": "app",
                "root": ".",
                "sourceSets": [{
                    "id": "main",
                    "kind": "main",
                    "sourceRoots": ["src/main/java"],
                    "generatedSourceRoots": [],
                    "outputDirectories": ["target/classes"],
                    "compileClasspath": [],
                    "runtimeClasspath": [],
                    "release": 21,
                    "proc": "none"
                }]
            }]
        });
        assert!(validate_java_declared_project(&valid).is_ok());

        let mut bad_release = valid.clone();
        bad_release["modules"][0]["sourceSets"][0]["release"] = json!(7);
        assert!(validate_java_declared_project(&bad_release).is_err());

        let mut dup_roots = valid.clone();
        dup_roots["modules"][0]["sourceSets"][0]["sourceRoots"] =
            json!(["src/main/java", "src/main/java"]);
        assert!(validate_java_declared_project(&dup_roots).is_err());
    }

    #[test]
    fn validates_project_context_request_schema() {
        let valid = json!({
            "expectedSnapshotHash": "a".repeat(64),
            "sdkHome": "/usr/lib/jvm/java-21",
            "includeGradleKotlinSourceOwnership": true,
            "includeGradleKotlinBuildScripts": true,
            "includeGradleKotlinBuildScriptDependencies": true,
            "includeGradleKotlinSettingsNavigation": true,
            "includeGradleKotlinIncludedBuildNavigation": true
        });
        assert!(validate_project_context_request(&valid).is_ok());

        let mut bad_both_selectors = valid.clone();
        bad_both_selectors["moduleId"] = json!("app");
        bad_both_selectors["sourceSetId"] = json!("main");
        bad_both_selectors["sourceSetKind"] = json!("main");
        assert!(validate_project_context_request(&bad_both_selectors).is_err());

        let mut missing_module = valid.clone();
        missing_module["providerId"] = json!("gradle-effective-v1");
        assert!(validate_project_context_request(&missing_module).is_err());

        let mut extra_field = valid.clone();
        extra_field["unexpected"] = json!(true);
        assert!(validate_project_context_request(&extra_field).is_err());
    }

    #[test]
    fn validates_project_context_v7_schema_top_level_contract() {
        let refused = json!({
            "schemaVersion": "java-project-context-v7",
            "status": "refused",
            "snapshotHash": null,
            "contextHash": null,
            "sdk": [],
            "providers": [],
            "modules": [],
            "buildEvidence": [],
            "selectedSource": null,
            "analysis": null,
            "refusal": {
                "code": "java.context.unavailable",
                "message": "Context unavailable"
            }
        });
        assert!(validate_project_context_v7_response(&refused).is_ok());

        let mut bad_version = refused.clone();
        bad_version["schemaVersion"] = json!("java-project-context-v6");
        assert!(validate_project_context_v7_response(&bad_version).is_err());

        let mut extra = refused.clone();
        extra["unexpected"] = json!(true);
        assert!(validate_project_context_v7_response(&extra).is_err());
    }

    #[test]
    fn validates_c_saved_position_navigation_def() {
        let valid = json!({
            "schemaVersion": 1,
            "requestId": "req-1",
            "snapshotHash": "a".repeat(64),
            "indexGeneration": 1,
            "status": "ready",
            "kind": "definition",
            "providerId": "clang.c-saved-position.v1",
            "evidence": "compiler",
            "coverage": "captured-family",
            "symbolId": format!("c-decl:{}", "b".repeat(64)),
            "compilationContextHash": "c".repeat(64),
            "sourceAuthority": {
                "kind": "saved-snapshot",
                "path": "src/main.c",
                "sha256": "d".repeat(64),
                "position": { "line": 0, "character": 0 }
            },
            "items": [{
                "path": "src/main.c",
                "range": {
                    "start": { "line": 0, "character": 0 },
                    "end": { "line": 0, "character": 4 }
                },
                "translationUnits": ["src/main.c"]
            }]
        });
        assert!(validate_c_saved_position_navigation_response(&valid).is_ok());

        let mut bad_provider = valid.clone();
        bad_provider["providerId"] = json!("guessed.c");
        assert!(validate_c_saved_position_navigation_response(&bad_provider).is_err());

        let mut extra = valid.clone();
        extra["unexpected"] = json!(true);
        assert!(validate_c_saved_position_navigation_response(&extra).is_err());
    }

    #[test]
    fn validates_project_context_v1_through_v6_top_level_contracts() {
        for version in [
            "java-project-context-v1",
            "java-project-context-v2",
            "java-project-context-v3",
            "java-project-context-v4",
            "java-project-context-v5",
            "java-project-context-v6",
        ] {
            let refused = json!({
                "schemaVersion": version,
                "status": "refused",
                "snapshotHash": null,
                "contextHash": null,
                "sdk": [],
                "providers": [],
                "modules": [],
                "buildEvidence": [],
                "selectedSource": null,
                "analysis": null,
                "refusal": {
                    "code": "java.context.unavailable",
                    "message": "Context unavailable"
                }
            });
            assert!(
                validate_project_context_response_for_version(version, &refused).is_ok(),
                "{version} refused payload should validate"
            );

            let mut extra = refused.clone();
            extra["unexpected"] = json!(true);
            assert!(
                validate_project_context_response_for_version(version, &extra).is_err(),
                "{version} should reject unexpected property"
            );
        }
    }

    #[test]
    fn validates_entry_points_v1_and_v2_defs() {
        let base = json!({
            "schemaVersion": "java-entry-points-v1",
            "requestId": "req-ep-1",
            "kind": "entryPoints",
            "status": "ready",
            "snapshotHash": "a".repeat(64),
            "indexGeneration": 1,
            "contextHash": "b".repeat(64),
            "contextSchemaVersion": "java-project-context-v5",
            "providerId": "java-jdt-bindings-v1",
            "backend": "eclipse-jdt-3.44-bindings-v1",
            "evidence": "compiler",
            "provenanceHash": "c".repeat(64),
            "scope": {
                "providerId": "maven-effective-v1",
                "moduleId": "app",
                "sourceSetId": "main"
            },
            "platformIdentities": ["d".repeat(64)],
            "launcherRelease": 21,
            "launchProfile": "classic-declared-v1",
            "scopeAnalysisComplete": true,
            "complete": false,
            "coverage": {
                "qualifiedProfiles": ["classic-declared-v1"],
                "unqualifiedProfiles": ["inherited-v1", "java25-v1", "compact-preview-v1"]
            },
            "returnedCount": 0,
            "totalEligibleCount": 0,
            "observedEligibleLowerBound": 0,
            "truncated": false,
            "candidates": []
        });
        assert!(validate_entry_points_response(false, &base).is_ok());

        let mut bad = base.clone();
        bad["unexpected"] = json!(true);
        assert!(validate_entry_points_response(false, &bad).is_err());

        let mut v2 = base.clone();
        v2["schemaVersion"] = json!("java-entry-points-v2");
        v2["providerId"] = json!("java-sdk-launcher-v2");
        v2["backend"] = json!("jdk25-javac");
        v2["launcherRelease"] = json!(25);
        v2["launchProfile"] = json!("java25-v1");
        v2["coverage"] = json!({
            "qualifiedProfiles": ["java25-v1"],
            "unqualifiedProfiles": ["compact-preview-v1"],
            "qualifiedCell": {
                "sourceLevel": 25,
                "targetLevel": 25,
                "platformRelease": 25,
                "launcherRelease": 25,
                "preview": false
            }
        });
        v2["launcher"] = json!({
            "sdkHome": "/usr/lib/jvm/java-25",
            "executable": "/usr/lib/jvm/java-25/bin/java",
            "executableSha256": "e".repeat(64),
            "compilerSha256": "f".repeat(64),
            "platformIdentity": "d".repeat(64)
        });
        v2["analysis"] = json!({
            "snapshotHash": "a".repeat(64),
            "workerSha256": "1".repeat(64),
            "sourceLevel": 25,
            "targetLevel": 25,
            "analyzedSourceCount": 1,
            "classpathInputs": []
        });
        v2["ineligibleCount"] = json!(0);
        v2["ineligibleTypesTruncated"] = json!(false);
        v2["ineligibleTypes"] = json!([]);
        assert!(validate_entry_points_response(true, &v2).is_ok());

        let mut bad_v2 = v2.clone();
        bad_v2["launcherRelease"] = json!(21);
        assert!(validate_entry_points_response(true, &bad_v2).is_err());
    }

    #[test]
    fn validates_java_navigation_response_defs() {
        let base_location = json!({
            "path": "src/main/java/example/Helper.java",
            "range": {
                "start": { "line": 1, "character": 0 },
                "end": { "line": 1, "character": 6 }
            }
        });
        let base_symbol = json!({
            "id": "sym-1",
            "name": "Helper",
            "symbolKind": "class",
            "languageId": "java",
            "providerId": "java-jdt-bindings-v1",
            "backend": "eclipse-jdt-3.44-bindings-v1",
            "evidence": "compiler",
            "completeness": "semantic",
            "location": base_location
        });
        let cache = json!({ "entries": 1, "hits": 0, "misses": 1 });
        let source_authority = json!({
            "kind": "saved-snapshot",
            "path": "src/main/java/example/Main.java",
            "contentSha256": "a".repeat(64)
        });

        let type_def = json!({
            "schemaVersion": 1,
            "requestId": "req-td",
            "status": "ready",
            "kind": "typeDefinition",
            "snapshotHash": "b".repeat(64),
            "indexGeneration": 1,
            "providerId": "java-jdt-bindings-v1",
            "backend": "eclipse-jdt-3.44-bindings-v1",
            "evidence": "compiler",
            "completeness": "semantic",
            "provenanceHash": "c".repeat(64),
            "sourceAuthority": source_authority,
            "cache": cache,
            "target": base_symbol,
            "locations": [base_location],
            "scope": "workspace-source"
        });
        assert!(validate_java_navigation_response("typeDefinition", &type_def).is_ok());
        let mut bad_td = type_def.clone();
        bad_td["scope"] = json!("wrong-scope");
        assert!(validate_java_navigation_response("typeDefinition", &bad_td).is_err());

        let impls = json!({
            "schemaVersion": 1,
            "requestId": "req-impl",
            "status": "ready",
            "kind": "implementations",
            "snapshotHash": "b".repeat(64),
            "indexGeneration": 1,
            "providerId": "java-jdt-bindings-v1",
            "backend": "eclipse-jdt-3.44-bindings-v1",
            "evidence": "compiler",
            "completeness": "semantic",
            "provenanceHash": "c".repeat(64),
            "sourceAuthority": source_authority,
            "cache": cache,
            "root": base_symbol,
            "targetKind": "method",
            "scope": "workspace-source",
            "complete": true,
            "warningCount": 0,
            "total": 0,
            "returned": 0,
            "truncated": false,
            "items": []
        });
        assert!(validate_java_navigation_response("implementations", &impls).is_ok());
        let mut bad_impl = impls.clone();
        bad_impl["locations"] = json!([]);
        assert!(validate_java_navigation_response("implementations", &bad_impl).is_err());

        let type_hierarchy = json!({
            "schemaVersion": 1,
            "requestId": "req-th",
            "status": "ready",
            "kind": "typeHierarchy",
            "snapshotHash": "b".repeat(64),
            "indexGeneration": 1,
            "providerId": "java-jdt-bindings-v1",
            "backend": "eclipse-jdt-3.44-bindings-v1",
            "evidence": "compiler",
            "completeness": "semantic",
            "provenanceHash": "c".repeat(64),
            "sourceAuthority": source_authority,
            "cache": cache,
            "root": base_symbol,
            "direction": "both",
            "scope": "workspace-source",
            "complete": true,
            "warningCount": 0,
            "total": 0,
            "returned": 0,
            "truncated": false,
            "items": []
        });
        assert!(validate_java_navigation_response("typeHierarchy", &type_hierarchy).is_ok());
        let mut bad_th = type_hierarchy.clone();
        bad_th["direction"] = json!("sideways");
        assert!(validate_java_navigation_response("typeHierarchy", &bad_th).is_err());

        let call_hierarchy = json!({
            "schemaVersion": 1,
            "requestId": "req-ch",
            "status": "ready",
            "kind": "callHierarchy",
            "snapshotHash": "b".repeat(64),
            "indexGeneration": 1,
            "providerId": "java-jdt-bindings-v1",
            "backend": "eclipse-jdt-3.44-bindings-v1",
            "evidence": "compiler",
            "completeness": "semantic",
            "provenanceHash": "c".repeat(64),
            "sourceAuthority": source_authority,
            "cache": cache,
            "root": base_symbol,
            "direction": "incoming",
            "scope": "workspace-direct-invocations",
            "targetScope": "workspace-source+resolved-classpath",
            "complete": true,
            "warningCount": 0,
            "total": 0,
            "returned": 0,
            "truncated": false,
            "items": []
        });
        assert!(validate_java_navigation_response("callHierarchy", &call_hierarchy).is_ok());
        let mut bad_ch = call_hierarchy.clone();
        bad_ch.as_object_mut().unwrap().remove("targetScope");
        assert!(validate_java_navigation_response("callHierarchy", &bad_ch).is_err());

        let hover = json!({
            "schemaVersion": 1,
            "requestId": "req-hover",
            "status": "ready",
            "kind": "hover",
            "snapshotHash": "b".repeat(64),
            "indexGeneration": 1,
            "providerId": "java-jdt-bindings-v1",
            "backend": "eclipse-jdt-3.44-bindings-v1",
            "evidence": "compiler",
            "completeness": "semantic",
            "provenanceHash": "c".repeat(64),
            "sourceAuthority": source_authority,
            "cache": cache,
            "range": base_location["range"],
            "contents": [{ "format": "markdown", "value": "class Helper" }],
            "complete": true,
            "warningCount": 0
        });
        assert!(validate_java_navigation_response("hover", &hover).is_ok());
        let mut bad_hover = hover.clone();
        bad_hover["contents"] = json!([{ "format": "html", "value": "<b>Helper</b>" }]);
        assert!(validate_java_navigation_response("hover", &bad_hover).is_err());
    }

    #[test]
    fn validates_signature_help_and_editor_compiler_diagnostics_defs() {
        let overlay = json!({
            "kind": "immutable-editor-overlay",
            "baseSnapshotHash": "a".repeat(64),
            "overlayHash": "f".repeat(64),
            "documents": [{
                "path": "src/main/java/example/Main.java",
                "version": 3,
                "contentSha256": "e".repeat(64)
            }]
        });

        let sig = json!({
            "schemaVersion": 1,
            "requestId": "req-sig",
            "status": "ready",
            "kind": "signatureHelp",
            "snapshotHash": "a".repeat(64),
            "providerSnapshotHash": "b".repeat(64),
            "indexGeneration": 1,
            "providerId": "java-jdt-bindings-v1",
            "backend": "eclipse-jdt-3.44-bindings-v1",
            "evidence": "compiler",
            "provenanceHash": "c".repeat(64),
            "contextHash": "d".repeat(64),
            "contextSchemaVersion": "java-project-context-v5",
            "platformIdentities": ["1".repeat(64)],
            "activeSignature": 0,
            "activeParameter": 0,
            "signatures": [{
                "label": "void run(int value)",
                "parameters": [{ "labelStart": 9, "labelEnd": 18 }]
            }],
            "sourceAuthority": overlay
        });
        assert!(validate_signature_help_response(&sig).is_ok());

        let mut open_call = sig.clone();
        open_call["openCallResolution"] = json!("unique-synthetic-completion");
        assert!(validate_signature_help_response(&open_call).is_ok());

        let mut bad_open_call = open_call.clone();
        bad_open_call["providerId"] = json!("other-provider");
        assert!(validate_signature_help_response(&bad_open_call).is_err());

        let mut bad_sig = sig.clone();
        bad_sig.as_object_mut().unwrap().remove("providerSnapshotHash");
        assert!(validate_signature_help_response(&bad_sig).is_err());

        let diag = json!({
            "schemaVersion": 1,
            "requestId": "req-diag",
            "snapshotHash": "a".repeat(64),
            "indexGeneration": 2,
            "status": "ready",
            "kind": "diagnostics",
            "providerId": "java-jdt-bindings-v1",
            "backend": "eclipse-jdt-3.44-bindings-v1",
            "evidence": "compiler",
            "coverage": "compiler-errors",
            "complete": true,
            "contextHash": "c".repeat(64),
            "contextSchemaVersion": "java-project-context-v2",
            "platformIdentities": ["d".repeat(64)],
            "providerSnapshotHash": "e".repeat(64),
            "provenanceHash": "b".repeat(64),
            "sourceAuthority": overlay,
            "analyzedSourceCount": 1,
            "total": 1,
            "items": [{
                "severity": "error",
                "code": "java.jdt.typeResolution",
                "message": "The method missing(int) is undefined",
                "location": {
                    "path": "src/main/java/example/Main.java",
                    "range": {
                        "start": { "line": 1, "character": 0 },
                        "end": { "line": 1, "character": 6 }
                    }
                }
            }]
        });
        assert!(validate_java_editor_compiler_diagnostics_response(&diag).is_ok());

        let mut v1_diag = diag.clone();
        v1_diag["contextSchemaVersion"] = json!("java-project-context-v1");
        assert!(validate_java_editor_compiler_diagnostics_response(&v1_diag).is_err());

        let mut long_msg_diag = diag.clone();
        long_msg_diag["items"][0]["message"] = json!("x".repeat(4097));
        assert!(validate_java_editor_compiler_diagnostics_response(&long_msg_diag).is_err());
    }

    #[test]
    fn validates_mutation_selection_and_editor_mutation_selection_defs() {
        let selection = json!({
            "schemaVersion": "java-mutation-selection-v1",
            "snapshotHash": "a".repeat(64),
            "contextHash": "b".repeat(64),
            "path": "Example.java",
            "position": { "line": 0, "character": 21 },
            "symbolId": "method-id",
            "symbolKind": "method",
            "bindingKey": "LExample;.run()V",
            "declaration": {
                "path": "Example.java",
                "range": {
                    "start": { "line": 0, "character": 21 },
                    "end": { "line": 0, "character": 24 }
                }
            },
            "contentSha256": "c".repeat(64),
            "provenanceHash": "d".repeat(64),
            "selectorHash": "e".repeat(64)
        });
        let saved = json!({
            "schemaVersion": 1,
            "requestId": "req-sel",
            "snapshotHash": "a".repeat(64),
            "indexGeneration": 7,
            "status": "ready",
            "kind": "mutationSelection",
            "providerId": "java-jdt-bindings-v1",
            "backend": "eclipse-jdt-3.44-bindings-v1",
            "evidence": "compiler",
            "completeness": "semantic",
            "provenanceHash": "d".repeat(64),
            "contextHash": "b".repeat(64),
            "contextSchemaVersion": "java-project-context-v7",
            "platformIdentities": ["f".repeat(64)],
            "sourceAuthority": {
                "kind": "saved-snapshot",
                "path": "Example.java",
                "contentSha256": "c".repeat(64)
            },
            "selection": selection
        });
        assert!(validate_mutation_selection_response(&saved).is_ok());

        let mut ctor_saved = saved.clone();
        ctor_saved["selection"]["symbolKind"] = json!("constructor");
        assert!(validate_mutation_selection_response(&ctor_saved).is_ok());

        let mut bad_saved = saved.clone();
        bad_saved["contextSchemaVersion"] = json!("java-project-context-v1");
        assert!(validate_mutation_selection_response(&bad_saved).is_err());

        let docs = json!([{
            "path": "Example.java",
            "version": 3,
            "contentSha256": "c".repeat(64)
        }]);
        let editor = json!({
            "schemaVersion": 1,
            "requestId": "req-esel",
            "snapshotHash": "a".repeat(64),
            "providerSnapshotHash": "1".repeat(64),
            "indexGeneration": 7,
            "status": "ready",
            "kind": "mutationSelection",
            "providerId": "java-jdt-bindings-v1",
            "backend": "eclipse-jdt-3.44-bindings-v1",
            "evidence": "compiler",
            "completeness": "semantic",
            "provenanceHash": "d".repeat(64),
            "contextHash": "b".repeat(64),
            "contextSchemaVersion": "java-project-context-v7",
            "platformIdentities": ["f".repeat(64)],
            "sourceAuthority": {
                "kind": "immutable-editor-overlay",
                "baseSnapshotHash": "a".repeat(64),
                "overlayHash": "2".repeat(64),
                "documents": docs
            },
            "selection": {
                "schemaVersion": "java-editor-mutation-selection-v1",
                "baseSnapshotHash": "a".repeat(64),
                "overlayHash": "2".repeat(64),
                "selectorHash": "e".repeat(64),
                "documents": docs,
                "selection": selection
            }
        });
        assert!(validate_editor_mutation_selection_response(&editor).is_ok());

        let mut bad_editor = editor.clone();
        bad_editor.as_object_mut().unwrap().remove("providerSnapshotHash");
        assert!(validate_editor_mutation_selection_response(&bad_editor).is_err());
    }

    #[test]
    fn validates_remaining_intelligence_query_defs() {
        let range = json!({
            "start": { "line": 1, "character": 0 },
            "end": { "line": 1, "character": 4 }
        });
        let location = json!({
            "path": "src/main/java/example/Main.java",
            "range": range
        });
        let overlay = json!({
            "kind": "immutable-editor-overlay",
            "baseSnapshotHash": "a".repeat(64),
            "overlayHash": "f".repeat(64),
            "documents": [{
                "path": "src/main/java/example/Main.java",
                "version": 1,
                "contentSha256": "e".repeat(64)
            }]
        });
        let cache = json!({ "entries": 1, "hits": 0, "misses": 1 });

        let completion = json!({
            "schemaVersion": 1,
            "requestId": "req-comp",
            "status": "ready",
            "kind": "completion",
            "snapshotHash": "a".repeat(64),
            "providerSnapshotHash": "b".repeat(64),
            "indexGeneration": 1,
            "providerId": "java-jdt-bindings-v1",
            "backend": "eclipse-jdt-3.44-bindings-v1",
            "evidence": "compiler",
            "provenanceHash": "c".repeat(64),
            "contextHash": "d".repeat(64),
            "incomplete": true,
            "items": [{
                "label": "compute",
                "symbolKind": "method",
                "detail": "int compute()",
                "insertText": "compute",
                "insertTextFormat": "plain-text",
                "commitCharacters": [],
                "replacementRange": range,
                "additionalTextEdits": []
            }],
            "sourceAuthority": overlay
        });
        assert!(validate_completion_response(&completion).is_ok());
        let mut bad_completion = completion.clone();
        bad_completion["contextSchemaVersion"] = json!("java-project-context-v5");
        assert!(validate_completion_response(&bad_completion).is_err());

        let definition = json!({
            "schemaVersion": 1,
            "requestId": "req-def",
            "status": "ready",
            "kind": "definition",
            "snapshotHash": "a".repeat(64),
            "indexGeneration": 1,
            "providerId": "java-jdt-bindings-v1",
            "backend": "eclipse-jdt-3.44-bindings-v1",
            "evidence": "compiler",
            "completeness": "semantic",
            "provenanceHash": "c".repeat(64),
            "contextHash": "d".repeat(64),
            "contextSchemaVersion": "java-project-context-v7",
            "platformIdentities": ["1".repeat(64)],
            "locations": [location],
            "sourceAuthority": overlay,
            "cache": cache
        });
        assert!(validate_definition_response(&definition).is_ok());
        let mut bad_def = definition.clone();
        bad_def["locations"] = json!([location, location]);
        assert!(validate_definition_response(&bad_def).is_err());

        let references = json!({
            "schemaVersion": 1,
            "requestId": "req-refs",
            "status": "ready",
            "kind": "references",
            "snapshotHash": "a".repeat(64),
            "indexGeneration": 1,
            "providerId": "java-jdt-bindings-v1",
            "backend": "eclipse-jdt-3.44-bindings-v1",
            "evidence": "compiler",
            "completeness": "semantic",
            "provenanceHash": "c".repeat(64),
            "contextHash": "d".repeat(64),
            "contextSchemaVersion": "java-project-context-v7",
            "platformIdentities": ["1".repeat(64)],
            "total": 0,
            "returned": 0,
            "truncated": false,
            "complete": true,
            "warningCount": 0,
            "references": [],
            "sourceAuthority": overlay,
            "cache": cache
        });
        assert!(validate_references_response(&references).is_ok());
        let mut bad_refs = references.clone();
        bad_refs.as_object_mut().unwrap().remove("platformIdentities");
        assert!(validate_references_response(&bad_refs).is_err());

        let hover = json!({
            "schemaVersion": 1,
            "requestId": "req-hov",
            "status": "ready",
            "kind": "hover",
            "snapshotHash": "a".repeat(64),
            "providerSnapshotHash": "b".repeat(64),
            "indexGeneration": 1,
            "providerId": "kotlin-k2-draft-assist-v1",
            "backend": "kotlin-compiler-jvm-declarations-k2-v1",
            "evidence": "compiler",
            "provenanceHash": "c".repeat(64),
            "contextHash": "d".repeat(64),
            "range": range,
            "contents": [{ "format": "plain-text", "value": "val x: Int" }],
            "sourceAuthority": overlay
        });
        assert!(validate_hover_response(&hover).is_ok());
        let mut bad_hover = hover.clone();
        bad_hover["contents"] = json!([{ "format": "html", "value": "x" }]);
        assert!(validate_hover_response(&bad_hover).is_err());

        let quick_fix = json!({
            "schemaVersion": 1,
            "requestId": "req-qf",
            "status": "ready",
            "kind": "quickFix",
            "snapshotHash": "a".repeat(64),
            "providerSnapshotHash": "b".repeat(64),
            "indexGeneration": 1,
            "providerId": "kotlin-k2-draft-assist-v1",
            "backend": "kotlin-compiler-jvm-declarations-k2-v1",
            "evidence": "compiler",
            "provenanceHash": "c".repeat(64),
            "contextHash": "d".repeat(64),
            "sourceAuthority": overlay,
            "actions": [{
                "id": "kotlin.addMissingImport",
                "title": "Import example.Helper",
                "qualifiedName": "example.Helper",
                "writeAuthority": "editor-buffer",
                "path": "src/main/kotlin/example/Main.kt",
                "edit": {
                    "range": range,
                    "newText": "import example.Helper\n"
                }
            }]
        });
        assert!(validate_kotlin_quick_fix_response(&quick_fix).is_ok());
        let mut scoped_qf = quick_fix.clone();
        scoped_qf["sourceSetKind"] = json!("test");
        scoped_qf["javaEvidence"] = json!("draft-main-source-classes");
        scoped_qf["draftMainDependencyScope"] = json!({
            "buildModelProviderId": "gradle-model-v1",
            "ownerModuleId": ":core",
            "ownerSourceSetId": ":core:main",
            "consumerModuleId": ":app",
            "javaSourceSetId": ":app:main:java",
            "kotlinSourceSetId": ":app:main:kotlin"
        });
        scoped_qf["draftMainDependencyScopes"] = json!([{
            "buildModelProviderId": "gradle-model-v1",
            "ownerModuleId": ":core",
            "ownerSourceSetId": ":core:main",
            "consumerModuleId": ":app",
            "javaSourceSetId": ":app:main:java",
            "kotlinSourceSetId": ":app:main:kotlin",
            "compileModuleIds": [":core"]
        }]);
        assert!(validate_kotlin_quick_fix_response(&scoped_qf).is_ok());
        let mut bad_scoped_qf = scoped_qf.clone();
        bad_scoped_qf["draftMainDependencyScope"]["unexpected"] = json!(true);
        assert!(validate_kotlin_quick_fix_response(&bad_scoped_qf).is_err());
        let mut empty_qf = quick_fix.clone();
        empty_qf["actions"] = json!([]);
        assert!(validate_kotlin_quick_fix_response(&empty_qf).is_err());
    }
}
