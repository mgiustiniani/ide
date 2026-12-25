//! Public method descriptors and operation-specific discovery requirements.

use std::collections::{BTreeMap, HashSet};

use serde::Serialize;
use serde_json::Value;

use super::capability_policy::required_bool;
use super::contract::PROTOCOL_FAILED;

const MAX_METHOD_FEATURES: usize = 512;
const MAX_METHOD_STRING_BYTES: usize = 256;
pub(super) const DIAGNOSTICS_V2_METHOD: &str = "diagnostics.v2";
const DIAGNOSTICS_V2_STABILITY: &str = "additive-api-0.2";
const DIAGNOSTICS_V2_FEATURES: [&str; 8] = [
    "requestCorrelation",
    "semanticLease",
    "savedDiskAuthority",
    "immutableEditorOverlay",
    "exactUtf16Ranges",
    "structuredReadiness",
    "compilerAttestation",
    "boundedResponse",
];

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct MethodCapability {
    pub(super) name: String,
    pub(super) stability: String,
    pub(super) requires_project: bool,
    pub(super) writes_workspace: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) features: Option<BTreeMap<String, bool>>,
}

pub(super) fn normalize_method_capabilities(
    methods: &[Value],
) -> Result<Option<Vec<MethodCapability>>, String> {
    let mut names = HashSet::with_capacity(methods.len());
    let mut has_diagnostics_v2 = false;
    let mut has_complete_descriptors = !methods.is_empty();
    for method in methods {
        let object = method
            .as_object()
            .ok_or_else(|| PROTOCOL_FAILED.to_string())?;
        let name = bounded_method_string(object.get("name"))?;
        has_diagnostics_v2 |= name == DIAGNOSTICS_V2_METHOD;
        if !names.insert(name) {
            return Err(PROTOCOL_FAILED.to_string());
        }
        has_complete_descriptors &=
            object.contains_key("requiresProject") && object.contains_key("writesWorkspace");
    }

    // A name-only legacy list still serves the legacy import gate. Keep its missing
    // authority fields absent. A diagnostics.v2 claim must use the complete contract.
    if !has_complete_descriptors && !has_diagnostics_v2 {
        return Ok(None);
    }

    methods
        .iter()
        .map(normalize_method_capability)
        .collect::<Result<Vec<_>, _>>()
        .map(Some)
}

fn normalize_method_capability(value: &Value) -> Result<MethodCapability, String> {
    let object = value
        .as_object()
        .ok_or_else(|| PROTOCOL_FAILED.to_string())?;
    if object.len() < 4
        || object.len() > 5
        || object.keys().any(|key| {
            !matches!(
                key.as_str(),
                "name" | "stability" | "requiresProject" | "writesWorkspace" | "features"
            )
        })
    {
        return Err(PROTOCOL_FAILED.to_string());
    }
    let name = bounded_method_string(object.get("name"))?;
    let stability = bounded_method_string(object.get("stability"))?;
    let requires_project = required_bool(object, "requiresProject")?;
    let writes_workspace = required_bool(object, "writesWorkspace")?;
    let features = match object.get("features") {
        None => None,
        Some(value) => Some(normalize_method_features(value)?),
    };

    let method = MethodCapability {
        name,
        stability,
        requires_project,
        writes_workspace,
        features,
    };
    if method.name == DIAGNOSTICS_V2_METHOD && !has_diagnostics_v2_authority(&method) {
        return Err(PROTOCOL_FAILED.to_string());
    }
    Ok(method)
}

fn normalize_method_features(value: &Value) -> Result<BTreeMap<String, bool>, String> {
    let object = value
        .as_object()
        .filter(|features| !features.is_empty() && features.len() <= MAX_METHOD_FEATURES)
        .ok_or_else(|| PROTOCOL_FAILED.to_string())?;
    object
        .iter()
        .map(|(name, value)| {
            if name.trim() != name
                || name.is_empty()
                || name.len() > MAX_METHOD_STRING_BYTES
                || name.chars().any(char::is_control)
            {
                return Err(PROTOCOL_FAILED.to_string());
            }
            value
                .as_bool()
                .map(|enabled| (name.clone(), enabled))
                .ok_or_else(|| PROTOCOL_FAILED.to_string())
        })
        .collect()
}

fn bounded_method_string(value: Option<&Value>) -> Result<String, String> {
    value
        .and_then(Value::as_str)
        .filter(|value| {
            value.trim() == *value
                && !value.is_empty()
                && value.len() <= MAX_METHOD_STRING_BYTES
                && !value.chars().any(char::is_control)
        })
        .map(ToString::to_string)
        .ok_or_else(|| PROTOCOL_FAILED.to_string())
}

fn diagnostics_v2_features_are_exact(features: Option<&BTreeMap<String, bool>>) -> bool {
    features.is_some_and(|features| {
        features.len() == DIAGNOSTICS_V2_FEATURES.len()
            && DIAGNOSTICS_V2_FEATURES
                .iter()
                .all(|feature| features.get(*feature) == Some(&true))
    })
}

pub(super) fn diagnostics_v2_is_advertised(methods: &[MethodCapability]) -> bool {
    let mut matching = methods
        .iter()
        .filter(|method| method.name == DIAGNOSTICS_V2_METHOD);
    matching.next().is_some_and(has_diagnostics_v2_authority) && matching.next().is_none()
}

fn has_diagnostics_v2_authority(method: &MethodCapability) -> bool {
    method.stability == DIAGNOSTICS_V2_STABILITY
        && method.requires_project
        && !method.writes_workspace
        && diagnostics_v2_features_are_exact(method.features.as_ref())
}
