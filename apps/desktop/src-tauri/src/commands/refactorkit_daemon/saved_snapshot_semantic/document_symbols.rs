use super::{
    authorize_current_workspace, authorize_workspace_file, call_active, ensure_live, lock, reset,
    runtime_capability_is_v062, sha256_digest, valid_metadata, ManagedCapabilityMetadata,
    SavedSnapshotSemanticError, SavedSnapshotSemanticState, SemanticAuthority, SemanticResult,
    BACKEND, MAX_SOURCE_BYTES, PROVIDER_VERSION_080,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::io::Read;
use std::path::Path;

const STAGE: &str = "document-symbols";
const LIMIT: usize = 200;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DocumentSymbolsRequest {
    workspace_id: String,
    workspace_generation: u64,
    session_id: String,
    semantic_lease: String,
    language_id: String,
    request_id: String,
    path: String,
    saved_sha256: String,
    overlay: Option<EditorOverlay>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct EditorOverlay {
    version: u64,
    text: String,
}

#[derive(Deserialize, Serialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(deny_unknown_fields)]
struct Point {
    line: usize,
    character: usize,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Range {
    start: Point,
    end: Point,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SymbolLocation {
    path: String,
    range: Range,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ProviderSymbol {
    id: String,
    name: String,
    symbol_kind: String,
    language_id: String,
    provider_id: String,
    backend: String,
    evidence: String,
    completeness: String,
    provenance_hash: String,
    location: SymbolLocation,
}

#[derive(Serialize)]
struct Symbol {
    id: String,
    name: String,
    kind: String,
    range: Range,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentSymbolsResult {
    request_id: String,
    truncated: bool,
    symbols: Vec<Symbol>,
}

pub fn read(
    request: DocumentSymbolsRequest,
    state: &SavedSnapshotSemanticState,
) -> SemanticResult<DocumentSymbolsResult> {
    let mut manager = lock(state, STAGE)?;
    ensure_live(&mut manager, STAGE)?;
    let authority = manager.authority.as_ref().ok_or_else(unauthorized)?.clone();
    authorize_request(&request, &authority)?;
    authorize_current_workspace(&authority, STAGE)?;
    let path = authorize_workspace_file(&authority.workspace_root, &request.path, STAGE)?;
    let generation = authority
        .document_symbol_generation
        .ok_or_else(unavailable)?;
    let capabilities = manager
        .session
        .as_ref()
        .and_then(|session| session.capabilities.as_ref())
        .ok_or_else(unavailable)?;
    if !supports_document_symbols(capabilities, &authority, &path) {
        return Err(unavailable());
    }

    let saved = saved_source(&authority.workspace_root, &path, &request.saved_sha256)?;
    let response = call_active(
        &mut manager,
        "intelligence.query",
        query(&request, &authority, generation),
        "REFACTORKIT_DOCUMENT_SYMBOLS_FAILED",
        STAGE,
    )?;
    if stale_response(&response, &request, &authority) {
        reset(&mut manager, false);
        return Err(stale());
    }
    authorize_current_workspace(&authority, STAGE)?;
    authorize_workspace_file(&authority.workspace_root, &path, STAGE)?;
    saved_source(&authority.workspace_root, &path, &request.saved_sha256)?;
    normalize(response, &request, &authority, generation, &saved).inspect_err(|error| {
        if error.code == "REFACTORKIT_DOCUMENT_SYMBOLS_RESPONSE_REJECTED" {
            reset(&mut manager, false);
        }
    })
}

fn authorize_request(
    request: &DocumentSymbolsRequest,
    authority: &SemanticAuthority,
) -> SemanticResult<()> {
    if request.workspace_id != authority.workspace_id
        || request.workspace_generation != authority.workspace_generation
        || request.session_id != authority.session_id
        || request.semantic_lease != authority.semantic_lease
        || request.language_id != authority.language_id
        || !valid_metadata(&request.request_id)
        || !sha256_digest(&request.saved_sha256)
        || request.overlay.as_ref().is_some_and(|overlay| {
            overlay.version == 0 || overlay.text.len() as u64 > MAX_SOURCE_BYTES
        })
    {
        return Err(unauthorized());
    }
    Ok(())
}

fn supports_document_symbols(
    metadata: &ManagedCapabilityMetadata,
    authority: &SemanticAuthority,
    path: &str,
) -> bool {
    if authority.provider_version != PROVIDER_VERSION_080
        || metadata.provider_version != authority.provider_version
    {
        return false;
    }
    let methods = metadata.methods.as_deref().unwrap_or_default();
    let mut queries = methods
        .iter()
        .filter(|method| method.name == "intelligence.query");
    if !queries.next().is_some_and(|method| {
        method.stability == "experimental"
            && method.requires_project
            && !method.writes_workspace
            && method
                .features
                .as_ref()
                .and_then(|features| features.get("documentSymbols"))
                == Some(&true)
    }) || queries.next().is_some()
    {
        return false;
    }
    let Some(schema) = metadata.language_kernel.schema.as_ref() else {
        return false;
    };
    let extension = Path::new(path).extension().and_then(|value| value.to_str());
    let mut operations = schema
        .adapters
        .iter()
        .filter(|adapter| adapter.language_id == authority.language_id)
        .flat_map(|adapter| &adapter.capabilities)
        .filter(|operation| operation.operation == "documentSymbols");
    operations.next().is_some_and(|operation| {
        operation.backend == BACKEND
            && operation.stability == "experimental"
            && operation.evidence == "language-server"
            && operation.mutation_authority == "none"
            && runtime_capability_is_v062(&operation.runtime)
            && operation
                .extensions
                .iter()
                .any(|allowed| Some(allowed.as_str()) == extension)
    }) && operations.next().is_none()
}

fn saved_source(root: &Path, path: &str, expected: &str) -> SemanticResult<String> {
    let file = crate::commands::rooted_file::open_checked(root, path).map_err(|_| stale())?;
    if !file.metadata().map_err(|_| stale())?.is_file() {
        return Err(stale());
    }
    let mut source = String::new();
    file.take(MAX_SOURCE_BYTES + 1)
        .read_to_string(&mut source)
        .map_err(|_| stale())?;
    if source.len() as u64 > MAX_SOURCE_BYTES || digest(&source) != expected {
        return Err(stale());
    }
    Ok(source)
}

fn query(
    request: &DocumentSymbolsRequest,
    authority: &SemanticAuthority,
    generation: u64,
) -> Value {
    let source = match &request.overlay {
        None => json!({"kind":"saved-snapshot"}),
        Some(overlay) => json!({"kind":"immutable-editor-overlay","documents":[
            {"path":request.path,"version":overlay.version,"content":overlay.text}
        ]}),
    };
    json!({"requestId":request.request_id,"kind":"documentSymbols","languageId":authority.language_id,"path":request.path,
        "expectedSnapshotHash":authority.start_snapshot_hash,"expectedIndexGeneration":generation,
        "semanticLease":authority.semantic_lease,"sourceAuthority":source,"limit":LIMIT})
}

fn stale_response(
    response: &Value,
    request: &DocumentSymbolsRequest,
    authority: &SemanticAuthority,
) -> bool {
    response["requestId"] == request.request_id
        && response["kind"] == "documentSymbols"
        && response["status"] == "refused"
        && (response["snapshotHash"] != authority.start_snapshot_hash
            || matches!(
                response["error"]["code"].as_str(),
                Some(
                    "intelligence.snapshotStale"
                        | "intelligence.indexStale"
                        | "intelligence.semanticLeaseStale"
                        | "intelligence.semanticSessionNotReady"
                )
            ))
}

fn normalize(
    response: Value,
    request: &DocumentSymbolsRequest,
    authority: &SemanticAuthority,
    generation: u64,
    saved: &str,
) -> SemanticResult<DocumentSymbolsResult> {
    if response["requestId"] != request.request_id
        || response["kind"] != "documentSymbols"
        || response["schemaVersion"] != 1
        || response["snapshotHash"] != authority.start_snapshot_hash
        || response["indexGeneration"] != generation
    {
        return Err(invalid_response());
    }
    if response["status"] == "refused" || response["coverage"] == "partial" {
        return Err(unavailable());
    }
    let items = response["items"].as_array().ok_or_else(invalid_response)?;
    let truncated = response["truncated"]
        .as_bool()
        .ok_or_else(invalid_response)?;
    let total = response["total"].as_u64().ok_or_else(invalid_response)?;
    if response["status"] != "ready"
        || response["coverage"] != "declarations"
        || response["missingProviderLanguages"] != json!([])
        || items.len() > LIMIT
        || response["returned"] != items.len()
        || total < items.len() as u64
        || (!truncated && total != items.len() as u64)
    {
        return Err(invalid_response());
    }
    let text = result_text(&response, request, authority, saved)?;
    let lines: Vec<_> = text.split('\n').collect();
    let provider = format!("{}-lsp-symbols-v1", authority.language_id);
    let mut seen = HashSet::new();
    let mut symbols = Vec::with_capacity(items.len());
    for item in items {
        let item: ProviderSymbol =
            serde_json::from_value(item.clone()).map_err(|_| invalid_response())?;
        if !valid_metadata(&item.name)
            || !valid_metadata(&item.symbol_kind)
            || !valid_metadata(&item.id)
            || !seen.insert(item.id.clone())
            || item.language_id != authority.language_id
            || item.provider_id != provider
            || item.backend != BACKEND
            || item.evidence != "language-server"
            || item.completeness != "declarations"
            || !sha256_digest(&item.provenance_hash)
            || item.location.path != request.path
            || !valid_range(&item.location.range, &lines)
        {
            return Err(invalid_response());
        }
        symbols.push(Symbol {
            id: item.id,
            name: item.name,
            kind: item.symbol_kind,
            range: item.location.range,
        });
    }
    Ok(DocumentSymbolsResult {
        request_id: request.request_id.clone(),
        truncated,
        symbols,
    })
}

fn result_text<'a>(
    response: &Value,
    request: &'a DocumentSymbolsRequest,
    authority: &SemanticAuthority,
    saved: &'a str,
) -> SemanticResult<&'a str> {
    let Some(overlay) = &request.overlay else {
        if response.get("sourceAuthority").is_some()
            || response.get("providerSnapshotHash").is_some()
        {
            return Err(invalid_response());
        }
        return Ok(saved);
    };
    let source = &response["sourceAuthority"];
    let valid_digest = |digest: &Value| digest.as_str().is_some_and(sha256_digest);
    if source["kind"] != "immutable-editor-overlay"
        || source["baseSnapshotHash"] != authority.start_snapshot_hash
        || !valid_digest(&source["overlayHash"])
        || !valid_digest(&response["providerSnapshotHash"])
        || source["documents"]
            != json!([{
                "path":request.path,"version":overlay.version,"contentSha256":digest(&overlay.text)
            }])
    {
        return Err(invalid_response());
    }
    Ok(&overlay.text)
}

fn valid_range(range: &Range, lines: &[&str]) -> bool {
    let position = |point: &Point| {
        let Some(line) = lines.get(point.line) else {
            return false;
        };
        let line = line.strip_suffix('\r').unwrap_or(line);
        match line.encode_utf16().nth(point.character) {
            Some(unit) => !(0xdc00..=0xdfff).contains(&unit),
            None => point.character == line.encode_utf16().count(),
        }
    };
    range.start <= range.end && position(&range.start) && position(&range.end)
}

fn digest(text: &str) -> String {
    format!("{:x}", Sha256::digest(text.as_bytes()))
}

fn invalid_response() -> SavedSnapshotSemanticError {
    SavedSnapshotSemanticError::response("REFACTORKIT_DOCUMENT_SYMBOLS_RESPONSE_REJECTED", STAGE)
}

fn unavailable() -> SavedSnapshotSemanticError {
    SavedSnapshotSemanticError::request("REFACTORKIT_DOCUMENT_SYMBOLS_UNAVAILABLE", STAGE)
}

pub(in super::super) fn worker_failed() -> SavedSnapshotSemanticError {
    SavedSnapshotSemanticError::session_ended(STAGE)
}

fn unauthorized() -> SavedSnapshotSemanticError {
    SavedSnapshotSemanticError::request("REFACTORKIT_DOCUMENT_SYMBOLS_UNAUTHORIZED", STAGE)
}

fn stale() -> SavedSnapshotSemanticError {
    SavedSnapshotSemanticError::request(super::SNAPSHOT_STALE, STAGE)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn declaration_ranges_reject_split_surrogates_and_columns_past_crlf() {
        let line = ["🍎Alpha\r"];
        let range = |start, end| Range {
            start: Point {
                line: 0,
                character: start,
            },
            end: Point {
                line: 0,
                character: end,
            },
        };
        assert!(valid_range(&range(2, 7), &line));
        assert!(!valid_range(&range(1, 7), &line));
        assert!(!valid_range(&range(2, 8), &line));
        assert!(!valid_range(&range(7, 2), &line));
    }
}
