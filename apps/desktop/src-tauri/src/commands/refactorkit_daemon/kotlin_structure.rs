use std::collections::{BTreeMap, BTreeSet};
use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::editor_overlay::hash as draft_outline_overlay_hash;
use super::java_navigation::{
    configured_kotlin_toolchain, digest, normalize_editor_overlay_authority, point, valid_position,
    Document, Position, ProjectContext,
};
use super::java_project_context::{
    refresh_saved_authority, validate_operation_settings, with_selected_session, Active,
    with_workspace_session, JavaProjectContextState, Manager, SESSION_RETIRED_MESSAGE,
};
use super::path_policy::{canonical_workspace, safe_path};
use super::saved_snapshot_semantic::valid_semantic_lease;
use super::transport::{
    session_call_detailed_cancellable_with_grace, session_call_until_shutdown, session_call_until_shutdown_detailed, spawn_session, terminate,
    Session, SessionCallError, SessionCallErrorKind,
};
use crate::app_config::workspace_registry_path;
use crate::commands::workspace_registry::{
    active_workspace_generation, current_workspace_binding_at,
    current_workspace_binding_is_current, CurrentWorkspaceBinding,
};

pub(crate) mod diagnostics;
mod import_edits;
use import_edits::{check_import_organization_edit, check_missing_import_edit, kotlin_import_identifier};
#[cfg(test)]
use import_edits::kotlin_after_file_header;
pub(crate) mod project_queries;
mod scripts;

use scripts::{read_standalone_script, ScriptQuery};
#[cfg(test)]
use scripts::{
    query_standalone_script, query_standalone_script_with_cancellation,
    test_normalize as normalize_standalone_script,
    test_normalize_call_hierarchy as normalize_script_call_hierarchy,
    test_validate_response as validate_standalone_script_response,
    SCRIPT_QUERY, TEST_INVALID_RESPONSE as INVALID_SCRIPT_ANALYSIS,
};

use diagnostics::{draft_diagnostics, DRAFT_DIAGNOSTIC_LIMIT};
#[cfg(test)]
use diagnostics::read_diagnostics;

const TIMEOUT: Duration = Duration::from_secs(25);
pub(super) const KOTLIN_DRAFT_WORKER_TIMEOUT: Duration = Duration::from_secs(60);
const MAX_SOURCE_BYTES: usize = 1024 * 1024;
const MAX_REFERENCES: usize = 200;
const MAX_REFERENCE_SOURCE_BYTES: usize = 8 * 1024 * 1024;
const INVALID_RESPONSE: &str = "RefactorKit returned an invalid Kotlin outline.";
static QUERY: Mutex<()> = Mutex::new(());
static SHUTDOWN: AtomicBool = AtomicBool::new(false);
const KOTLIN_RENAME_PREVIEW: &[&str] = &[
    "kotlinSavedPrivateCursorRename",
    "kotlinSavedPrivateRenameLeaseRebind",
];
const KOTLIN_RENAME_APPLY: &[&str] = &["kotlinSavedPrivateRenameVerifiedApply"];
const PRIVATE_PROPERTY_RENAME_PREVIEW: &str = "kotlinSavedPrivateTopLevelPropertyCursorRename";
const TEST_PRIVATE_PROPERTY_RENAME_PREVIEW: &str = "kotlinSavedTestPrivateTopLevelPropertyCursorRename";
const PUBLIC_JVM_RENAME_PREVIEW: &str = "kotlinSavedPublicJvmFunctionCursorRename";
const PUBLIC_JVM_RENAME_APPLY: &str = "kotlinSavedPublicJvmFunctionRenameVerifiedApply";
const PUBLIC_JVM_MEMBER_RENAME_PREVIEW: &str = "kotlinSavedPublicJvmMemberFunctionCursorRename";
const PUBLIC_JVM_MEMBER_RENAME_APPLY: &str = "kotlinSavedPublicJvmMemberFunctionRenameVerifiedApply";
const PUBLIC_JVM_EXTENSION_RENAME_PREVIEW: &str = "kotlinSavedPublicJvmExtensionFunctionCursorRename";
const PUBLIC_JVM_EXTENSION_RENAME_APPLY: &str = "kotlinSavedPublicJvmExtensionFunctionRenameVerifiedApply";
const PUBLIC_JVM_TYPE_RENAME_PREVIEW: &str = "kotlinSavedPublicJvmTypeCursorRename";
const PUBLIC_JVM_TYPE_RENAME_APPLY: &str = "kotlinSavedPublicJvmTypeRenameVerifiedApply";
const PUBLIC_JVM_PROPERTY_RENAME_PREVIEW: &str = "kotlinSavedPublicJvmPropertyCursorRename";
const PUBLIC_JVM_PROPERTY_RENAME_APPLY: &str = "kotlinSavedPublicJvmPropertyRenameVerifiedApply";
const DOWNSTREAM_PUBLIC_JVM_PROPERTY_RENAME_PREVIEW: &str = "kotlinSavedDownstreamPublicJvmPropertyCursorRename";
const DOWNSTREAM_PUBLIC_JVM_PROPERTY_RENAME_APPLY: &str = "kotlinSavedDownstreamPublicJvmPropertyRenameVerifiedApply";
pub(super) const VERIFIED_RENAME_TIMEOUT: Duration = Duration::from_secs(90);

const MAX_RENAME_FILES: usize = 128;
const ORGANIZE_IMPORTS_PREVIEW: &[&str] = &["kotlinSavedOrganizeImports"];
const ORGANIZE_IMPORTS_APPLY: &[&str] = &["kotlinSavedOrganizeImportsVerifiedApply"];
const FORMAT_PREVIEW: &[&str] = &["kotlinSavedFormatDocument"];
const FORMAT_APPLY: &[&str] = &["kotlinSavedFormatDocumentVerifiedApply"];
const MOVE_PREVIEW: &[&str] = &[
    "kotlinSavedTopLevelFunctionMove",
    "kotlinSavedTopLevelFunctionMoveLeaseRebind",
];
const MOVE_APPLY: &[&str] = &["kotlinSavedTopLevelFunctionMoveVerifiedApply"];
const SAFE_DELETE_PREVIEW: &[&str] = &[
    "kotlinSavedPrivateFunctionSafeDelete",
    "kotlinSavedPrivateFunctionSafeDeleteLeaseRebind",
];
const SAFE_DELETE_APPLY: &[&str] = &["kotlinSavedPrivateFunctionSafeDeleteVerifiedApply"];
const EXTRACT_VARIABLE_PREVIEW: &[&str] = &[
    "kotlinSavedExtractVariableLocalInitializer",
    "kotlinSavedExtractVariableLocalInitializerLeaseRebind",
];
const EXTRACT_VARIABLE_APPLY: &[&str] =
    &["kotlinSavedExtractVariableLocalInitializerVerifiedApply"];
const INLINE_VARIABLE_PREVIEW: &[&str] = &[
    "kotlinSavedInlineVariableLocalInitializer",
    "kotlinSavedInlineVariableLocalInitializerLeaseRebind",
];
const INLINE_VARIABLE_APPLY: &[&str] = &["kotlinSavedInlineVariableLocalInitializerVerifiedApply"];

const EXTRACT_METHOD_PREVIEW: &[&str] = &[
    "kotlinSavedExtractMethodIntExpression",
    "kotlinSavedExtractMethodIntExpressionLeaseRebind",
];
const EXTRACT_METHOD_APPLY: &[&str] = &["kotlinSavedExtractMethodIntExpressionVerifiedApply"];

const INLINE_METHOD_PREVIEW: &[&str] = &[
    "kotlinSavedInlineMethodIntExpression",
    "kotlinSavedInlineMethodIntExpressionLeaseRebind",
];
const INLINE_METHOD_APPLY: &[&str] = &["kotlinSavedInlineMethodIntExpressionVerifiedApply"];

const REORDER_PARAMETERS_PREVIEW: &[&str] = &[
    "kotlinSavedReorderIntParameters",
    "kotlinSavedReorderIntParametersLeaseRebind",
];
const REORDER_PARAMETERS_APPLY: &[&str] = &["kotlinSavedReorderIntParametersVerifiedApply"];
const MAX_KOTLIN_REORDER_PARAMETERS: usize = 16;
const ADD_PARAMETER_PREVIEW: &[&str] = &[
    "kotlinSavedAddIntParameter",
    "kotlinSavedAddIntParameterLeaseRebind",
];
const ADD_PARAMETER_APPLY: &[&str] = &["kotlinSavedAddIntParameterVerifiedApply"];
const READ_ADD_PARAMETER_FEATURES: &[&str] = &[
    "declaredParameterOrder",
    "savedCursor",
    "semanticLease",
    "addIntParameterTargets",
];
const REMOVE_PARAMETER_PREVIEW: &[&str] = &[
    "kotlinSavedRemoveIntParameter",
    "kotlinSavedRemoveIntParameterLeaseRebind",
];
const REMOVE_PARAMETER_APPLY: &[&str] = &["kotlinSavedRemoveIntParameterVerifiedApply"];
const READ_REMOVE_PARAMETER_FEATURES: &[&str] = &[
    "declaredParameterOrder",
    "savedCursor",
    "semanticLease",
    "removeIntParameterTargets",
];
const CHANGE_RETURN_TYPE_PREVIEW: &[&str] = &[
    "kotlinSavedChangeIntToLongReturnType",
    "kotlinSavedChangeIntToLongReturnTypeLeaseRebind",
];
const NARROW_RETURN_TYPE_PREVIEW: &[&str] = &[
    CHANGE_RETURN_TYPE_PREVIEW[0],
    CHANGE_RETURN_TYPE_PREVIEW[1],
    "kotlinSavedChangeLongToIntReturnType",
];
const PUBLIC_RETURN_TYPE_PREVIEW: &[&str] = &[
    CHANGE_RETURN_TYPE_PREVIEW[0],
    CHANGE_RETURN_TYPE_PREVIEW[1],
    "kotlinSavedPublicJvmReturnTypeJavaCallers",
];
const PUBLIC_NARROW_RETURN_TYPE_PREVIEW: &[&str] = &[
    PUBLIC_RETURN_TYPE_PREVIEW[0],
    PUBLIC_RETURN_TYPE_PREVIEW[1],
    PUBLIC_RETURN_TYPE_PREVIEW[2],
    NARROW_RETURN_TYPE_PREVIEW[2],
    "kotlinSavedPublicJvmChangeLongToIntReturnType",
];
const CHANGE_RETURN_TYPE_APPLY: &[&str] = &["kotlinSavedChangeIntToLongReturnTypeVerifiedApply"];
const CHANGE_PARAMETER_TYPE_PREVIEW: &[&str] = &[
    "kotlinSavedChangeIntToLongParameterType",
    "kotlinSavedChangeIntToLongParameterTypeLeaseRebind",
];
const CHANGE_PARAMETER_TYPE_JAVA_CALLERS: &str = "kotlinSavedConstructorParameterTypeJavaCallers";
const CHANGE_PARAMETER_TYPE_APPLY: &[&str] =
    &["kotlinSavedChangeIntToLongParameterTypeVerifiedApply"];
const READ_CHANGE_PARAMETER_TYPE_FEATURES: &[&str] = &[
    "declaredParameterOrder",
    "savedCursor",
    "semanticLease",
    "changeIntToLongParameterTargets",
];
const READ_PARAMETERS_METHOD: &str = "kotlin.changeSignatureParameters";
const REORDER_CONSTRUCTOR_TARGETS: &str = "kotlinSavedConstructorParameterOrder";
const EDIT_CONSTRUCTOR_PARAMETERS: &str = "kotlinSavedConstructorParameterAddRemove";
const READ_PARAMETERS_FEATURES: &[&str] =
    &["declaredParameterOrder", "savedCursor", "semanticLease"];

#[derive(Clone, Copy, PartialEq, Eq)]
enum PrivatePropertyRename {
    TopLevel,
    TopLevelReadWrite,
    Member,
    MemberReadWrite,
    Constructor,
    ConstructorReadWrite,
}

fn private_standard_lazy_rename_features(test_scope: bool) -> (&'static str, &'static str) {
    if test_scope {
        ("kotlinSavedTestPrivateStandardLazyPropertyRename", "kotlinSavedTestPrivateStandardLazyPropertyRenameVerifiedApply")
    } else {
        ("kotlinSavedPrivateStandardLazyPropertyRename", "kotlinSavedPrivateStandardLazyPropertyRenameVerifiedApply")
    }
}

fn standard_lazy_rename_metadata(plan: &Value) -> bool {
    plan["propertyDelegateKind"] == "standard-lazy"
        && plan["renameTargetKind"] == "property"
        && plan["renameScope"].is_null()
        && matches!(plan["propertyDeclarationKind"].as_str(), Some("top-level" | "member"))
        && plan["propertyMutability"] == "val"
        && plan.get("provenNamedArgumentTokenCount").is_none()
        && plan.get("provenReadWriteTokenCount").is_none()
}

fn private_property_callable_rename_features(test_scope: bool) -> (&'static str, &'static str) {
    if test_scope {
        ("kotlinSavedTestPrivatePropertyCallableReferenceRename", "kotlinSavedTestPrivatePropertyCallableReferenceRenameVerifiedApply")
    } else {
        ("kotlinSavedPrivatePropertyCallableReferenceRename", "kotlinSavedPrivatePropertyCallableReferenceRenameVerifiedApply")
    }
}

impl PrivatePropertyRename {
    fn from_plan(plan: &Value) -> Option<Self> {
        let mutability = plan["propertyMutability"].as_str()?;
        match (
            plan["propertyDeclarationKind"].as_str()?,
            mutability,
            plan.get("provenReadWriteTokenCount").map(Value::as_u64),
            plan.get("provenNamedArgumentTokenCount").map(Value::as_u64),
        ) {
            ("top-level", "val" | "var", None | Some(Some(0)), None) => Some(Self::TopLevel),
            ("top-level", "var", Some(Some(count)), None) if count > 0 => Some(Self::TopLevelReadWrite),
            ("member", "val" | "var", None | Some(Some(0)), None) => Some(Self::Member),
            ("member", "var", Some(Some(count)), None) if count > 0 => Some(Self::MemberReadWrite),
            ("constructor", "val" | "var", None | Some(Some(0)), Some(Some(_))) => Some(Self::Constructor),
            ("constructor", "var", Some(Some(count)), Some(Some(_))) if count > 0 => Some(Self::ConstructorReadWrite),
            _ => None,
        }
    }

    fn capabilities(self, test_scope: bool) -> (&'static str, Option<&'static str>) {
        match (self, test_scope) {
            (Self::TopLevel, false) => (PRIVATE_PROPERTY_RENAME_PREVIEW, None),
            (Self::TopLevel, true) => (TEST_PRIVATE_PROPERTY_RENAME_PREVIEW, None),
            (Self::TopLevelReadWrite, false) => (
                "kotlinSavedPrivateTopLevelReadWritePropertyCursorRename",
                Some("kotlinSavedPrivateTopLevelReadWritePropertyRenameVerifiedApply"),
            ),
            (Self::TopLevelReadWrite, true) => (
                "kotlinSavedTestPrivateTopLevelReadWritePropertyCursorRename",
                Some("kotlinSavedTestPrivateTopLevelReadWritePropertyRenameVerifiedApply"),
            ),
            (Self::Member, false) => (
                "kotlinSavedPrivateMemberPropertyCursorRename",
                Some("kotlinSavedPrivateMemberPropertyRenameVerifiedApply"),
            ),
            (Self::Member, true) => (
                "kotlinSavedTestPrivateMemberPropertyCursorRename",
                Some("kotlinSavedTestPrivateMemberPropertyRenameVerifiedApply"),
            ),
            (Self::MemberReadWrite, false) => (
                "kotlinSavedPrivateMemberReadWritePropertyCursorRename",
                Some("kotlinSavedPrivateMemberReadWritePropertyRenameVerifiedApply"),
            ),
            (Self::MemberReadWrite, true) => (
                "kotlinSavedTestPrivateMemberReadWritePropertyCursorRename",
                Some("kotlinSavedTestPrivateMemberReadWritePropertyRenameVerifiedApply"),
            ),
            (Self::Constructor, false) => (
                "kotlinSavedPrivateConstructorPropertyCursorRename",
                Some("kotlinSavedPrivateConstructorPropertyRenameVerifiedApply"),
            ),
            (Self::Constructor, true) => (
                "kotlinSavedTestPrivateConstructorPropertyCursorRename",
                Some("kotlinSavedTestPrivateConstructorPropertyRenameVerifiedApply"),
            ),
            (Self::ConstructorReadWrite, false) => (
                "kotlinSavedPrivateConstructorReadWritePropertyCursorRename",
                Some("kotlinSavedPrivateConstructorReadWritePropertyRenameVerifiedApply"),
            ),
            (Self::ConstructorReadWrite, true) => (
                "kotlinSavedTestPrivateConstructorReadWritePropertyCursorRename",
                Some("kotlinSavedTestPrivateConstructorReadWritePropertyRenameVerifiedApply"),
            ),
        }
    }
}

const PRIVATE_EXTENSION_FUNCTION_RENAME_PREVIEW: &str = "kotlinSavedPrivateExtensionFunctionCursorRename";
const PRIVATE_EXTENSION_FUNCTION_RENAME_APPLY: &str = "kotlinSavedPrivateExtensionFunctionRenameVerifiedApply";
const TEST_PRIVATE_EXTENSION_FUNCTION_RENAME_PREVIEW: &str = "kotlinSavedTestPrivateExtensionFunctionCursorRename";
const TEST_PRIVATE_EXTENSION_FUNCTION_RENAME_APPLY: &str = "kotlinSavedTestPrivateExtensionFunctionRenameVerifiedApply";

fn private_extension_function_rename_features(test_scope: bool) -> (&'static str, &'static str) {
    if test_scope {
        (TEST_PRIVATE_EXTENSION_FUNCTION_RENAME_PREVIEW, TEST_PRIVATE_EXTENSION_FUNCTION_RENAME_APPLY)
    } else {
        (PRIVATE_EXTENSION_FUNCTION_RENAME_PREVIEW, PRIVATE_EXTENSION_FUNCTION_RENAME_APPLY)
    }
}

fn extension_rename_new_name(plan: &Value) -> Option<&str> {
    if plan["functionDeclarationKind"] != "top-level-extension"
        || plan["renameTargetKind"] != "function"
        || !(plan["sourceSetKind"].is_null() || matches!(plan["sourceSetKind"].as_str(), Some("main" | "test")))
        || (plan["sourceSetKind"] == "test" && !matches!(plan["javaEvidence"].as_str(),
            Some("saved-main-source-classes" | "attested-main-output")))
    {
        return None;
    }
    let before = &plan["jvmCallableBindings"]["before"];
    let after = &plan["jvmCallableBindings"]["after"];
    let owner = before["ownerBinaryName"].as_str()?;
    let descriptor = before["descriptor"].as_str()?;
    let old_name = before["memberName"].as_str()?;
    let new_name = after["memberName"].as_str()?;
    let (parameters, return_type) = descriptor.strip_prefix('(')?.split_once(')')?;
    (before["kind"] == "callable"
        && after["kind"] == "callable"
        && !owner.is_empty() && owner.len() <= 512 && !owner.chars().any(char::is_control)
        && after["ownerBinaryName"] == owner
        && after["descriptor"] == descriptor
        && descriptor.len() <= 512 && !descriptor.chars().any(char::is_control)
        && (parameters.starts_with("Ljava/lang/String;") || parameters.starts_with('I'))
        && !return_type.is_empty()
        && kotlin_binding_name(old_name) && kotlin_binding_name(new_name)
        && old_name != new_name)
        .then_some(new_name)
}

fn private_type_alias_rename_features(test_scope: bool) -> (&'static str, &'static str) {
    if test_scope {
        (
            "kotlinSavedTestPrivateTypeAliasCursorRename",
            "kotlinSavedTestPrivateTypeAliasRenameVerifiedApply",
        )
    } else {
        (
            "kotlinSavedPrivateTypeAliasCursorRename",
            "kotlinSavedPrivateTypeAliasRenameVerifiedApply",
        )
    }
}

fn private_member_function_rename_features(test_scope: bool) -> (&'static str, &'static str) {
    if test_scope {
        (
            "kotlinSavedTestPrivateMemberFunctionCursorRename",
            "kotlinSavedTestPrivateMemberFunctionRenameVerifiedApply",
        )
    } else {
        (
            "kotlinSavedPrivateMemberFunctionCursorRename",
            "kotlinSavedPrivateMemberFunctionRenameVerifiedApply",
        )
    }
}

fn saved_edit_test_scope(value: &Value) -> Option<bool> {
    let scope = &value["sourceSetKind"];
    if scope == "test" {
        return Some(true);
    }
    let test_evidence = matches!(
        value["javaEvidence"].as_str(),
        Some("saved-main-source-classes" | "attested-main-output")
    );
    ((scope.is_null() || scope == "main") && !test_evidence).then_some(false)
}

#[derive(Clone, Copy)]
enum SavedEdit {
    Rename,
    OrganizeImports,
    Format,
    Move,
    SafeDelete,
    ExtractVariable,
    ExtractMethod,
    InlineVariable,
    InlineMethod,
    ReorderParameters,
    AddParameter,
    RemoveParameter,
    ChangeParameterType,
    ChangeReturnType,
}

impl SavedEdit {
    fn timeout(self) -> Duration {
        match self {
            Self::Rename => VERIFIED_RENAME_TIMEOUT,
            Self::OrganizeImports
            | Self::Format
            | Self::Move
            | Self::SafeDelete
            | Self::ExtractVariable
            | Self::ExtractMethod
            | Self::InlineVariable
            | Self::InlineMethod
            | Self::ReorderParameters
            | Self::AddParameter
            | Self::RemoveParameter
            | Self::ChangeParameterType
            | Self::ChangeReturnType => Duration::from_secs(90),
        }
    }

    fn operation(self) -> &'static str {
        match self {
            Self::Rename => "renameSymbol",
            Self::OrganizeImports => "organizeImports",
            Self::Format => "formatFile",
            Self::Move => "moveDeclaration",
            Self::SafeDelete => "safeDelete",
            Self::ExtractVariable => "extractVariable",
            Self::ExtractMethod => "extractMethod",
            Self::InlineVariable => "inlineVariable",
            Self::InlineMethod => "inlineMethod",
            Self::ReorderParameters => "changeSignature.reorderParameters",
            Self::AddParameter => "changeSignature.addParameter",
            Self::RemoveParameter => "changeSignature.removeParameter",
            Self::ChangeParameterType => "changeSignature.changeParameterType",
            Self::ChangeReturnType => "changeSignature.changeReturnType",
        }
    }

    fn preview_features(self) -> &'static [&'static str] {
        match self {
            Self::Rename => KOTLIN_RENAME_PREVIEW,
            Self::OrganizeImports => ORGANIZE_IMPORTS_PREVIEW,
            Self::Format => FORMAT_PREVIEW,
            Self::Move => MOVE_PREVIEW,
            Self::SafeDelete => SAFE_DELETE_PREVIEW,
            Self::ExtractVariable => EXTRACT_VARIABLE_PREVIEW,
            Self::ExtractMethod => EXTRACT_METHOD_PREVIEW,
            Self::InlineVariable => INLINE_VARIABLE_PREVIEW,
            Self::InlineMethod => INLINE_METHOD_PREVIEW,
            Self::ReorderParameters => REORDER_PARAMETERS_PREVIEW,
            Self::AddParameter => ADD_PARAMETER_PREVIEW,
            Self::RemoveParameter => REMOVE_PARAMETER_PREVIEW,
            Self::ChangeParameterType => CHANGE_PARAMETER_TYPE_PREVIEW,
            Self::ChangeReturnType => CHANGE_RETURN_TYPE_PREVIEW,
        }
    }

    fn test_capabilities(self) -> Option<(&'static str, &'static str)> {
        match self {
            Self::Rename => Some((
                "kotlinSavedTestPrivateCursorRename",
                "kotlinSavedTestPrivateRenameVerifiedApply",
            )),
            Self::OrganizeImports => Some((
                "kotlinSavedTestOrganizeImports",
                "kotlinSavedTestOrganizeImportsVerifiedApply",
            )),
            Self::Format => Some((
                "kotlinSavedTestFormatDocument",
                "kotlinSavedTestFormatDocumentVerifiedApply",
            )),
            Self::SafeDelete => Some((
                "kotlinSavedTestPrivateFunctionSafeDelete",
                "kotlinSavedTestPrivateFunctionSafeDeleteVerifiedApply",
            )),
            Self::ExtractVariable => Some((
                "kotlinSavedTestExtractVariableLocalInitializer",
                "kotlinSavedTestExtractVariableLocalInitializerVerifiedApply",
            )),
            Self::InlineVariable => Some((
                "kotlinSavedTestInlineVariableLocalInitializer",
                "kotlinSavedTestInlineVariableLocalInitializerVerifiedApply",
            )),
            Self::ExtractMethod => Some((
                "kotlinSavedTestExtractMethodIntExpression",
                "kotlinSavedTestExtractMethodIntExpressionVerifiedApply",
            )),
            Self::InlineMethod => Some((
                "kotlinSavedTestInlineMethodIntExpression",
                "kotlinSavedTestInlineMethodIntExpressionVerifiedApply",
            )),
            Self::ReorderParameters => Some((
                "kotlinSavedTestReorderIntParameters",
                "kotlinSavedTestReorderIntParametersVerifiedApply",
            )),
            Self::AddParameter => Some((
                "kotlinSavedTestAddIntParameter",
                "kotlinSavedTestAddIntParameterVerifiedApply",
            )),
            Self::RemoveParameter => Some((
                "kotlinSavedTestRemoveIntParameter",
                "kotlinSavedTestRemoveIntParameterVerifiedApply",
            )),
            Self::ChangeReturnType => Some((
                "kotlinSavedTestChangeIntToLongReturnType",
                "kotlinSavedTestChangeIntToLongReturnTypeVerifiedApply",
            )),
            Self::ChangeParameterType => Some((
                "kotlinSavedTestChangeIntToLongParameterType",
                "kotlinSavedTestChangeIntToLongParameterTypeVerifiedApply",
            )),
            _ => None,
        }
    }

    fn can_apply(self, catalog: &Value, preview: &Value) -> bool {
        let Some(test_scope) = saved_edit_test_scope(preview) else {
            return false;
        };
        if matches!(self, Self::Rename) && preview["renameScope"] == "public-jvm" {
            if test_scope || (preview["renameTargetKind"] == "property" && !public_jvm_property_metadata(preview)) {
                return false;
            }
            if preview["functionDeclarationKind"] == "top-level-extension"
                && !extension_rename_new_name(preview).is_some_and(|name| preview["newName"] == name)
            {
                return false;
            }
            return public_jvm_rename_features(preview).is_some_and(|(read, write)| {
                advertised(catalog, "refactor.preview", KOTLIN_RENAME_PREVIEW)
                    && advertised(catalog, "refactor.preview", &[read])
                    && advertised_access(catalog, "refactor.apply", &[write], true)
                    && advertised_access(catalog, "patch.rollback", &[], true)
            });
        }
        if matches!(self, Self::Rename) {
            match preview["functionDeclarationKind"].as_str() {
                Some("top-level-extension") => {
                    let (read, write) = private_extension_function_rename_features(test_scope);
                    if !preview["renameScope"].is_null()
                        || !extension_rename_new_name(preview).is_some_and(|name| preview["newName"] == name)
                        || !advertised(catalog, "refactor.preview", &[read])
                        || !advertised_access(catalog, "refactor.apply", &[write], true)
                    {
                        return false;
                    }
                }
                Some("member") if preview.get("jvmCallableBindings").is_none() => {
                    let (read, write) = private_member_function_rename_features(test_scope);
                    if preview["renameTargetKind"] != "function"
                        || !advertised(catalog, "refactor.preview", &[read])
                        || !advertised_access(catalog, "refactor.apply", &[write], true)
                    {
                        return false;
                    }
                }
                None if preview.get("functionDeclarationKind").is_none() && preview.get("jvmCallableBindings").is_none() => {}
                _ => return false,
            }
        }
        if matches!(self, Self::Rename) && preview.get("propertyDelegateKind").is_some() {
            let (read, write) = private_standard_lazy_rename_features(test_scope);
            if !standard_lazy_rename_metadata(preview)
                || !advertised(catalog, "refactor.preview", &[read])
                || !advertised_access(catalog, "refactor.apply", &[write], true)
            {
                return false;
            }
        }
        if matches!(self, Self::Rename) && preview.get("provenCallableReferenceTokenCount").is_some() {
            let (read, write) = private_property_callable_rename_features(test_scope);
            if preview["renameTargetKind"] != "property"
                || !preview["renameScope"].is_null()
                || !preview["provenCallableReferenceTokenCount"].as_u64().is_some_and(|count| count > 0)
                || !advertised(catalog, "refactor.preview", &[read])
                || !advertised_access(catalog, "refactor.apply", &[write], true)
            {
                return false;
            }
        }
        if matches!(self, Self::Rename) && preview["renameTargetKind"] == "property" {
            let Some(kind) = PrivatePropertyRename::from_plan(preview) else {
                return false;
            };
            let (read, write) = kind.capabilities(test_scope);
            if !advertised(catalog, "refactor.preview", &[read])
                || write.is_some_and(|feature| !advertised_access(catalog, "refactor.apply", &[feature], true))
            {
                return false;
            }
        }
        if matches!(self, Self::Rename) && preview["renameTargetKind"] == "typeAlias" {
            let (read, write) = private_type_alias_rename_features(test_scope);
            if !preview["renameScope"].is_null()
                || !advertised(catalog, "refactor.preview", &[read])
                || !advertised_access(catalog, "refactor.apply", &[write], true)
            {
                return false;
            }
        }
        let apply_features = match self {
            Self::Rename => KOTLIN_RENAME_APPLY,
            Self::OrganizeImports => ORGANIZE_IMPORTS_APPLY,
            Self::Format => FORMAT_APPLY,
            Self::Move => MOVE_APPLY,
            Self::SafeDelete => SAFE_DELETE_APPLY,
            Self::ExtractVariable => EXTRACT_VARIABLE_APPLY,
            Self::ExtractMethod => EXTRACT_METHOD_APPLY,
            Self::InlineVariable => INLINE_VARIABLE_APPLY,
            Self::InlineMethod => INLINE_METHOD_APPLY,
            Self::ReorderParameters => REORDER_PARAMETERS_APPLY,
            Self::AddParameter => ADD_PARAMETER_APPLY,
            Self::RemoveParameter => REMOVE_PARAMETER_APPLY,
            Self::ChangeReturnType => CHANGE_RETURN_TYPE_APPLY,
            Self::ChangeParameterType => {
                if preview.get("affectedFiles").is_some()
                    && !advertised(catalog, "refactor.preview", &[CHANGE_PARAMETER_TYPE_JAVA_CALLERS])
                {
                    return false;
                }
                CHANGE_PARAMETER_TYPE_APPLY
            }
        };
        advertised(catalog, "refactor.preview", self.preview_features())
            && advertised_access(catalog, "refactor.apply", apply_features, true)
            && (!test_scope
                || self.test_capabilities().is_some_and(|(preview, apply)| {
                    advertised(catalog, "refactor.preview", &[preview])
                        && advertised_access(catalog, "refactor.apply", &[apply], true)
                }))
            && advertised_access(catalog, "patch.rollback", &[], true)
            && match self {
                Self::Rename
                | Self::Move
                | Self::SafeDelete
                | Self::ExtractVariable
                | Self::ExtractMethod
                | Self::InlineVariable
                | Self::InlineMethod
                | Self::ReorderParameters
                | Self::AddParameter
                | Self::RemoveParameter
                | Self::ChangeParameterType
                | Self::ChangeReturnType => true,
                Self::OrganizeImports => advertised(
                    catalog,
                    "refactor.preview",
                    &["kotlinSavedOrganizeImportsLeaseRebind"],
                ),
                Self::Format => advertised(
                    catalog,
                    "refactor.preview",
                    &["kotlinSavedFormatDocumentLeaseRebind"],
                ),
            }
    }
}

pub(super) struct EditPlan {
    kind: SavedEdit,
    preview: Value,
    source_hash: String,
    moved: Option<MoveFiles>,
    modified: Option<ModifiedFiles>,
}

pub(super) struct EditTransaction {
    kind: SavedEdit,
    id: String,
    path: String,
    before: String,
    after: String,
    moved: Option<MoveFiles>,
    modified: Option<ModifiedFiles>,
}

struct ModifiedFiles {
    before: BTreeMap<String, String>,
    after: Option<BTreeMap<String, String>>,
}

impl ModifiedFiles {
    fn read(saved: &SavedSource, paths: &Value) -> Result<Self, String> {
        let paths = paths.as_array().ok_or(UNKNOWN_EDIT_OUTCOME)?;
        let before = Self::hashes(saved, paths.iter().filter_map(Value::as_str))?;
        if before.len() != paths.len() || !before.contains_key(&saved.project_file) {
            return Err(UNKNOWN_EDIT_OUTCOME.into());
        }
        Ok(Self { before, after: None })
    }

    fn hashes<'a>(
        saved: &SavedSource,
        paths: impl Iterator<Item = &'a str>,
    ) -> Result<BTreeMap<String, String>, String> {
        paths.map(|path| {
            let file = saved.project.join(safe_path(path, &saved.project)?);
            let content = read_saved_source(&file)?;
            Ok((path.to_owned(), digest(content.as_bytes())))
        }).collect()
    }

    fn current_hashes(&self, saved: &SavedSource) -> Result<BTreeMap<String, String>, String> {
        Self::hashes(saved, self.before.keys().map(String::as_str))
    }

    fn changes(&self, saved: &SavedSource, result: &Value) -> Result<Value, String> {
        let expected = self.before.keys().map(String::as_str).collect::<BTreeSet<_>>();
        if !modified_files(result, &expected) {
            return Err(UNKNOWN_EDIT_OUTCOME.into());
        }
        let changes = expected.into_iter().map(|path| {
            Ok::<_, String>(json!({
                "path": workspace_edit_path(saved, path)?,
                "change": "edit",
                "primary": path == saved.project_file,
            }))
        }).collect::<Result<Vec<_>, _>>()?;
        Ok(json!(changes))
    }
}

struct MoveFiles {
    from: String,
    to: String,
    callers: BTreeSet<String>,
    before: BTreeMap<String, Option<String>>,
    after: Option<BTreeMap<String, Option<String>>>,
}

const INVALID_MOVE: &str = "RefactorKit returned invalid Kotlin move paths.";

impl MoveFiles {
    fn read(saved: &SavedSource, preview: &Value) -> Result<Self, String> {
        let from = saved.project_file.clone();
        let to = preview["destination"]
            .as_str()
            .ok_or(INVALID_MOVE)?
            .to_owned();
        let callers = preview["callers"]
            .as_array()
            .ok_or(INVALID_MOVE)?
            .iter()
            .map(|value| value.as_str().map(str::to_owned).ok_or(INVALID_MOVE))
            .collect::<Result<BTreeSet<_>, _>>()?;
        let mut files = Self {
            from,
            to,
            callers,
            before: BTreeMap::new(),
            after: None,
        };
        files.before = files.hashes(saved)?;
        if files.before[&files.to].is_some()
            || files
                .before
                .iter()
                .any(|(path, value)| path != &files.to && value.is_none())
        {
            return Err(INVALID_MOVE.into());
        }
        Ok(files)
    }

    fn hashes(&self, saved: &SavedSource) -> Result<BTreeMap<String, Option<String>>, String> {
        std::iter::once(&self.from)
            .chain(std::iter::once(&self.to))
            .chain(&self.callers)
            .map(|path| {
                let file = saved.project.join(safe_path(path, &saved.project)?);
                let value = match std::fs::symlink_metadata(&file) {
                    Ok(metadata) if metadata.is_file() => {
                        Some(digest(read_saved_source(&file)?.as_bytes()))
                    }
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
                    _ => return Err(INVALID_MOVE.into()),
                };
                Ok((path.clone(), value))
            })
            .collect()
    }

    fn changes(
        &self,
        saved: &SavedSource,
        result: &Value,
        rollback: bool,
    ) -> Result<Value, String> {
        let (from, to) = if rollback {
            (&self.to, &self.from)
        } else {
            (&self.from, &self.to)
        };
        let changes = result["changedFiles"]
            .as_array()
            .ok_or(UNKNOWN_EDIT_OUTCOME)?;
        let mut moved = false;
        let mut callers = BTreeSet::new();
        for change in changes {
            let path = change["path"].as_str().ok_or(UNKNOWN_EDIT_OUTCOME)?;
            match change["change"].as_str() {
                Some("move") if !moved && path == to && change["previousPath"] == *from => {
                    moved = true
                }
                Some("modify")
                    if change["previousPath"].is_null() && (path == from || path == to) => {}
                Some("modify")
                    if change["previousPath"].is_null()
                        && self.callers.contains(path)
                        && callers.insert(path.to_owned()) => {}
                _ => return Err(UNKNOWN_EDIT_OUTCOME.into()),
            }
        }
        if !moved
            || callers != self.callers
            || result["diagnosticsTruncated"] != false
            || !hash(&result["snapshotHash"])
        {
            return Err(UNKNOWN_EDIT_OUTCOME.into());
        }
        let mut editor = vec![json!({
            "path": workspace_edit_path(saved, to)?,
            "previousPath": workspace_edit_path(saved, from)?,
            "change": "move", "primary": true,
        })];
        for path in callers {
            editor.push(json!({"path": workspace_edit_path(saved, &path)?, "change": "edit", "primary": false}));
        }
        Ok(json!(editor))
    }
}

fn workspace_edit_path(saved: &SavedSource, path: &str) -> Result<String, String> {
    saved
        .project
        .join(safe_path(path, &saved.project)?)
        .strip_prefix(&saved.root)
        .ok()
        .and_then(Path::to_str)
        .map(|path| path.replace('\\', "/"))
        .ok_or_else(|| "RefactorKit returned an invalid Kotlin edit path.".into())
}

const DRAFT_CANCELLED: &str = "The Kotlin editor request was canceled.";

#[derive(Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DraftCancellationId {
    workspace_id: String,
    workspace_generation: u64,
    request_id: String,
}

impl DraftCancellationId {
    fn for_request(request: &Request) -> Self {
        Self {
            workspace_id: request.workspace_id.clone(),
            workspace_generation: request.workspace_generation,
            request_id: request.request_id.clone(),
        }
    }

    fn valid(&self) -> bool {
        !self.workspace_id.is_empty()
            && self.workspace_id.len() <= 128
            && !self.workspace_id.chars().any(char::is_control)
            && (1..=(1u64 << 53) - 1).contains(&self.workspace_generation)
            && !self.request_id.is_empty()
            && self.request_id.len() <= 128
            && self.request_id.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
    }
}

static ACTIVE_DRAFT: Mutex<Option<(DraftCancellationId, Arc<AtomicBool>)>> = Mutex::new(None);

struct DraftCancellation(Arc<AtomicBool>);

impl DraftCancellation {
    fn register_channel<R: tauri::Runtime>(
        request: &Request,
        kind: &DraftKind,
        window: &tauri::WebviewWindow<R>,
        channel: Option<tauri::ipc::JavaScriptChannelId>,
    ) -> Result<Option<Self>, String> {
        channel.map(|id| {
            let registration = Self::register_for_request(request, kind)?;
            id.channel_on::<_, ()>(window.as_ref().clone()).send(())
                .map_err(|_| "The Kotlin editor is no longer available.")?;
            Ok(registration)
        }).transpose()
    }

    fn register_for_request(request: &Request, kind: &DraftKind) -> Result<Self, String> {
        let standalone_script = request.path.ends_with(".kts")
            && !request.path.ends_with(".gradle.kts")
            && !request.path.ends_with(".main.kts")
            && !matches!(kind, DraftKind::QuickFix | DraftKind::OrganizeImports);
        let gradle_script = request.path.ends_with(".gradle.kts") && matches!(kind, DraftKind::Diagnostics | DraftKind::Format);
        if !(request.path.ends_with(".kt") || standalone_script || gradle_script)
            || !matches!(kind, DraftKind::Diagnostics | DraftKind::DocumentSymbols | DraftKind::Highlighting | DraftKind::Completion | DraftKind::Hover
                | DraftKind::SignatureHelp | DraftKind::QuickFix | DraftKind::Definition | DraftKind::References
                | DraftKind::Implementations | DraftKind::TypeHierarchy | DraftKind::CallHierarchy | DraftKind::OrganizeImports | DraftKind::Format)
        {
            return Err("This Kotlin editor operation does not support cancellation.".into());
        }
        Self::register(DraftCancellationId::for_request(request))
    }

    fn register(id: DraftCancellationId) -> Result<Self, String> {
        if !id.valid() {
            return Err("Invalid Kotlin editor cancellation authority.".into());
        }
        let mut active = ACTIVE_DRAFT.lock().map_err(|_| "Kotlin editor cancellation is unavailable.")?;
        if SHUTDOWN.load(Ordering::SeqCst) {
            return Err("The IDE is closing.".into());
        }
        if active.is_some() {
            return Err("A cancellable Kotlin editor request is already running.".into());
        }
        let flag = Arc::new(AtomicBool::new(false));
        *active = Some((id, flag.clone()));
        Ok(Self(flag))
    }
}

impl Drop for DraftCancellation {
    fn drop(&mut self) {
        if let Ok(mut active) = ACTIVE_DRAFT.lock() {
            if active.as_ref().is_some_and(|(_, flag)| Arc::ptr_eq(flag, &self.0)) {
                *active = None;
            }
        }
    }
}

fn cancel_draft(id: &DraftCancellationId) -> Result<(), String> {
    if !id.valid() {
        return Err("Invalid Kotlin editor cancellation authority.".into());
    }
    let active = ACTIVE_DRAFT.lock().map_err(|_| "Kotlin editor cancellation is unavailable.")?;
    if let Some((_, flag)) = active.as_ref().filter(|(key, _)| key == id) {
        flag.store(true, Ordering::SeqCst);
    }
    Ok(())
}

pub(crate) fn shutdown() {
    SHUTDOWN.store(true, Ordering::SeqCst);
    if let Ok(active) = ACTIVE_DRAFT.lock() {
        if let Some((_, flag)) = active.as_ref() {
            flag.store(true, Ordering::SeqCst);
        }
    }
    drop(QUERY.lock());
}

fn session_call(session: &mut Session, method: &str, params: Value) -> Result<Value, String> {
    session_call_until_shutdown(session, method, params, TIMEOUT, &SHUTDOWN)
}

fn check_editor_cancellation(cancelled: Option<&AtomicBool>) -> Result<(), String> {
    if cancelled.is_some_and(|flag| flag.load(Ordering::SeqCst)) {
        return Err(DRAFT_CANCELLED.into());
    }
    Ok(())
}

fn kotlin_editor_query(
    session: &mut Session, params: Value, timeout: Duration,
    mixed: Option<&MixedContext>, cancelled: Option<&AtomicBool>,
) -> Result<Value, String> {
    cancellable_editor_read(session, "intelligence.query", params, timeout,
        mixed.is_some_and(|context| context.draft_cancellation), cancelled)
}

fn cancellable_editor_read(
    session: &mut Session, method: &str, params: Value, timeout: Duration,
    cooperative: bool, cancelled: Option<&AtomicBool>,
) -> Result<Value, String> {
    check_editor_cancellation(cancelled)?;
    let response = if let Some(flag) = cancelled.filter(|_| cooperative) {
        // Wait for RefactorKit's active compiler probe within the original request deadline.
        session_call_detailed_cancellable_with_grace(session, method, params, timeout, flag, timeout)
            .map_err(|error| error.message().to_string())
    } else {
        session_call_until_shutdown(session, method, params, timeout, &SHUTDOWN)
    };
    check_editor_cancellation(cancelled)?;
    response
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request {
    workspace_id: String,
    workspace_generation: u64,
    project_path: String,
    sdk_home: String,
    maven_repository: String,
    active_maven_profiles: Vec<String>,
    inactive_maven_profiles: Vec<String>,
    request_id: String,
    path: String,
    text: String,
    gradle_context: Option<ProjectContext>,
}

fn read_saved_source(path: &Path) -> Result<String, String> {
    if path.canonicalize().ok().as_deref() != Some(path) || !path.is_file() {
        return Err("Select an existing Kotlin source in the project.".into());
    }
    let saved = File::open(path).map_err(|_| "The saved Kotlin source is unreadable.")?;
    let mut bytes = Vec::new();
    saved
        .take((MAX_SOURCE_BYTES + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|_| "The saved Kotlin source is unreadable.")?;
    if bytes.len() > MAX_SOURCE_BYTES {
        return Err("The saved Kotlin source exceeds the editor size limit.".into());
    }
    String::from_utf8(bytes).map_err(|_| "The saved Kotlin source is not UTF-8.".into())
}

fn source_matches(path: &Path, text: &str) -> Result<(), String> {
    if read_saved_source(path)? != text {
        return Err(
            "The Kotlin source changed. Reload the file before requesting analysis.".into(),
        );
    }
    Ok(())
}

fn advertised(capabilities: &Value, name: &str, features: &[&str]) -> bool {
    advertised_access(capabilities, name, features, false)
}

fn advertised_access(capabilities: &Value, name: &str, features: &[&str], writes: bool) -> bool {
    let Some(methods) = capabilities["methods"].as_array() else {
        return false;
    };
    let mut entries = methods.iter().filter(|entry| entry["name"] == name);
    let Some(entry) = entries.next() else {
        return false;
    };
    entries.next().is_none()
        && entry["requiresProject"] == true
        && entry["writesWorkspace"] == writes
        && features
            .iter()
            .all(|feature| entry["features"][*feature] == true)
}

fn advertises_draft_cancellation(capabilities: &Value) -> bool {
    let Some(methods) = capabilities["methods"].as_array() else {
        return false;
    };
    let mut entries = methods.iter().filter(|entry| entry["name"] == "intelligence.cancel");
    entries.next().is_some_and(|entry| {
        entry["requiresProject"] == false
            && entry["writesWorkspace"] == false
            && entry["features"]["requestIdCancellation"] == true
    }) && entries.next().is_none()
}

fn hash(value: &Value) -> bool {
    value.as_str().is_some_and(|text| {
        text.len() == 64
            && text
                .bytes()
                .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
    })
}

fn compiler_process_attested(result: &Value) -> bool {
    let process = &result["process"];
    hash(&process["executableSha256"])
        && hash(&process["argumentsSha256"])
        && process["processId"].as_u64().is_some_and(|id| id > 0)
}

const KOTLIN_TEST_MAIN_BOOTSTRAP_UNAVAILABLE: &str =
    "RefactorKit could not compile the saved main sources for Kotlin test analysis. Check the main source diagnostics.";

fn kotlin_refusal(code: Option<&str>) -> Option<&'static str> {
    Some(match code? {
        "kotlin.workspaceClasspathUnsupported" => "This Kotlin analysis provider cannot use compiled outputs from the selected workspace. Navigation and diagnostics requiring those outputs are unavailable.",
        "kotlin.compilerModuleLimit" => "This Kotlin analysis provider requires exactly one Kotlin source module in the selected project.",
        "kotlin.jvmSourcesMissing" => "The JVM project model does not assign a Kotlin source to a supported source set.",
        "kotlin.baseModelOffline_missing" => "The Maven model is missing dependencies in the selected offline repository.",
        "kotlin.jvmTargetUnavailable" | "kotlin.targetJdkUnavailable" => "The project model does not establish the Kotlin JVM target and its JDK.",
        "kotlin.symbolCompilationFailed" => "The Kotlin compiler could not analyze this saved project snapshot for the outline.",
        "kotlin.usageNotFound" => "No Kotlin declaration found at the saved cursor.",
        "kotlin.usageAmbiguous" => "The Kotlin compiler found multiple candidates at the saved cursor.",
        "kotlin.mixedContextUnavailable" => "RefactorKit could not qualify the Java and Kotlin source set for saved analysis.",
        "kotlin.testMainOutputsUnavailable" => "Compile the main source set before checking or navigating saved Kotlin tests.",
        "kotlin.testMainBootstrapUnavailable" => KOTLIN_TEST_MAIN_BOOTSTRAP_UNAVAILABLE,
        "kotlin.testReadScopeUnavailable" => "RefactorKit could not verify the compiled main output and saved sources for this Kotlin test.",
        "kotlin.testReferencesUnqualified" => "RefactorKit could not verify usages in this Kotlin test source set.",
        "kotlin.mixedDefinitionUnqualified" => "No unique saved declaration could be verified at the Kotlin cursor.",
        "kotlin.mixedJavaBinaryAmbiguous" => "RefactorKit found competing definitions for a JVM class in the selected source set.",
        "kotlin.upstreamDefinitionAmbiguous" => "The upstream Java definition has more than one visible source or binary origin.",
        "kotlin.upstreamDefinitionStale" => "The upstream Java output is out of date with its saved declaration. Rebuild that module before trying again.",
        "kotlin.upstreamDefinitionUnavailable" => "RefactorKit could not verify the saved Java declaration in the upstream module.",
        "kotlin.upstreamKotlinDefinitionAmbiguous" => "The upstream Kotlin definition has more than one visible source or binary origin.",
        "kotlin.upstreamKotlinDefinitionStale" => "The upstream Kotlin output is out of date with its saved declaration. Rebuild that module before trying again.",
        _ => return None,
    })
}

struct MixedContext {
    authority: Value,
    dependency_source_modules: Option<Value>,
    upstream_expression_type_definition: bool,
    upstream_draft_expression_type_definition: bool,
    local_java_expression_type_definition: bool,
    test_main_java_expression_type_definition: bool,
    upstream_java_expression_type_definition: bool,
    test_upstream_java_expression_type_definition: bool,
    test_java_overlay_expression_type_definition: bool,
    expression_type_dependency_sources: bool,
    expression_type_platform_context: Option<Value>,
    dependency_source_cancellation: bool,
    java_dependency_sources: bool,
    kotlin_dependency_properties: bool,
    platform_identities: Value,
    draft_cancellation: bool,
    test_source_sets: bool,
    test_source_bootstrap: bool,
    main_to_test_references: bool,
    downstream_main_type_references: bool,
    downstream_main_type_reference_graph: bool,
    downstream_main_function_reference_graph: bool,
    downstream_function_import_aliases: bool,
    downstream_function_callable_references: bool,
    downstream_function_java_method_references: bool,
    downstream_main_property_references: bool,
    saved_jvm_static_companion_references: bool,
    saved_named_function_references: bool,
    saved_test_local_java_method_definition: bool,
    saved_test_local_java_method_references: bool,
    draft_test_local_java_method_definition: bool,
    draft_test_local_java_method_references: bool,
    saved_local_java_method_definition: bool,
    saved_local_java_method_references: bool,
    saved_java_method_downstream_references: bool,
    draft_java_method_downstream_references: bool,
    saved_object_alias_property_references: bool,
    draft_named_function_references: bool,
    draft_property_callable_references: bool,
    data_class_copy_argument_references: bool,
    draft_jvm_static_companion_java_references: bool,
    saved_kotlin_java_draft_references: bool,
    mixed_kotlin_java_draft_references: bool,
    local_java_draft_references: bool,
    kotlin_only_draft_java_method_references: bool,
    downstream_main_draft_type_references: bool,
    downstream_main_draft_type_reference_graph: bool,
    downstream_main_draft_function_reference_graph: bool,
    mixed_downstream_main_draft_function_reference_graph: bool,
    single_document_downstream_main_draft_function_reference_graph: bool,
    main_dependency_draft_diagnostics: bool,
    main_dependency_draft_completion: bool,
    main_dependency_draft_hover: bool,
    main_dependency_draft_signature_help: bool,
    main_dependency_draft_add_missing_import: bool,
    main_dependency_draft_definition: bool,
    main_dependency_saved_definition: bool,
    main_dependency_type_definition: bool,
    upstream_constructor_definition: bool,
    main_dependency_saved_java_definition: bool,
    source_set_draft_definition: bool,
    source_set_saved_definition: bool,
    source_set_companion_function_definition: bool,
    source_set_companion_function_references: bool,
    source_set_jvm_static_companion_definition: bool,
    source_set_jvm_static_companion_references: bool,
    test_draft_companion_function_definition: bool,
    test_draft_companion_function_references: bool,
    test_draft_saved_definition: bool,
    source_set_type_definition: bool,
    saved_type_alias_definition: bool,
    draft_type_alias_definition: bool,
    saved_data_class_member_definition: bool,
    draft_data_class_member_definition: bool,
    saved_data_class_copy_argument_definition: bool,
    draft_data_class_copy_argument_definition: bool,
    test_draft_type_definition: bool,
    source_set_property_definition: bool,
    test_draft_property_definition: bool,
    source_set_member_property_definition: bool,
    test_draft_member_property_definition: bool,
    source_set_constructor_property_definition: bool,
    test_draft_constructor_property_definition: bool,
    source_set_mutable_property_definition: bool,
    test_draft_mutable_property_definition: bool,
    source_set_mutable_property_references: bool,
    test_draft_mutable_property_references: bool,
    source_set_mutable_constructor_property_definition: bool,
    source_set_mutable_top_level_property_definition: bool,
    test_draft_mutable_constructor_property_definition: bool,
    test_draft_mutable_top_level_property_definition: bool,
    source_set_mutable_constructor_property_references: bool,
    source_set_mutable_top_level_property_references: bool,
    test_draft_mutable_constructor_property_references: bool,
    test_draft_mutable_top_level_property_references: bool,
    source_set_read_write_property_definition: bool,
    test_draft_read_write_property_definition: bool,
    source_set_read_write_property_references: bool,
    test_draft_read_write_property_references: bool,
    source_set_read_write_constructor_property_definition: bool,
    source_set_read_write_top_level_property_definition: bool,
    test_draft_read_write_constructor_property_definition: bool,
    test_draft_read_write_top_level_property_definition: bool,
    source_set_read_write_constructor_property_references: bool,
    source_set_read_write_top_level_property_references: bool,
    test_draft_read_write_constructor_property_references: bool,
    test_draft_read_write_top_level_property_references: bool,
    draft_local_java_definition: bool,
    test_draft_main_java_definition: bool,
    test_main_kotlin_definition: bool,
    test_main_generated_data_class_definition: bool,
    test_main_draft_generated_data_class_definition: bool,
    test_main_kotlin_references: bool,
    test_source_references: bool,
    private_property_renames: Vec<(PrivatePropertyRename, bool)>,
    private_property_callable_rename: [bool; 2],
    private_standard_lazy_rename: [bool; 2],
    private_extension_function_rename: bool,
    test_private_extension_function_rename: bool,
    private_member_function_rename: bool,
    test_private_member_function_rename: bool,
    private_type_alias_rename: [bool; 2],
    change_parameter_type_java_callers: bool,
    public_return_type_java_callers: bool,
    public_return_type_local_kotlin_callers: bool,
    reorder_constructor_targets: bool,
    edit_constructor_parameters: bool,
    test_features: Vec<&'static str>,
}

impl MixedContext {
    fn accepts_test_java_evidence(&self, evidence: &Value) -> bool {
        self.test_source_sets
            && (evidence == "attested-main-output"
                || (self.test_source_bootstrap && evidence == "saved-main-source-classes"))
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Draft {
    kind: DraftKind,
    text: String,
    version: u64,
    position: Option<Position>,
    #[serde(default)]
    companions: Vec<Document>,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
enum DraftKind {
    Definition,
    References,
    Implementations,
    TypeHierarchy,
    CallHierarchy,
    Completion,
    Hover,
    SignatureHelp,
    QuickFix,
    Diagnostics,
    DocumentSymbols,
    Highlighting,
    Format,
    OrganizeImports,
}

impl DraftKind {
    fn supports_workspace_dependency_assistance(&self, capabilities: &Value) -> bool {
        let feature = match self {
            Self::Completion => "kotlinDraftWorkspaceDependencyCompletion",
            Self::Hover => "kotlinDraftWorkspaceDependencyHover",
            Self::SignatureHelp => "kotlinDraftWorkspaceDependencySignatureHelp",
            _ => return false,
        };
        advertised(capabilities, "intelligence.query", &[feature])
    }

    fn companion_capability(&self) -> Option<&'static str> {
        Some(match self {
            Self::Definition | Self::References | Self::Implementations | Self::TypeHierarchy | Self::CallHierarchy | Self::Format => return None,
            Self::SignatureHelp => "kotlinDraftSameSourceSetOverlaySignatureHelp",
            Self::QuickFix => "kotlinDraftSameSourceSetOverlayAddMissingImport",
            Self::OrganizeImports => return None,
            Self::Completion | Self::Hover | Self::Diagnostics | Self::DocumentSymbols | Self::Highlighting => {
                "kotlinDraftSameSourceSetOverlayDocuments"
            }
        })
    }

    fn method_and_capability(&self) -> (&'static str, Option<&'static str>) {
        match self {
            Self::Definition => ("definition", None),
            Self::References => ("references", Some("kotlinDraftSameSourceSetReferences")),
            Self::Implementations => ("implementations", Some("kotlinDraftSameSourceSetImplementations")),
            Self::TypeHierarchy => ("typeHierarchy", Some("kotlinDraftSameSourceSetTypeHierarchy")),
            Self::CallHierarchy => ("callHierarchy", Some("kotlinDraftSameSourceSetCallHierarchy")),
            Self::Completion => ("completion", Some("kotlinImmutableEditorOverlayCompletion")),
            Self::Hover => ("hover", Some("kotlinImmutableEditorOverlayHover")),
            Self::SignatureHelp => ("signatureHelp", Some("kotlinImmutableEditorOverlaySignatureHelp")),
            Self::QuickFix => ("quickFix", Some("kotlinDraftAddMissingImport")),
            Self::Diagnostics => ("diagnostics", Some("kotlinImmutableEditorOverlayDiagnostics")),
            Self::DocumentSymbols => ("documentSymbols", Some("kotlinDraftSameSourceSetOutline")),
            Self::Highlighting => ("documentSymbols", Some("kotlinDraftSameSourceSetOutlineReferences")),
            Self::Format => ("format", Some("kotlinImmutableEditorOverlayFormat")),
            Self::OrganizeImports => ("organizeImports", Some("kotlinDraftOrganizeImports")),
        }
    }

    fn test_capability(&self) -> &'static str {
        match self {
            Self::References => "kotlinTestDraftSameSourceSetReferences",
            Self::Implementations => "kotlinTestDraftSameSourceSetImplementations",
            Self::TypeHierarchy => "kotlinTestDraftSameSourceSetTypeHierarchy",
            Self::CallHierarchy => "kotlinTestDraftSameSourceSetCallHierarchy",
            Self::Definition => "kotlinTestDraftSameSourceSetDefinition",
            Self::Completion => "kotlinTestDraftCompletion",
            Self::Hover => "kotlinTestDraftHover",
            Self::SignatureHelp => "kotlinTestDraftSignatureHelp",
            Self::QuickFix => "kotlinTestDraftAddMissingImport",
            Self::Diagnostics => "kotlinTestDraftDiagnostics",
            Self::DocumentSymbols | Self::Highlighting => "kotlinTestDraftSameSourceSetOutline",
            Self::Format => "kotlinImmutableEditorOverlayFormat",
            Self::OrganizeImports => "kotlinDraftOrganizeImports",
        }
    }
}

fn mixed_context(
    session: &mut Session,
    started: &Value,
    sdk_home: Value,
    method: &str,
    capabilities: &Value,
    expression_type: bool,
) -> Result<MixedContext, String> {
    let message = "RefactorKit could not establish the Java context for this Kotlin snapshot.";
    let platform_sources = expression_type && advertised(capabilities, method, &["kotlinExpressionTypePlatformSources"]);
    let mut params = json!({"sdkHome": sdk_home, "expectedSnapshotHash": started["snapshotHash"]});
    if platform_sources && advertised(capabilities, "project.context.aggregate", &["gradleKotlinSourceOwnership"]) {
        params["includeGradleKotlinSourceOwnership"] = json!(true);
    }
    let context = session_call(session, "project.context.aggregate", params)?;
    let sdk = context["sdk"]
        .as_array()
        .filter(|sdk| !sdk.is_empty())
        .ok_or(message)?;
    if context["status"] != "available"
        || context["schemaVersion"] != "java-project-context-v3"
        || context["snapshotHash"] != started["snapshotHash"]
        || !hash(&context["contextHash"])
        || sdk
            .iter()
            .any(|sdk| sdk["home"] != sdk_home || !hash(&sdk["identitySha256"]))
    {
        return Err(message.into());
    }
    Ok(MixedContext {
        upstream_expression_type_definition: advertised(capabilities, method, &["kotlinUpstreamExpressionTypeDefinition"]),
        upstream_draft_expression_type_definition: advertised(capabilities, method, &["kotlinDraftUpstreamExpressionTypeDefinition"]),
        local_java_expression_type_definition: advertised(capabilities, method, &["kotlinLocalJavaExpressionTypeDefinition"]),
        test_main_java_expression_type_definition: advertised(capabilities, method, &["kotlinTestMainJavaExpressionTypeDefinition"]),
        upstream_java_expression_type_definition: advertised(capabilities, method, &["kotlinUpstreamJavaExpressionTypeDefinition"]),
        test_upstream_java_expression_type_definition: advertised(capabilities, method, &["kotlinTestUpstreamJavaExpressionTypeDefinition"]),
        test_java_overlay_expression_type_definition: advertised(capabilities, method,
            &["kotlinTestDraftLocalJavaOverlayExpressionTypeDefinition"]),
        expression_type_dependency_sources: advertised(capabilities, method,
            &["kotlinExpressionTypeDependencySources"]),
        expression_type_platform_context: platform_sources.then(|| json!({"sdk":context["sdk"], "modules":context["modules"]})),
        kotlin_dependency_properties: advertised(capabilities, "kotlin.dependencySource", &["kotlinProperties"]),
        java_dependency_sources: advertised(capabilities, "kotlin.dependencySource", &["javaAttachments"]),
        dependency_source_modules: advertised(
            capabilities, "kotlin.dependencySource",
            &["typedSchemaV1", "immutableEditorContext", "exactJvmDeclarationRanges", "providerOwnedAttachments", "readOnly"],
        ).then(|| context["modules"].clone()),
        dependency_source_cancellation: advertised(capabilities, "kotlin.dependencySource", &["cooperativeCancellation"])
            && advertises_draft_cancellation(capabilities),
        authority: json!({"sdkHome": sdk_home, "expectedContextHash": context["contextHash"],
            "contextSchemaVersion": context["schemaVersion"]}),
        platform_identities: Value::Array(
            sdk.iter()
                .map(|sdk| sdk["identitySha256"].clone())
                .collect(),
        ),
        draft_cancellation: advertised(capabilities, method, &["cooperativeCancellation"])
            && advertises_draft_cancellation(capabilities),
        test_source_sets: advertised(capabilities, method, &["mixedJvmTestSourceSets"]),
        test_source_bootstrap: advertised(capabilities, method, &["mixedJvmTestSourceBootstrap"]),
        main_to_test_references: advertised(
            capabilities,
            method,
            &["mixedJvmMainToTestReferences"],
        ),
        downstream_main_type_references: advertised(
            capabilities,
            method,
            &["mixedJvmDownstreamMainTypeReferences"],
        ),
        downstream_main_type_reference_graph: advertised(
            capabilities, method, &["mixedJvmDownstreamMainTypeReferenceGraph"],
        ),
        downstream_main_function_reference_graph: advertised(
            capabilities, method, &["mixedJvmDownstreamMainFunctionReferenceGraph"],
        ),
        downstream_function_import_aliases: advertised(
            capabilities, method, &["downstreamKotlinFunctionImportAliases"],
        ),
        downstream_function_callable_references: advertised(
            capabilities, method, &["downstreamKotlinFunctionCallableReferences"],
        ),
        downstream_function_java_method_references: advertised(
            capabilities, method, &["downstreamKotlinFunctionJavaMethodReferences"],
        ),
        downstream_main_property_references: advertised(
            capabilities,
            method,
            &["mixedJvmDownstreamMainPropertyReferences"],
        ),
        saved_jvm_static_companion_references: advertised(
            capabilities,
            method,
            &[SAVED_JVM_STATIC_COMPANION_REFERENCES],
        ),
        saved_named_function_references: advertised(capabilities, method, &[SAVED_NAMED_FUNCTION_REFERENCES]),
        saved_java_method_downstream_references: advertised(capabilities, method, &["savedJavaMethodDownstreamReferences"]),
        draft_java_method_downstream_references: advertised(capabilities, method, &["draftJavaMethodDownstreamReferences"]),
        saved_test_local_java_method_definition: advertised(capabilities, method, &["kotlinSavedTestLocalJavaMethodDefinition"]),
        saved_test_local_java_method_references: advertised(capabilities, method, &["kotlinSavedTestLocalJavaMethodReferences"]),
        draft_test_local_java_method_definition: advertised(capabilities, method, &["kotlinDraftTestLocalJavaMethodDefinition"]),
        draft_test_local_java_method_references: advertised(capabilities, method, &["kotlinDraftTestLocalJavaMethodReferences"]),
        saved_local_java_method_definition: advertised(capabilities, method, &["kotlinSavedLocalJavaMethodDefinition"]),
        saved_local_java_method_references: advertised(capabilities, method, &["kotlinSavedLocalJavaMethodReferences"]),
        saved_object_alias_property_references: advertised(
            capabilities, method, &["mixedJvmSavedObjectAliasPropertyReferences"],
        ),
        draft_named_function_references: advertised(capabilities, method, &[DRAFT_NAMED_FUNCTION_REFERENCES]),
        draft_property_callable_references: advertised(capabilities, method, &["kotlinDraftPropertyCallableReferences"]),
        data_class_copy_argument_references: advertised(
            capabilities, method, &["kotlinSameSourceSetGeneratedDataClassCopyArgumentReferences"],
        ),
        draft_jvm_static_companion_java_references: advertised(
            capabilities,
            method,
            &["mixedJvmDraftJvmStaticCompanionFunctionReferences"],
        ),
        saved_kotlin_java_draft_references: advertised(
            capabilities, method, &["mixedJvmSavedKotlinJavaDraftJvmStaticCompanionFunctionReferences"],
        ),
        mixed_kotlin_java_draft_references: advertised(
            capabilities, method, &["mixedJvmKotlinJavaDraftJvmStaticCompanionFunctionReferences"],
        ),
        local_java_draft_references: advertised(
            capabilities, method, &["kotlinDraftLocalJavaOverlayReferences"],
        ),
        kotlin_only_draft_java_method_references: advertised(
            capabilities, method, &["kotlinDraftLocalJavaMethodReferences"],
        ),
        downstream_main_draft_type_references: advertised(
            capabilities,
            method,
            &["kotlinDraftDownstreamMainTypeReferences"],
        ),
        downstream_main_draft_type_reference_graph: advertised(
            capabilities, method, &["kotlinDraftDownstreamMainTypeReferenceGraph"],
        ),
        downstream_main_draft_function_reference_graph: advertised(
            capabilities, method, &["kotlinDraftDownstreamMainFunctionReferenceGraph"],
        ),
        mixed_downstream_main_draft_function_reference_graph: advertised(
            capabilities, method, &["kotlinMixedDraftDownstreamMainFunctionReferenceGraph"],
        ),
        single_document_downstream_main_draft_function_reference_graph: advertised(
            capabilities, method, &["kotlinDraftSingleDocumentDownstreamMainFunctionReferenceGraph"],
        ),
        main_dependency_draft_diagnostics: advertised(
            capabilities,
            method,
            &["kotlinDraftMainDependencyDiagnostics"],
        ),
        main_dependency_draft_completion: advertised(
            capabilities,
            method,
            &["kotlinDraftMainDependencyCompletion"],
        ),
        main_dependency_draft_hover: advertised(
            capabilities,
            method,
            &["kotlinDraftMainDependencyHover"],
        ),
        main_dependency_draft_signature_help: advertised(
            capabilities,
            method,
            &["kotlinDraftMainDependencySignatureHelp"],
        ),
        main_dependency_draft_add_missing_import: advertised(
            capabilities,
            method,
            &["kotlinDraftMainDependencyAddMissingImport"],
        ),
        main_dependency_draft_definition: advertised(
            capabilities, method, &["kotlinDraftMainDependencyDefinition"],
        ),
        main_dependency_saved_definition: advertised(
            capabilities, method, &["kotlinDraftSavedUpstreamKotlinDefinition"],
        ),
        main_dependency_type_definition: advertised(
            capabilities, method, &["kotlinDraftUpstreamKotlinTypeDefinition"],
        ),
        upstream_constructor_definition: advertised(
            capabilities, method, &["kotlinUpstreamKotlinConstructorDefinition"],
        ),
        main_dependency_saved_java_definition: advertised(
            capabilities, method, &["kotlinDraftSavedUpstreamJavaDefinition"],
        ),
        source_set_draft_definition: advertised(
            capabilities, method, &["kotlinDraftSameSourceSetDefinition"],
        ),
        source_set_saved_definition: advertised(
            capabilities, method, &["kotlinDraftSameSourceSetSavedDefinition"],
        ),
        source_set_companion_function_definition: advertised(
            capabilities, method, &["kotlinDraftSameSourceSetCompanionFunctionDefinition"],
        ),
        source_set_companion_function_references: advertised(
            capabilities, method, &["kotlinDraftSameSourceSetCompanionFunctionReferences"],
        ),
        source_set_jvm_static_companion_definition: advertised(
            capabilities, method, &["kotlinDraftSameSourceSetJvmStaticCompanionFunctionDefinition"],
        ),
        source_set_jvm_static_companion_references: advertised(
            capabilities, method, &["kotlinDraftSameSourceSetJvmStaticCompanionFunctionReferences"],
        ),
        test_draft_companion_function_definition: advertised(
            capabilities, method, &["kotlinTestDraftSameSourceSetCompanionFunctionDefinition"],
        ),
        test_draft_companion_function_references: advertised(
            capabilities, method, &["kotlinTestDraftSameSourceSetCompanionFunctionReferences"],
        ),
        test_draft_saved_definition: advertised(
            capabilities, method, &["kotlinTestDraftSameSourceSetSavedDefinition"],
        ),
        source_set_type_definition: advertised(
            capabilities, method, &["kotlinDraftSameSourceSetTypeDefinition"],
        ),
        saved_type_alias_definition: advertised(capabilities, method, &["kotlinSavedTypeAliasDefinition"]),
        draft_type_alias_definition: advertised(capabilities, method, &["kotlinDraftSameSourceSetTypeAliasDefinition"]),
        saved_data_class_member_definition: advertised(capabilities, method, &["kotlinSavedGeneratedDataClassMemberDefinition"]),
        draft_data_class_member_definition: advertised(capabilities, method, &["kotlinDraftSameSourceSetGeneratedDataClassMemberDefinition"]),
        saved_data_class_copy_argument_definition: advertised(capabilities, method, &["kotlinSavedGeneratedDataClassCopyArgumentDefinition"]),
        draft_data_class_copy_argument_definition: advertised(capabilities, method, &["kotlinDraftSameSourceSetGeneratedDataClassCopyArgumentDefinition"]),
        test_draft_type_definition: advertised(
            capabilities, method, &["kotlinTestDraftSameSourceSetTypeDefinition"],
        ),
        source_set_property_definition: advertised(
            capabilities, method, &["kotlinDraftSameSourceSetPropertyDefinition"],
        ),
        test_draft_property_definition: advertised(
            capabilities, method, &["kotlinTestDraftSameSourceSetPropertyDefinition"],
        ),
        source_set_member_property_definition: advertised(
            capabilities, method, &["kotlinDraftSameSourceSetMemberPropertyDefinition"],
        ),
        test_draft_member_property_definition: advertised(
            capabilities, method, &["kotlinTestDraftSameSourceSetMemberPropertyDefinition"],
        ),
        source_set_constructor_property_definition: advertised(
            capabilities, method, &["kotlinDraftSameSourceSetConstructorPropertyDefinition"],
        ),
        test_draft_constructor_property_definition: advertised(
            capabilities, method, &["kotlinTestDraftSameSourceSetConstructorPropertyDefinition"],
        ),
        source_set_mutable_property_definition: advertised(
            capabilities, method, &["kotlinDraftSameSourceSetMutablePropertyDefinition"],
        ),
        test_draft_mutable_property_definition: advertised(
            capabilities, method, &["kotlinTestDraftSameSourceSetMutablePropertyDefinition"],
        ),
        source_set_mutable_property_references: advertised(
            capabilities, method, &["kotlinDraftSameSourceSetMutablePropertyReferences"],
        ),
        test_draft_mutable_property_references: advertised(
            capabilities, method, &["kotlinTestDraftSameSourceSetMutablePropertyReferences"],
        ),
        source_set_mutable_constructor_property_definition: advertised(
            capabilities, method, &["kotlinDraftSameSourceSetMutableConstructorPropertyDefinition"],
        ),
        source_set_mutable_top_level_property_definition: advertised(
            capabilities, method, &["kotlinDraftSameSourceSetMutableTopLevelPropertyDefinition"],
        ),
        test_draft_mutable_constructor_property_definition: advertised(
            capabilities, method, &["kotlinTestDraftSameSourceSetMutableConstructorPropertyDefinition"],
        ),
        test_draft_mutable_top_level_property_definition: advertised(
            capabilities, method, &["kotlinTestDraftSameSourceSetMutableTopLevelPropertyDefinition"],
        ),
        source_set_mutable_constructor_property_references: advertised(
            capabilities, method, &["kotlinDraftSameSourceSetMutableConstructorPropertyReferences"],
        ),
        source_set_mutable_top_level_property_references: advertised(
            capabilities, method, &["kotlinDraftSameSourceSetMutableTopLevelPropertyReferences"],
        ),
        test_draft_mutable_constructor_property_references: advertised(
            capabilities, method, &["kotlinTestDraftSameSourceSetMutableConstructorPropertyReferences"],
        ),
        test_draft_mutable_top_level_property_references: advertised(
            capabilities, method, &["kotlinTestDraftSameSourceSetMutableTopLevelPropertyReferences"],
        ),
        source_set_read_write_property_definition: advertised(
            capabilities, method, &["kotlinDraftSameSourceSetReadWritePropertyDefinition"],
        ),
        test_draft_read_write_property_definition: advertised(
            capabilities, method, &["kotlinTestDraftSameSourceSetReadWritePropertyDefinition"],
        ),
        source_set_read_write_property_references: advertised(
            capabilities, method, &["kotlinDraftSameSourceSetReadWritePropertyReferences"],
        ),
        test_draft_read_write_property_references: advertised(
            capabilities, method, &["kotlinTestDraftSameSourceSetReadWritePropertyReferences"],
        ),
        source_set_read_write_constructor_property_definition: advertised(
            capabilities, method, &["kotlinDraftSameSourceSetReadWriteConstructorPropertyDefinition"],
        ),
        source_set_read_write_top_level_property_definition: advertised(
            capabilities, method, &["kotlinDraftSameSourceSetReadWriteTopLevelPropertyDefinition"],
        ),
        test_draft_read_write_constructor_property_definition: advertised(
            capabilities, method, &["kotlinTestDraftSameSourceSetReadWriteConstructorPropertyDefinition"],
        ),
        test_draft_read_write_top_level_property_definition: advertised(
            capabilities, method, &["kotlinTestDraftSameSourceSetReadWriteTopLevelPropertyDefinition"],
        ),
        source_set_read_write_constructor_property_references: advertised(
            capabilities, method, &["kotlinDraftSameSourceSetReadWriteConstructorPropertyReferences"],
        ),
        source_set_read_write_top_level_property_references: advertised(
            capabilities, method, &["kotlinDraftSameSourceSetReadWriteTopLevelPropertyReferences"],
        ),
        test_draft_read_write_constructor_property_references: advertised(
            capabilities, method, &["kotlinTestDraftSameSourceSetReadWriteConstructorPropertyReferences"],
        ),
        test_draft_read_write_top_level_property_references: advertised(
            capabilities, method, &["kotlinTestDraftSameSourceSetReadWriteTopLevelPropertyReferences"],
        ),
        draft_local_java_definition: advertised(
            capabilities, method, &["kotlinDraftLocalJavaDefinition"],
        ),
        test_draft_main_java_definition: advertised(
            capabilities, method, &["kotlinTestDraftMainJavaDefinition"],
        ),
        test_main_kotlin_definition: advertised(
            capabilities, method, &["kotlinTestMainKotlinDefinition"],
        ),
        test_main_generated_data_class_definition: advertised(
            capabilities, method, &["kotlinTestToMainGeneratedDataClassDefinition"],
        ),
        test_main_draft_generated_data_class_definition: advertised(
            capabilities, method, &["kotlinTestToMainDraftGeneratedDataClassDefinition"],
        ),
        test_main_kotlin_references: advertised(
            capabilities, method, &["kotlinTestMainKotlinReferences"],
        ),
        test_source_references: advertised(capabilities, method, &["mixedJvmTestSourceReferences"]),
        private_standard_lazy_rename: [false, true].map(|test| {
            advertised(capabilities, method, &[private_standard_lazy_rename_features(test).0])
        }),
        private_property_callable_rename: [false, true].map(|test| {
            advertised(capabilities, method, &[private_property_callable_rename_features(test).0])
        }),
        private_property_renames: [
            PrivatePropertyRename::TopLevel,
            PrivatePropertyRename::TopLevelReadWrite,
            PrivatePropertyRename::Member,
            PrivatePropertyRename::MemberReadWrite,
            PrivatePropertyRename::Constructor,
            PrivatePropertyRename::ConstructorReadWrite,
        ]
        .into_iter()
        .flat_map(|kind| [(kind, false), (kind, true)])
        .filter(|(kind, test)| advertised(capabilities, method, &[kind.capabilities(*test).0]))
        .collect(),
        private_extension_function_rename: advertised(
            capabilities, method, &[PRIVATE_EXTENSION_FUNCTION_RENAME_PREVIEW],
        ),
        test_private_extension_function_rename: advertised(
            capabilities, method, &[TEST_PRIVATE_EXTENSION_FUNCTION_RENAME_PREVIEW],
        ),
        private_member_function_rename: advertised(
            capabilities, method, &[private_member_function_rename_features(false).0],
        ),
        test_private_member_function_rename: advertised(
            capabilities, method, &[private_member_function_rename_features(true).0],
        ),
        private_type_alias_rename: [false, true].map(|test_scope| {
            advertised(capabilities, method, &[private_type_alias_rename_features(test_scope).0])
        }),
        change_parameter_type_java_callers: advertised(
            capabilities, method, &[CHANGE_PARAMETER_TYPE_JAVA_CALLERS],
        ),
        public_return_type_java_callers: advertised(capabilities, method, PUBLIC_RETURN_TYPE_PREVIEW),
        public_return_type_local_kotlin_callers: advertised(
            capabilities, method, &["kotlinSavedPublicJvmReturnTypeLocalKotlinCallers"],
        ),
        reorder_constructor_targets: advertised(capabilities, READ_PARAMETERS_METHOD, &[REORDER_CONSTRUCTOR_TARGETS]),
        edit_constructor_parameters: advertised(capabilities, READ_PARAMETERS_METHOD, &[EDIT_CONSTRUCTOR_PARAMETERS]),
        test_features: [
            DraftKind::Definition,
            DraftKind::References,
            DraftKind::Implementations,
            DraftKind::TypeHierarchy,
            DraftKind::CallHierarchy,
            DraftKind::Completion,
            DraftKind::Hover,
            DraftKind::SignatureHelp,
            DraftKind::QuickFix,
            DraftKind::Diagnostics,
            DraftKind::DocumentSymbols,
            DraftKind::OrganizeImports,
        ]
        .iter()
        .map(DraftKind::test_capability)
        .chain([
            "kotlinTestDraftLocalJavaOverlayDiagnostics",
            "kotlinTestDraftLocalJavaOverlayOutline",
            "kotlinTestDraftLocalJavaOverlayOrganizeImports",
            "kotlinTestDraftLocalJavaOverlayStructuralNavigation",
            "kotlinTestDraftLocalJavaOverlayKotlinNavigation",
            "kotlinTestDraftLocalJavaOverlayCompletion",
            "kotlinTestDraftLocalJavaOverlayHover",
            "kotlinTestDraftLocalJavaOverlaySignatureHelp",
            "kotlinTestDraftLocalJavaOverlayAddMissingImport",
            "kotlinSavedTestLocalJavaDiagnostics",
        ])
        .chain(
            [
                KotlinNavigationQuery::Implementations,
                KotlinNavigationQuery::TypeHierarchy,
                KotlinNavigationQuery::CallHierarchy,
            ]
            .into_iter()
            .map(KotlinNavigationQuery::test_capability),
        )
        .chain(
            [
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
            ]
            .into_iter()
            .filter_map(|edit| edit.test_capabilities().map(|(preview, _)| preview)),
        )
        .chain([
            "declaredTestParameterOrder",
            "addTestIntParameterTargets",
            "removeTestIntParameterTargets",
            "changeTestIntToLongParameterTargets",
            "kotlinTestDraftSameSourceSetOverlayAddMissingImport",
        ])
        .filter(|feature| advertised(capabilities, method, &[*feature]))
        .collect(),
    })
}

fn start_semantic(
    session: &mut Session,
    request: &Request,
    toolchain: Value,
    method: &str,
    features: &[&str],
) -> Result<(Value, Option<MixedContext>), KotlinEditorReadError> {
    let caps = session_call(session, "server.capabilities", json!({}))?;
    start_semantic_with_capabilities(session, request, toolchain, method, features, &caps)
}

fn start_semantic_with_capabilities(
    session: &mut Session,
    request: &Request,
    toolchain: Value,
    method: &str,
    features: &[&str],
    caps: &Value,
) -> Result<(Value, Option<MixedContext>), KotlinEditorReadError> {
    if caps["apiVersion"] != "0.2"
        || !advertised(
            caps,
            "kotlin.semantic.start",
            &[
                "explicitToolchain",
                "hashBoundProvenance",
                "noBuildExecution",
            ],
        )
        || !advertised(caps, method, features)
    {
        return Err(
            "This RefactorKit runtime does not offer the requested Kotlin analysis.".into(),
        );
    }
    // Managed edits advertise operation-specific support for the SDK-bound projection.
    let supports_mixed = advertised(caps, method, &["mixedJvmJavaContext"])
        || (method == READ_PARAMETERS_METHOD
            && advertised(caps, method, READ_PARAMETERS_FEATURES))
        || (method == "refactor.preview"
            && [
                SavedEdit::Rename,
                SavedEdit::OrganizeImports,
                SavedEdit::Format,
                SavedEdit::Move,
                SavedEdit::ChangeParameterType,
                SavedEdit::ChangeReturnType,
                SavedEdit::AddParameter,
                SavedEdit::RemoveParameter,
                SavedEdit::SafeDelete,
                SavedEdit::ExtractVariable,
                SavedEdit::ExtractMethod,
                SavedEdit::InlineVariable,
                SavedEdit::InlineMethod,
                SavedEdit::ReorderParameters,
            ]
            .iter()
            .any(|edit| advertised(caps, method, edit.preview_features())));
    if request.gradle_context.is_some() {
        // The symbols RPC uses the snapshot's evaluated Kotlin/JVM projection directly.
        if !supports_mixed && method != "kotlin.symbols" {
            return Err(
                "This RefactorKit runtime does not support saved Kotlin analysis in Gradle.".into(),
            );
        }
    } else {
        let mut open = json!({
            "root": session.root, "resolveDependencies": false,
            "activeMavenProfiles": request.active_maven_profiles,
            "inactiveMavenProfiles": request.inactive_maven_profiles,
        });
        if !request.maven_repository.is_empty() {
            open["mavenRepository"] = json!(request.maven_repository);
        }
        let opened = session_call(session, "project.open", open)?;
        if opened["root"]
            .as_str()
            .and_then(|root| Path::new(root).canonicalize().ok())
            .as_ref()
            != Some(&session.root)
            || !hash(&opened["snapshotHash"])
        {
            return Err("RefactorKit did not confirm the selected Kotlin project.".into());
        }
    }
    let sdk_home = toolchain["jdkHome"].clone();
    let started = start_open_semantic(session, toolchain)?;
    // The outline preserves the legacy catalogue when it is available and acquires
    // Java context only if the selected file needs the mixed JVM projection.
    let expression_type = features.iter().any(|feature| matches!(*feature,
        "kotlinSavedExpressionTypeDefinition" | "kotlinDraftExpressionTypeDefinition"
        | "kotlinDraftLocalJavaOverlayExpressionTypeDefinition"));
    let mixed = (supports_mixed && method != "kotlin.symbols")
        .then(|| mixed_context(session, &started, sdk_home, method, caps, expression_type))
        .transpose()?;
    Ok((started, mixed))
}

fn request_open_semantic(session: &mut Session, toolchain: Value) -> Result<Value, SessionCallError> {
    session_call_until_shutdown_detailed(
        session,
        "kotlin.semantic.start",
        toolchain,
        TIMEOUT,
        &SHUTDOWN,
    )
}

fn start_open_semantic(
    session: &mut Session,
    toolchain: Value,
) -> Result<Value, KotlinEditorReadError> {
    let started = request_open_semantic(session, toolchain).map_err(semantic_start_error)?;
    validate_semantic_start(started).map_err(Into::into)
}

fn semantic_start_error(error: SessionCallError) -> KotlinEditorReadError {
    let code = error.rpc_refusal_code.as_deref();
    if error.kind == SessionCallErrorKind::Rejected && error.rpc_code == Some(-32602) {
        // Older daemons prefix a single toolchain diagnostic with its code.
        // Use the code for this RPC only, and never display arbitrary provider text.
        let diagnostic = code.or_else(|| {
            let (code, detail) = error.rpc_message.as_deref()?.split_once(": ")?;
            (!detail.contains("; kotlin.") && !detail.ends_with('…')).then_some(code)
        });
        match diagnostic {
            Some("kotlin.compilerVersionUnsupported") => return KotlinEditorReadError::compiler_settings(
                "The selected Kotlin compiler version is unsupported. Load the qualified compiler in Settings → Languages.".into(),
            ),
            Some("kotlin.compilerIdentityInvalid" | "kotlin.compilerJarLimit") => return KotlinEditorReadError::compiler_settings(
                "RefactorKit could not verify the compiler JAR. Choose a qualified Kotlin compiler in Settings → Languages.".into(),
            ),
            Some("kotlin.compilerClasspathInvalid" | "kotlin.compilerClasspathLimit") => return KotlinEditorReadError::compiler_settings(
                "RefactorKit refused the Kotlin compiler dependencies. Load the matching dependencies in Settings → Languages.".into(),
            ),
            Some("kotlin.jdkVersionUnsupported") => return KotlinEditorReadError::jdk_settings(),
            _ => {}
        }
    }
    kotlin_refusal(code)
        .unwrap_or("RefactorKit could not start Kotlin analysis with the selected project and compiler.")
        .into()
}

fn validate_semantic_start(started: Value) -> Result<Value, String> {
    if started["status"] != "started"
        || started["languageId"] != "kotlin"
        || !hash(&started["snapshotHash"])
        || !hash(&started["toolchainProjectionHash"])
        || !hash(&started["buildProjectionHash"])
        || !started["semanticLease"].as_str().is_some_and(valid_semantic_lease)
    {
        return Err(INVALID_RESPONSE.into());
    }
    Ok(started)
}

fn read_symbols(
    session: &mut Session,
    request: &Request,
    project_file: &str,
    toolchain: Value,
) -> Result<Value, KotlinEditorReadError> {
    let sdk_home = toolchain["jdkHome"].clone();
    let capabilities = session_call(session, "server.capabilities", json!({}))?;
    let (started, _) = start_semantic_with_capabilities(
        session,
        request,
        toolchain,
        "kotlin.symbols",
        &[
            "compilerBacked",
            "exactUtf16Range",
            "documentFilter",
            "semanticLease",
        ],
        &capabilities,
    )?;
    let mut outline_params = saved_symbol_params(request, project_file, &started);
    if advertised(&capabilities, "kotlin.symbols", &["compilerSourceOutline"]) {
        outline_params["documentOutline"] = json!(true);
    }
    let legacy = session_call(session, "kotlin.symbols", outline_params)?;
    validate_symbol_envelope(&legacy, request, &started)?;
    let needs_mixed_scope = matches!(legacy["status"].as_str(), Some("refused" | "error"))
        && legacy["toolchainProjectionHash"] == started["toolchainProjectionHash"]
        && legacy["buildProjectionHash"] == started["buildProjectionHash"]
        && legacy["symbols"].as_array().is_some_and(Vec::is_empty)
        && legacy["truncated"] == false
        && matches!(
            legacy["failure"]["code"].as_str(),
            Some("kotlin.symbolCompilationFailed" | "kotlin.workspaceClasspathUnsupported" | "kotlin.compilerModuleLimit")
        );
    let mut scoped = None;
    if needs_mixed_scope {
        if advertised(&capabilities, "kotlin.symbols", &["mixedJvmJavaContext"]) {
            let mixed = mixed_context(session, &started, sdk_home, "kotlin.symbols", &capabilities, false)?;
            let source_digest = digest(request.text.as_bytes());
            let mut params = saved_symbol_params(request, project_file, &started);
            params["contentSha256"] = json!(source_digest);
            params["javaContext"] = mixed.authority.clone();
            let response = session_call(session, "kotlin.symbols", params)?;
            validate_mixed_symbols(&response, request, project_file, &started, &mixed.authority, &source_digest)?;
            scoped = Some(response);
        }
    }
    let result = if let Some(scoped) = scoped {
        scoped
    } else {
        validate_legacy_symbols(&legacy, request, &started)?;
        legacy
    };
    let truncated = result["truncated"].as_bool().ok_or(INVALID_RESPONSE)?;
    let symbols = result["symbols"].as_array().ok_or(INVALID_RESPONSE)?;
    let mut output = Vec::with_capacity(symbols.len());
    for row in symbols {
        let label = |field: &str| {
            row[field]
                .as_str()
                .filter(|text| {
                    !text.is_empty() && text.len() <= 512 && !text.chars().any(char::is_control)
                })
                .ok_or(INVALID_RESPONSE)
        };
        let (start, end) = symbol_span(row, project_file, &request.text)?;
        output.push(json!({
            "name": label("name")?, "kind": label("kind")?,
            "range": {
                "start": {"line": start.line, "character": start.character},
                "end": {"line": end.line, "character": end.character},
            }
        }));
    }
    Ok(
        json!({"requestId": request.request_id, "path": request.path, "symbols": output, "truncated": truncated}),
    )
}

fn query_saved_symbols(
    session: &mut Session,
    request: &Request,
    project_file: &str,
    started: &Value,
) -> Result<Value, String> {
    let result = session_call(session, "kotlin.symbols", saved_symbol_params(request, project_file, started))?;
    validate_legacy_symbols(&result, request, started)?;
    Ok(result)
}

fn saved_symbol_params(request: &Request, project_file: &str, started: &Value) -> Value {
    json!({
        "requestId": request.request_id, "file": project_file,
        "expectedSnapshotHash": started["snapshotHash"], "semanticLease": started["semanticLease"],
    })
}

fn validate_symbol_envelope(result: &Value, request: &Request, started: &Value) -> Result<(), String> {
    if result["schemaVersion"] != 1
        || result["languageId"] != "kotlin"
        || result["requestId"] != request.request_id
        || result["snapshotHash"] != started["snapshotHash"]
        || result["semanticLease"] != started["semanticLease"]
    {
        return Err(INVALID_RESPONSE.into());
    }
    Ok(())
}

fn validate_legacy_symbols(result: &Value, request: &Request, started: &Value) -> Result<(), String> {
    validate_symbol_envelope(result, request, started)?;
    if result["toolchainProjectionHash"] != started["toolchainProjectionHash"]
        || result["buildProjectionHash"] != started["buildProjectionHash"]
    {
        return Err(INVALID_RESPONSE.into());
    }
    if result["status"] == "ready" {
        super::schema_validator::validate_kotlin_symbols_response(result)
            .map_err(|_| INVALID_RESPONSE.to_string())?;
    }
    validate_symbol_result(result)
}

fn validate_mixed_symbols(
    result: &Value,
    request: &Request,
    project_file: &str,
    started: &Value,
    authority: &Value,
    source_digest: &str,
) -> Result<(), String> {
    validate_symbol_envelope(result, request, started)?;
    validate_symbol_result(result)?;
    let source = &result["sourceAuthority"];
    if result["toolchainProjectionHash"] != started["toolchainProjectionHash"]
        || result["contextHash"] != authority["expectedContextHash"]
        || !hash(&result["providerSnapshotHash"])
        || !hash(&result["buildProjectionHash"])
        || !matches!(result["javaEvidence"].as_str(), Some(
            "no-java-sources" | "attested-main-output" | "saved-main-source-classes"
            | "saved-source-classes" | "checked-java-consumer"
        ))
        || source["kind"] != "saved-snapshot"
        || source["path"] != project_file
        || source["contentSha256"] != source_digest
    {
        return Err(INVALID_RESPONSE.into());
    }
    Ok(())
}

fn validate_symbol_result(result: &Value) -> Result<(), String> {
    match result["status"].as_str() {
        Some("ready") => {}
        Some("refused" | "error") => {
            return Err(kotlin_refusal(result["failure"]["code"].as_str())
                .unwrap_or(
                    "RefactorKit could not produce Kotlin declarations for this project snapshot.",
                )
                .into());
        }
        _ => return Err(INVALID_RESPONSE.into()),
    }
    if !result["truncated"].is_boolean()
        || !result["symbols"]
            .as_array()
            .is_some_and(|rows| rows.len() <= 2000)
    {
        return Err(INVALID_RESPONSE.into());
    }
    if result["backend"] != "kotlin-compiler-jvm-declarations-k2-v1"
        || result.get("failure") != Some(&Value::Null)
        || !compiler_process_attested(result)
    {
        return Err(INVALID_RESPONSE.into());
    }
    Ok(())
}

fn symbol_span(
    row: &Value,
    project_file: &str,
    text: &str,
) -> Result<(Position, Position), String> {
    let coordinate = |field: &str| row[field].as_u64().ok_or(INVALID_RESPONSE);
    let start = Position {
        line: coordinate("startLine")?,
        character: coordinate("startCharacter")?,
    };
    let end = Position {
        line: coordinate("endLine")?,
        character: coordinate("endCharacter")?,
    };
    if row["file"] != project_file
        || !valid_position(text, &start)
        || !valid_position(text, &end)
        || (start.line, start.character) >= (end.line, end.character)
    {
        return Err(INVALID_RESPONSE.into());
    }
    Ok((start, end))
}

fn read_inline_method_preview(
    session: &mut Session,
    request: &Request,
    file: &str,
    toolchain: Value,
    position: Position,
) -> Result<Value, KotlinEditorReadError> {
    let caps = session_call(session, "server.capabilities", json!({}))?;
    if advertised(&caps, "refactor.preview", INLINE_METHOD_PREVIEW) {
        return read_file_edit_preview(
            session,
            request,
            file,
            toolchain,
            SavedEdit::InlineMethod,
            FileEditSelection::Declaration(position),
        );
    }
    if !offers_method_proposal(&caps, "inlineMethod")
        || !advertised(
            &caps,
            "kotlin.symbols",
            &[
                "compilerBacked",
                "exactUtf16Range",
                "documentFilter",
                "semanticLease",
            ],
        )
    {
        return Err(
            "This RefactorKit runtime does not offer the Kotlin Inline Method proposal.".into(),
        );
    }
    let (started, _) = start_semantic(session, request, toolchain, "refactor.preview", &[])?;
    let symbols = query_saved_symbols(session, request, file, &started)?;
    let invalid = "RefactorKit did not return a complete Kotlin Inline Method proposal.";
    if symbols["truncated"] != false {
        return Err(invalid.into());
    }
    let cursor = (position.line, position.character);
    let mut selected = None;
    for row in symbols["symbols"].as_array().ok_or(invalid)? {
        let (start, end) = symbol_span(row, file, &request.text)?;
        if row["kind"] == "function"
            && (start.line, start.character) <= cursor
            && cursor < (end.line, end.character)
        {
            let id = row["id"]
                .as_str()
                .filter(|id| {
                    !id.is_empty() && id.len() <= 2048 && !id.chars().any(char::is_control)
                })
                .ok_or(invalid)?;
            if selected.replace(id).is_some() {
                return Err(invalid.into());
            }
        }
    }
    let symbol = selected.ok_or("Place the cursor on a saved Kotlin function declaration.")?;
    // Contributing compiler symbols advances the index generation.
    let generation = index_generation(session, &started["snapshotHash"])?;
    let plan = session_call_until_shutdown_detailed(
        session, "refactor.preview", json!({
            "operation": "inlineMethod", "languageId": "kotlin", "symbol": symbol,
            "arguments": {}, "expectedSnapshotHash": started["snapshotHash"],
            "expectedIndexGeneration": generation, "semanticLease": started["semanticLease"],
        }), TIMEOUT, &SHUTDOWN,
    ).map_err(|error| match error.rpc_refusal_code.as_deref() {
        Some("kotlin.inlineUsageCardinalityUnsupported") =>
            "Kotlin Inline Method requires exactly one compiler-verified direct call.",
        Some("kotlin.inlineShapeUnsupported") =>
            "Select a private top-level Kotlin function with no parameters and an integer expression body.",
        _ => "RefactorKit could not verify an Inline Method proposal for this Kotlin function.",
    })?;
    let (diff, warnings) = method_proposal_diff(
        &plan,
        file,
        &started["snapshotHash"],
        "inlineMethod",
        invalid,
    )?;
    Ok(json!({
        "operation": "inlineMethod", "requestId": request.request_id, "path": request.path,
        "diff": diff, "warnings": warnings, "canApply": false,
    }))
}

fn offers_method_proposal(caps: &Value, operation: &str) -> bool {
    let entries = caps["languageKernel"]["adapters"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|adapter| adapter["languageId"] == "kotlin")
        .flat_map(|adapter| adapter["capabilities"].as_array().into_iter().flatten())
        .filter(|capability| capability["operation"] == operation)
        .collect::<Vec<_>>();
    matches!(entries.as_slice(), [entry] if entry["evidence"] == "compiler"
        && entry["mutationAuthority"] == "proposal-only")
}

fn method_proposal_diff<'a>(
    plan: &'a Value,
    file: &str,
    snapshot: &Value,
    operation: &str,
    invalid: &str,
) -> Result<(&'a str, &'a [Value]), String> {
    let warnings = plan["warnings"]
        .as_array()
        .filter(|values| values.len() <= 16)
        .ok_or(invalid)?;
    if plan["operation"] != operation
        || plan["status"] != "PREVIEW"
        || !plan["managedWriteAuthority"].is_null()
        || plan["snapshot"]["hash"] != *snapshot
        || plan["diffTruncated"] != false
        || plan["diffTruncationReasons"] != json!([])
        || plan["evidence"] != "NATIVE_AST"
        || plan["diagnosticsAfterPreview"] != json!([])
        || plan["affectedFiles"] != json!([file])
        || plan["structuredDiff"] != json!([{"type": "modifyFile", "path": file}])
        || warnings.iter().any(|item| {
            !item
                .as_str()
                .is_some_and(|text| !text.is_empty() && text.len() <= 2048)
        })
    {
        return Err(invalid.into());
    }
    let diff = plan["renderedDiff"]
        .as_str()
        .filter(|diff| !diff.is_empty() && diff.len() <= 512 * 1024)
        .ok_or(invalid)?;
    Ok((diff, warnings))
}

fn read_extract_method_preview(
    session: &mut Session,
    request: &Request,
    file: &str,
    toolchain: Value,
    range: KotlinExpressionRange,
    new_name: String,
) -> Result<Value, KotlinEditorReadError> {
    let caps = session_call(session, "server.capabilities", json!({}))?;
    if advertised(&caps, "refactor.preview", EXTRACT_METHOD_PREVIEW) {
        return read_file_edit_preview(
            session,
            request,
            file,
            toolchain,
            SavedEdit::ExtractMethod,
            FileEditSelection::Expression { range, new_name },
        );
    }
    if !offers_method_proposal(&caps, "extractMethod") {
        return Err(
            "This RefactorKit runtime does not offer the Kotlin Extract Method proposal.".into(),
        );
    }
    if range.start.line != range.end.line {
        return Err(
            "Kotlin Extract Method requires a saved expression on one line in this runtime.".into(),
        );
    }
    let (started, _) = start_semantic(session, request, toolchain, "refactor.preview", &[])?;
    let generation = index_generation(session, &started["snapshotHash"])?;
    let line_number = range.start.line + 1;
    let plan = session_call_until_shutdown_detailed(
        session, "refactor.preview", json!({
            "operation": "extractMethod", "languageId": "kotlin",
            "arguments": {"file": file, "startLine": line_number.to_string(),
                "endLine": line_number.to_string(), "methodName": new_name},
            "expectedSnapshotHash": started["snapshotHash"],
            "expectedIndexGeneration": generation, "semanticLease": started["semanticLease"],
        }), TIMEOUT, &SHUTDOWN,
    ).map_err(|error| match error.rpc_refusal_code.as_deref() {
        Some("kotlin.extractNameConflict") => "A Kotlin declaration already uses this helper name.",
        Some("kotlin.extractInvalidName") => "Enter a valid Kotlin helper name.",
        Some("kotlin.extractSelectionUnsupported") => "Select the complete integer expression body of a top-level Kotlin function without parameters.",
        _ => "RefactorKit could not verify an Extract Method proposal for this Kotlin selection.",
    })?;
    let (diff, warnings) = method_proposal_diff(
        &plan,
        file,
        &started["snapshotHash"],
        "extractMethod",
        "RefactorKit did not return a complete Kotlin Extract Method proposal.",
    )?;
    let line = request
        .text
        .lines()
        .nth(range.start.line as usize)
        .ok_or("The Kotlin selection is no longer current.")?;
    let boundary = |column| {
        let mut width = 0;
        line.char_indices()
            .chain(std::iter::once((line.len(), '\0')))
            .find_map(|(index, ch)| {
                let at_column = width == column;
                width += ch.len_utf16() as u64;
                at_column.then_some(index)
            })
            .ok_or("The Kotlin selection is no longer current.")
    };
    let start = boundary(range.start.character)?;
    let end = boundary(range.end.character)?;
    // The legacy request identifies lines. Check the complete diff so a partial selection
    // on that line cannot be presented as a proposal for a different expression.
    let expected = [
        format!("--- a/{file}"),
        format!("+++ b/{file}"),
        format!("@@ -{line_number},1 +{line_number},3 @@"),
        format!("-{line}"),
        format!("+{}{new_name}(){}", &line[..start], &line[end..]),
        "+".into(),
        format!("+private fun {new_name}() = {}", &line[start..end]),
    ];
    if !diff
        .trim_end_matches(['\r', '\n'])
        .lines()
        .eq(expected.iter().map(String::as_str))
    {
        return Err("Select the complete integer expression body of a top-level Kotlin function without parameters.".into());
    }
    Ok(json!({
        "operation": "extractMethod", "requestId": request.request_id, "path": request.path,
        "newName": new_name, "diff": diff, "warnings": warnings, "canApply": false,
    }))
}

fn query_definition(
    session: &mut Session,
    request_id: &str,
    project_file: &str,
    started: &Value,
    position: &Position,
    mixed: Option<&MixedContext>,
    allow_dependency: bool,
    cancelled: Option<&AtomicBool>,
) -> Result<Value, String> {
    let invalid = "RefactorKit returned an invalid Kotlin definition.";
    let java = project_file.ends_with(".java");
    let mut params = json!({
        "requestId": request_id, "kind": "definition",
        "languageId": if java { "java" } else { "kotlin" },
        "path": project_file, "position": {"line": position.line, "character": position.character},
        "expectedSnapshotHash": started["snapshotHash"],
        "sourceAuthority": {"kind": "saved-snapshot"}, "limit": 1,
    });
    if !java {
        params["semanticLease"] = started["semanticLease"].clone();
    }
    if let Some(mixed) = mixed {
        params["javaContext"] = mixed.authority.clone();
    }
    let timeout = if !java && mixed.is_some_and(|context| context.saved_local_java_method_definition || context.saved_test_local_java_method_definition) {
        KOTLIN_DRAFT_WORKER_TIMEOUT
    } else {
        TIMEOUT
    };
    let result = kotlin_editor_query(session, params, timeout, mixed, cancelled)?;
    if result["schemaVersion"] != 1
        || result["requestId"] != request_id
        || result["snapshotHash"] != started["snapshotHash"]
        || result["kind"] != "definition"
    {
        return Err(invalid.into());
    }
    if result["status"] != "ready" {
        if !java && allow_dependency && result["status"] == "refused"
            && result["error"]["code"] == "kotlin.mixedDefinitionUnqualified"
        {
            return Ok(result);
        }
        return Err(kotlin_refusal(result["error"]["code"].as_str())
            .unwrap_or("RefactorKit could not resolve a declaration at the saved Kotlin cursor.")
            .into());
    }
    let authority = &result["sourceAuthority"];
    let provenance = if mixed.is_some() {
        hash(&result["provenanceHash"])
    } else {
        result["provenanceHash"] == started["toolchainProjectionHash"]
    };
    if result["evidence"] != "compiler"
        || result["completeness"] != "semantic"
        || !provenance
        || authority["kind"] != "saved-snapshot"
        || authority["path"] != project_file
        || !hash(&authority["contentSha256"])
    {
        return Err(invalid.into());
    }
    if let Some(mixed) = mixed {
        if result["contextHash"] != mixed.authority["expectedContextHash"]
            || result["contextSchemaVersion"] != mixed.authority["contextSchemaVersion"]
            || result["platformIdentities"] != mixed.platform_identities
            || (!java && !hash(&result["providerSnapshotHash"]))
        {
            return Err(invalid.into());
        }
    }
    Ok(result)
}

fn query_dependency_source(
    session: &mut Session,
    mixed: &MixedContext,
    mut params: Value,
    saved: &str,
    documents: Option<&[Document]>,
    cancelled: Option<&AtomicBool>,
) -> Result<Value, String> {
    if mixed.java_dependency_sources {
        params["includeJavaAttachments"] = json!(true);
    }
    if mixed.kotlin_dependency_properties {
        params["includeKotlinProperties"] = json!(true);
    }
    let reply = cancellable_editor_read(
        session, "kotlin.dependencySource", params.clone(), KOTLIN_DRAFT_WORKER_TIMEOUT,
        mixed.dependency_source_cancellation, cancelled,
    )?;
    checked_dependency_source(mixed, &session.root, &params, saved, documents, &reply)
}

fn checked_dependency_source(
    mixed: &MixedContext,
    project: &Path,
    request: &Value,
    saved: &str,
    documents: Option<&[Document]>,
    reply: &Value,
) -> Result<Value, String> {
    use super::java_dependency_source::{relative, text};
    let invalid = || "RefactorKit returned an invalid Kotlin dependency source.".to_string();
    if reply["schemaVersion"] != 1 || reply["requestId"] != request["requestId"] {
        return Err(invalid());
    }
    match reply["status"].as_str() {
        Some("ready") => {}
        Some("unavailable" | "ambiguous" | "refused") => {
            let message = match reply["error"]["code"].as_str() {
                Some("java.sources.attachmentUnavailable" | "java.sources.sourceEntryUnavailable") =>
                    "No source attachment is available for this dependency.",
                Some("java.sources.binaryAmbiguous" | "java.sources.attachmentAmbiguous" | "java.sources.archiveAmbiguous") =>
                    "RefactorKit found competing binary or source attachments for this Kotlin declaration.",
                Some("kotlin.draftAuthorityStale" | "intelligence.snapshotStale" | "intelligence.semanticLeaseStale"
                    | "java.context.snapshotStale" | "java.sources.associationStale") =>
                    "The Kotlin project or source attachment changed. Run Go to Definition again.",
                Some("kotlin.dependencySourceDeclarationMismatch") =>
                    "The attached Kotlin source does not match the bound JVM declaration.",
                _ => "No Kotlin declaration could be verified at the cursor.",
            };
            return Err(message.into());
        }
        _ => return Err(invalid()),
    }
    if reply["readOnly"] != true || reply["snapshotHash"] != request["expectedSnapshotHash"]
        || reply["indexGeneration"] != request["expectedIndexGeneration"]
        || reply["contextHash"] != mixed.authority["expectedContextHash"]
        || reply["contextSchemaVersion"] != mixed.authority["contextSchemaVersion"]
    {
        return Err(invalid());
    }
    let authority = &reply["sourceAuthority"];
    if let Some(expected) = documents {
        let actual = authority["documents"].as_array().ok_or_else(invalid)?;
        if authority["kind"] != "immutable-editor-overlay" || authority["baseSnapshotHash"] != reply["snapshotHash"]
            || authority["overlayHash"] != request["expectedOverlayHash"] || actual.len() != expected.len()
            || expected.iter().any(|doc| actual.iter().filter(|row| row["path"] == doc.path
                && row["version"] == doc.version && row["contentSha256"] == digest(doc.text.as_bytes())).count() != 1)
        {
            return Err(invalid());
        }
    } else if authority["kind"] != "saved-snapshot" || authority["path"] != request["path"]
        || authority["contentSha256"] != digest(saved.as_bytes())
    {
        return Err(invalid());
    }
    let field = |name: &str| reply[name].as_str().filter(|value| text(value, 4096, false)).ok_or_else(invalid);
    let uri = field("resourceUri")?;
    let entry = field("sourceEntry")?;
    let component = field("componentId")?;
    let binary = field("binaryPath")?;
    let archive = field("sourceArchivePath")?;
    let language = match Path::new(entry).extension().and_then(|extension| extension.to_str()) {
        Some("kt") => "kotlin",
        Some("java") if mixed.java_dependency_sources && request["includeJavaAttachments"] == true => "java",
        _ => return Err(invalid()),
    };
    if !["associationHash", "binarySha256", "sourceArchiveSha256"].iter().all(|name| hash(&reply[*name]))
        || !relative(entry) || !Path::new(binary).is_absolute() || !binary.ends_with(".jar")
        || !Path::new(archive).is_absolute() || !archive.ends_with(".jar")
    {
        return Err(invalid());
    }
    let association = reply["associationHash"].as_str().ok_or_else(invalid)?;
    let encoded_entry: String = url::form_urlencoded::byte_serialize(entry.as_bytes()).collect();
    if uri != format!("refactorkit-{language}-source://{association}/{encoded_entry}") {
        return Err(invalid());
    }
    let modules = mixed.dependency_source_modules.as_ref().and_then(Value::as_array).ok_or_else(invalid)?;
    let entries = modules.iter().filter(|module| module["id"] == reply["moduleId"])
        .flat_map(|module| module["sourceSets"].as_array().into_iter().flatten())
        .filter(|set| set["id"] == reply["sourceSetId"])
        .flat_map(|set| set["compileClasspath"].as_array().into_iter().flatten());
    if !entries.into_iter().any(|item| item["providerId"] == reply["buildModelProviderId"]
        && item["path"].as_str().is_some_and(|value| {
            let path = Path::new(value);
            path == Path::new(binary) || (relative(value) && project.join(path) == Path::new(binary))
        }))
    {
        return Err(invalid());
    }
    let content = reply["content"].as_str().filter(|text| text.len() <= 128 * 1024 && !text.contains('\0'))
        .ok_or_else(invalid)?;
    if reply["contentSha256"] != digest(content.as_bytes()) {
        return Err(invalid());
    }
    let range = checked_source_range(content, &reply["range"], true).ok_or_else(invalid)?;
    let identity = &reply["jvmIdentity"];
    let owner = identity["ownerBinaryName"].as_str().filter(|owner| !owner.is_empty()).ok_or_else(invalid)?;
    let member = identity["memberName"].as_str().ok_or_else(invalid)?;
    let descriptor = identity["descriptor"].as_str().ok_or_else(invalid)?;
    let name = if let Some(value) = reply.get("declarationName") {
        let property = value.as_str().filter(|name| {
            let mut chars = name.bytes();
            chars.next().is_some_and(|c| c.is_ascii_alphabetic() || c == b'_')
                && chars.all(|c| c.is_ascii_alphanumeric() || c == b'_')
        }).ok_or_else(invalid)?;
        let is_prefixed = property.starts_with("is") && property.as_bytes().get(2).is_some_and(|c| !c.is_ascii_lowercase());
        let getter = if is_prefixed { property.to_owned() }
            else { format!("get{}{}", property[..1].to_ascii_uppercase(), &property[1..]) };
        if language != "kotlin" || !mixed.kotlin_dependency_properties || request["includeKotlinProperties"] != true
            || identity["kind"] != "callable" || member != getter
            || !descriptor.strip_prefix("()").is_some_and(valid_dependency_field_descriptor)
        {
            return Err(invalid());
        }
        property
    } else {
        match (identity["kind"].as_str(), member) {
            (Some("type"), "") if descriptor == format!("L{};", owner.replace('.', "/")) =>
                owner.rsplit(['.', '$']).next().ok_or_else(invalid)?,
            (Some("callable"), "<init>") if descriptor.starts_with('(') && descriptor.ends_with(")V") =>
                owner.rsplit(['.', '$']).next().ok_or_else(invalid)?,
            (Some("callable"), name) if !name.is_empty() && descriptor.starts_with('(') && descriptor.contains(')') => name,
            (Some("field"), name) if language == "java" && !name.is_empty() && valid_dependency_field_descriptor(descriptor) => name,
            _ => return Err(invalid()),
        }
    };
    if !definition_range_matches_name(content, &range.start, &range.end, name)
        && !definition_range_matches_name(content, &range.start, &range.end, &format!("`{name}`"))
    {
        return Err(invalid());
    }
    Ok(json!({"uri": uri, "associationHash": association, "sourceEntry": entry,
        "componentId": component, "content": content, "range": output_range(range)}))
}

fn valid_dependency_field_descriptor(descriptor: &str) -> bool {
    let element = descriptor.trim_start_matches('[');
    let object = element.strip_prefix('L').and_then(|value| value.strip_suffix(';'));
    let object_valid = object.is_some_and(|path| path.split('/').all(|part| {
        !part.is_empty() && !part.chars().any(|c| c.is_whitespace() || c.is_control()
            || matches!(c, '.' | ';' | '[' | '(' | ')'))
    }));
    descriptor.len() - element.len() <= 255
        && (matches!(element, "B" | "C" | "D" | "F" | "I" | "J" | "S" | "Z") || object_valid)
}

fn read_definition(
    session: &mut Session,
    request: &Request,
    project_file: &str,
    toolchain: Value,
    position: Position,
    cancelled: Option<&AtomicBool>,
) -> Result<Value, KotlinEditorReadError> {
    check_editor_cancellation(cancelled)?;
    let invalid = "RefactorKit returned an invalid Kotlin definition.";
    let (started, mixed) = start_semantic(
        session,
        request,
        toolchain,
        "intelligence.query",
        &["definitionAtPosition", "semanticLease", "snapshotBound"],
    )?;
    let result = query_definition(
        session,
        &request.request_id,
        project_file,
        &started,
        &position,
        mixed.as_ref(),
        mixed.as_ref().is_some_and(|context| context.dependency_source_modules.is_some()),
        cancelled,
    )?;
    if result["status"] == "refused" {
        check_editor_cancellation(cancelled)?;
        let mixed = mixed.as_ref().ok_or(invalid)?;
        let generation = index_generation(session, &started["snapshotHash"])?;
        let source = query_dependency_source(session, mixed, json!({
            "requestId": request.request_id, "path": project_file,
            "position": {"line": position.line, "character": position.character},
            "sourceAuthority": {"kind": "saved-snapshot"}, "javaContext": mixed.authority,
            "expectedSnapshotHash": started["snapshotHash"], "expectedIndexGeneration": generation,
            "semanticLease": started["semanticLease"],
        }), &request.text, None, cancelled)?;
        return Ok(json!({
            "requestId": request.request_id, "path": request.path, "location": null, "dependencySource": source,
        }));
    }
    if result["sourceAuthority"]["contentSha256"] != digest(request.text.as_bytes()) {
        return Err(invalid.into());
    }
    let locations = result["locations"]
        .as_array()
        .filter(|locations| locations.len() <= 1)
        .ok_or(invalid)?;
    let mut response =
        json!({"requestId": request.request_id, "path": request.path, "location": null});
    if result["definitionOrigin"] == "test-main-kotlin-saved" {
        let context = mixed.as_ref().filter(|context| context.accepts_test_java_evidence(&result["javaEvidence"]))
            .ok_or(invalid)?;
        let destination = test_main_kotlin_definition_destination(
            &result, context.test_main_kotlin_definition, context.test_main_generated_data_class_definition,
        ).ok_or(invalid)?;
        response["location"] = draft_definition_location(
            &session.root, &result, &request.path, project_file, &[], destination,
        )?;
        return Ok(response);
    }
    if source_token_definition(&result) {
        let context = mixed.as_ref().filter(|context| {
            match result["definitionTargetKind"].as_str() {
                Some("typeAlias") => context.saved_type_alias_definition,
                Some("generatedDataClassMember") => context.saved_data_class_member_definition,
                Some("generatedDataClassCopyArgument") => context.saved_data_class_copy_argument_definition,
                _ => false,
            }
        }).ok_or(invalid)?;
        if result["definitionOrigin"] != "same-source-set-kotlin-saved"
            || (result["sourceSetKind"] == "test" && !context.accepts_test_java_evidence(&result["javaEvidence"]))
        {
            return Err(invalid.into());
        }
        response["location"] = draft_definition_location(
            &session.root, &result, &request.path, project_file, &[],
            DraftDefinitionDestination::Saved { class_target: false },
        )?;
        return Ok(response);
    }
    let attested_destination = match result.get("definitionOrigin") {
        None => None,
        Some(origin) if origin == "local-java-saved" => {
            if result.get("downstreamMainScope").is_some() {
                return Err(invalid.into());
            }
            let capability = if result["sourceSetKind"] == "test" {
                "kotlinSavedTestLocalJavaMethodDefinition"
            } else {
                "kotlinSavedLocalJavaMethodDefinition"
            };
            Some((".java", capability))
        }
        Some(origin) if origin == "upstream-java-source" => {
            Some((".java", "kotlinSavedUpstreamJavaDefinition"))
        }
        Some(origin) if origin == "upstream-kotlin-source" => {
            let capability = if result.get("kotlinPropertyIdentity").is_some() {
                "kotlinSavedUpstreamKotlinPropertyDefinition"
            } else if result["functionDeclarationKind"] == "top-level" {
                "kotlinSavedUpstreamKotlinFunctionDefinition"
            } else if result["jvmIdentity"]["kind"] == "type" {
                "kotlinSavedUpstreamKotlinTypeDefinition"
            } else {
                "kotlinSavedUpstreamKotlinDefinition"
            };
            Some((".kt", capability))
        }
        Some(_) => return Err(invalid.into()),
    };
    let test_scope = result["sourceSetKind"] == "test";
    if test_scope
        && !mixed.as_ref().is_some_and(|context| {
            context.accepts_test_java_evidence(&result["javaEvidence"])
                || (context.test_source_sets
                    && !context.test_source_bootstrap
                    && result.get("javaEvidence").is_none())
        })
    {
        return Err(invalid.into());
    }
    let Some(location) = locations.first() else {
        if attested_destination.is_some() || test_scope {
            return Err(invalid.into());
        }
        return Ok(response);
    };
    let relative = location["path"]
        .as_str()
        .filter(|name| name.ends_with(".kt") || (mixed.is_some() && name.ends_with(".java")))
        .ok_or(invalid)?;
    if attested_destination.is_some_and(|(extension, _)| {
        mixed.is_none() || relative == project_file || !relative.ends_with(extension)
    }) {
        return Err(invalid.into());
    }
    let prefix = request
        .path
        .strip_suffix(project_file)
        .filter(|prefix| prefix.is_empty() || prefix.ends_with('/'))
        .ok_or(invalid)?;
    let range = &location["range"];
    let start: Position = serde_json::from_value(range["start"].clone()).map_err(|_| invalid)?;
    let end: Position = serde_json::from_value(range["end"].clone()).map_err(|_| invalid)?;
    let destination = if relative == project_file {
        if test_scope {
            verify_definition_digest(&result, relative, &request.text)?;
        }
        None
    } else {
        let target = session.root.join(safe_path(relative, &session.root)?);
        let written = read_saved_source(&target)?;
        if let Some((extension, capability)) = attested_destination {
            let capabilities = session_call(session, "server.capabilities", json!({}))?;
            if !advertised(
                &capabilities,
                "intelligence.query",
                &[capability],
            ) {
                return Err(invalid.into());
            }
            if capability == "kotlinSavedUpstreamKotlinPropertyDefinition" {
                if test_scope {
                    return Err(invalid.into());
                }
                verify_downstream_property_definition(&result, relative, &written, &start, &end)?;
            } else if extension == ".kt" {
                verify_upstream_kotlin_destination(&result, relative, &written, &start, &end,
                    advertised(&capabilities, "intelligence.query", &["kotlinUpstreamKotlinConstructorDefinition"]))?;
            } else {
                verify_saved_java_destination(&result, relative, &written, &start, &end)?;
            }
        } else if test_scope {
            verify_definition_digest(&result, relative, &written)?;
        } else {
            // Legacy providers attest the destination by resolving it independently.
            let proof = query_definition(
                session,
                "kotlin-definition-destination",
                relative,
                &started,
                &start,
                mixed.as_ref(),
                false,
                cancelled,
            )?;
            if proof["locations"] != result["locations"]
                || proof["sourceAuthority"]["contentSha256"] != digest(written.as_bytes())
            {
                return Err(invalid.into());
            }
        }
        source_matches(&target, &written)?;
        Some(written)
    };
    let text = destination.as_deref().unwrap_or(&request.text);
    if !valid_position(text, &start)
        || !valid_position(text, &end)
        || (start.line, start.character) >= (end.line, end.character)
    {
        return Err(invalid.into());
    }
    response["location"] = json!({"path": format!("{prefix}{relative}"), "range": range});
    if let Some(text) = destination {
        response["location"]["savedText"] = json!(text);
    }
    Ok(response)
}

fn verify_definition_digest(result: &Value, path: &str, saved: &str) -> Result<(), String> {
    let invalid = "RefactorKit returned an invalid Kotlin definition digest.";
    let hashes = result["definitionContentSha256"]
        .as_object()
        .filter(|hashes| hashes.len() == 1)
        .ok_or(invalid)?;
    let fingerprint = hashes
        .get(path)
        .filter(|value| hash(value))
        .ok_or(invalid)?;
    if *fingerprint != digest(saved.as_bytes()) {
        return Err("The definition destination changed. Run Go to Definition again.".into());
    }
    Ok(())
}

fn verify_saved_java_destination(
    result: &Value,
    path: &str,
    saved: &str,
    start: &Position,
    end: &Position,
) -> Result<(), String> {
    verify_definition_digest(result, path, saved)?;
    let invalid = "RefactorKit returned an invalid saved Java definition.";
    let identity = &result["jvmIdentity"];
    let field = |name: &str| {
        identity[name]
            .as_str()
            .filter(|text| {
                !text.is_empty() && text.len() <= 4096 && !text.chars().any(char::is_control)
            })
            .ok_or(invalid)
    };
    let member = field("memberName")?;
    field("ownerBinaryName")?;
    let descriptor = field("descriptor")?;
    if identity["kind"] != "callable"
        || !descriptor
            .strip_prefix('(')
            .and_then(|value| value.split_once(')'))
            .is_some_and(|(_, return_type)| !return_type.is_empty())
        || !definition_range_matches_name(saved, start, end, member)
    {
        return Err(invalid.into());
    }
    Ok(())
}

fn verify_upstream_kotlin_destination(
    result: &Value,
    path: &str,
    saved: &str,
    start: &Position,
    end: &Position,
    supports_constructor_overloads: bool,
) -> Result<(), String> {
    verify_definition_digest(result, path, saved)?;
    let invalid = "RefactorKit returned an invalid upstream Kotlin definition.";
    let identity = &result["jvmIdentity"];
    if result.get("functionDeclarationKind").is_some() {
        let name = identity["memberName"]
            .as_str()
            .filter(|name| kotlin_binding_name(name) && !name.contains(['<', '>']))
            .ok_or(invalid)?;
        let descriptor = identity["descriptor"].as_str().ok_or(invalid)?;
        if result["functionDeclarationKind"] != "top-level"
            || identity["kind"] != "callable"
            || !identity["ownerBinaryName"].as_str().is_some_and(kotlin_binding_name)
            || descriptor.len() > 512
            || descriptor.chars().any(char::is_control)
            || !descriptor.strip_prefix('(').and_then(|value| value.split_once(')'))
                .is_some_and(|(_, return_type)| !return_type.is_empty())
            || !definition_range_matches_name(saved, start, end, name)
        {
            return Err(invalid.into());
        }
        return Ok(());
    }
    if identity["kind"] == "callable" && identity["descriptor"] != "(I)V" && !supports_constructor_overloads {
        return Err(invalid.into());
    }
    let class_name = kotlin_class_definition_name(identity).ok_or(invalid)?;
    if !definition_range_matches_name(saved, start, end, class_name) {
        return Err(invalid.into());
    }
    Ok(())
}

fn valid_kotlin_constructor_descriptor(descriptor: &str) -> bool {
    let Some(mut parameters) = descriptor.strip_prefix('(').and_then(|value| value.strip_suffix(")V")) else {
        return false;
    };
    if descriptor.len() > 4096 {
        return false;
    }
    while !parameters.is_empty() {
        let element = parameters.trim_start_matches('[');
        let element_len = if element.starts_with('L') {
            let Some(end) = element.find(';') else { return false; };
            end + 1
        } else { 1 };
        let Some((parameter, rest)) = parameters.split_at_checked(parameters.len() - element.len() + element_len)
            else { return false; };
        if !valid_dependency_field_descriptor(parameter) {
            return false;
        }
        parameters = rest;
    }
    true
}

fn kotlin_class_definition_name(identity: &Value) -> Option<&str> {
    let owner = identity["ownerBinaryName"]
        .as_str()
        .filter(|owner| {
            owner.len() <= 4096
                && !owner.chars().any(char::is_control)
                && owner.split('.').all(|part| !part.is_empty())
        })?;
    let known_identity = match identity["kind"].as_str() {
        Some("callable") => {
            identity["memberName"] == "<init>"
                && identity["descriptor"].as_str().is_some_and(valid_kotlin_constructor_descriptor)
        }
        Some("type") => {
            identity["memberName"] == ""
                && identity["descriptor"] == format!("L{};", owner.replace('.', "/"))
        }
        _ => false,
    };
    owner.rsplit('.').next().filter(|_| known_identity)
}

fn definition_range_matches_name(saved: &str, start: &Position, end: &Position, name: &str) -> bool {
    start.line == end.line
        && start.character < end.character
        && valid_position(saved, start)
        && valid_position(saved, end)
        && saved.split('\n').nth(start.line as usize).is_some_and(|line| {
            line.encode_utf16()
                .skip(start.character as usize)
                .take((end.character - start.character) as usize)
                .eq(name.encode_utf16())
        })
}

const DRAFT_OUTLINE_LIMIT: usize = 200;

fn draft_parameter_hints(
    result: &Value, text: &str, lines: Option<LineRange>,
) -> Result<Value, &'static str> {
    let invalid = "RefactorKit returned invalid Kotlin parameter hints.";
    if lines.is_some_and(|range| result["parameterHintLines"] != json!(range)) {
        return Err(invalid);
    }
    let hints = result["parameterHints"].as_array().filter(|hints| hints.len() <= DRAFT_OUTLINE_LIMIT).ok_or(invalid)?;
    let mut previous = None;
    let rows = hints.iter().map(|hint| {
        let name = hint["name"].as_str().filter(|name| name.len() <= 128 && kotlin_import_identifier(name)).ok_or(invalid)?;
        let position = point(&hint["position"]).map_err(|_| invalid)?;
        let order = (position.line, position.character);
        if previous.is_some_and(|earlier| earlier >= order) || !valid_position(text, &position)
            || lines.is_some_and(|range| !(range.start_line..=range.end_line).contains(&(position.line as usize)))
        {
            return Err(invalid);
        }
        previous = Some(order);
        Ok(json!({"name": name, "position": {"line": position.line, "character": position.character}}))
    }).collect::<Result<Vec<_>, _>>()?;
    Ok(json!(rows))
}

fn inferred_type_hints(result: &Value, text: &str, lines: LineRange) -> Result<Option<Value>, &'static str> {
    let Some(hints) = result.get("inferredTypeHints") else {
        return Ok(None);
    };
    let invalid = "RefactorKit returned invalid Kotlin inferred type hints.";
    let hints = hints.as_array().filter(|hints| hints.len() <= DRAFT_OUTLINE_LIMIT).ok_or(invalid)?;
    let mut previous = None;
    let rows = hints.iter().map(|hint| {
        let label = hint["type"].as_str().filter(|label| {
            !label.trim().is_empty() && label.encode_utf16().count() <= 256 && !label.chars().any(char::is_control)
        }).ok_or(invalid)?;
        let position = point(&hint["position"]).map_err(|_| invalid)?;
        let order = (position.line, position.character);
        if previous.is_some_and(|earlier| earlier >= order) || !valid_position(text, &position)
            || !(lines.start_line..=lines.end_line).contains(&(position.line as usize))
        {
            return Err(invalid);
        }
        previous = Some(order);
        Ok(json!({"type": label, "position": {"line": position.line, "character": position.character}}))
    }).collect::<Result<Vec<_>, _>>()?;
    Ok(Some(json!(rows)))
}

fn draft_outline(result: &Value, document: &Document, highlighting: bool) -> Result<Value, &'static str> {
    let invalid = "RefactorKit returned invalid Kotlin draft declarations.";
    let items = result["items"].as_array().ok_or(invalid)?;
    let total = result["total"].as_u64().filter(|total| *total <= u64::from(u32::MAX)).ok_or(invalid)?;
    let returned = items.len() as u64;
    let truncated = returned < total;
    if result["path"] != document.path
        || result["coverage"] != "compiler-declarations"
        || result["returned"] != returned
        || returned != total.min(DRAFT_OUTLINE_LIMIT as u64)
        || result["truncated"] != truncated
        || result["complete"] != !truncated
    {
        return Err(invalid);
    }
    let rows = |items: &[Value], references: bool| items.iter().map(|item| {
        let label = |key: &str| item[key].as_str()
            .filter(|value| !value.is_empty() && value.len() <= 512 && !value.chars().any(char::is_control))
            .ok_or(invalid);
        let location = &item["location"];
        let range = &location["range"];
        let start = point(&range["start"]).map_err(|_| invalid)?;
        let end = point(&range["end"]).map_err(|_| invalid)?;
        let name = label("name")?;
        if location["path"] != document.path
            || !valid_position(&document.text, &start)
            || !valid_position(&document.text, &end)
            || (start.line, start.character) >= (end.line, end.character)
            || (references && !definition_range_matches_name(&document.text, &start, &end, name)
                && !definition_range_matches_name(&document.text, &start, &end, &format!("`{name}`")))
        {
            return Err(invalid);
        }
        Ok(json!({"name": name, "kind": label("kind")?, "range": {
            "start": {"line": start.line, "character": start.character},
            "end": {"line": end.line, "character": end.character}
        }}))
    }).collect::<Result<Vec<_>, _>>();
    let mut outline = json!({"symbols": rows(items, false)?, "truncated": truncated});
    if highlighting {
        let references = result["references"].as_array().ok_or(invalid)?;
        let reference_total = result["referenceTotal"].as_u64().ok_or(invalid)?;
        if references.len() as u64 != reference_total.min(DRAFT_OUTLINE_LIMIT as u64) {
            return Err(invalid);
        }
        outline["references"] = json!(rows(references, true)?);
    }
    Ok(outline)
}

const MAX_DRAFT_OVERLAY_DOCUMENTS: usize = 128;
const MAX_DRAFT_OVERLAY_BYTES: usize = 786_432;

fn valid_draft_version(version: u64) -> bool {
    (1..=9_007_199_254_740_991).contains(&version)
}

fn draft_companion_paths(
    root: &Path,
    project: &Path,
    selected: &str,
    suffixes: &[&str],
    companions: Vec<Document>,
) -> Result<Vec<Document>, String> {
    let invalid =
        "Every captured draft must identify a distinct saved source in the selected project.";
    let mut paths = BTreeSet::from([selected.to_owned()]);
    companions
        .into_iter()
        .map(|mut document| {
            let path = root.join(safe_path(&document.path, root)?);
            if !suffixes.iter().any(|suffix| document.path.ends_with(*suffix))
                || !path.is_file()
                || path.canonicalize().ok().as_deref() != Some(path.as_path())
            {
                return Err(invalid.into());
            }
            document.path = path
                .strip_prefix(project)
                .ok()
                .and_then(Path::to_str)
                .ok_or(invalid)?
                .replace('\\', "/");
            if !paths.insert(document.path.clone()) {
                return Err(invalid.into());
            }
            Ok(document)
        })
        .collect()
}

enum DraftDefinitionDestination {
    Overlay { class_target: bool },
    OverlayProperty,
    DependencyOverlay { class_target: bool },
    Saved { class_target: bool },
    SavedProperty,
    SavedJava,
    OverlayJava,
}

fn kotlin_property_definition_name(identity: &Value) -> Option<&str> {
    let descriptor = identity["descriptor"].as_str()?.trim_start_matches('[');
    let valid_descriptor = matches!(descriptor, "Z" | "B" | "C" | "S" | "I" | "J" | "F" | "D")
        || descriptor.strip_prefix('L').and_then(|name| name.strip_suffix(';')).is_some_and(|name| {
            name.split('/').all(|part| !part.is_empty() && !part.chars().any(|c| {
                c.is_control() || c.is_whitespace() || matches!(c, '.' | ';' | '[' | '(' | ')')
            }))
        });
    if !valid_descriptor
        || identity["kind"] != "property"
        || !["ownerBinaryName", "symbolId"].iter().all(|key| {
            identity[*key].as_str().is_some_and(|value| !value.trim().is_empty() && !value.chars().any(char::is_control))
        })
    {
        return None;
    }
    identity["propertyName"].as_str().filter(|name| !name.is_empty())
}

fn test_main_kotlin_definition_destination(
    result: &Value,
    supported: bool,
    generated_data_class_supported: bool,
) -> Option<DraftDefinitionDestination> {
    if result["definitionOrigin"] != "test-main-kotlin-saved" || result["sourceSetKind"] != "test"
        || ["downstreamMainScope", "draftMainDependencyScope", "functionDeclarationKind", "jvmStaticBridgeIdentity",
            "accessKind", "propertyMutability", "propertyDeclarationKind"].iter().any(|key| result.get(key).is_some())
    {
        return None;
    }
    if result.get("definitionTargetKind").is_some() {
        return (generated_data_class_supported && test_main_generated_data_class_token(result))
            .then_some(DraftDefinitionDestination::Saved { class_target: false });
    }
    if !supported {
        return None;
    }
    if result.get("kotlinPropertyIdentity").is_some() {
        return (result.get("jvmIdentity").is_none() && result.get("sourceName").is_none())
            .then_some(DraftDefinitionDestination::SavedProperty);
    }
    let identity = &result["jvmIdentity"];
    let class_target = identity["kind"] == "type" || identity["memberName"] == "<init>";
    if class_target {
        return (result.get("sourceName").is_none() && kotlin_class_definition_name(identity).is_some())
            .then_some(DraftDefinitionDestination::Saved { class_target: true });
    }
    let member = identity["memberName"].as_str()?;
    if let Some(source) = result.get("sourceName") {
        let name = source.as_str().filter(|name| kotlin_binding_name(name))?;
        let suffix = member.strip_prefix(name)?.strip_prefix('$')?;
        if suffix.is_empty() || !suffix.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'_') {
            return None;
        }
    }
    Some(DraftDefinitionDestination::Saved { class_target: false })
}

fn test_main_generated_data_class_token(result: &Value) -> bool {
    matches!(result["definitionTargetKind"].as_str(), Some("generatedDataClassMember" | "generatedDataClassCopyArgument"))
        && result["sourceName"].as_str().is_some_and(kotlin_binding_name)
        && ["jvmIdentity", "kotlinPropertyIdentity", "functionDeclarationKind", "jvmStaticBridgeIdentity",
            "accessKind", "propertyMutability", "propertyDeclarationKind", "downstreamMainScope", "draftMainDependencyScope"]
            .iter().all(|field| result.get(*field).is_none())
}

fn source_token_definition(result: &Value) -> bool {
    matches!(result["definitionTargetKind"].as_str(),
        Some("typeAlias" | "generatedDataClassMember" | "generatedDataClassCopyArgument"))
}

fn draft_definition_location(
    root: &Path,
    result: &Value,
    workspace_file: &str,
    file: &str,
    documents: &[Document],
    destination: DraftDefinitionDestination,
) -> Result<Value, String> {
    let invalid = "RefactorKit returned an invalid Kotlin draft definition.";
    let [location] = result["locations"].as_array().ok_or(invalid)?.as_slice() else {
        return Err(invalid.into());
    };
    let extension = if matches!(destination, DraftDefinitionDestination::SavedJava | DraftDefinitionDestination::OverlayJava) {
        ".java"
    } else {
        ".kt"
    };
    let path = location["path"]
        .as_str()
        .filter(|path| path.ends_with(extension))
        .ok_or(invalid)?;
    let target = documents
        .iter()
        .find(|document| path == document.path);
    let identity = &result["jvmIdentity"];
    let class_target = matches!(
        destination,
        DraftDefinitionDestination::Overlay { class_target: true }
            | DraftDefinitionDestination::DependencyOverlay { class_target: true }
            | DraftDefinitionDestination::Saved { class_target: true }
    );
    let source_name = result.get("sourceName");
    let token_definition = source_token_definition(result);
    if source_name.is_some()
        && (!matches!(
            (&destination, result["definitionOrigin"].as_str()),
            (
                DraftDefinitionDestination::Overlay { class_target: false },
                Some("same-source-set-kotlin-draft" | "test-main-kotlin-draft")
            ) | (
                DraftDefinitionDestination::Saved { class_target: false },
                Some("same-source-set-kotlin-saved" | "test-main-kotlin-saved")
            )
        ) || result.get("functionDeclarationKind").is_some())
    {
        return Err(invalid.into());
    }
    let name = if token_definition {
        if result.get("jvmIdentity").is_some() || result.get("kotlinPropertyIdentity").is_some()
            || result.get("draftMainDependencyScope").is_some()
        {
            return Err(invalid.into());
        }
        source_name.and_then(Value::as_str).filter(|name| kotlin_binding_name(name)).ok_or(invalid)?
    } else if matches!(destination, DraftDefinitionDestination::OverlayProperty | DraftDefinitionDestination::SavedProperty) {
        if result.get("jvmIdentity").is_some() {
            return Err(invalid.into());
        }
        kotlin_property_definition_name(&result["kotlinPropertyIdentity"]).ok_or(invalid)?
    } else if class_target {
        kotlin_class_definition_name(identity).ok_or(invalid)?
    } else {
        let member = identity["memberName"]
            .as_str()
            .filter(|name| !name.is_empty() && *name != "<init>")
            .ok_or(invalid)?;
        if identity["kind"] != "callable"
            || !identity["ownerBinaryName"].as_str().is_some_and(|owner| !owner.is_empty())
            || !identity["descriptor"].as_str().is_some_and(|descriptor| {
                descriptor.strip_prefix('(').and_then(|value| value.split_once(')'))
                    .is_some_and(|(_, return_type)| !return_type.is_empty())
            })
        {
            return Err(invalid.into());
        }
        match source_name {
            Some(source) => source
                .as_str()
                .filter(|name| *name != member && kotlin_binding_name(name))
                .ok_or(invalid)?,
            None => member,
        }
    };
    let range = &location["range"];
    let start: Position = serde_json::from_value(range["start"].clone()).map_err(|_| invalid)?;
    let end: Position = serde_json::from_value(range["end"].clone()).map_err(|_| invalid)?;
    let prefix = workspace_file
        .strip_suffix(file)
        .filter(|prefix| prefix.is_empty() || prefix.ends_with('/'))
        .ok_or(invalid)?;
    let mut response = json!({"path": format!("{prefix}{path}"), "range": range});
    let saved;
    let text = match (destination, target) {
        (DraftDefinitionDestination::Saved { .. } | DraftDefinitionDestination::SavedProperty | DraftDefinitionDestination::SavedJava, None)
            if path != file || token_definition =>
        {
            let target_path = root.join(safe_path(path, root)?);
            saved = read_saved_source(&target_path)?;
            verify_definition_digest(result, path, &saved)?;
            source_matches(&target_path, &saved)?;
            response["savedText"] = json!(&saved);
            saved.as_str()
        }
        (DraftDefinitionDestination::Overlay { .. } | DraftDefinitionDestination::OverlayProperty, Some(document)) => {
            response["version"] = json!(document.version);
            document.text.as_str()
        }
        (DraftDefinitionDestination::DependencyOverlay { .. }, Some(document)) if path != file => {
            response["version"] = json!(document.version);
            document.text.as_str()
        }
        (DraftDefinitionDestination::OverlayJava, Some(document)) => {
            verify_definition_digest(result, path, &document.text)?;
            response["version"] = json!(document.version);
            document.text.as_str()
        }
        _ => return Err(invalid.into()),
    };
    if !definition_range_matches_name(text, &start, &end, name) {
        return Err(invalid.into());
    }
    Ok(response)
}

fn kotlin_buffer_format_refusal(code: Option<&str>) -> KotlinEditorReadError {
    match code {
        Some("kotlin.formatSelectionUnsupported") =>
            "Kotlin Format Selection requires a selection whose line boundaries can be preserved.",
        Some("kotlin.formatDocumentStyleUnsupported") =>
            "Kotlin Format Document requires a supported saved .editorconfig.",
        Some("kotlin.formatDocumentLineEndingsUnsupported") =>
            "Kotlin formatting requires uniform LF or CRLF line endings that match .editorconfig.",
        Some("kotlin.formatDocumentFormatterUnverified") =>
            return KotlinEditorReadError::formatter_settings("RefactorKit could not verify the standalone KtLint 1.5.0 JAR.".into()),
        Some("kotlin.draftAuthorityStale" | "intelligence.indexStale" | "intelligence.snapshotStale"
            | "intelligence.semanticLeaseStale" | "java.context.contextStale" | "kotlin.formatDocumentEvidenceChanged") =>
            "The Kotlin buffer or project style changed. Run Format Document again.",
        _ => "RefactorKit could not verify a layout-only edit for this Kotlin buffer.",
    }.into()
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LineRange {
    start_line: usize,
    end_line: usize,
}

impl LineRange {
    fn valid(self, text: &str) -> bool {
        self.start_line <= self.end_line && self.end_line < text.split_terminator('\n').count()
    }
}

fn uses_format_line_ending(text: &str, eol: &str) -> bool {
    if eol == "\n" {
        return !text.contains('\r');
    }
    text.split_inclusive('\n').all(|line| {
        !line.strip_suffix("\r\n").unwrap_or(line).contains(['\r', '\n'])
    })
}

fn checked_formatted_text<'a>(
    result: &'a Value, original: &str, lines: Option<LineRange>, invalid: &'static str,
) -> Result<&'a str, String> {
    let eol = if original.contains('\r') { "\r\n" } else { "\n" };
    if !uses_format_line_ending(original, eol) {
        return Err(invalid.into());
    }
    let formatted = result["formattedText"].as_str()
        .filter(|text| text.len() <= 512 * 1024 && !text.contains('\0') && uses_format_line_ending(text, eol))
        .ok_or(invalid)?;
    if result.get("formatLines") != lines.map(|lines| json!(lines)).as_ref() {
        return Err(invalid.into());
    }
    if let Some(lines) = lines {
        if !lines.valid(original) || original.ends_with('\n') != formatted.ends_with('\n') {
            return Err(invalid.into());
        }
        let before: Vec<_> = original.split_terminator(eol).collect();
        let after: Vec<_> = formatted.split_terminator(eol).collect();
        let suffix = &before[lines.end_line + 1..];
        let replacement_end = after.len().checked_sub(suffix.len())
            .filter(|&end| end > lines.start_line).ok_or(invalid)?;
        if before[..lines.start_line] != after[..lines.start_line]
            || suffix != &after[replacement_end..] {
            return Err(invalid.into());
        }
    }
    Ok(formatted)
}


#[cfg(test)]
fn read_draft(
    session: &mut Session,
    request: &Request,
    file: &str,
    toolchain: Value,
    draft: Draft,
) -> Result<Value, String> {
    read_draft_cancellable(session, request, file, toolchain, draft, None)
}

#[cfg(test)]
fn read_draft_cancellable(
    session: &mut Session,
    request: &Request,
    file: &str,
    toolchain: Value,
    draft: Draft,
    cancelled: Option<&AtomicBool>,
) -> Result<Value, String> {
    read_draft_with_line_range(session, request, file, toolchain, draft, cancelled, None).map_err(Into::into)
}

fn read_draft_with_line_range(
    session: &mut Session,
    request: &Request,
    file: &str,
    toolchain: Value,
    draft: Draft,
    cancelled: Option<&AtomicBool>,
    lines: Option<LineRange>,
) -> Result<Value, KotlinEditorReadError> {
    check_editor_cancellation(cancelled)?;
    let invalid = "RefactorKit returned invalid Kotlin editor assistance.";
    let (kind, feature) = draft.kind.method_and_capability();
    let diagnostics = matches!(draft.kind, DraftKind::Diagnostics);
    let highlighting = matches!(draft.kind, DraftKind::Highlighting);
    let outline = highlighting || matches!(draft.kind, DraftKind::DocumentSymbols);
    let format = matches!(draft.kind, DraftKind::Format);
    let format_lines = lines.filter(|_| format);
    let hint_lines = lines.filter(|_| outline);
    let organize_imports = matches!(draft.kind, DraftKind::OrganizeImports);
    if format && !draft.companions.is_empty() {
        return Err("Kotlin Format Document accepts only the active buffer.".into());
    }
    let definition = matches!(draft.kind, DraftKind::Definition);
    let references = matches!(draft.kind, DraftKind::References);
    let structural_query = match draft.kind {
        DraftKind::Implementations => Some(KotlinNavigationQuery::Implementations),
        DraftKind::TypeHierarchy => Some(KotlinNavigationQuery::TypeHierarchy),
        DraftKind::CallHierarchy => Some(KotlinNavigationQuery::CallHierarchy),
        _ => None,
    };
    let navigation = definition || references || structural_query.is_some();
    let has_java_drafts = draft.companions.iter().any(|document| document.path.ends_with(".java"));
    let mixed_compiler_capability = match draft.kind {
        DraftKind::Diagnostics => Some("kotlinDraftLocalJavaOverlayDiagnostics"),
        DraftKind::DocumentSymbols | DraftKind::Highlighting => Some("kotlinDraftLocalJavaOverlayOutline"),
        DraftKind::OrganizeImports => Some("kotlinDraftLocalJavaOverlayOrganizeImports"),
        DraftKind::Implementations | DraftKind::TypeHierarchy | DraftKind::CallHierarchy =>
            Some("kotlinDraftLocalJavaOverlayStructuralNavigation"),
        DraftKind::Completion => Some("kotlinDraftLocalJavaOverlayCompletion"),
        DraftKind::Hover => Some("kotlinDraftLocalJavaOverlayHover"),
        DraftKind::SignatureHelp => Some("kotlinDraftLocalJavaOverlaySignatureHelp"),
        DraftKind::QuickFix => Some("kotlinDraftLocalJavaOverlayAddMissingImport"),
        _ => None,
    };
    if has_java_drafts && !(references || definition || mixed_compiler_capability.is_some()) {
        return Err("This Kotlin operation does not accept Java draft companions.".into());
    }
    let mixed_compiler_read = has_java_drafts && mixed_compiler_capability.is_some();
    let java_draft_definition = has_java_drafts && definition;
    let java_draft_references = has_java_drafts && references;
    let mixed_draft_references = java_draft_references
        && (draft.text != request.text
            || draft.companions.iter().any(|document| document.path.ends_with(".kt")));
    let multi = !draft.companions.is_empty();
    let mut features = vec!["snapshotBound", "semanticLease"];
    if format_lines.is_some() {
        features.push("kotlinImmutableEditorOverlayFormatSelection");
    }
    if !java_draft_references {
        features.extend(feature);
    }
    if multi {
        features.extend(draft.kind.companion_capability());
    }
    if java_draft_definition {
        features.push("kotlinDraftLocalJavaOverlayDefinition");
    }
    if has_java_drafts {
        features.extend(mixed_compiler_capability);
    }
    if hint_lines.is_some() {
        features.extend(["kotlinDraftSameSourceSetParameterHints", "kotlinDraftSameSourceSetParameterHintLines"]);
    }
    let capabilities = session_call(session, "server.capabilities", json!({}))?;
    let windowed_hints = advertised(&capabilities, "intelligence.query", &[
        "kotlinDraftSameSourceSetParameterHints", "kotlinDraftSameSourceSetParameterHintLines",
    ]);
    let parameter_hints = hint_lines.is_some() || (highlighting && !windowed_hints &&
        advertised(&capabilities, "intelligence.query", &["kotlinDraftSameSourceSetParameterHints"]));
    let workspace_dependency_assistance = draft.kind.supports_workspace_dependency_assistance(&capabilities);
    let (started, mixed) = start_semantic_with_capabilities(
        session, request, toolchain, "intelligence.query", &features, &capabilities,
    )?;
    let mixed = mixed.ok_or(invalid)?;
    let supports_companion_draft_references = if mixed_draft_references {
        mixed.mixed_kotlin_java_draft_references
    } else {
        mixed.saved_kotlin_java_draft_references
    };
    let named_draft_references = references && mixed.draft_named_function_references;
    let supports_test_kotlin_navigation = (definition || references)
        && has_java_drafts && mixed.test_features.contains(&"kotlinTestDraftLocalJavaOverlayKotlinNavigation");
    if java_draft_references && !(supports_companion_draft_references || mixed.local_java_draft_references
        || mixed.draft_test_local_java_method_references || named_draft_references || supports_test_kotlin_navigation
        || mixed.mixed_downstream_main_draft_function_reference_graph) {
        return Err("This RefactorKit runtime does not offer usages for the captured Java drafts.".into());
    }
    let supports_test_local_java = (definition && mixed.draft_test_local_java_method_definition)
        || (references && mixed.draft_test_local_java_method_references);
    let supports_mixed_test_compiler_read = match draft.kind {
        DraftKind::Diagnostics => Some("kotlinTestDraftLocalJavaOverlayDiagnostics"),
        DraftKind::DocumentSymbols | DraftKind::Highlighting => Some("kotlinTestDraftLocalJavaOverlayOutline"),
        DraftKind::OrganizeImports => Some("kotlinTestDraftLocalJavaOverlayOrganizeImports"),
        DraftKind::Implementations | DraftKind::TypeHierarchy | DraftKind::CallHierarchy if has_java_drafts =>
            Some("kotlinTestDraftLocalJavaOverlayStructuralNavigation"),
        DraftKind::Completion => Some("kotlinTestDraftLocalJavaOverlayCompletion"),
        DraftKind::Hover => Some("kotlinTestDraftLocalJavaOverlayHover"),
        DraftKind::SignatureHelp => Some("kotlinTestDraftLocalJavaOverlaySignatureHelp"),
        DraftKind::QuickFix => Some("kotlinTestDraftLocalJavaOverlayAddMissingImport"),
        _ => None,
    }.is_some_and(|feature| mixed.test_features.contains(&feature));
    let supports_test = supports_test_local_java || supports_mixed_test_compiler_read || supports_test_kotlin_navigation
        || mixed.test_features.contains(&draft.kind.test_capability())
        && (!multi
            || !matches!(draft.kind, DraftKind::QuickFix)
            || mixed
                .test_features
                .contains(&"kotlinTestDraftSameSourceSetOverlayAddMissingImport"));
    if definition && !(java_draft_definition || mixed.source_set_draft_definition || mixed.source_set_saved_definition
        || mixed.source_set_companion_function_definition || mixed.test_draft_companion_function_definition
        || mixed.source_set_jvm_static_companion_definition
        || mixed.source_set_type_definition || mixed.draft_type_alias_definition || mixed.draft_data_class_member_definition
        || mixed.draft_data_class_copy_argument_definition
        || supports_test || mixed.test_draft_saved_definition
        || mixed.test_draft_type_definition || mixed.draft_local_java_definition || mixed.test_draft_main_java_definition
        || mixed.test_main_kotlin_definition || mixed.test_main_generated_data_class_definition
        || mixed.test_main_draft_generated_data_class_definition
        || mixed.source_set_property_definition || mixed.test_draft_property_definition
        || mixed.source_set_member_property_definition || mixed.test_draft_member_property_definition
        || mixed.source_set_constructor_property_definition || mixed.test_draft_constructor_property_definition
        || mixed.source_set_mutable_property_definition || mixed.test_draft_mutable_property_definition
        || mixed.source_set_mutable_constructor_property_definition || mixed.test_draft_mutable_constructor_property_definition
        || mixed.source_set_mutable_top_level_property_definition || mixed.test_draft_mutable_top_level_property_definition
        || mixed.source_set_read_write_property_definition || mixed.test_draft_read_write_property_definition
        || mixed.source_set_read_write_constructor_property_definition || mixed.test_draft_read_write_constructor_property_definition
        || mixed.source_set_read_write_top_level_property_definition || mixed.test_draft_read_write_top_level_property_definition
        || mixed.main_dependency_saved_definition || mixed.main_dependency_type_definition
        || mixed.main_dependency_saved_java_definition
        || (multi && mixed.main_dependency_draft_definition))
    {
        return Err("This RefactorKit runtime does not offer definition lookup for these Kotlin drafts.".into());
    }
    let mut documents = if multi {
        draft_companion_paths(
            &canonical_workspace()?,
            &session.root,
            file,
            if java_draft_definition || mixed_draft_references || mixed_compiler_read { &[".kt", ".java"] }
            else if java_draft_references { &[".java"] }
            else { &[".kt"] },
            draft.companions,
        )?
    } else {
        Vec::new()
    };
    documents.insert(
        0,
        Document {
            path: file.into(),
            version: draft.version,
            text: draft.text,
        },
    );
    let document = &documents[0];
    let mut params = json!({
            "requestId": request.request_id, "kind": kind, "languageId": "kotlin", "path": file,
            "expectedSnapshotHash": started["snapshotHash"], "semanticLease": started["semanticLease"],
            "javaContext": mixed.authority, "priority": "interactive", "limit": 16,
            "sourceAuthority": {"kind": "immutable-editor-overlay", "documents": documents.iter().map(|document| json!({
                "path": document.path, "version": document.version, "content": document.text
            })).collect::<Vec<_>>()},
    });
    if let Some(position) = &draft.position {
        params["position"] = json!({"line": position.line, "character": position.character});
    }
    if diagnostics {
        params["limit"] = json!(DRAFT_DIAGNOSTIC_LIMIT);
    }
    let supports_downstream_draft_function_graph = if java_draft_references {
        mixed.mixed_downstream_main_draft_function_reference_graph
    } else {
        mixed.downstream_main_draft_function_reference_graph
            && (multi || mixed.single_document_downstream_main_draft_function_reference_graph)
    };
    let expected_overlay_hash = (outline || format || mixed_compiler_read
        || (definition && multi && mixed.test_main_draft_generated_data_class_definition)
        || (references && supports_downstream_draft_function_graph) ||
        (workspace_dependency_assistance && advertised(&capabilities, "intelligence.query", &["kotlinDraftExpectedOverlayHash"])))
        .then(|| draft_outline_overlay_hash(&documents));
    if let Some(hash) = &expected_overlay_hash {
        params["expectedOverlayHash"] = json!(hash);
    }
    if outline {
        params["limit"] = json!(DRAFT_OUTLINE_LIMIT);
        if highlighting {
            params["includeReferences"] = json!(true);
            params["priority"] = json!("background");
        }
        if parameter_hints {
            params["includeParameterHints"] = json!(true);
        }
        if let Some(lines) = hint_lines {
            params["parameterHintLines"] = json!(lines);
            params["priority"] = json!("background");
        }
    }
    if format {
        params["formatterJar"] = json!(super::kotlin_toolchain::formatter_jar().map_err(KotlinEditorReadError::formatter_settings)?);
        if let Some(lines) = format_lines {
            params["formatLines"] = json!(lines);
        }
    }
    if references {
        params["includeDeclaration"] = json!(false);
        if java_draft_references && supports_downstream_draft_function_graph {
            params["includeMixedDraftDownstreamKotlinReferences"] = json!(true);
        }
        if supports_downstream_draft_function_graph && mixed.downstream_function_import_aliases {
            params["includeDownstreamKotlinFunctionAliases"] = json!(true);
        }
        if supports_downstream_draft_function_graph && mixed.downstream_function_callable_references {
            params["includeDownstreamKotlinCallableReferences"] = json!(true);
        }
        if supports_downstream_draft_function_graph && mixed.downstream_function_java_method_references {
            params["includeDownstreamJavaMethodReferences"] = json!(true);
        }
        if mixed.draft_property_callable_references {
            params["includePropertyCallableReferences"] = json!(true);
        }
        if mixed.data_class_copy_argument_references && !has_java_drafts {
            params["includeDataClassCopyArguments"] = json!(true);
        }
        if named_draft_references {
            params["includeSameModuleKotlinNamedFunction"] = json!(true);
        }
    }
    if references || structural_query.is_some() {
        params["limit"] = json!(MAX_REFERENCES);
    }
    if matches!(draft.kind, DraftKind::TypeHierarchy) {
        params["direction"] = json!("both");
    }
    let bind_document = diagnostics || outline || format || organize_imports || navigation || multi ||
        workspace_dependency_assistance;
    let expected_generation = if bind_document {
        let generation = index_generation(session, &started["snapshotHash"])?;
        params["expectedIndexGeneration"] = json!(generation);
        Some(generation)
    } else {
        None
    };
    if bind_document || supports_test || matches!(draft.kind, DraftKind::QuickFix) {
        params["expectedDocumentVersion"] = json!(document.version);
        params["expectedDocumentSha256"] = json!(digest(document.text.as_bytes()));
    }
    let outgoing_params = if matches!(draft.kind, DraftKind::CallHierarchy) {
        params["direction"] = json!("incoming");
        let mut outgoing = params.clone();
        outgoing["requestId"] = json!(format!("{}-outgoing", request.request_id));
        outgoing["direction"] = json!("outgoing");
        Some(outgoing)
    } else {
        None
    };
    let dependency_params = if definition && !has_java_drafts && mixed.dependency_source_modules.is_some() {
        let mut dependency = params.clone();
        if let Some(fields) = dependency.as_object_mut() {
            for name in ["kind", "languageId", "limit"] {
                fields.remove(name);
            }
        }
        dependency["expectedOverlayHash"] = json!(draft_outline_overlay_hash(&documents));
        Some(dependency)
    } else {
        None
    };
    // Completion, import fixes and incomplete signatures can require several compiler probes.
    let timeout = if organize_imports {
        Duration::from_secs(120)
    } else if workspace_dependency_assistance || mixed_compiler_read || supports_test_local_java || supports_mixed_test_compiler_read ||
        matches!(draft.kind, DraftKind::Completion | DraftKind::QuickFix | DraftKind::SignatureHelp | DraftKind::Format)
    {
        KOTLIN_DRAFT_WORKER_TIMEOUT
    } else {
        TIMEOUT
    };
    let query = |session: &mut Session, params, timeout|
        kotlin_editor_query(session, params, timeout, Some(&mixed), cancelled);
    let result = query(session, params, timeout)?;
    if result["schemaVersion"] != 1
        || result["requestId"] != request.request_id
        || result["snapshotHash"] != started["snapshotHash"]
        || result["kind"] != kind
    {
        return Err(invalid.into());
    }
    if result["status"] != "ready" {
        if (definition || diagnostics)
            && result["status"] == "refused"
            && result["error"]["code"] == "kotlin.testMainBootstrapUnavailable"
        {
            return Err(KOTLIN_TEST_MAIN_BOOTSTRAP_UNAVAILABLE.into());
        }
        if format {
            return Err(kotlin_buffer_format_refusal(result["error"]["code"].as_str()));
        }
        if organize_imports {
            return Err(match result["error"]["code"].as_str() {
                Some("kotlin.organizeImportsShapeUnsupported") =>
                    "Kotlin Organize Imports requires one uncommented import block.",
                Some("kotlin.draftSourceSetScopeUnavailable" | "kotlin.testDraftScopeUnavailable") =>
                    "The Kotlin drafts must belong to the same module and source set.",
                Some("kotlin.draftAuthorityStale" | "intelligence.indexStale" | "intelligence.snapshotStale") =>
                    "The Kotlin project or drafts changed. Run Organize Imports again.",
                _ => "RefactorKit could not verify an import edit that preserves Kotlin bindings.",
            }.into());
        }
        if let Some(query) = structural_query {
            return Err(draft_navigation_refusal(query, &result).into());
        }
        if references {
            let message = match result["error"]["code"].as_str() {
                Some("kotlin.draftSourceSetScopeUnavailable") if java_draft_references =>
                    "The captured buffers must belong to the same production module as the Kotlin source.",
                Some("kotlin.mixedJavaBinaryAmbiguous") =>
                    "RefactorKit found competing definitions for a JVM class in the selected source set.",
                Some("kotlin.draftReferencesUnavailable") if java_draft_references && mixed.local_java_draft_references =>
                    "No method usages could be verified from the current Java and Kotlin buffers.",
                Some("kotlin.draftSourceSetScopeUnavailable") if mixed.downstream_main_draft_type_references =>
                    "Kotlin drafts must belong to the selected source set or a supported direct dependent module.",
                Some("kotlin.testDraftScopeUnavailable" | "kotlin.draftSourceSetScopeUnavailable") =>
                    "Kotlin draft files must belong to the same module and source set as the selected file.",
                Some("kotlin.draftMainDependencyUnavailable") =>
                    "RefactorKit could not verify the direct production dependency for these Kotlin drafts.",
                Some("kotlin.draftAuthorityStale" | "intelligence.indexStale" | "intelligence.snapshotStale"
                    | "intelligence.semanticLeaseStale" | "java.overlay.hashStale"
                    | "java.overlay.versionStale" | "java.overlay.documentStale") if java_draft_references =>
                    "The project or editor drafts changed. Run Find Usages again.",
                Some("kotlin.draftAuthorityStale" | "intelligence.indexStale" | "intelligence.snapshotStale") =>
                    "The Kotlin project or drafts changed. Run Find Usages again.",
                Some("kotlin.draftSavedKotlinDivergent") if java_draft_references =>
                    "Refresh the saved Kotlin source before searching the Java drafts.",
                Some("java.overlay.jvmStaticScopeUnavailable") if mixed_draft_references =>
                    "Kotlin and Java drafts must belong to the same production module as the selected Kotlin source.",
                Some("java.overlay.jvmStaticScopeUnavailable") if java_draft_references =>
                    "Java drafts must belong to the same production module as the saved Kotlin source.",
                _ if mixed_draft_references => "RefactorKit could not verify JVM usages for these Kotlin and Java drafts.",
                _ if java_draft_references => "RefactorKit could not verify JVM usages for these Java drafts.",
                _ => "RefactorKit could not verify Kotlin usages for these drafts.",
            };
            return Err(message.into());
        }
        if definition {
            if let Some(dependency) = dependency_params.filter(|_| result["status"] == "refused"
                && result["error"]["code"] == "kotlin.draftDefinitionUnavailable")
            {
                let source = query_dependency_source(session, &mixed, dependency, &request.text, Some(&documents), cancelled)?;
                return Ok(json!({
                    "kind": "definition", "requestId": request.request_id, "path": request.path,
                    "version": document.version, "dependencySource": source,
                }));
            }
            let message = match result["error"]["code"].as_str() {
                Some("kotlin.draftDefinitionUnavailable") if java_draft_definition =>
                    "No Java declaration could be verified from the current Kotlin and Java buffers.",
                Some("kotlin.draftSourceSetScopeUnavailable") if java_draft_definition =>
                    "The captured buffers must belong to the same production module as the Kotlin source.",
                Some("kotlin.mixedJavaBinaryAmbiguous") =>
                    "RefactorKit found competing definitions for a JVM class in the selected source set.",
                Some("intelligence.semanticLeaseStale") if java_draft_definition =>
                    "The Kotlin project or drafts changed. Run Go to Definition again.",
                Some("kotlin.draftDefinitionUnavailable") => "No Kotlin declaration could be verified in the current drafts.",
                Some("kotlin.testDraftScopeUnavailable") =>
                    "Kotlin draft files must belong to the same test source set as the selected file.",
                Some("kotlin.draftSourceSetScopeUnavailable") =>
                    "RefactorKit could not verify the drafts in the selected Kotlin source set or a direct production dependency.",
                Some("kotlin.draftAuthorityStale" | "intelligence.indexStale" | "intelligence.snapshotStale") =>
                    "The Kotlin project or drafts changed. Run Go to Definition again.",
                _ => "Kotlin Go to Definition is unavailable for these drafts.",
            };
            return Err(message.into());
        }
        if diagnostics {
            let message = match result["error"]["code"].as_str() {
                Some(
                    "kotlin.draftAuthorityStale"
                    | "intelligence.indexStale"
                    | "intelligence.snapshotStale",
                ) => "The saved Kotlin project or draft changed. Check the current draft again.",
                Some("kotlin.testDraftScopeUnavailable") if supports_mixed_test_compiler_read =>
                    "Kotlin and Java drafts must belong to the same test source set.",
                Some("kotlin.testDraftScopeUnavailable" | "kotlin.draftSourceSetScopeUnavailable") if mixed_compiler_read =>
                    "Kotlin and Java drafts must belong to the same production module and source set.",
                Some("kotlin.draftSourceSetScopeUnavailable") if mixed.main_dependency_draft_diagnostics =>
                    "RefactorKit could not verify the draft files in the selected Kotlin source set or a direct production dependency.",
                Some("kotlin.testDraftScopeUnavailable" | "kotlin.draftSourceSetScopeUnavailable") =>
                    "Kotlin draft files must belong to the same module and source set as the selected file.",
                _ => "RefactorKit could not check this Kotlin draft.",
            };
            return Err(message.into());
        }
        if outline {
            let message = match result["error"]["code"].as_str() {
                Some("kotlin.testDraftScopeUnavailable" | "kotlin.draftSourceSetScopeUnavailable") =>
                    "Kotlin Structure requires draft files from the same module and source set.",
                Some("kotlin.draftAuthorityStale" | "intelligence.indexStale" | "intelligence.snapshotStale"
                    | "intelligence.semanticLeaseStale" | "java.context.contextStale") =>
                    "The Kotlin project or drafts changed. Read Kotlin declarations again.",
                _ => "The Kotlin compiler could not verify declarations in these drafts.",
            };
            return Err(message.into());
        }
        return Ok(Value::Null);
    }
    let (provider, evidence) = if format {
        ("kotlin-ktlint-draft-format-v1", "syntax")
    } else {
        (structural_query.map_or("kotlin-k2-draft-assist-v1", KotlinNavigationQuery::provider), "compiler")
    };
    if expected_generation
        .as_ref()
        .is_some_and(|generation| result["indexGeneration"] != *generation)
        || result["evidence"] != evidence
        || !hash(&result["provenanceHash"])
        || result["providerId"] != provider
        || result["contextHash"] != mixed.authority["expectedContextHash"]
    {
        return Err(invalid.into());
    }
    let test_scope = result["sourceSetKind"] == "test";
    let test_main_draft_definition = definition && result["definitionOrigin"] == "test-main-kotlin-draft";
    if test_main_draft_definition
        && !(test_scope && mixed.test_source_sets && multi && !has_java_drafts
            && mixed.test_main_draft_generated_data_class_definition
            && result["javaEvidence"] == "draft-main-source-classes"
            && test_main_generated_data_class_token(&result)
            && result.get("definitionContentSha256").is_none()
            && result["locations"][0]["path"].as_str().is_some_and(|target| target != file))
    {
        return Err(invalid.into());
    }
    let mixed_test_kotlin_navigation = test_scope && supports_test_kotlin_navigation;
    if (outline || references || structural_query.is_some()) && !test_scope && result["sourceSetKind"] != "main" {
        return Err(invalid.into());
    }
    if test_scope && !test_main_draft_definition
        && (!(supports_test || (definition && (mixed.test_draft_saved_definition
            || mixed.test_draft_companion_function_definition
            || mixed.test_draft_type_definition || mixed.draft_type_alias_definition || mixed.draft_data_class_member_definition
            || mixed.draft_data_class_copy_argument_definition
            || mixed.test_draft_property_definition
            || mixed.test_draft_member_property_definition || mixed.test_draft_constructor_property_definition
            || mixed.test_draft_mutable_property_definition
            || mixed.test_draft_mutable_constructor_property_definition
            || mixed.test_draft_mutable_top_level_property_definition
            || mixed.test_draft_read_write_property_definition
            || mixed.test_draft_read_write_constructor_property_definition
            || mixed.test_draft_read_write_top_level_property_definition
            || mixed.test_draft_main_java_definition || mixed.test_main_kotlin_definition
            || mixed.test_main_generated_data_class_definition)))
            || !mixed.accepts_test_java_evidence(&result["javaEvidence"]))
    {
        return Err(invalid.into());
    }
    let definition_origin = result["definitionOrigin"].as_str();
    let identity = &result["jvmIdentity"];
    let class_target = identity["kind"] == "type" || identity["memberName"] == "<init>";
    let jvm_static_companion = result.get("jvmStaticBridgeIdentity").is_some();
    let saved_dependency_definition = definition
        && matches!(definition_origin, Some("upstream-kotlin-saved" | "upstream-java-saved"));
    let supports_main_dependency = match draft.kind {
        DraftKind::References => mixed.downstream_main_draft_type_references,
        DraftKind::Implementations | DraftKind::TypeHierarchy | DraftKind::CallHierarchy
            | DraftKind::DocumentSymbols | DraftKind::Highlighting | DraftKind::Format | DraftKind::OrganizeImports => false,
        DraftKind::Definition => match definition_origin {
            Some("upstream-kotlin-saved" | "upstream-kotlin-draft") if class_target =>
                mixed.main_dependency_type_definition,
            Some("upstream-kotlin-saved") => mixed.main_dependency_saved_definition,
            Some("upstream-java-saved") => mixed.main_dependency_saved_java_definition,
            _ => mixed.main_dependency_draft_definition,
        },
        DraftKind::Diagnostics => mixed.main_dependency_draft_diagnostics,
        DraftKind::Completion => mixed.main_dependency_draft_completion,
        DraftKind::Hover => mixed.main_dependency_draft_hover,
        DraftKind::SignatureHelp => mixed.main_dependency_draft_signature_help,
        DraftKind::QuickFix => mixed.main_dependency_draft_add_missing_import,
    };
    let main_dependency_analyzed = match result.get("draftMainDependencyScope") {
        None => false,
        Some(scope)
            if (multi || saved_dependency_definition) && result["sourceSetKind"] != "test"
                && supports_main_dependency && valid_main_dependency_scope(scope) =>
        {
            true
        }
        Some(_) => return Err(invalid.into()),
    };
    let graph_function_references = match result.get("downstreamMainKotlinFunctionAnalyzed") {
        None => false,
        Some(Value::Bool(true)) if references && !test_scope && !main_dependency_analyzed
            && supports_downstream_draft_function_graph && !mixed_compiler_read
            && downstream_kotlin_function_name(&result).is_some()
            && ["propertyMutability", "kotlinPropertyIdentity", "kotlinSourceName", "jvmStaticBridgeIdentity",
                "sameModuleJavaMethodReferencesAnalyzed", "sameModuleSavedJavaCallersAnalyzed",
                "sameModuleJavaDraftCallersAnalyzed", "sameModuleMixedDraftCallersAnalyzed"]
                .iter().all(|field| result.get(*field).is_none()) => true,
        Some(_) => return Err(invalid.into()),
    };
    let graph_module_count = match result.get("draftMainDependencyScopes") {
        None if graph_function_references => return Err(invalid.into()),
        None => None,
        Some(scopes) if graph_function_references =>
            Some(verified_java_method_dependent_module_count(scopes).ok_or(invalid)?),
        Some(scopes) if references && !test_scope && !main_dependency_analyzed
            && mixed.draft_java_method_downstream_references && !java_draft_references && !mixed_compiler_read
            && result["sameModuleJavaMethodReferencesAnalyzed"] == true
            && documents.iter().all(|entry| entry.path.ends_with(".kt")) =>
            Some(verified_java_method_dependent_module_count(scopes).ok_or(invalid)?),
        Some(scopes) if references && multi && !test_scope && !main_dependency_analyzed
            && mixed.downstream_main_draft_type_reference_graph && !java_draft_references && !mixed_compiler_read
            && result["jvmIdentity"]["kind"] == "type"
            && kotlin_class_definition_name(&result["jvmIdentity"]).is_some()
            && documents.iter().all(|entry| entry.path.ends_with(".kt"))
            && ["functionDeclarationKind", "propertyMutability", "kotlinSourceName", "jvmStaticBridgeIdentity",
                "sameModuleJavaMethodReferencesAnalyzed", "sameModuleSavedJavaCallersAnalyzed",
                "sameModuleJavaDraftCallersAnalyzed", "sameModuleMixedDraftCallersAnalyzed"]
                .iter().all(|field| result.get(*field).is_none()) =>
            Some(verified_dependent_module_count(scopes).ok_or(invalid)?),
        Some(_) => return Err(invalid.into()),
    };
    if mixed_compiler_read && (main_dependency_analyzed
        || if test_scope { !supports_mixed_test_compiler_read } else { result["sourceSetKind"] != "main" })
    {
        return Err(invalid.into());
    }
    normalize_editor_overlay_authority(
        &result,
        &documents,
        started["snapshotHash"].as_str().ok_or(invalid)?,
        expected_overlay_hash.as_deref(),
    )
    .map_err(|_| invalid)?;
    let mut response = json!({"kind": kind, "path": request.path, "version": document.version});
    let check_range = |range: &Value| {
        let start: Position =
            serde_json::from_value(range["start"].clone()).map_err(|_| invalid)?;
        let end: Position = serde_json::from_value(range["end"].clone()).map_err(|_| invalid)?;
        if !valid_position(&document.text, &start)
            || !valid_position(&document.text, &end)
            || (start.line, start.character) > (end.line, end.character)
        {
            return Err(invalid);
        }
        Ok(())
    };
    match draft.kind {
        DraftKind::CallHierarchy => {
            let params = outgoing_params.ok_or(invalid)?;
            let outgoing_request = params["requestId"].clone();
            let outgoing = query(session, params, timeout)?;
            if outgoing["requestId"] != outgoing_request
                || ["schemaVersion", "kind", "snapshotHash", "indexGeneration"].iter()
                    .any(|key| outgoing[*key] != result[*key])
            {
                return Err(invalid.into());
            }
            if outgoing["status"] != "ready" {
                return Err(draft_navigation_refusal(KotlinNavigationQuery::CallHierarchy, &outgoing).into());
            }
            if [
                "providerId", "providerSnapshotHash", "contextHash", "contextSchemaVersion",
                "platformIdentities", "evidence", "sourceSetKind", "javaEvidence", "sourceAuthority",
            ].iter().any(|key| outgoing[*key] != result[*key]) || !hash(&outgoing["provenanceHash"]) {
                return Err(invalid.into());
            }
            return draft_call_hierarchy(&session.root, request, file, &documents, &result, &outgoing)
                .map_err(Into::into);
        }
        DraftKind::Implementations | DraftKind::TypeHierarchy => {
            return draft_structural_navigation(
                &session.root, request, file, &documents, &result, structural_query.ok_or(invalid)?,
            ).map_err(Into::into);
        }
        DraftKind::References => {
            let test_main_analyzed = verified_test_main_reference_scope(&result, &mixed, provider)?;
            if test_main_analyzed && has_java_drafts {
                return Err(invalid.into());
            }
            if result.get("kotlinSourceName").is_some() {
                if !named_draft_references || main_dependency_analyzed || test_scope {
                    return Err(invalid.into());
                }
                return draft_references(&session.root, request, file, &documents, &result, false, false)
                    .map_err(Into::into);
            }
            if let Some(marker) = result.get("sameModuleJavaMethodReferencesAnalyzed") {
                let supported = if test_scope {
                    mixed.draft_test_local_java_method_references
                } else if java_draft_references {
                    mixed.local_java_draft_references
                } else {
                    mixed.kotlin_only_draft_java_method_references
                };
                if marker != &Value::Bool(true) || !supported || main_dependency_analyzed
                {
                    return Err(invalid.into());
                }
                let mut response = draft_references(&session.root, request, file, &documents, &result, false, false)?;
                if let Some(count) = graph_module_count {
                    response["dependentMainModuleCount"] = json!(count);
                }
                return Ok(response);
            }
            let companion_capture = java_draft_references && !mixed_test_kotlin_navigation && !graph_function_references;
            let saved_kotlin_with_java_drafts = companion_capture && !mixed_draft_references;
            if result.get("sameModuleJavaDraftCallersAnalyzed") != saved_kotlin_with_java_drafts.then_some(&Value::Bool(true))
                || result.get("sameModuleMixedDraftCallersAnalyzed") != (companion_capture && mixed_draft_references).then_some(&Value::Bool(true))
                || (companion_capture && (main_dependency_analyzed || test_scope || !supports_companion_draft_references))
            {
                return Err(invalid.into());
            }
            if result.get("sameModuleSavedJavaCallersAnalyzed").is_some()
                && (java_draft_references
                    || !mixed.draft_jvm_static_companion_java_references
                    || main_dependency_analyzed
                    || result["sameModuleSavedJavaCallersAnalyzed"] != true)
            {
                return Err(invalid.into());
            }
            if !graph_function_references && (jvm_static_companion || result.get("functionDeclarationKind").is_some()) {
                let supported = if jvm_static_companion {
                    mixed.source_set_jvm_static_companion_references || java_draft_references
                } else if test_scope {
                    mixed.test_draft_companion_function_references
                } else {
                    mixed.source_set_companion_function_references
                };
                if !valid_draft_companion_function(&result, supported, test_scope) {
                    return Err(invalid.into());
                }
            }
            if result.get("propertyMutability").is_some() {
                let supported = match (result["propertyDeclarationKind"].as_str(), test_scope) {
                    (Some("member"), false) => mixed.source_set_mutable_property_references,
                    (Some("member"), true) => mixed.test_draft_mutable_property_references,
                    (Some("constructor"), false) => mixed.source_set_mutable_constructor_property_references,
                    (Some("top-level"), false) => mixed.source_set_mutable_top_level_property_references,
                    (Some("constructor"), true) => mixed.test_draft_mutable_constructor_property_references,
                    (Some("top-level"), true) => mixed.test_draft_mutable_top_level_property_references,
                    _ => false,
                };
                if !supported || main_dependency_analyzed || result["propertyMutability"] != "var" {
                    return Err(invalid.into());
                }
            }
            let can_read_write = match (result["propertyDeclarationKind"].as_str(), test_scope) {
                (Some("member"), false) => mixed.source_set_read_write_property_references,
                (Some("member"), true) => mixed.test_draft_read_write_property_references,
                (Some("constructor"), false) => mixed.source_set_read_write_constructor_property_references,
                (Some("top-level"), false) => mixed.source_set_read_write_top_level_property_references,
                (Some("constructor"), true) => mixed.test_draft_read_write_constructor_property_references,
                (Some("top-level"), true) => mixed.test_draft_read_write_top_level_property_references,
                _ => false,
            };
            if !mixed.draft_property_callable_references &&
                reference_rows(&result)?.0.iter().any(|row| row["accessKind"] == "callable-reference")
            {
                return Err(invalid.into());
            }
            if graph_function_references && !mixed.downstream_function_import_aliases &&
                reference_rows(&result)?.0.iter().any(|row| row.get("sourceName").is_some())
            {
                return Err(invalid.into());
            }
            let mut references = draft_references(
                &session.root, request, file, &documents, &result, can_read_write,
                mixed.data_class_copy_argument_references && !has_java_drafts,
            )?;
            if test_main_analyzed {
                references["testMainDeclarationAnalyzed"] = json!(true);
            }
            if let Some(count) = graph_module_count {
                references["dependentMainModuleCount"] = json!(count);
            }
            if main_dependency_analyzed {
                references["downstreamMainAnalyzed"] = json!(true);
            }
            return Ok(references);
        }
        DraftKind::Definition => {
            if test_main_draft_definition {
                response["requestId"] = json!(request.request_id);
                response["location"] = draft_definition_location(
                    &session.root, &result, &request.path, file, &documents,
                    DraftDefinitionDestination::Overlay { class_target: false },
                )?;
                return Ok(response);
            }
            if source_token_definition(&result) && definition_origin != Some("test-main-kotlin-saved") {
                let advertised = match result["definitionTargetKind"].as_str() {
                    Some("typeAlias") => mixed.draft_type_alias_definition,
                    Some("generatedDataClassMember") => mixed.draft_data_class_member_definition,
                    Some("generatedDataClassCopyArgument") => mixed.draft_data_class_copy_argument_definition,
                    _ => false,
                };
                if !advertised || main_dependency_analyzed || java_draft_definition {
                    return Err(invalid.into());
                }
                let destination = match definition_origin {
                    Some("same-source-set-kotlin-draft") => DraftDefinitionDestination::Overlay { class_target: false },
                    Some("same-source-set-kotlin-saved") => DraftDefinitionDestination::Saved { class_target: false },
                    _ => return Err(invalid.into()),
                };
                response["requestId"] = json!(request.request_id);
                response["location"] = draft_definition_location(
                    &session.root, &result, &request.path, file, &documents, destination,
                )?;
                return Ok(response);
            }
            if definition_origin == Some("test-main-kotlin-saved") {
                if main_dependency_analyzed || java_draft_definition {
                    return Err(invalid.into());
                }
                let destination = test_main_kotlin_definition_destination(
                    &result, mixed.test_main_kotlin_definition, mixed.test_main_generated_data_class_definition,
                ).ok_or(invalid)?;
                response["requestId"] = json!(request.request_id);
                response["location"] = draft_definition_location(
                    &session.root, &result, &request.path, file, &documents, destination,
                )?;
                return Ok(response);
            }
            let test_local_java_definition = test_scope
                && matches!(definition_origin, Some("local-java-draft" | "local-java-saved"))
                && mixed.draft_test_local_java_method_definition;
            let test_kotlin_definition = mixed_test_kotlin_navigation
                && matches!(definition_origin, Some("same-source-set-kotlin-draft" | "same-source-set-kotlin-saved"));
            if (java_draft_definition && !test_kotlin_definition) || test_local_java_definition {
                if main_dependency_analyzed || (test_scope && !test_local_java_definition) || jvm_static_companion
                    || (!test_scope && !result["sourceSetKind"].is_null() && result["sourceSetKind"] != "main")
                {
                    return Err(invalid.into());
                }
                let destination = match definition_origin {
                    Some("local-java-draft") => DraftDefinitionDestination::OverlayJava,
                    Some("local-java-saved") => DraftDefinitionDestination::SavedJava,
                    _ => return Err(invalid.into()),
                };
                response["requestId"] = json!(request.request_id);
                response["location"] = draft_definition_location(
                    &session.root, &result, &request.path, file, &documents, destination,
                )?;
                return Ok(response);
            }
            if jvm_static_companion || result.get("functionDeclarationKind").is_some() {
                let supported = if jvm_static_companion {
                    mixed.source_set_jvm_static_companion_definition
                } else if test_scope {
                    mixed.test_draft_companion_function_definition
                } else {
                    mixed.source_set_companion_function_definition
                };
                let destination = draft_companion_function_destination(
                    &result, supported, test_scope,
                ).ok_or(invalid)?;
                response["requestId"] = json!(request.request_id);
                response["location"] = draft_definition_location(
                    &session.root, &result, &request.path, file, &documents, destination,
                )?;
                return Ok(response);
            }
            if result.get("kotlinPropertyIdentity").is_some() || result.get("propertyDeclarationKind").is_some()
                || result.get("propertyMutability").is_some() || result.get("accessKind").is_some()
            {
                let supported = match (
                    result.get("propertyMutability"),
                    result.get("propertyDeclarationKind"),
                    result.get("accessKind"),
                    test_scope,
                ) {
                    (None, None, None, false) => mixed.source_set_property_definition,
                    (None, None, None, true) => mixed.test_draft_property_definition,
                    (None, Some(kind), None, false) if kind == "member" => mixed.source_set_member_property_definition,
                    (None, Some(kind), None, true) if kind == "member" => mixed.test_draft_member_property_definition,
                    (None, Some(kind), None, false) if kind == "constructor" => mixed.source_set_constructor_property_definition,
                    (None, Some(kind), None, true) if kind == "constructor" => mixed.test_draft_constructor_property_definition,
                    (Some(mutable), Some(kind), None, false) if mutable == "var" && kind == "member" =>
                        mixed.source_set_mutable_property_definition,
                    (Some(mutable), Some(kind), None, true) if mutable == "var" && kind == "member" =>
                        mixed.test_draft_mutable_property_definition,
                    (Some(mutable), Some(kind), None, false) if mutable == "var" && kind == "constructor" =>
                        mixed.source_set_mutable_constructor_property_definition,
                    (Some(mutable), Some(kind), None, false) if mutable == "var" && kind == "top-level" =>
                        mixed.source_set_mutable_top_level_property_definition,
                    (Some(mutable), Some(kind), None, true) if mutable == "var" && kind == "constructor" =>
                        mixed.test_draft_mutable_constructor_property_definition,
                    (Some(mutable), Some(kind), None, true) if mutable == "var" && kind == "top-level" =>
                        mixed.test_draft_mutable_top_level_property_definition,
                    (Some(mutable), Some(kind), Some(access), false)
                        if mutable == "var" && kind == "member" && access == "read-write" =>
                        mixed.source_set_read_write_property_definition,
                    (Some(mutable), Some(kind), Some(access), true)
                        if mutable == "var" && kind == "member" && access == "read-write" =>
                        mixed.test_draft_read_write_property_definition,
                    (Some(mutable), Some(kind), Some(access), false)
                        if mutable == "var" && kind == "constructor" && access == "read-write" =>
                        mixed.source_set_read_write_constructor_property_definition,
                    (Some(mutable), Some(kind), Some(access), false)
                        if mutable == "var" && kind == "top-level" && access == "read-write" =>
                        mixed.source_set_read_write_top_level_property_definition,
                    (Some(mutable), Some(kind), Some(access), true)
                        if mutable == "var" && kind == "constructor" && access == "read-write" =>
                        mixed.test_draft_read_write_constructor_property_definition,
                    (Some(mutable), Some(kind), Some(access), true)
                        if mutable == "var" && kind == "top-level" && access == "read-write" =>
                        mixed.test_draft_read_write_top_level_property_definition,
                    _ => false,
                };
                if !supported || main_dependency_analyzed
                    || (!test_scope && !result["sourceSetKind"].is_null() && result["sourceSetKind"] != "main")
                {
                    return Err(invalid.into());
                }
                let destination = match definition_origin {
                    Some("same-source-set-kotlin-draft") => DraftDefinitionDestination::OverlayProperty,
                    Some("same-source-set-kotlin-saved") => DraftDefinitionDestination::SavedProperty,
                    _ => return Err(invalid.into()),
                };
                response["requestId"] = json!(request.request_id);
                response["location"] = draft_definition_location(
                    &session.root, &result, &request.path, file, &documents, destination,
                )?;
                return Ok(response);
            }
            if main_dependency_analyzed && class_target && identity["kind"] == "callable"
                && identity["descriptor"] != "(I)V" && !mixed.upstream_constructor_definition
            {
                return Err(invalid.into());
            }
            let (local_draft, local_saved) = if class_target {
                let supported = if test_scope { mixed.test_draft_type_definition } else { mixed.source_set_type_definition };
                (supported, supported)
            } else if test_scope {
                (supports_test, mixed.test_draft_saved_definition)
            } else {
                (mixed.source_set_draft_definition, mixed.source_set_saved_definition)
            };
            let local_java = if test_scope {
                mixed.test_draft_main_java_definition
            } else {
                mixed.draft_local_java_definition
            };
            let destination = match definition_origin {
                Some("upstream-kotlin-draft") if main_dependency_analyzed =>
                    DraftDefinitionDestination::DependencyOverlay { class_target },
                Some("upstream-kotlin-saved") if main_dependency_analyzed =>
                    DraftDefinitionDestination::Saved { class_target },
                Some("upstream-java-saved") if main_dependency_analyzed && !class_target =>
                    DraftDefinitionDestination::SavedJava,
                Some("same-source-set-kotlin-draft") if !main_dependency_analyzed && local_draft =>
                    DraftDefinitionDestination::Overlay { class_target },
                Some("same-source-set-kotlin-saved") if !main_dependency_analyzed && local_saved =>
                    DraftDefinitionDestination::Saved { class_target },
                Some("local-java-saved") if !main_dependency_analyzed && !class_target && local_java =>
                    DraftDefinitionDestination::SavedJava,
                _ => return Err(invalid.into()),
            };
            response["requestId"] = json!(request.request_id);
            response["location"] = draft_definition_location(
                &session.root, &result, &request.path, file, &documents, destination,
            )?;
        }
        DraftKind::Format => {
            if result["path"] != file || result["writeAuthority"] != "editor-buffer" {
                return Err(invalid.into());
            }
            response["formattedText"] = json!(checked_formatted_text(&result, &document.text, format_lines, invalid)?);
        }
        DraftKind::OrganizeImports => {
            if result["path"] != file || result["writeAuthority"] != "editor-buffer" {
                return Err(invalid.into());
            }
            if let Some(edit) = result.get("edit") {
                check_import_organization_edit(&document.text, edit, invalid)?;
                response["edit"] = edit.clone();
            }
        }
        DraftKind::DocumentSymbols | DraftKind::Highlighting => {
            if parameter_hints {
                response["parameterHints"] = draft_parameter_hints(&result, &document.text, hint_lines)?;
                if let Some(lines) = hint_lines {
                    response["parameterHintLines"] = json!(lines);
                    if let Some(hints) = inferred_type_hints(&result, &document.text, lines)? {
                        response["inferredTypeHints"] = hints;
                    }
                }
            }
            let result = draft_outline(&result, document, highlighting)?;
            response["requestId"] = json!(request.request_id);
            response["symbols"] = result["symbols"].clone();
            response["truncated"] = result["truncated"].clone();
            if highlighting {
                response["references"] = result["references"].clone();
            }
        }
        DraftKind::Diagnostics => {
            let report = draft_diagnostics(&result, document)?;
            response["requestId"] = json!(request.request_id);
            response["diagnostics"] = report["diagnostics"].clone();
            response["total"] = report["total"].clone();
            response["truncated"] = report["truncated"].clone();
            if main_dependency_analyzed {
                response["mainDependencyDraftAnalyzed"] = json!(true);
            }
        }
        DraftKind::QuickFix => {
            let actions = result["actions"].as_array().ok_or(invalid)?;
            if actions.is_empty() {
                return Ok(Value::Null);
            }
            super::schema_validator::validate_kotlin_quick_fix_response(&result)
                .map_err(|_| invalid.to_string())?;
            let [action] = actions.as_slice() else {
                return Err(invalid.into());
            };
            if action["id"] != "kotlin.addMissingImport"
                || action["writeAuthority"] != "editor-buffer"
                || action["path"] != file
            {
                return Err(invalid.into());
            }
            let name = action["qualifiedName"]
                .as_str()
                .filter(|name| {
                    name.len() <= 512
                        && name.contains('.')
                        && name.split('.').all(|segment| {
                            let mut chars = segment.chars();
                            chars
                                .next()
                                .is_some_and(|first| first == '_' || first.is_alphabetic())
                                && chars.all(|ch| ch == '_' || ch.is_alphanumeric())
                        })
                })
                .ok_or(invalid)?;
            let edit = &action["edit"];
            check_missing_import_edit(&document.text, edit, name, invalid)?;
            response["qualifiedName"] = json!(name);
            response["edit"] = json!({"range": &edit["range"], "newText": &edit["newText"]});
        }
        DraftKind::Completion => normalize_kotlin_completion(
            &result, &mut response, |range, _, _| check_range(range),
        )?,
        DraftKind::Hover => {
            super::schema_validator::validate_hover_response(&result)
                .map_err(|_| invalid.to_string())?;
            let range = &result["range"];
            check_range(range)?;
            let contents = result["contents"]
                .as_array()
                .filter(|items| items.len() == 1)
                .ok_or(invalid)?;
            if contents[0]["format"] != "plain-text" {
                return Err(invalid.into());
            }
            let value = contents[0]["value"]
                .as_str()
                .filter(|text| !text.is_empty() && text.len() <= 4096)
                .ok_or(invalid)?;
            response["text"] = json!(value);
            response["range"] = range.clone();
        }
        DraftKind::SignatureHelp => normalize_kotlin_signature_help(&result, &mut response)?,
    }
    Ok(response)
}

fn draft_companion_function_destination(
    result: &Value,
    advertised: bool,
    test_scope: bool,
) -> Option<DraftDefinitionDestination> {
    if !valid_draft_companion_function(result, advertised, test_scope) {
        return None;
    }
    match result["definitionOrigin"].as_str()? {
        "same-source-set-kotlin-draft" => Some(DraftDefinitionDestination::Overlay { class_target: false }),
        "same-source-set-kotlin-saved" => Some(DraftDefinitionDestination::Saved { class_target: false }),
        _ => None,
    }
}

fn valid_draft_companion_function(result: &Value, supported: bool, test_scope: bool) -> bool {
    let identity = &result["jvmIdentity"];
    let same_scope = if test_scope {
        result["sourceSetKind"] == "test"
    } else {
        result["sourceSetKind"].is_null() || result["sourceSetKind"] == "main"
    };
    supported && same_scope
        && result["functionDeclarationKind"] == "companion"
        && ["draftMainDependencyScope", "kotlinPropertyIdentity", "propertyDeclarationKind",
            "propertyMutability", "accessKind"].iter().all(|key| result.get(*key).is_none())
        && identity["kind"] == "callable"
        && identity["memberName"].as_str().is_some_and(|name| {
            kotlin_binding_name(name) && !name.starts_with('<')
        })
        && identity["descriptor"].as_str().is_some_and(|descriptor| {
            descriptor.strip_prefix('(').and_then(|types| types.split_once(')'))
                .is_some_and(|(_, return_type)| !return_type.is_empty())
                && !descriptor.chars().any(char::is_control)
        })
        && identity["ownerBinaryName"].as_str().is_some_and(|owner| {
            owner.strip_suffix("$Companion").is_some_and(|class| {
                !class.is_empty() && !class.chars().any(char::is_control)
                    && result.get("jvmStaticBridgeIdentity").is_none_or(|bridge| {
                        !test_scope && bridge["kind"] == "callable"
                            && bridge["ownerBinaryName"] == class
                            && bridge["memberName"] == identity["memberName"]
                            && bridge["descriptor"] == identity["descriptor"]
                    })
            })
        })
}

fn normalize_kotlin_completion(
    result: &Value,
    response: &mut Value,
    check_edit: impl Fn(&Value, &str, &str) -> Result<(), &'static str>,
) -> Result<(), String> {
    let invalid = "RefactorKit returned invalid Kotlin editor assistance.";
    let items = result["items"]
        .as_array()
        .filter(|items| items.len() <= 16)
        .ok_or(invalid)?;
    let mut normalized = Vec::with_capacity(items.len());
    for item in items {
        let range = &item["replacementRange"];
        let label = item["label"]
            .as_str()
            .filter(|text| !text.is_empty() && text.len() <= 512)
            .ok_or(invalid)?;
        let new_text = item["insertText"]
            .as_str()
            .filter(|text| text.len() <= 512)
            .ok_or(invalid)?;
        let detail = item["detail"]
            .as_str()
            .filter(|text| text.len() <= 4096)
            .ok_or(invalid)?;
        if item["insertTextFormat"] != "plain-text"
            || item["additionalTextEdits"] != json!([])
            || item["commitCharacters"] != json!([])
            || (new_text.strip_suffix(" = ") == Some(label) && item["symbolKind"] != "parameter")
        {
            return Err(invalid.into());
        }
        check_edit(range, label, new_text)?;
        let mut completion = json!({"label": label, "newText": new_text, "detail": detail, "range": range});
        if let Some(kind) = item["symbolKind"].as_str().filter(|kind| matches!(
            *kind,
            "function" | "method" | "constructor" | "class" | "object" | "interface" | "enum"
                | "annotation" | "property" | "field" | "parameter" | "variable" | "constant" | "type_alias"
        )) {
            completion["symbolKind"] = json!(kind);
        }
        normalized.push(completion);
    }
    response["incomplete"] = json!(result["incomplete"].as_bool().ok_or(invalid)?);
    response["items"] = json!(normalized);
    Ok(())
}

fn normalize_kotlin_signature_help(result: &Value, response: &mut Value) -> Result<(), String> {
    let invalid = "RefactorKit returned invalid Kotlin editor assistance.";
    let signatures = result["signatures"]
        .as_array()
        .filter(|rows| !rows.is_empty() && rows.len() <= 16)
        .ok_or(invalid)?;
    let active = result["activeSignature"]
        .as_u64()
        .and_then(|n| usize::try_from(n).ok())
        .filter(|n| *n < signatures.len())
        .ok_or(invalid)?;
    let mut normalized = Vec::with_capacity(signatures.len());
    for row in signatures {
        let label = row["label"]
            .as_str()
            .filter(|text| !text.is_empty() && text.len() <= 4096)
            .ok_or(invalid)?;
        let utf16: Vec<_> = label.encode_utf16().collect();
        let parameters = row["parameters"]
            .as_array()
            .filter(|rows| rows.len() <= 32)
            .ok_or(invalid)?;
        let mut labels = Vec::with_capacity(parameters.len());
        for parameter in parameters {
            let offset = |key: &str| {
                parameter[key]
                    .as_u64()
                    .and_then(|n| usize::try_from(n).ok())
                    .filter(|n| *n <= utf16.len())
                    .ok_or(invalid)
            };
            let start = offset("labelStart")?;
            let end = offset("labelEnd")?;
            let span = utf16
                .get(start..end)
                .filter(|span| !span.is_empty())
                .ok_or(invalid)?;
            labels.push(json!({
                "label": String::from_utf16(span).map_err(|_| invalid)?,
                "labelRange": [start, end],
            }));
        }
        let mut signature = json!({"label": label, "parameters": labels});
        if let Some(ordinal) = row.get("activeParameter") {
            let ordinal = ordinal.as_u64()
                .filter(|value| *value < parameters.len() as u64)
                .ok_or(invalid)?;
            signature["activeParameter"] = json!(ordinal);
        }
        normalized.push(signature);
    }
    let count = normalized[active]["parameters"]
        .as_array()
        .ok_or(invalid)?
        .len();
    let parameter = match result.get("activeParameter") {
        Some(Value::Null) => 0,
        Some(value) => value
            .as_u64()
            .filter(|n| *n < count as u64)
            .ok_or(invalid)?,
        None => return Err(invalid.into()),
    };
    if normalized[active]["activeParameter"].as_u64().is_some_and(|ordinal| {
        result["activeParameter"].as_u64() != Some(ordinal)
    }) {
        return Err(invalid.into());
    }
    response["signatures"] = json!(normalized);
    response["activeSignature"] = json!(active);
    response["activeParameter"] = json!(parameter);
    Ok(())
}

fn read_rename_preview(
    session: &mut Session,
    request: &Request,
    file: &str,
    toolchain: Value,
    position: Position,
    new_name: &str,
    accept_external_consumer_risk: bool,
) -> Result<Value, KotlinEditorReadError> {
    let invalid = "RefactorKit did not return a complete managed Kotlin rename preview.";
    let public_catalog = if accept_external_consumer_risk {
        let catalog = session_call(session, "server.capabilities", json!({}))?;
        if ![
            PUBLIC_JVM_RENAME_PREVIEW, PUBLIC_JVM_MEMBER_RENAME_PREVIEW, PUBLIC_JVM_EXTENSION_RENAME_PREVIEW,
            PUBLIC_JVM_TYPE_RENAME_PREVIEW,
            PUBLIC_JVM_PROPERTY_RENAME_PREVIEW, DOWNSTREAM_PUBLIC_JVM_PROPERTY_RENAME_PREVIEW,
        ].iter()
            .any(|feature| advertised(&catalog, "refactor.preview", &[*feature]))
        {
            return Err("This RefactorKit runtime does not offer public Kotlin rename.".into());
        }
        Some(catalog)
    } else { None };
    let mut arguments = json!({"newName": new_name});
    if public_catalog.is_some() {
        arguments["acceptExternalConsumerRisk"] = json!(true);
    }
    let (started, mixed) = start_semantic(
        session,
        request,
        toolchain,
        "refactor.preview",
        KOTLIN_RENAME_PREVIEW,
    )?;
    let mixed = mixed.ok_or(invalid)?;
    let generation = index_generation(session, &started["snapshotHash"])?;
    if public_catalog.is_none() && mixed.private_standard_lazy_rename.contains(&true) {
        arguments["includeStandardLazyProperty"] = json!(true);
    }
    if public_catalog.is_none() && mixed.private_property_callable_rename.contains(&true) {
        arguments["includePropertyCallableReferences"] = json!(true);
    }
    let timeout = if accept_external_consumer_risk
        || !mixed.private_property_renames.is_empty()
        || mixed.private_extension_function_rename
        || mixed.test_private_extension_function_rename
        || mixed.private_member_function_rename
        || mixed.test_private_member_function_rename
    {
        VERIFIED_RENAME_TIMEOUT
    } else {
        TIMEOUT
    };
    let plan = session_call_until_shutdown_detailed(
        session, "refactor.preview", json!({
            "operation": "renameSymbol", "languageId": "kotlin",
            "sourceAuthority": {"kind": "saved-snapshot"},
            "kotlinRenamePosition": {"path": file, "position": {"line": position.line, "character": position.character}},
            "arguments": arguments, "expectedSnapshotHash": started["snapshotHash"],
            "semanticLease": started["semanticLease"], "expectedIndexGeneration": generation,
            "javaContext": mixed.authority,
        }), timeout, &SHUTDOWN,
    ).map_err(|error| match error.rpc_refusal_code.as_deref() {
        Some("kotlin.renameConflict" | "jvm.renameConflict") =>
            "The new name conflicts with a tracked identifier.",
        Some("kotlin.renameCursorUnsupported" | "kotlin.renameVisibilityUnsupported") =>
            "This RefactorKit runtime does not support renaming the Kotlin symbol at the saved cursor.",
        Some("kotlin.renameTestTargetUnsupported") =>
            "This RefactorKit runtime does not support renaming the selected Kotlin test symbol.",
        Some("kotlin.renameExternalConsumerRiskRequired" | "jvm.renameExternalConsumerApprovalRequired") =>
            "Acknowledge the impact on callers outside this workspace before previewing this Kotlin rename.",
        Some("jvm.renameImportShapeUnsupported") =>
            "RefactorKit cannot verify one of the imports for this rename. Replace the unsupported import with an explicit import of the type.",
        Some("jvm.renameReferenceCompletenessUnavailable") =>
            "RefactorKit could not verify all saved Kotlin and Java references to this declaration.",
        Some("kotlin.renameCrossLanguageIncomplete" | "kotlin.renameReferenceCompletenessUnavailable") =>
            "RefactorKit could not verify all usages of this Kotlin declaration.",
        Some("kotlin.renameAuthorityStale" | "java.context.contextStale" | "java.context.snapshotStale") =>
            "The project changed. Synchronize and review the Kotlin rename again.",
        _ => "RefactorKit could not preview this saved Kotlin rename.",
    })?;
    if plan["renameScope"] == "public-jvm" {
        let (feature, _) = public_jvm_rename_features(&plan).ok_or(invalid)?;
        if !public_catalog.is_some_and(|catalog| advertised(&catalog, "refactor.preview", &[feature])) {
            return Err(invalid.into());
        }
    }
    if plan["functionDeclarationKind"] == "top-level-extension"
        && extension_rename_new_name(&plan) != Some(new_name)
    {
        return Err(invalid.into());
    }
    let occurrences = plan["provenRenameTokenCount"]
        .as_u64()
        .filter(|count| *count > 0)
        .ok_or(invalid)?;
    let read_write = plan["provenReadWriteTokenCount"].as_u64().unwrap_or_default();
    let named = plan["provenNamedArgumentTokenCount"].as_u64().unwrap_or_default();
    let callable = plan["provenCallableReferenceTokenCount"].as_u64().unwrap_or_default();
    if read_write.saturating_add(named).saturating_add(callable) >= occurrences {
        return Err(invalid.into());
    }
    let mut preview =
        normalize_edit_preview(SavedEdit::Rename, request, file, &started, &mixed, &plan)?;
    preview["newName"] = json!(new_name);
    preview["occurrences"] = json!(occurrences);
    Ok(preview)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct KotlinExpressionRange {
    start: Position,
    end: Position,
}

#[derive(Clone, Copy, serde::Deserialize)]
pub enum KotlinReturnType {
    Int,
    Long,
}

enum FileEditSelection {
    WholeFile,
    Declaration(Position),
    ReturnType {
        position: Position,
        target_type: KotlinReturnType,
        accept_external_consumer_risk: bool,
    },
    Parameters {
        position: Position,
        order: Vec<String>,
    },
    AddedParameter {
        position: Position,
        name: String,
        default_argument: i32,
    },
    NamedParameter {
        position: Position,
        name: String,
    },
    Expression {
        range: KotlinExpressionRange,
        new_name: String,
    },
}

fn reorder_refusal(code: Option<&str>) -> &'static str {
    match code {
        Some("kotlin.reorderParametersAuthorityStale" | "java.context.snapshotStale" | "java.context.contextStale") =>
            "The saved project changed. Synchronize it and review the parameter order again.",
        Some("kotlin.reorderParametersTargetUnsupported") =>
            "Select a supported private Kotlin declaration with two to sixteen primitive or String parameters, or one of its direct calls.",
        Some("kotlin.reorderParametersOrderUnsupported") =>
            "Choose a different order containing each declared parameter once.",
        Some("kotlin.reorderParametersDefaultOrderUnproven") =>
            "This order would change when an existing call evaluates its omitted defaults.",
        Some("kotlin.reorderParametersDefaultDependencyChanged") =>
            "A default expression must stay after the parameters it reads.",
        Some("kotlin.reorderParametersReferencesIncomplete") =>
            "RefactorKit could not prove all uses of this Kotlin declaration.",
        _ => "RefactorKit could not verify a saved Kotlin parameter reorder.",
    }
}

fn add_parameter_refusal(code: Option<&str>) -> &'static str {
    match code {
        Some("kotlin.addIntParameterAuthorityStale" | "java.context.snapshotStale" | "java.context.contextStale") => {
            "The saved project changed. Synchronize it and review the new parameter again."
        }
        Some("kotlin.reorderParametersTargetUnsupported" | "kotlin.addIntParameterTargetUnsupported") =>
            "Select a supported private Kotlin declaration with up to fifteen primitive or String parameters, or one of its direct calls.",
        Some("kotlin.addIntParameterNameInvalid") => "Enter a plain Kotlin parameter name.",
        Some("kotlin.addIntParameterNameConflict") => "The new parameter name already occurs in this saved Kotlin file.",
        Some("kotlin.reorderParametersReferencesIncomplete" | "kotlin.addIntParameterBindingChanged") =>
            "RefactorKit could not verify that the new parameter preserves all existing Kotlin bindings.",
        _ => "RefactorKit could not verify adding an Int parameter to this saved Kotlin declaration.",
    }
}

fn remove_parameter_refusal(code: Option<&str>) -> &'static str {
    match code {
        Some("kotlin.removeIntParameterUsedInBody") =>
            "This Kotlin parameter is still used by the declaration.",
        Some("kotlin.removeIntParameterPropertyUnsupported") =>
            "This constructor parameter declares a property. Select an ordinary parameter to remove.",
        Some("kotlin.removeIntParameterEvaluationOrderUnproven") =>
            "RefactorKit could not prove that removing the argument preserves evaluation order.",
        Some("kotlin.removeIntParameterDefaultEvaluationUnproven") =>
            "An existing call would stop evaluating the parameter's default expression.",
        Some("kotlin.removeIntParameterSeparatorUnsupported") =>
            "RefactorKit could not remove the parameter or argument without changing adjacent comments.",
        Some("kotlin.removeIntParameterAuthorityStale" | "java.context.snapshotStale" | "java.context.contextStale") =>
            "The saved project changed. Synchronize it and review the parameter removal again.",
        Some("kotlin.reorderParametersTargetUnsupported" | "kotlin.removeIntParameterTargetUnsupported") =>
            "Select a supported private Kotlin declaration with one to sixteen primitive or String parameters, or one of its direct calls.",
        Some("kotlin.reorderParametersReferencesIncomplete" | "kotlin.removeIntParameterBindingChanged") =>
            "RefactorKit could not verify all Kotlin bindings affected by removing the parameter.",
        _ => "RefactorKit could not verify removing this saved Kotlin parameter.",
    }
}

fn change_parameter_type_refusal(code: Option<&str>) -> &'static str {
    match code {
        Some("kotlin.changeIntToLongParameterAuthorityStale" | "java.context.snapshotStale" | "java.context.contextStale") =>
            "The saved project changed. Synchronize it and review the parameter type again.",
        Some("kotlin.changeIntToLongParameterArgumentUnproven") =>
            "RefactorKit could not verify the conversion of an existing Int argument.",
        Some("kotlin.changeIntToLongParameterBodyUnsupported") =>
            "RefactorKit could not verify the function body for a change from Int to Long.",
        Some("kotlin.changeIntToLongParameterPropertyAccessUnsupported") =>
            "RefactorKit could not verify a read or assignment of the constructor property.",
        Some("kotlin.changeIntToLongParameterTargetUnsupported" | "kotlin.reorderParametersTargetUnsupported") =>
            "Select an eligible private top-level Kotlin function or primary constructor with an Int parameter, or one of its direct calls.",
        Some("kotlin.reorderParametersReferencesIncomplete" | "kotlin.changeIntToLongParameterBindingChanged") =>
            "RefactorKit could not verify all Kotlin bindings affected by this parameter type change.",
        _ => "RefactorKit could not verify changing this Kotlin parameter from Int to Long.",
    }
}

fn kotlin_binding_name(name: &str) -> bool {
    !name.is_empty() && name.len() <= 128 && !name.chars().any(char::is_control)
}

fn saved_name_range(text: &str, range: &Value, name: &str) -> Option<(u64, u64, u64)> {
    let range: KotlinExpressionRange = serde_json::from_value(range.clone()).ok()?;
    let start = range.start;
    let end = range.end;
    if !kotlin_binding_name(name)
        || start.line != end.line
        || start.character >= end.character
        || !valid_position(text, &start)
        || !valid_position(text, &end)
    {
        return None;
    }
    let line = text.split('\n').nth(start.line as usize)?;
    line.encode_utf16()
        .skip(start.character as usize)
        .take((end.character - start.character) as usize)
        .eq(name.encode_utf16())
        .then_some((start.line, start.character, end.character))
}

fn saved_parameter_offset(text: &str, position: &Position) -> Option<usize> {
    if !valid_position(text, position) {
        return None;
    }
    let line_start = if position.line == 0 {
        0
    } else {
        text.match_indices('\n').nth((position.line - 1) as usize)?.0 + 1
    };
    let line = text.get(line_start..)?.split('\n').next()?;
    let mut units = 0;
    for (byte, character) in line.char_indices() {
        if units == position.character {
            return Some(line_start + byte);
        }
        units += character.len_utf16() as u64;
    }
    (units == position.character).then_some(line_start + line.len())
}

#[derive(Clone, Copy, serde::Deserialize)]
pub enum KotlinParameterOperation {
    #[serde(rename = "changeSignature.reorderParameters")]
    Reorder,
    #[serde(rename = "changeSignature.addParameter")]
    Add,
    #[serde(rename = "changeSignature.removeParameter")]
    Remove,
    #[serde(rename = "changeSignature.changeParameterType")]
    ChangeType,
}

fn read_change_signature_parameters(
    session: &mut Session,
    request: &Request,
    file: &str,
    toolchain: Value,
    position: Position,
    operation: KotlinParameterOperation,
) -> Result<Value, KotlinEditorReadError> {
    let (started, mixed) = start_semantic(
        session,
        request,
        toolchain,
        READ_PARAMETERS_METHOD,
        match operation {
            KotlinParameterOperation::Add => READ_ADD_PARAMETER_FEATURES,
            KotlinParameterOperation::ChangeType => READ_CHANGE_PARAMETER_TYPE_FEATURES,
            KotlinParameterOperation::Remove => READ_REMOVE_PARAMETER_FEATURES,
            KotlinParameterOperation::Reorder => READ_PARAMETERS_FEATURES,
        },
    )?;
    let invalid = "RefactorKit returned invalid Kotlin parameter declarations.";
    let mixed = mixed.ok_or(invalid)?;
    let generation = index_generation(session, &started["snapshotHash"])?;
    let mut parameters_request = json!({
        "sourceAuthority": {"kind": "saved-snapshot"},
        "kotlinChangeSignaturePosition": {"path": file, "position": {"line": position.line, "character": position.character}},
        "expectedSnapshotHash": started["snapshotHash"],
        "expectedIndexGeneration": generation,
        "semanticLease": started["semanticLease"],
        "javaContext": mixed.authority,
    });
    match operation {
        KotlinParameterOperation::ChangeType => {
            parameters_request["operation"] = json!("changeSignature.changeParameterType");
        }
        KotlinParameterOperation::Reorder if mixed.reorder_constructor_targets => {
            parameters_request["operation"] = json!("changeSignature.reorderParameters");
        }
        KotlinParameterOperation::Add if mixed.edit_constructor_parameters => {
            parameters_request["operation"] = json!("changeSignature.addParameter");
        }
        KotlinParameterOperation::Remove if mixed.edit_constructor_parameters => {
            parameters_request["operation"] = json!("changeSignature.removeParameter");
        }
        _ => {}
    }
    let result = session_call_until_shutdown_detailed(
        session, READ_PARAMETERS_METHOD, parameters_request, TIMEOUT, &SHUTDOWN,
    ).map_err(|error| match operation {
        KotlinParameterOperation::Add => add_parameter_refusal(error.rpc_refusal_code.as_deref()),
        KotlinParameterOperation::ChangeType => change_parameter_type_refusal(error.rpc_refusal_code.as_deref()),
        KotlinParameterOperation::Remove => remove_parameter_refusal(error.rpc_refusal_code.as_deref()),
        KotlinParameterOperation::Reorder => reorder_refusal(error.rpc_refusal_code.as_deref()),
    })?;
    let test_feature = match operation {
        KotlinParameterOperation::Add => "addTestIntParameterTargets",
        KotlinParameterOperation::Reorder => "declaredTestParameterOrder",
        KotlinParameterOperation::Remove => "removeTestIntParameterTargets",
        KotlinParameterOperation::ChangeType => "changeTestIntToLongParameterTargets",
    };
    let test_scope = saved_edit_test_scope(&result).ok_or(invalid)?;
    let function = &result["function"];
    if result["status"] != "ready"
        || result["snapshotHash"] != started["snapshotHash"]
        || result["contextHash"] != mixed.authority["expectedContextHash"]
        || result["semanticLease"] != started["semanticLease"]
        || result["indexGeneration"] != generation
        || function["location"]["path"] != file
        || (test_scope
            && (!mixed.test_features.contains(&test_feature)
                || !matches!(
                    result["javaEvidence"].as_str(),
                    Some("saved-main-source-classes" | "attested-main-output")
                )))
    {
        return Err(invalid.into());
    }
    let function_name = function["name"].as_str().ok_or(invalid)?;
    let (line, _, end) =
        saved_name_range(&request.text, &function["location"]["range"], function_name)
            .ok_or(invalid)?;
    let mut previous_end = (line, end);
    let parameters = result["parameters"].as_array().ok_or(invalid)?;
    let count = parameters.len();
    let supported_count = match operation {
        KotlinParameterOperation::Add => count < MAX_KOTLIN_REORDER_PARAMETERS,
        KotlinParameterOperation::ChangeType | KotlinParameterOperation::Remove => (1..=MAX_KOTLIN_REORDER_PARAMETERS).contains(&count),
        KotlinParameterOperation::Reorder => (2..=MAX_KOTLIN_REORDER_PARAMETERS).contains(&count),
    };
    let unsupported_target = || match operation {
        KotlinParameterOperation::Add => {
            add_parameter_refusal(Some("kotlin.addIntParameterTargetUnsupported"))
        }
        KotlinParameterOperation::Remove => {
            remove_parameter_refusal(Some("kotlin.removeIntParameterTargetUnsupported"))
        }
        KotlinParameterOperation::ChangeType => change_parameter_type_refusal(Some(
            "kotlin.changeIntToLongParameterTargetUnsupported",
        )),
        KotlinParameterOperation::Reorder => {
            reorder_refusal(Some("kotlin.reorderParametersTargetUnsupported"))
        }
    };
    if !supported_count {
        return Err(unsupported_target().into());
    }
    let mut names = BTreeSet::new();
    let mut declared = Vec::with_capacity(parameters.len());
    for (ordinal, parameter) in parameters.iter().enumerate() {
        let name = parameter["name"].as_str().ok_or(invalid)?;
        let (parameter_line, start, end) =
            saved_name_range(&request.text, &parameter["range"], name).ok_or(invalid)?;
        let type_name = parameter["type"]
            .as_str()
            .and_then(|name| name.strip_prefix("kotlin."))
            .ok_or(invalid)?;
        let supported_type = matches!(
            type_name,
            "Int" | "Long" | "Boolean" | "Byte" | "Char" | "Short" | "Float" | "Double" | "String"
        );
        if !supported_type
            || parameter["ordinal"] != ordinal
            || (parameter_line, start) < previous_end
            || !names.insert(name)
        {
            return Err(invalid.into());
        }
        previous_end = (parameter_line, end);
        let mut entry = json!({"name": name, "type": parameter["type"]});
        if let Some(value) = parameter.get("defaultValue") {
            if type_name != "Int" {
                return Err(invalid.into());
            }
            let default = value
                .as_i64()
                .and_then(|integer| i32::try_from(integer).ok())
                .ok_or(invalid)?;
            entry["defaultValue"] = json!(default);
        }
        if let Some(value) = parameter.get("defaultExpressionRange") {
            let range: KotlinExpressionRange = serde_json::from_value(value.clone()).map_err(|_| invalid)?;
            let name_end = saved_parameter_offset(&request.text, &Position { line: parameter_line, character: end })
                .ok_or(invalid)?;
            let start = saved_parameter_offset(&request.text, &range.start).ok_or(invalid)?;
            let end = saved_parameter_offset(&request.text, &range.end).ok_or(invalid)?;
            let separator = request.text.get(name_end..start).ok_or(invalid)?;
            let (annotation, whitespace) = separator.split_once('=').ok_or(invalid)?;
            let expression = request.text.get(start..end).filter(|text| !text.is_empty()).ok_or(invalid)?;
            if entry.get("defaultValue").is_some()
                || annotation.trim().strip_prefix(':').map(str::trim) != Some(type_name)
                || !whitespace.trim().is_empty()
            {
                return Err(invalid.into());
            }
            entry["defaultExpression"] = json!(expression);
            previous_end = (range.end.line, range.end.character);
        }
        declared.push(entry);
    }
    if matches!(operation, KotlinParameterOperation::ChangeType)
        && !declared.iter().any(|parameter| parameter["type"] == "kotlin.Int")
    {
        return Err(unsupported_target().into());
    }
    Ok(json!({
        "requestId": request.request_id, "path": request.path, "functionName": function_name,
        "parameters": declared,
    }))
}

fn read_file_edit_preview(
    session: &mut Session,
    request: &Request,
    file: &str,
    toolchain: Value,
    edit: SavedEdit,
    selection: FileEditSelection,
) -> Result<Value, KotlinEditorReadError> {
    let narrow_return = matches!(
        &selection,
        FileEditSelection::ReturnType { target_type: KotlinReturnType::Int, .. }
    );
    let public_return = matches!(
        &selection,
        FileEditSelection::ReturnType { accept_external_consumer_risk: true, .. }
    );
    let features = match (public_return, narrow_return) {
        (true, true) => PUBLIC_NARROW_RETURN_TYPE_PREVIEW,
        (true, false) => PUBLIC_RETURN_TYPE_PREVIEW,
        (false, true) => NARROW_RETURN_TYPE_PREVIEW,
        (false, false) => edit.preview_features(),
    };
    let (started, mixed) = start_semantic(session, request, toolchain, "refactor.preview", features)?;
    let mixed = mixed.ok_or("RefactorKit did not confirm the Kotlin project context.")?;
    let generation = index_generation(session, &started["snapshotHash"])?;
    let arguments = match edit {
        SavedEdit::Format => {
            json!({"file": file, "formatterJar": super::kotlin_toolchain::formatter_jar().map_err(KotlinEditorReadError::formatter_settings)?})
        }
        SavedEdit::InlineMethod | SavedEdit::SafeDelete | SavedEdit::InlineVariable => json!({}),
        SavedEdit::ExtractVariable | SavedEdit::ExtractMethod => match &selection {
            FileEditSelection::Expression { new_name, .. }
                if matches!(edit, SavedEdit::ExtractMethod) =>
            {
                json!({"methodName": new_name})
            }
            FileEditSelection::Expression { new_name, .. } => json!({"newName": new_name}),
            _ => return Err("Kotlin extraction requires a saved expression.".into()),
        },
        SavedEdit::AddParameter => match &selection {
            FileEditSelection::AddedParameter {
                name,
                default_argument,
                ..
            } => json!({"name": name, "type": "Int", "defaultArgument": default_argument}),
            _ => {
                return Err(
                    "Select a saved Kotlin function and enter the new Int parameter.".into(),
                )
            }
        },
        SavedEdit::ChangeReturnType if public_return =>
            json!({"type": if narrow_return { "Int" } else { "Long" }, "acceptExternalConsumerRisk": true}),
        SavedEdit::ChangeReturnType => json!({"type": if narrow_return { "Int" } else { "Long" }}),
        SavedEdit::ChangeParameterType => match &selection {
            FileEditSelection::NamedParameter { name, .. } => {
                let mut arguments = json!({"name": name, "type": "Long"});
                if mixed.change_parameter_type_java_callers {
                    arguments["includeJavaCallers"] = json!(true);
                }
                arguments
            }
            _ => return Err("Choose the saved Kotlin Int parameter to review.".into()),
        },
        SavedEdit::RemoveParameter => match &selection {
            FileEditSelection::NamedParameter { name, .. } => json!({"name": name}),
            _ => return Err("Choose the saved Kotlin parameter to remove.".into()),
        },
        SavedEdit::ReorderParameters => match &selection {
            FileEditSelection::Parameters { order, .. } => json!({"order": order}),
            _ => return Err("Select a saved Kotlin function and a parameter order.".into()),
        },
        _ => json!({"file": file}),
    };
    let mut params = json!({
        "operation": edit.operation(), "languageId": "kotlin",
        "sourceAuthority": {"kind": "saved-snapshot"},
        "expectedSnapshotHash": started["snapshotHash"], "semanticLease": started["semanticLease"],
        "expectedIndexGeneration": generation, "javaContext": mixed.authority,
    });
    if !matches!(edit, SavedEdit::InlineMethod) {
        params["arguments"] = arguments;
    }
    match &selection {
        FileEditSelection::Declaration(position) => {
            let key = match edit {
                SavedEdit::InlineVariable => "kotlinInlineVariablePosition",
                SavedEdit::InlineMethod => "kotlinInlineMethodPosition",
                SavedEdit::ChangeReturnType => "kotlinChangeSignaturePosition",
                _ => "kotlinSafeDeletePosition",
            };
            params[key] = json!({
                "path": file, "position": {"line": position.line, "character": position.character},
            });
        }
        FileEditSelection::Expression { range, .. } => {
            let key = if matches!(edit, SavedEdit::ExtractMethod) {
                "kotlinExtractMethodRange"
            } else {
                "kotlinExtractVariableRange"
            };
            params[key] = json!({
                "path": file, "range": {
                    "start": {"line": range.start.line, "character": range.start.character},
                    "end": {"line": range.end.line, "character": range.end.character},
                },
            });
        }
        FileEditSelection::ReturnType { position, .. }
        | FileEditSelection::Parameters { position, .. }
        | FileEditSelection::AddedParameter { position, .. }
        | FileEditSelection::NamedParameter { position, .. } => {
            params["kotlinChangeSignaturePosition"] = json!({"path": file, "position": {"line": position.line, "character": position.character}});
        }
        FileEditSelection::WholeFile => {}
    }
    let plan = session_call_until_shutdown_detailed(session, "refactor.preview", params, edit.timeout(), &SHUTDOWN)
        .map_err(|error| match error.rpc_refusal_code.as_deref() {
        Some("kotlin.organizeImportsShapeUnsupported") =>
            "RefactorKit cannot reorganize this import block while preserving its comments and layout.",
        Some("kotlin.organizeImportsStyleUnavailable") =>
            "RefactorKit could not verify the project’s Kotlin import style.",
        Some("kotlin.organizeImportsStyleUnsupported") =>
            "RefactorKit does not support this project’s Kotlin import style.",
        Some("kotlin.organizeImportsNoChange") => "Kotlin imports are already organized.",
        Some("kotlin.usageExternalFieldUnsupported") =>
            "RefactorKit could not verify the identity of a Java field referenced by this saved Kotlin file.",
        Some("kotlin.formatDocumentStyleUnsupported") =>
            "RefactorKit could not verify a supported .editorconfig layout for this Kotlin file.",
        Some("kotlin.formatDocumentLineEndingsUnsupported") =>
            "Kotlin formatting requires uniform LF or CRLF line endings that match .editorconfig.",
        Some("kotlin.formatDocumentFormatterUnverified") =>
            return KotlinEditorReadError::formatter_settings("RefactorKit could not verify the standalone KtLint 1.5.0 JAR.".into()),
        Some("kotlin.formatDocumentContentChanged") =>
            "RefactorKit could not verify that formatting preserves the Kotlin source content.",
        Some("kotlin.formatDocumentNoChange") => "The saved Kotlin file is already formatted.",
        Some("kotlin.safeDeleteReferencesExist") =>
            "This Kotlin function still has callers. Review its usages before deleting it.",
        Some("kotlin.safeDeletePropertyReferencesExist") =>
            "This Kotlin property is still used. Review its usages before deleting it.",
        Some("kotlin.safeDeleteTypeAliasReferencesExist") =>
            "This Kotlin type alias is still used. Review its usages before deleting it.",
        Some("kotlin.safeDeleteInitializerUnproven") =>
            "RefactorKit could not verify that deleting this property preserves initialization behavior.",
        Some("kotlin.safeDeleteFacadeUnproven") =>
            "RefactorKit could not verify that the compiled file facade survives this deletion.",
        Some("kotlin.safeDeleteCallableReferenceUnsupported") =>
            "RefactorKit cannot verify deletion while a Kotlin callable reference may use this declaration.",
        Some("kotlin.safeDeleteReferenceCompletenessUnavailable") =>
            "RefactorKit could not establish a complete reference check for this Kotlin declaration.",
        Some("kotlin.safeDeleteAuthorityStale") =>
            "The saved project changed. Synchronize and review the Kotlin deletion again.",
        Some("kotlin.extractNameConflict") => "A Kotlin declaration already uses this helper name.",
        Some("kotlin.extractInvalidName") => "Enter a valid Kotlin helper name.",
        Some("kotlin.extractSelectionUnsupported") =>
            "Select the complete integer expression body of a private top-level Kotlin function. The expression can use supported Int parameters.",
        Some("kotlin.extractMethodAuthorityStale") =>
            "The saved project changed. Synchronize and review the Kotlin extraction again.",
        Some("kotlin.extractVariableSelectionUnsupported") =>
            "Select a complete expression in a saved Kotlin local initializer, return statement or call argument.",
        Some("kotlin.extractVariableEvaluationOrderUnproven") =>
            "RefactorKit could not prove that extraction preserves evaluation order.",
        Some("kotlin.inlineUsageCardinalityUnsupported") =>
            "Kotlin Inline Method requires one or more verified direct calls supported by the runtime.",
        Some("kotlin.inlineCallableReferenceUnsupported") =>
            "RefactorKit cannot inline the function while a Kotlin callable reference could affect it.",
        Some("kotlin.inlineShapeUnsupported") =>
            "Select a private top-level Kotlin function with a supported integer expression body.",
        Some("kotlin.inlineArgumentBindingUnavailable") =>
            "RefactorKit could not verify the full Kotlin call and its argument binding.",
        Some("kotlin.inlineMethodAuthorityStale") =>
            "The saved project changed. Synchronize and review the Kotlin inlining again.",
        Some("kotlin.inlineVariableUsageCountUnsupported") =>
            "This Kotlin local must have at least one verified read before it can be inlined.",
        Some("kotlin.inlineVariableEvaluationOrderUnproven") =>
            "RefactorKit could not prove that inlining preserves evaluation order.",
        Some("kotlin.reorderParametersEvaluationOrderUnproven") =>
            "RefactorKit could not prove that reordering preserves argument evaluation order.",
        code if matches!(edit, SavedEdit::ReorderParameters) => reorder_refusal(code),
        code if matches!(edit, SavedEdit::AddParameter) => add_parameter_refusal(code),
        code if matches!(edit, SavedEdit::RemoveParameter) => remove_parameter_refusal(code),
        code if matches!(edit, SavedEdit::ChangeParameterType) => change_parameter_type_refusal(code),
        Some("jvm.renameExternalConsumerApprovalRequired") if matches!(edit, SavedEdit::ChangeReturnType) =>
            "Approve the public JVM signature change before reviewing this return type.",
        Some("kotlin.changeReturnTypeJavaCallersUnavailable") =>
            "RefactorKit could not verify the Kotlin and Java callers in the owning production module.",
        Some("kotlin.changeIntToLongReturnTargetUnsupported") if narrow_return =>
            "Select a supported saved Kotlin function that returns Long.",
        Some("kotlin.changeIntToLongReturnTargetUnsupported") =>
            "Select a supported saved Kotlin function that returns Int.",
        Some("kotlin.changeIntToLongReturnBindingChanged") =>
            "RefactorKit could not verify the new result type and all retained caller bindings.",
        Some("kotlin.changeIntToLongReturnAuthorityStale") =>
            "The saved project changed. Synchronize and review the Kotlin return type again.",
        _ => "RefactorKit could not preview this saved Kotlin edit.",
    }.into())?;
    if matches!(edit, SavedEdit::ChangeReturnType) && !public_return && plan["affectedFiles"] != json!([file]) {
        return Err("Review the public JVM signature change before editing Java callers.".into());
    }
    let mut preview = normalize_edit_preview(edit, request, file, &started, &mixed, &plan)?;
    if let FileEditSelection::Expression { new_name, .. } = &selection {
        preview["newName"] = json!(new_name);
    }
    if let FileEditSelection::Parameters { order, .. } = &selection {
        preview["order"] = json!(order);
    }
    if let FileEditSelection::AddedParameter {
        name,
        default_argument,
        ..
    } = &selection
    {
        preview["parameterName"] = json!(name);
        preview["defaultArgument"] = json!(default_argument);
    }
    if let FileEditSelection::NamedParameter { name, .. } = &selection {
        preview["parameterName"] = json!(name);
    }
    if matches!(edit, SavedEdit::Format) {
        let formatter = &plan["formatter"];
        let invalid = "RefactorKit did not attest the Kotlin formatter and project style.";
        let style = formatter["stylePath"]
            .as_str()
            .filter(|style| {
                style.len() <= 4096
                    && !style.chars().any(char::is_control)
                    && Path::new(style).file_name() == Some(std::ffi::OsStr::new(".editorconfig"))
                    && Path::new(style)
                        .components()
                        .all(|part| matches!(part, std::path::Component::Normal(_)))
            })
            .ok_or(invalid)?;
        if formatter["id"] != "ktlint-cli-1.5.0"
            || !hash(&formatter["sha256"])
            || !hash(&formatter["styleSha256"])
        {
            return Err(invalid.into());
        }
        preview["warnings"]
            .as_array_mut()
            .ok_or(invalid)?
            .insert(0, json!(format!("KtLint 1.5.0 uses {style}.")));
    }
    Ok(preview)
}

fn read_move_preview(
    session: &mut Session,
    request: &Request,
    file: &str,
    toolchain: Value,
    position: Position,
    target_package: &str,
) -> Result<Value, String> {
    let (started, mixed) = start_semantic(
        session,
        request,
        toolchain,
        "refactor.preview",
        MOVE_PREVIEW,
    )?;
    let mixed = mixed.ok_or(INVALID_MOVE)?;
    let generation = index_generation(session, &started["snapshotHash"])?;
    let plan = session_call_until_shutdown_detailed(
        session, "refactor.preview", json!({
            "operation": "moveDeclaration", "languageId": "kotlin",
            "sourceAuthority": {"kind": "saved-snapshot"},
            "kotlinMovePosition": {"path": file, "position": {"line": position.line, "character": position.character}},
            "arguments": {"targetPackage": target_package, "acceptExternalConsumerRisk": true},
            "expectedSnapshotHash": started["snapshotHash"],
            "semanticLease": started["semanticLease"], "expectedIndexGeneration": generation,
            "javaContext": mixed.authority,
        }), SavedEdit::Move.timeout(), &SHUTDOWN,
    ).map_err(|error| match error.rpc_refusal_code.as_deref() {
        Some("kotlin.moveFunctionCallableReferenceUnsupported") =>
            "RefactorKit cannot move a Kotlin function with callable-reference consumers.",
        Some("java.context.contextStale" | "java.context.snapshotStale") =>
            "The project changed. Synchronize and review the Kotlin move again.",
        _ => "RefactorKit could not verify this Kotlin move from the saved declaration.",
    })?;
    let mut preview =
        normalize_edit_preview(SavedEdit::Move, request, file, &started, &mixed, &plan)?;
    let (destination, callers) = move_paths(&plan, &session.root, file)?;
    preview["targetPackage"] = json!(target_package);
    preview["destination"] = json!(destination);
    preview["callers"] = json!(callers);
    Ok(preview)
}

fn move_paths(
    plan: &Value,
    root: &Path,
    source: &str,
) -> Result<(String, BTreeSet<String>), String> {
    if !source.ends_with(".kt") {
        return Err(INVALID_MOVE.into());
    }
    let rows = plan["structuredDiff"]
        .as_array()
        .filter(|rows| rows.len() <= 64)
        .ok_or(INVALID_MOVE)?;
    let path = |value: &Value| -> Result<String, String> {
        let path = value
            .as_str()
            .filter(|path| path.ends_with(".kt") || path.ends_with(".java"))
            .ok_or(INVALID_MOVE)?;
        safe_path(path, root).map_err(|_| INVALID_MOVE.into())
    };
    let mut destination = None;
    let mut callers = BTreeSet::new();
    for row in rows {
        let old = path(&row["path"])?;
        match row["type"].as_str() {
            Some("renameFile") if old == source && destination.is_none() => {
                let new = path(&row["newPath"])?;
                if !new.ends_with(".kt")
                    || new == source
                    || Path::new(&new).file_name() != Path::new(source).file_name()
                {
                    return Err(INVALID_MOVE.into());
                }
                destination = Some(new);
            }
            Some("modifyFile") if old == source => {}
            Some("modifyFile") if callers.insert(old.clone()) => {}
            _ => return Err(INVALID_MOVE.into()),
        }
    }
    let destination = destination.ok_or(INVALID_MOVE)?;
    callers.remove(&destination);
    let expected = std::iter::once(source.to_owned())
        .chain(std::iter::once(destination.clone()))
        .chain(callers.iter().cloned())
        .collect::<BTreeSet<_>>();
    let affected = plan["affectedFiles"].as_array().ok_or(INVALID_MOVE)?;
    if affected.len() != expected.len()
        || affected
            .iter()
            .map(path)
            .collect::<Result<BTreeSet<_>, _>>()?
            != expected
    {
        return Err(INVALID_MOVE.into());
    }
    Ok((destination, callers))
}

fn normalize_edit_preview(
    edit: SavedEdit,
    request: &Request,
    file: &str,
    started: &Value,
    mixed: &MixedContext,
    plan: &Value,
) -> Result<Value, String> {
    let invalid = "RefactorKit did not return a complete managed Kotlin edit preview.";
    let warnings = plan["warnings"]
        .as_array()
        .filter(|items| {
            items.len() <= 16
                && items.iter().all(|warning| {
                    warning
                        .as_str()
                        .is_some_and(|message| !message.is_empty() && message.len() <= 2048)
                })
        })
        .ok_or(invalid)?;
    let diagnostics = edit_diagnostics(
        edit,
        &plan["diagnosticsAfterPreview"],
        EditDiagnosticPhase::Preview,
    )
    .ok_or(invalid)?;
    let public_rename = matches!(edit, SavedEdit::Rename) && plan["renameScope"] == "public-jvm";
    let allow_kotlin_callers = matches!(edit, SavedEdit::ChangeReturnType) && mixed.public_return_type_local_kotlin_callers;
    let mixed_callers = (matches!(edit, SavedEdit::ChangeParameterType) && mixed.change_parameter_type_java_callers
        || matches!(edit, SavedEdit::ChangeReturnType) && mixed.public_return_type_java_callers)
        && path_set(&plan["affectedFiles"]).is_some_and(|paths| {
            paths.len() > 1 && paths.iter().all(|path| {
                *path == file || path.ends_with(".java") || allow_kotlin_callers && path.ends_with(".kt")
            })
        });
    if plan["operation"] != edit.operation()
        || plan["status"] != "PREVIEW"
        || plan["managedWriteAuthority"] != "managed-stable"
        || plan["snapshot"]["hash"] != started["snapshotHash"]
        || plan["snapshot"]["validatedOnApply"] != true
        || plan["contextHash"] != mixed.authority["expectedContextHash"]
        || plan["diffTruncated"] != false
        || plan["diffTruncationReasons"] != json!([])
        || (matches!(edit, SavedEdit::Rename) && !public_rename && !warnings.is_empty())
        || (!matches!(edit, SavedEdit::Move) && !public_rename && !mixed_callers
            && (plan["affectedFiles"] != json!([file])
                || plan["structuredDiff"] != json!([{"type": "modifyFile", "path": file}])))
    {
        return Err(invalid.into());
    }
    let test_scope = saved_edit_test_scope(plan).ok_or(invalid)?;
    if (public_rename || mixed_callers) && (test_scope || !managed_modified_paths(plan, file)) {
        return Err(invalid.into());
    }
    let property_rename = matches!(edit, SavedEdit::Rename) && plan["renameTargetKind"] == "property";
    let type_alias_rename = matches!(edit, SavedEdit::Rename) && plan["renameTargetKind"] == "typeAlias";
    if type_alias_rename
        && (!plan["renameScope"].is_null()
            || !mixed.private_type_alias_rename[usize::from(test_scope)])
    {
        return Err(invalid.into());
    }
    let function_kind = if matches!(edit, SavedEdit::Rename) {
        match plan["functionDeclarationKind"].as_str() {
            Some("member")
                if plan["renameTargetKind"] == "function"
                    && plan.get("jvmCallableBindings").is_none()
                    && (public_rename || if test_scope { mixed.test_private_member_function_rename } else { mixed.private_member_function_rename }) =>
                Some("member"),
            Some("top-level-extension")
                if (public_rename || if test_scope {
                    mixed.test_private_extension_function_rename
                } else { mixed.private_extension_function_rename })
                    && (public_rename || plan["renameScope"].is_null())
                    && extension_rename_new_name(plan).is_some() =>
                Some("top-level-extension"),
            None if plan.get("functionDeclarationKind").is_none() && plan.get("jvmCallableBindings").is_none() => None,
            _ => return Err(invalid.into()),
        }
    } else { None };
    if plan.get("propertyDelegateKind").is_some()
        && (!matches!(edit, SavedEdit::Rename)
            || !standard_lazy_rename_metadata(plan)
            || !mixed.private_standard_lazy_rename[usize::from(test_scope)])
    {
        return Err(invalid.into());
    }
    if plan.get("provenCallableReferenceTokenCount").is_some()
        && (!matches!(edit, SavedEdit::Rename) || !property_rename || public_rename
            || !plan["provenCallableReferenceTokenCount"].as_u64().is_some_and(|count| count > 0)
            || !mixed.private_property_callable_rename[usize::from(test_scope)])
    {
        return Err(invalid.into());
    }
    if public_rename && property_rename {
        if !public_jvm_property_metadata(plan) {
            return Err(invalid.into());
        }
    } else if matches!(edit, SavedEdit::Rename)
        && (property_rename || plan.get("propertyDeclarationKind").is_some() || plan.get("propertyMutability").is_some()
            || plan.get("provenReadWriteTokenCount").is_some() || plan.get("provenNamedArgumentTokenCount").is_some())
    {
        let kind = PrivatePropertyRename::from_plan(plan).ok_or(invalid)?;
        if !property_rename
            || public_rename
            || !mixed.private_property_renames.contains(&(kind, test_scope))
        {
            return Err(invalid.into());
        }
    }
    if test_scope
        && (!edit
            .test_capabilities()
            .is_some_and(|(feature, _)| mixed.test_features.contains(&feature))
            || !matches!(
                plan["javaEvidence"].as_str(),
                Some("saved-main-source-classes" | "attested-main-output")
            ))
    {
        return Err(invalid.into());
    }
    let plan_id = plan["planId"]
        .as_str()
        .filter(|value| {
            value.starts_with("plan-")
                && value.len() <= 128
                && value
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
        })
        .ok_or(invalid)?;
    let diff = plan["renderedDiff"]
        .as_str()
        .filter(|diff| !diff.is_empty() && diff.len() <= 512 * 1024)
        .ok_or(invalid)?;
    let warnings = warnings
        .iter()
        .filter_map(Value::as_str)
        .chain(diagnostics)
        .collect::<Vec<_>>();
    let mut preview = json!({
        "operation": edit.operation(), "requestId": request.request_id, "path": request.path,
        "planId": plan_id, "diff": diff, "warnings": warnings, "snapshotHash": started["snapshotHash"],
        "contextHash": mixed.authority["expectedContextHash"],
        "toolchainProjectionHash": started["toolchainProjectionHash"],
    });
    if test_scope {
        preview["sourceSetKind"] = json!("test");
    }
    if mixed_callers {
        preview["affectedFiles"] = plan["affectedFiles"].clone();
    }
    if type_alias_rename {
        preview["renameTargetKind"] = json!("typeAlias");
    }
    if public_rename {
        preview["renameScope"] = json!("public-jvm");
        if let Some(kind) = plan.get("renameTargetKind") {
            preview["renameTargetKind"] = kind.clone();
        }
        preview["affectedFiles"] = plan["affectedFiles"].clone();
    }
    if property_rename {
        preview["renameTargetKind"] = json!("property");
        preview["propertyDeclarationKind"] = plan["propertyDeclarationKind"].clone();
        preview["propertyMutability"] = plan["propertyMutability"].clone();
        if let Some(delegate) = plan.get("propertyDelegateKind") {
            preview["propertyDelegateKind"] = delegate.clone();
        }
        if public_rename {
            preview["jvmAccessorBindings"] = plan["jvmAccessorBindings"].clone();
            if let Some(scope) = plan.get("downstreamMainScope") {
                preview["downstreamMainScope"] = scope.clone();
            }
        }
        for key in ["provenReadWriteTokenCount", "provenNamedArgumentTokenCount", "provenCallableReferenceTokenCount"] {
            if let Some(count) = plan.get(key) {
                preview[key] = count.clone();
            }
        }
    }
    if let Some(kind) = function_kind {
        preview["renameTargetKind"] = json!("function");
        preview["functionDeclarationKind"] = json!(kind);
        if kind == "top-level-extension" {
            preview["jvmCallableBindings"] = plan["jvmCallableBindings"].clone();
            if test_scope {
                preview["javaEvidence"] = plan["javaEvidence"].clone();
            }
        }
    }
    Ok(preview)
}

fn valid_public_kotlin_extension_rename_descriptor(descriptor: &str) -> bool {
    matches!(
        descriptor,
        "(Ljava/lang/String;I)I"
            | "(Ljava/lang/String;ILkotlin/coroutines/Continuation;)Ljava/lang/Object;"
            | "(IILkotlin/coroutines/Continuation;)Ljava/lang/Object;"
    )
}

fn public_jvm_rename_features(plan: &Value) -> Option<(&'static str, &'static str)> {
    let kind = &plan["renameTargetKind"];
    if let Some(declaration_kind) = plan.get("functionDeclarationKind") {
        if kind != "function"
            || plan.get("downstreamMainScope").is_some()
            || !(plan["sourceSetKind"].is_null() || plan["sourceSetKind"] == "main")
        {
            return None;
        }
        return match declaration_kind.as_str() {
            Some("member") if plan.get("jvmCallableBindings").is_none() =>
                Some((PUBLIC_JVM_MEMBER_RENAME_PREVIEW, PUBLIC_JVM_MEMBER_RENAME_APPLY)),
            Some("top-level-extension")
                if plan["jvmCallableBindings"]["before"]["descriptor"]
                    .as_str()
                    .is_some_and(valid_public_kotlin_extension_rename_descriptor)
                    && extension_rename_new_name(plan).is_some() =>
                Some((PUBLIC_JVM_EXTENSION_RENAME_PREVIEW, PUBLIC_JVM_EXTENSION_RENAME_APPLY)),
            _ => None,
        };
    }
    match kind.as_str() {
        Some("function") => Some((PUBLIC_JVM_RENAME_PREVIEW, PUBLIC_JVM_RENAME_APPLY)),
        Some("type") => Some((PUBLIC_JVM_TYPE_RENAME_PREVIEW, PUBLIC_JVM_TYPE_RENAME_APPLY)),
        Some("property") if plan.get("downstreamMainScope").is_some() => Some((
            DOWNSTREAM_PUBLIC_JVM_PROPERTY_RENAME_PREVIEW, DOWNSTREAM_PUBLIC_JVM_PROPERTY_RENAME_APPLY,
        )),
        Some("property") => Some((PUBLIC_JVM_PROPERTY_RENAME_PREVIEW, PUBLIC_JVM_PROPERTY_RENAME_APPLY)),
        // The first function-only runtime did not include the kind.
        None if kind.is_null() => Some((PUBLIC_JVM_RENAME_PREVIEW, PUBLIC_JVM_RENAME_APPLY)),
        _ => None,
    }
}

fn public_jvm_property_metadata(plan: &Value) -> bool {
    if plan.get("propertyDelegateKind").is_some()
        || plan["propertyDeclarationKind"] != "top-level"
        || !(plan["sourceSetKind"].is_null() || plan["sourceSetKind"] == "main")
        || plan.get("provenReadWriteTokenCount").is_some()
        || plan.get("provenNamedArgumentTokenCount").is_some()
        || plan.get("downstreamMainScope").is_some_and(|scope| !valid_main_dependency_scope(scope))
    {
        return false;
    }
    let expected: &[(&str, &str)] = match plan["propertyMutability"].as_str() {
        Some("val") => &[("getter", "()I")],
        Some("var") => &[("getter", "()I"), ("setter", "(I)V")],
        _ => return false,
    };
    let Some(bindings) = plan["jvmAccessorBindings"].as_array().filter(|rows| rows.len() == expected.len()) else {
        return false;
    };
    let valid_name = |value: &Value| value.as_str().is_some_and(|name|
        !name.is_empty() && name.len() <= 512 && !name.chars().any(char::is_control));
    let owner = &bindings[0]["ownerBinaryName"];
    valid_name(owner) && expected.iter().all(|(role, descriptor)| {
        bindings.iter().any(|binding| {
            binding["role"] == *role
                && binding["descriptor"] == *descriptor
                && binding["ownerBinaryName"] == *owner
                && valid_name(&binding["memberName"])
                && valid_name(&binding["newMemberName"])
                && binding["memberName"] != binding["newMemberName"]
        })
    })
}

fn path_set(value: &Value) -> Option<BTreeSet<&str>> {
    let paths = value.as_array()?;
    let unique = paths.iter().map(Value::as_str).collect::<Option<BTreeSet<_>>>()?;
    (unique.len() == paths.len()).then_some(unique)
}

fn managed_modified_paths(plan: &Value, file: &str) -> bool {
    path_set(&plan["affectedFiles"]).is_some_and(|paths| {
        !paths.is_empty() && paths.len() <= MAX_RENAME_FILES && paths.contains(file)
            && paths.iter().all(|path| path.ends_with(".kt") || path.ends_with(".java"))
            && plan["structuredDiff"].as_array().is_some_and(|diff| {
                diff.len() == paths.len() && diff.iter().map(|row| {
                    (row["type"] == "modifyFile" && row["newPath"].is_null())
                        .then(|| row["path"].as_str()).flatten()
                }).collect::<Option<BTreeSet<_>>>().as_ref() == Some(&paths)
            })
    })
}

fn valid_main_dependency_scope(scope: &Value) -> bool {
    [
        "buildModelProviderId",
        "ownerModuleId",
        "ownerSourceSetId",
        "consumerModuleId",
        "javaSourceSetId",
        "kotlinSourceSetId",
    ]
    .iter()
    .all(|key| {
        scope[*key].as_str().is_some_and(|value| {
            !value.trim().is_empty() && !value.chars().any(char::is_control)
        })
    })
        && scope["ownerModuleId"] != scope["consumerModuleId"]
}

fn downstream_kotlin_property_name(result: &Value) -> Option<&str> {
    kotlin_property_definition_name(&result["kotlinPropertyIdentity"]).filter(|_| {
        result["propertyDeclarationKind"] == "top-level"
            && matches!(result["propertyMutability"].as_str(), Some("val" | "var"))
            && result.get("jvmIdentity").is_none()
            && valid_main_dependency_scope(&result["downstreamMainScope"])
    })
}

fn saved_property_access(kind: &Value, result: &Value) -> bool {
    kind == "read" || (kind == "write" && result["propertyMutability"] == "var")
}

pub(super) fn verify_downstream_property_definition(
    result: &Value,
    path: &str,
    saved: &str,
    start: &Position,
    end: &Position,
) -> Result<(), String> {
    let invalid = "RefactorKit returned an invalid upstream Kotlin property definition.";
    let name = downstream_kotlin_property_name(result).ok_or(invalid)?;
    if result["definitionOrigin"] != "upstream-kotlin-source"
        || !path.ends_with(".kt")
        || !saved_property_access(&result["accessKind"], result)
        || !definition_range_matches_name(saved, start, end, name)
    {
        return Err(invalid.into());
    }
    verify_definition_digest(result, path, saved)
}

pub(super) fn verify_saved_java_kotlin_property_definition(
    result: &Value,
    path: &str,
    saved: &str,
    start: &Position,
    end: &Position,
) -> Result<(), String> {
    if result["definitionOrigin"] == "upstream-kotlin-source" {
        return verify_downstream_property_definition(result, path, saved, start, end);
    }
    let invalid = "RefactorKit returned an invalid local Kotlin property definition.";
    let identity = &result["kotlinPropertyIdentity"];
    let name = kotlin_property_definition_name(identity).ok_or(invalid)?;
    if result["definitionOrigin"] != "local-kotlin-source"
        || result["propertyDeclarationKind"] != "top-level"
        || !matches!(result["propertyMutability"].as_str(), Some("val" | "var"))
        || identity["descriptor"] != "I"
        || result.get("jvmIdentity").is_some()
        || result.get("downstreamMainScope").is_some()
        || !path.ends_with(".kt")
        || !saved_property_access(&result["accessKind"], result)
        || !definition_range_matches_name(saved, start, end, name)
    {
        return Err(invalid.into());
    }
    verify_definition_digest(result, path, saved)
}

pub(super) const SAVED_NAMED_FUNCTION_REFERENCES: &str = "mixedJvmSavedKotlinNamedFunctionReferences";
pub(super) const DRAFT_NAMED_FUNCTION_REFERENCES: &str = "mixedJvmDraftKotlinNamedFunctionReferences";
pub(super) const SAVED_JVM_STATIC_COMPANION_REFERENCES: &str =
    "mixedJvmSavedJvmStaticCompanionFunctionReferences";

pub(super) fn jvm_static_reference_name(result: &Value) -> Option<&str> {
    if result["sourceSetKind"] != "main"
        || result["completeness"] != "partial"
        || result["complete"] != false
        || result.get("downstreamMainScope").is_some()
        || result.get("jvmStaticBridgeIdentity").is_none()
        || result["sameModuleKotlinTestsAnalyzed"] == true
        || !valid_draft_companion_function(result, true, false)
    {
        return None;
    }
    result["jvmIdentity"]["memberName"].as_str()
}

pub(super) fn local_java_method_reference_name(result: &Value) -> Option<&str> {
    if result["sourceSetKind"] != "main" {
        return None;
    }
    java_method_reference_name(result)
}

pub(super) fn java_method_reference_name(result: &Value) -> Option<&str> {
    let identity = &result["jvmIdentity"];
    let descriptor = identity["descriptor"].as_str()?;
    if !matches!(result["sourceSetKind"].as_str(), Some("main" | "test"))
        || result["completeness"] != "partial" || result["complete"] != false
        || identity["kind"] != "callable"
        || !identity["ownerBinaryName"].as_str().is_some_and(kotlin_binding_name)
        || !descriptor.strip_prefix('(').and_then(|value| value.split_once(')'))
            .is_some_and(|(_, return_type)| !return_type.is_empty())
        || descriptor.chars().any(char::is_control)
        || [
            "sameModuleSavedJavaCallersAnalyzed", "sameModuleJavaDraftCallersAnalyzed",
            "sameModuleMixedDraftCallersAnalyzed", "jvmStaticBridgeIdentity",
            "functionDeclarationKind", "propertyMutability", "downstreamMainScope",
            "draftMainDependencyScope", "sameModuleKotlinTestsAnalyzed",
        ].iter().any(|key| result.get(*key).is_some())
    {
        return None;
    }
    identity["memberName"].as_str()
        .filter(|name| !name.starts_with('<') && kotlin_binding_name(name))
}

pub(super) fn jvm_reference_source_name<'a>(
    row: &'a Value,
    member_name: Option<&'a str>,
    allow_alias: bool,
) -> Result<Option<&'a str>, String> {
    match row.get("sourceName") {
        None => Ok(member_name),
        Some(name) if allow_alias && member_name.is_some()
            && row["path"].as_str().is_some_and(|path| path.ends_with(".kt")) =>
        {
            name.as_str()
                .filter(|name| Some(*name) != member_name && kotlin_binding_name(name))
                .map(Some)
                .ok_or_else(|| INVALID_KOTLIN_NAVIGATION.into())
        }
        Some(_) => Err(INVALID_KOTLIN_NAVIGATION.into()),
    }
}

pub(super) fn verify_jvm_reference_token(
    name: &str,
    path: &str,
    saved: &str,
    start: &Position,
    end: &Position,
) -> Result<(), String> {
    if !(path.ends_with(".kt") || path.ends_with(".java"))
        || !definition_range_matches_name(saved, start, end, name)
    {
        return Err("A JVM usage does not match its source text.".into());
    }
    Ok(())
}

pub(super) fn verify_saved_java_kotlin_type_definition(
    result: &Value,
    path: &str,
    text: &str,
    start: &Position,
    end: &Position,
) -> Result<(), String> {
    let invalid = "RefactorKit returned an invalid saved Kotlin type definition.";
    let identity = &result["jvmIdentity"];
    let owner = identity["ownerBinaryName"].as_str().filter(|owner| kotlin_binding_name(owner) && !owner.contains('$'))
        .ok_or(invalid)?;
    let name = owner.rsplit('.').next().ok_or(invalid)?;
    let local = result["definitionOrigin"] == "local-kotlin-source";
    let valid_scope = if local {
        result.get("downstreamMainScope").is_none()
    } else {
        result["definitionOrigin"] == "upstream-kotlin-source"
            && valid_main_dependency_scope(&result["downstreamMainScope"])
    };
    let valid_identity = match identity["kind"].as_str() {
        Some("type") => identity["memberName"] == "" &&
            identity["descriptor"] == format!("L{};", owner.replace('.', "/")),
        Some("callable") => identity["memberName"] == "<init>"
            && (identity["descriptor"] == "(I)V" || local && identity["descriptor"] == "()V"),
        _ => false,
    };
    if !valid_scope
        || result["typeDeclarationKind"] != "top-level"
        || !valid_identity || !path.ends_with(".kt") || !definition_range_matches_name(text, start, end, name)
    {
        return Err(invalid.into());
    }
    verify_definition_digest(result, path, text)
}

pub(super) fn verify_saved_java_kotlin_function_definition(
    result: &Value,
    path: &str,
    text: &str,
    start: &Position,
    end: &Position,
) -> Result<(), String> {
    let invalid = "RefactorKit returned an invalid saved Kotlin function definition.";
    let identity = &result["jvmIdentity"];
    let name = identity["memberName"].as_str().filter(|name| kotlin_binding_name(name)).ok_or(invalid)?;
    let descriptor = identity["descriptor"].as_str().ok_or(invalid)?;
    let valid_scope = match (result["definitionOrigin"].as_str(), result["functionDeclarationKind"].as_str()) {
        (Some("upstream-kotlin-source"), None) => matches!(
            (result.get("transitiveKotlinFunctionDefinition"), result.get("upstreamKotlinMethodReferenceDefinition")),
            (Some(Value::Bool(true)), None) | (None, Some(Value::Bool(true)))
        ) && result.get("functionDeclarationKind").is_none() && result.get("downstreamMainScope").is_none(),
        (Some("upstream-kotlin-draft"), None) => result["upstreamKotlinMethodReferenceDefinition"] == true
            && result.get("transitiveKotlinFunctionDefinition").is_none()
            && result.get("functionDeclarationKind").is_none()
            && result.get("downstreamMainScope").is_none(),
        (Some("upstream-kotlin-source"), Some("top-level")) => valid_main_dependency_scope(&result["downstreamMainScope"]),
        (Some("local-kotlin-source"), Some("top-level" | "member")) => result.get("downstreamMainScope").is_none(),
        (Some("local-kotlin-draft"), Some("top-level")) => result["sourceSetKind"] == "test"
            && result.get("downstreamMainScope").is_none(),
        (Some("local-kotlin-source"), Some("top-level-extension")) =>
            result.get("downstreamMainScope").is_none() && valid_public_kotlin_extension_rename_descriptor(descriptor),
        _ => false,
    };
    if !valid_scope
        || identity["kind"] != "callable"
        || !identity["ownerBinaryName"].as_str().is_some_and(kotlin_binding_name)
        || descriptor.len() > 512 || descriptor.chars().any(char::is_control)
        || !descriptor.strip_prefix('(').and_then(|value| value.split_once(')'))
            .is_some_and(|(_, return_type)| !return_type.is_empty())
        || !path.ends_with(".kt") || !definition_range_matches_name(text, start, end, name)
    {
        return Err(invalid.into());
    }
    verify_definition_digest(result, path, text)
}

pub(super) fn verify_named_kotlin_function_definition(
    result: &Value,
    path: &str,
    text: &str,
    start: &Position,
    end: &Position,
    destination_is_captured: bool,
) -> Result<(), String> {
    let invalid = "RefactorKit returned an invalid Kotlin function definition.";
    let names = named_kotlin_function_names(result).ok_or(invalid)?;
    let origin = match result.get("transitiveKotlinFunctionDefinition") {
        Some(Value::Bool(true)) if !destination_is_captured => "upstream-kotlin-source",
        None if destination_is_captured => "local-kotlin-draft",
        None => "local-kotlin-source",
        _ => return Err(invalid.into()),
    };
    if result["definitionOrigin"] != origin
        || !path.ends_with(".kt")
        || !definition_range_matches_name(text, start, end, names.0)
    {
        return Err(invalid.into());
    }
    verify_definition_digest(result, path, text)
}

fn named_kotlin_function_names(result: &Value) -> Option<(&str, &str)> {
    let identity = &result["jvmIdentity"];
    let source = result["kotlinSourceName"].as_str().filter(|name| kotlin_binding_name(name))?;
    let member = identity["memberName"].as_str().filter(|name| *name != source && kotlin_binding_name(name))?;
    let descriptor = identity["descriptor"].as_str()?;
    if ["jvmStaticBridgeIdentity", "kotlinPropertyIdentity", "functionDeclarationKind", "downstreamMainScope"]
        .iter().any(|key| result.get(*key).is_some())
        || identity["kind"] != "callable"
        || !identity["ownerBinaryName"].as_str().is_some_and(kotlin_binding_name)
        || descriptor.len() > 512
        || descriptor.chars().any(char::is_control)
        || !descriptor.strip_prefix('(').and_then(|value| value.split_once(')'))
            .is_some_and(|(_, return_type)| !return_type.is_empty())
    {
        return None;
    }
    Some((source, member))
}

pub(super) fn named_kotlin_reference_names(result: &Value) -> Option<(&str, &str)> {
    if result["sourceSetKind"] != "main" || result["completeness"] != "partial"
        || result["complete"] != false || result.get("definitionOrigin").is_some()
        || result.get("sameModuleJavaMethodReferencesAnalyzed").is_some()
        || result["sameModuleKotlinTestsAnalyzed"] == true
    {
        return None;
    }
    named_kotlin_function_names(result)
}

pub(super) fn verify_jvm_static_companion_definition(
    result: &Value,
    path: &str,
    text: &str,
    start: &Position,
    end: &Position,
    destination_is_captured: bool,
) -> Result<(), String> {
    let invalid = "RefactorKit returned an invalid JVM static Kotlin companion definition.";
    let member = result["jvmIdentity"]["memberName"].as_str().ok_or(invalid)?;
    let origin = if destination_is_captured { "local-kotlin-draft" } else { "local-kotlin-source" };
    if result["definitionOrigin"] != origin
        || !path.ends_with(".kt")
        || result.get("jvmStaticBridgeIdentity").is_none()
        || result.get("downstreamMainScope").is_some()
        || !valid_draft_companion_function(result, true, false)
        || !definition_range_matches_name(text, start, end, member)
    {
        return Err(invalid.into());
    }
    verify_definition_digest(result, path, text)
}

fn read_references(
    session: &mut Session,
    request: &Request,
    project_file: &str,
    toolchain: Value,
    position: Position,
    cancelled: Option<&AtomicBool>,
) -> Result<Value, KotlinEditorReadError> {
    check_editor_cancellation(cancelled)?;
    let invalid = "RefactorKit returned invalid Kotlin references.";
    let (started, mixed) = start_semantic(
        session,
        request,
        toolchain,
        "intelligence.query",
        &[
            "mixedJvmReferences",
            "mixedJvmReferenceContentHashes",
            "referencesAtPosition",
            "snapshotBound",
            "semanticLease",
        ],
    )?;
    let mixed = mixed.ok_or(invalid)?;
    let mut params = json!({
        "requestId": request.request_id, "kind": "references", "languageId": "kotlin",
        "path": project_file, "position": {"line": position.line, "character": position.character},
        "expectedSnapshotHash": started["snapshotHash"], "semanticLease": started["semanticLease"],
        "sourceAuthority": {"kind": "saved-snapshot"}, "javaContext": mixed.authority,
        "includeDeclaration": false, "limit": MAX_REFERENCES,
    });
    if mixed.saved_named_function_references {
        params["includeSameModuleKotlinNamedFunction"] = json!(true);
    }
    if mixed.data_class_copy_argument_references {
        params["includeDataClassCopyArguments"] = json!(true);
    }
    if mixed.downstream_main_function_reference_graph && mixed.downstream_function_import_aliases {
        params["includeDownstreamKotlinFunctionAliases"] = json!(true);
    }
    if mixed.downstream_main_function_reference_graph && mixed.downstream_function_callable_references {
        params["includeDownstreamKotlinCallableReferences"] = json!(true);
    }
    if mixed.downstream_main_function_reference_graph && mixed.downstream_function_java_method_references {
        params["includeDownstreamJavaMethodReferences"] = json!(true);
    }
    let timeout = if mixed.downstream_main_type_reference_graph || mixed.downstream_main_function_reference_graph
        || mixed.saved_local_java_method_references || mixed.saved_test_local_java_method_references
    {
        KOTLIN_DRAFT_WORKER_TIMEOUT
    } else {
        TIMEOUT
    };
    let result = kotlin_editor_query(session, params, timeout, Some(&mixed), cancelled)?;
    if result["schemaVersion"] != 1
        || result["requestId"] != request.request_id
        || result["snapshotHash"] != started["snapshotHash"]
        || result["kind"] != "references"
    {
        return Err(invalid.into());
    }
    if result["status"] != "ready" {
        return Err(kotlin_refusal(result["error"]["code"].as_str())
            .unwrap_or("RefactorKit could not find usages for the saved Kotlin cursor.")
            .into());
    }
    let authority = &result["sourceAuthority"];
    if result["evidence"] != "compiler"
        || !hash(&result["provenanceHash"])
        || !hash(&result["providerSnapshotHash"])
        || result["contextHash"] != mixed.authority["expectedContextHash"]
        || result["contextSchemaVersion"] != mixed.authority["contextSchemaVersion"]
        || result["platformIdentities"] != mixed.platform_identities
        || authority["kind"] != "saved-snapshot"
        || authority["path"] != project_file
        || authority["contentSha256"] != digest(request.text.as_bytes())
    {
        return Err(invalid.into());
    }
    let (rows, total, truncated) = reference_rows(&result)?;
    let copy_argument_name = data_class_copy_argument_name(&result, mixed.data_class_copy_argument_references)?;
    let test_scope = result["sourceSetKind"] == "test";
    let test_main_analyzed = verified_test_main_reference_scope(&result, &mixed, "kotlin-k2-fir-usages-v1")?;
    let supports_local_java = if test_scope {
        mixed.saved_test_local_java_method_references
    } else {
        mixed.saved_local_java_method_references
    };
    let java_method_name = match result.get("sameModuleJavaMethodReferencesAnalyzed") {
        None => None,
        Some(Value::Bool(true)) if supports_local_java
            && ["kotlinPropertyIdentity", "kotlinSourceName",
                "sameSourceSetObjectAliasPropertyReferences"].iter().all(|key| result.get(*key).is_none()) =>
            Some(java_method_reference_name(&result).ok_or(invalid)?),
        Some(_) => return Err(invalid.into()),
    };
    let jvm_static_name = if result.get("jvmStaticBridgeIdentity").is_some()
        || result["functionDeclarationKind"] == "companion"
    {
        if !mixed.saved_jvm_static_companion_references {
            return Err(invalid.into());
        }
        Some(jvm_static_reference_name(&result).ok_or(invalid)?)
    } else {
        None
    };
    let named_function = if result.get("kotlinSourceName").is_some() {
        if !mixed.saved_named_function_references || test_scope {
            return Err(invalid.into());
        }
        Some(named_kotlin_reference_names(&result).ok_or(invalid)?)
    } else {
        None
    };
    let property_name = if result.get("kotlinPropertyIdentity").is_some() {
        if test_scope || !mixed.downstream_main_property_references {
            return Err(invalid.into());
        }
        Some(downstream_kotlin_property_name(&result).ok_or(invalid)?)
    } else {
        None
    };
    let object_alias_property = match result.get("sameSourceSetObjectAliasPropertyReferences") {
        None => false,
        Some(Value::Bool(true))
            if mixed.saved_object_alias_property_references
                && property_name.is_none()
                && named_function.is_none()
                && jvm_static_name.is_none()
                && result.get("downstreamMainScope").is_none()
                && result["sameModuleKotlinTestsAnalyzed"] != true =>
        {
            true
        }
        Some(_) => return Err(invalid.into()),
    };
    let downstream_main_analyzed = match result.get("downstreamMainScope") {
        None => false,
        Some(scope)
            if !test_scope
                && (property_name.is_some() || mixed.downstream_main_type_references)
                && valid_main_dependency_scope(scope) =>
        {
            true
        }
        Some(_) => return Err(invalid.into()),
    };
    let downstream_function_name = match result.get("downstreamMainKotlinFunctionAnalyzed") {
        None => None,
        Some(Value::Bool(true)) if mixed.downstream_main_function_reference_graph
            && !downstream_main_analyzed && !object_alias_property && property_name.is_none()
            && named_function.is_none() && jvm_static_name.is_none() && java_method_name.is_none() =>
                Some(downstream_kotlin_function_name(&result).ok_or(invalid)?),
        Some(_) => return Err(invalid.into()),
    };
    let dependent_module_count = match result.get("downstreamMainScopes") {
        None if downstream_function_name.is_none() => None,
        None => return Err(invalid.into()),
        Some(scopes) if downstream_function_name.is_some() =>
            Some(verified_module_graph(scopes, 1).ok_or(invalid)?),
        Some(scopes) if java_method_name.is_some() && mixed.saved_java_method_downstream_references
            && !test_scope && !downstream_main_analyzed && jvm_static_name.is_none() =>
                Some(verified_java_method_dependent_module_count(scopes).ok_or(invalid)?),
        Some(scopes) if java_method_name.is_none() && mixed.downstream_main_type_reference_graph && !test_scope
            && !downstream_main_analyzed && property_name.is_none()
            && named_function.is_none() && jvm_static_name.is_none() && !object_alias_property
            && result.get("jvmIdentity").is_none() =>
                Some(verified_dependent_module_count(scopes).ok_or(invalid)?),
        Some(_) => return Err(invalid.into()),
    };
    let tests_analyzed = match (
        test_scope,
        mixed.main_to_test_references,
        result.get("sameModuleKotlinTestsAnalyzed"),
    ) {
        (true, _, None)
            if (mixed.test_source_references || java_method_name.is_some())
                && mixed.accepts_test_java_evidence(&result["javaEvidence"]) =>
        {
            None
        }
        (false, _, None) if java_method_name.is_some() => None,
        (false, true, Some(Value::Bool(analyzed))) => Some(*analyzed),
        (false, false, None) => None,
        _ => return Err(invalid.into()),
    };
    let hashes = result["referenceContentSha256"]
        .as_object()
        .ok_or(invalid)?;
    let prefix = request
        .path
        .strip_suffix(project_file)
        .filter(|prefix| prefix.is_empty() || prefix.ends_with('/'))
        .ok_or(invalid)?;
    let mut saved_files = BTreeMap::<String, String>::new();
    let mut locations = Vec::with_capacity(rows.len());
    let mut bytes = 0usize;
    for row in rows {
        let relative = row["path"]
            .as_str()
            .filter(|path| path.ends_with(".kt") || path.ends_with(".java"))
            .ok_or(invalid)?;
        let fingerprint = hashes
            .get(relative)
            .filter(|fingerprint| hash(fingerprint))
            .ok_or(invalid)?;
        if !saved_files.contains_key(relative) {
            let file = session.root.join(safe_path(relative, &session.root)?);
            let saved = read_saved_source(&file)?;
            if *fingerprint != digest(saved.as_bytes()) {
                return Err("A Kotlin reference file changed. Search for usages again.".into());
            }
            bytes += saved.len();
            if bytes > MAX_REFERENCE_SOURCE_BYTES {
                return Err("The returned Kotlin references span too much source text.".into());
            }
            saved_files.insert(relative.into(), saved);
        }
        let saved = &saved_files[relative];
        let range = &row["range"];
        let start: Position =
            serde_json::from_value(range["start"].clone()).map_err(|_| invalid)?;
        let end: Position = serde_json::from_value(range["end"].clone()).map_err(|_| invalid)?;
        if !valid_position(saved, &start)
            || !valid_position(saved, &end)
            || (start.line, start.character) >= (end.line, end.character)
        {
            return Err(invalid.into());
        }
        let mut location = json!({"path": format!("{prefix}{relative}"), "range": range});
        if row["accessKind"] == "copy-argument" {
            let name = copy_argument_name.ok_or(invalid)?;
            if !relative.ends_with(".kt") || !definition_range_matches_name(saved, &start, &end, name) {
                return Err(invalid.into());
            }
            location["accessKind"] = json!("copy-argument");
        }
        if let Some(name) = property_name {
            if !saved_property_access(&row["accessKind"], &result)
                || (relative.ends_with(".kt") && !definition_range_matches_name(saved, &start, &end, name))
            {
                return Err(invalid.into());
            }
            location["accessKind"] = row["accessKind"].clone();
        }
        if object_alias_property {
            if let Some(access) = saved_object_alias_property_access(row, relative)? {
                location["accessKind"] = access.clone();
            }
        }
        let reference_name = named_function
            .map(|(kotlin, java)| if relative.ends_with(".kt") { kotlin } else { java })
            .or(jvm_static_name).or(java_method_name).or(downstream_function_name);
        let token = jvm_reference_source_name(row, reference_name, java_method_name.is_some()
            || downstream_function_name.is_some() && mixed.downstream_function_import_aliases)?;
        if let Some(name) = token {
            verify_jvm_reference_token(name, relative, saved, &start, &end)?;
            if locations.contains(&location) {
                return Err(invalid.into());
            }
        }
        locations.push(location);
    }
    if hashes.len() != saved_files.len() {
        return Err(invalid.into());
    }
    let saved_files: BTreeMap<_, _> = saved_files
        .into_iter()
        .map(|(path, saved)| (format!("{prefix}{path}"), saved))
        .collect();
    let mut response = json!({"requestId": request.request_id, "path": request.path, "total": total,
        "truncated": truncated, "complete": false, "references": locations, "savedFiles": saved_files});
    if java_method_name.is_some() {
        response["sameModuleJavaMethodReferencesAnalyzed"] = json!(true);
    }
    if let Some(analyzed) = tests_analyzed {
        response["sameModuleKotlinTestsAnalyzed"] = json!(analyzed);
    }
    if let Some(count) = dependent_module_count {
        response["dependentMainModuleCount"] = json!(count);
    }
    if downstream_main_analyzed {
        response["downstreamMainAnalyzed"] = json!(true);
    }
    if test_scope {
        response["sourceSetKind"] = json!("test");
    }
    if test_main_analyzed {
        response["testMainDeclarationAnalyzed"] = json!(true);
    }
    Ok(response)
}

pub(super) fn downstream_kotlin_function_name(result: &Value) -> Option<&str> {
    let identity = &result["jvmIdentity"];
    let name = identity["memberName"].as_str()?;
    let descriptor = identity["descriptor"].as_str()?;
    if result["sourceSetKind"] != "main" || result["functionDeclarationKind"] != "top-level"
        || result["completeness"] != "partial" || result["complete"] != false
        || identity["kind"] != "callable"
        || !identity["ownerBinaryName"].as_str().is_some_and(kotlin_binding_name)
        || !kotlin_binding_name(name) || name.contains(['<', '>', '.', '/', ';', '['])
        || descriptor.len() > 512 || descriptor.chars().any(|character| character.is_whitespace() || character.is_control())
        || !descriptor.strip_prefix('(').and_then(|value| value.split_once(')'))
            .is_some_and(|(_, return_type)| !return_type.is_empty())
    {
        return None;
    }
    Some(name)
}

fn verified_dependent_module_count(value: &Value) -> Option<usize> {
    verified_module_graph(value, 2)
}

pub(super) fn verified_java_method_dependent_module_count(value: &Value) -> Option<usize> {
    verified_module_graph(value, 1)
}

fn verified_module_graph(value: &Value, minimum: usize) -> Option<usize> {
    let scopes = value.as_array().filter(|rows| rows.len() >= minimum)?;
    let owner = scopes[0]["ownerModuleId"].as_str()?;
    let valid_id = |value: &Value| value.as_str().is_some_and(|id|
        !id.trim().is_empty() && !id.chars().any(char::is_control));
    let mut consumers = BTreeSet::new();
    for scope in scopes {
        for field in ["buildModelProviderId", "ownerModuleId", "ownerSourceSetId", "consumerModuleId", "javaSourceSetId"] {
            if !valid_id(&scope[field]) {
                return None;
            }
        }
        let consumer = scope["consumerModuleId"].as_str()?;
        let compile = path_set(&scope["compileModuleIds"])?;
        if consumer == owner || !consumers.insert(consumer)
            || scope["ownerModuleId"] != owner
            || scope["ownerSourceSetId"] != scopes[0]["ownerSourceSetId"]
            || scope["buildModelProviderId"] != scopes[0]["buildModelProviderId"]
            || (!scope["kotlinSourceSetId"].is_null() && !valid_id(&scope["kotlinSourceSetId"]))
            || !compile.contains(owner) || compile.contains(consumer)
        {
            return None;
        }
    }
    for scope in scopes {
        if path_set(&scope["compileModuleIds"])?.iter().any(|id| *id != owner && !consumers.contains(id)) {
            return None;
        }
    }
    Some(consumers.len())
}

fn saved_object_alias_property_access<'a>(
    row: &'a Value,
    relative: &str,
) -> Result<Option<&'a Value>, &'static str> {
    if !relative.ends_with(".kt") {
        return Err(INVALID_KOTLIN_NAVIGATION);
    }
    match row.get("accessKind") {
        None => Ok(None),
        Some(kind) if matches!(kind.as_str(), Some("read" | "write" | "read-write")) => Ok(Some(kind)),
        Some(_) => Err(INVALID_KOTLIN_NAVIGATION),
    }
}

fn reference_rows(result: &Value) -> Result<(&[Value], u64, bool), String> {
    let invalid = INVALID_KOTLIN_NAVIGATION;
    let rows = result["references"]
        .as_array()
        .filter(|rows| rows.len() <= MAX_REFERENCES)
        .ok_or(invalid)?;
    let total = result["total"]
        .as_u64()
        .filter(|total| *total >= rows.len() as u64)
        .ok_or(invalid)?;
    let truncated = total > rows.len() as u64;
    if result["returned"] != rows.len()
        || result["truncated"] != truncated
        || result["completeness"] != "partial"
        || result["complete"] != false
    {
        return Err(invalid.into());
    }
    Ok((rows, total, truncated))
}

fn verified_test_main_reference_scope(result: &Value, mixed: &MixedContext, provider: &str) -> Result<bool, String> {
    let Some(marker) = result.get("testMainDeclarationAnalyzed") else { return Ok(false) };
    let invalid = INVALID_KOTLIN_NAVIGATION;
    if marker != true || !mixed.test_main_kotlin_references
        || result["providerId"] != provider || result["sourceSetKind"] != "test"
        || !mixed.accepts_test_java_evidence(&result["javaEvidence"])
        || ["sameModuleKotlinTestsAnalyzed", "downstreamMainScope", "downstreamMainScopes",
            "draftMainDependencyScope", "draftMainDependencyScopes", "sameModuleJavaMethodReferencesAnalyzed",
            "sameModuleJavaDraftCallersAnalyzed", "sameModuleSavedJavaCallersAnalyzed",
            "sameModuleMixedDraftCallersAnalyzed", "sameSourceSetObjectAliasPropertyReferences",
            "functionDeclarationKind", "jvmStaticBridgeIdentity", "kotlinSourceName",
            "kotlinPropertyIdentity", "propertyMutability",
        ].iter().any(|key| result.get(*key).is_some())
        || !reference_rows(result)?.0.iter().all(|row|
            row["path"].as_str().is_some_and(|path| path.ends_with(".kt")))
    {
        return Err(invalid.into());
    }
    Ok(true)
}

fn data_class_copy_argument_name(result: &Value, supported: bool) -> Result<Option<&str>, String> {
    let Some(name) = result.get("dataClassCopyArgumentName") else { return Ok(None) };
    if supported && ["jvmIdentity", "kotlinPropertyIdentity", "kotlinSourceName",
        "sameSourceSetObjectAliasPropertyReferences", "sameModuleJavaMethodReferencesAnalyzed",
        "downstreamMainScope", "downstreamMainScopes", "draftMainDependencyScope", "draftMainDependencyScopes",
        "testMainDeclarationAnalyzed", "jvmStaticBridgeIdentity"]
        .iter().all(|field| result.get(*field).is_none())
    {
        if let Some(name) = name.as_str().filter(|name| kotlin_binding_name(name)) {
            return Ok(Some(name));
        }
    }
    Err(INVALID_KOTLIN_NAVIGATION.into())
}

fn draft_references(
    root: &Path,
    request: &Request,
    project_file: &str,
    documents: &[Document],
    result: &Value,
    can_read_write: bool,
    can_include_copy_arguments: bool,
) -> Result<Value, String> {
    let invalid = INVALID_KOTLIN_NAVIGATION;
    let (rows, total, truncated) = reference_rows(result)?;
    let copy_argument_name = data_class_copy_argument_name(result, can_include_copy_arguments)?;
    let saved_kotlin_with_java_drafts = result["sameModuleJavaDraftCallersAnalyzed"] == true;
    let mixed_drafts = result["sameModuleMixedDraftCallersAnalyzed"] == true;
    let java_method = result["sameModuleJavaMethodReferencesAnalyzed"] == true;
    let named = if result.get("kotlinSourceName").is_some() {
        Some(named_kotlin_reference_names(result).ok_or(invalid)?)
    } else {
        None
    };
    let java_drafts = saved_kotlin_with_java_drafts || mixed_drafts || java_method;
    let downstream_function = result["downstreamMainKotlinFunctionAnalyzed"] == true;
    let member_name = if java_method {
        Some(java_method_reference_name(result).ok_or(invalid)?)
    } else if java_drafts || result["sameModuleSavedJavaCallersAnalyzed"] == true {
        Some(jvm_static_reference_name(result).ok_or(invalid)?)
    } else if downstream_function {
        Some(downstream_kotlin_function_name(result).ok_or(invalid)?)
    } else {
        None
    };
    let graph_type_name = if member_name.is_none() && result.get("draftMainDependencyScopes").is_some() {
        Some(kotlin_class_definition_name(&result["jvmIdentity"]).ok_or(invalid)?)
    } else {
        None
    };
    let hashes = result["referenceContentSha256"].as_object().ok_or(invalid)?;
    let mut sources = KotlinNavigationSources::new(root, &request.path, project_file, "Find Usages")?;
    // Treat the byte-identical Kotlin selection as saved only in the Java-only capture.
    sources.set_overlays(if saved_kotlin_with_java_drafts { &documents[1..] } else { documents });
    let mut locations = Vec::with_capacity(rows.len());
    for row in rows {
        let path = row["path"].as_str().ok_or(invalid)?;
        let fingerprint = hashes.get(path).ok_or(invalid)?;
        let scoped_name = named.map(|(kotlin, java)| if path.ends_with(".kt") { kotlin } else { java }).or(member_name);
        let scoped_name = scoped_name.or_else(|| graph_type_name.filter(|_| path.ends_with(".java")));
        let is_copy_argument = row["accessKind"] == "copy-argument";
        let token = if is_copy_argument {
            if !path.ends_with(".kt") || row.get("sourceName").is_some() {
                return Err(invalid.into());
            }
            Some(copy_argument_name.ok_or(invalid)?)
        } else {
            jvm_reference_source_name(row, scoped_name, java_method || downstream_function)?
        };
        let mut location = sources.checked_location_with_member(
            row, fingerprint, token, java_drafts || named.is_some() || downstream_function,
        )?;
        match (result["propertyMutability"] == "var", row.get("accessKind")) {
            (false, None) => {}
            (_, Some(kind)) if is_copy_argument => {
                location["accessKind"] = kind.clone();
            }
            (true, Some(kind)) if kind == "read" || kind == "write" || kind == "callable-reference" ||
                (can_read_write && kind == "read-write") => {
                location["accessKind"] = kind.clone();
            }
            _ => return Err(invalid.into()),
        }
        if scoped_name.is_some() && locations.contains(&location) {
            return Err(invalid.into());
        }
        locations.push(location);
    }
    let versions = std::mem::take(&mut sources.draft_versions);
    let saved_files = sources.into_saved_files();
    if hashes.len() != versions.len() + saved_files.len() {
        return Err(invalid.into());
    }
    let mut response = json!({"kind": "references", "requestId": request.request_id, "path": request.path,
        "version": documents[0].version, "total": total, "truncated": truncated, "complete": false,
        "references": locations, "savedFiles": saved_files, "draftVersions": versions});
    if result["sourceSetKind"] == "test" {
        response["sourceSetKind"] = json!("test");
    }
    if named.is_some() {
        let has_java = documents.iter().any(|document| document.path.ends_with(".java"));
        let has_kotlin_edit = documents[0].text != request.text
            || documents[1..].iter().any(|document| document.path.ends_with(".kt"));
        let coverage = if !has_java {
            "sameModuleSavedJavaCallersAnalyzed"
        } else if has_kotlin_edit {
            "sameModuleMixedDraftCallersAnalyzed"
        } else {
            "sameModuleJavaDraftCallersAnalyzed"
        };
        response[coverage] = json!(true);
    } else if java_method {
        response["sameModuleJavaMethodReferencesAnalyzed"] = json!(true);
    } else if mixed_drafts {
        response["sameModuleMixedDraftCallersAnalyzed"] = json!(true);
    } else if saved_kotlin_with_java_drafts {
        response["sameModuleJavaDraftCallersAnalyzed"] = json!(true);
    } else if result["sameModuleSavedJavaCallersAnalyzed"] == true {
        response["sameModuleSavedJavaCallersAnalyzed"] = json!(true);
    }
    Ok(response)
}

fn draft_navigation_refusal(query: KotlinNavigationQuery, result: &Value) -> String {
    match result["error"]["code"].as_str() {
        Some("kotlin.implementationsTargetUnsupported") =>
            "Select a Kotlin interface or class to find its implementations.".into(),
        Some("kotlin.typeHierarchyTargetUnsupported") =>
            "Select a Kotlin type declaration or reference to show its hierarchy.".into(),
        Some("kotlin.callHierarchyTargetUnsupported") =>
            "Select a Kotlin function declaration or call to show its call hierarchy.".into(),
        Some("kotlin.testDraftScopeUnavailable" | "kotlin.draftSourceSetScopeUnavailable") =>
            "Kotlin draft files must belong to the same module and source set as the selected file.".into(),
        Some("kotlin.draftAuthorityStale" | "intelligence.indexStale" | "intelligence.snapshotStale" | "intelligence.semanticLeaseStale") =>
            format!("The Kotlin project or drafts changed. Run {} again.", query.action()),
        _ => format!("{} is unavailable for these Kotlin drafts.", query.action()),
    }
}

fn draft_navigation_items<'a>(result: &'a Value, scope: &str) -> Result<(&'a [Value], bool), String> {
    let invalid = INVALID_KOTLIN_NAVIGATION;
    let items = result["items"]
        .as_array()
        .filter(|items| items.len() <= MAX_REFERENCES)
        .ok_or(invalid)?;
    let total = result["total"]
        .as_u64()
        .filter(|total| *total >= items.len() as u64)
        .ok_or(invalid)?;
    let truncated = total > items.len() as u64;
    if result["scope"] != scope
        || result["complete"] != false
        || result["completeness"] != "partial"
        || result["returned"] != items.len()
        || result["truncated"] != truncated
        || result["scopeComplete"] != !truncated
    {
        return Err(invalid.into());
    }
    Ok((items, !truncated))
}

fn draft_structural_navigation(
    root: &Path,
    request: &Request,
    project_file: &str,
    documents: &[Document],
    result: &Value,
    query: KotlinNavigationQuery,
) -> Result<Value, String> {
    let invalid = INVALID_KOTLIN_NAVIGATION;
    let (kind, scope) = match query {
        KotlinNavigationQuery::Implementations if result["targetKind"] == "type" =>
            ("implementations", KOTLIN_IMPLEMENTATIONS_SCOPE),
        KotlinNavigationQuery::TypeHierarchy if result["direction"] == "both" =>
            ("typeHierarchy", KOTLIN_TYPE_HIERARCHY_SCOPE),
        _ => return Err(invalid.into()),
    };
    let (items, scope_complete) = draft_navigation_items(result, scope)?;

    let mut sources = KotlinNavigationSources::new(root, &request.path, project_file, query.action())?;
    sources.set_overlays(documents);
    let provenance = &result["provenanceHash"];
    let provider = query.provider();
    let target = sources.checked_symbol(&result["root"], provider, provenance)?;
    let mut primary = Vec::with_capacity(items.len());
    let mut subtypes = Vec::new();
    for item in items {
        let group = match (query, item["relation"].as_str()) {
            (KotlinNavigationQuery::Implementations, Some("concreteType"))
            | (KotlinNavigationQuery::TypeHierarchy, Some("supertype")) => &mut primary,
            (KotlinNavigationQuery::TypeHierarchy, Some("subtype")) => &mut subtypes,
            _ => return Err(invalid.into()),
        };
        group.push(sources.checked_symbol(&item["symbol"], provider, provenance)?);
    }
    let versions = std::mem::take(&mut sources.draft_versions);
    let mut output = json!({
        "kind": kind, "requestId": request.request_id, "path": request.path,
        "version": documents[0].version, "scopeComplete": scope_complete,
        "draftVersions": versions, "savedFiles": sources.into_saved_files(),
    });
    if matches!(query, KotlinNavigationQuery::Implementations) {
        output["rootName"] = target["name"].clone();
        output["implementations"] = json!(primary);
    } else {
        output["root"] = target;
        output["supertypes"] = json!(primary);
        output["subtypes"] = json!(subtypes);
    }
    Ok(output)
}

fn draft_call_hierarchy(
    root: &Path,
    request: &Request,
    project_file: &str,
    documents: &[Document],
    incoming: &Value,
    outgoing: &Value,
) -> Result<Value, String> {
    let invalid = INVALID_KOTLIN_NAVIGATION;
    let root_id = incoming["root"]["id"].as_str().filter(|id| !id.is_empty()).ok_or(invalid)?;
    if incoming["direction"] != "incoming"
        || outgoing["direction"] != "outgoing"
        || incoming["targetScope"] != "kotlin-source-set"
        || outgoing["targetScope"] != "kotlin-source-set"
        || outgoing["root"]["id"] != root_id
        || incoming["root"]["symbolKind"] != "function"
        || outgoing["root"]["symbolKind"] != "function"
    {
        return Err(invalid.into());
    }
    let (_, incoming_complete) = draft_navigation_items(incoming, KOTLIN_CALL_HIERARCHY_SCOPE)?;
    let (_, outgoing_complete) = draft_navigation_items(outgoing, KOTLIN_CALL_HIERARCHY_SCOPE)?;
    let mut sources = KotlinNavigationSources::new(root, &request.path, project_file, "Show Call Hierarchy")?;
    sources.set_overlays(documents);
    let provider = KotlinNavigationQuery::CallHierarchy.provider();
    let root = sources.checked_symbol(&incoming["root"], provider, &incoming["provenanceHash"])?;
    if root != sources.checked_symbol(&outgoing["root"], provider, &outgoing["provenanceHash"])? {
        return Err(invalid.into());
    }
    let mut remaining_sites = 2000;
    let callers = checked_call_entries(&mut sources, incoming, provider, &mut remaining_sites)?;
    let callees = checked_call_entries(&mut sources, outgoing, provider, &mut remaining_sites)?;
    let versions = std::mem::take(&mut sources.draft_versions);
    Ok(json!({
        "kind": "callHierarchy", "requestId": request.request_id, "path": request.path,
        "version": documents[0].version, "root": root,
        "scopeComplete": incoming_complete && outgoing_complete,
        "callers": callers, "callees": callees,
        "draftVersions": versions, "savedFiles": sources.into_saved_files(),
    }))
}

const INVALID_KOTLIN_NAVIGATION: &str = "RefactorKit returned invalid Kotlin navigation results.";
const KOTLIN_IMPLEMENTATIONS_PROVIDER: &str = "kotlin-k2-fir-direct-implementations-v1";
const KOTLIN_IMPLEMENTATIONS_SCOPE: &str = "kotlin-source-set-direct-implementations";
const KOTLIN_TYPE_HIERARCHY_PROVIDER: &str = "kotlin-k2-fir-type-hierarchy-v1";
const KOTLIN_TYPE_HIERARCHY_SCOPE: &str = "kotlin-source-set-type-hierarchy";
const KOTLIN_CALL_HIERARCHY_SCOPE: &str = "kotlin-source-set-direct-calls";

fn kotlin_navigation_location(prefix: &str, path: &str, location: &Value, text: &str) -> Result<Value, String> {
    let invalid = INVALID_KOTLIN_NAVIGATION;
    let range = &location["range"];
    let start: Position =
        serde_json::from_value(range["start"].clone()).map_err(|_| invalid)?;
    let end: Position = serde_json::from_value(range["end"].clone()).map_err(|_| invalid)?;
    if !valid_position(text, &start)
        || !valid_position(text, &end)
        || (start.line, start.character) >= (end.line, end.character)
    {
        return Err(invalid.into());
    }
    Ok(json!({"path": format!("{}{path}", prefix), "range": {
        "start": {"line": start.line, "character": start.character},
        "end": {"line": end.line, "character": end.character}
    }}))
}

struct KotlinNavigationSources<'a> {
    project: &'a Path,
    prefix: &'a str,
    action: &'a str,
    files: BTreeMap<String, (String, String)>,
    overlays: BTreeMap<&'a str, (&'a Document, String)>,
    draft_versions: BTreeMap<String, u64>,
    bytes: usize,
}

impl<'a> KotlinNavigationSources<'a> {
    fn new(
        project: &'a Path,
        path: &'a str,
        project_file: &str,
        action: &'a str,
    ) -> Result<Self, String> {
        let prefix = path
            .strip_suffix(project_file)
            .filter(|prefix| prefix.is_empty() || prefix.ends_with('/'))
            .ok_or(INVALID_KOTLIN_NAVIGATION)?;
        Ok(Self {
            project,
            prefix,
            action,
            files: BTreeMap::new(),
            overlays: BTreeMap::new(),
            draft_versions: BTreeMap::new(),
            bytes: 0,
        })
    }

    fn set_overlays(&mut self, documents: &'a [Document]) {
        self.overlays = documents.iter()
            .map(|document| (document.path.as_str(), (document, digest(document.text.as_bytes()))))
            .collect();
    }

    fn checked_location(&mut self, location: &Value, sha256: &Value) -> Result<Value, String> {
        self.checked_location_with_member(location, sha256, None, false)
    }

    fn checked_location_with_member(
        &mut self,
        location: &Value,
        sha256: &Value,
        member_name: Option<&str>,
        allow_java_overlay: bool,
    ) -> Result<Value, String> {
        let invalid = INVALID_KOTLIN_NAVIGATION;
        let path = location["path"]
            .as_str()
            .filter(|path| path.ends_with(".kt") || (member_name.is_some() && path.ends_with(".java")))
            .ok_or(invalid)?;
        if !hash(sha256) {
            return Err(invalid.into());
        }
        let checked = |text: &str| {
            let location = kotlin_navigation_location(self.prefix, path, location, text)?;
            if let Some(name) = member_name {
                verify_jvm_reference_token(
                    name, path, text, &point(&location["range"]["start"])?,
                    &point(&location["range"]["end"])?,
                )?;
            }
            Ok(location)
        };
        if let Some((document, fingerprint)) = self.overlays.get(path) {
            if (!path.ends_with(".kt") && !allow_java_overlay) || sha256 != fingerprint {
                return Err(invalid.into());
            }
            let location = checked(&document.text)?;
            self.draft_versions.insert(format!("{}{path}", self.prefix), document.version);
            return Ok(location);
        }
        if !self.files.contains_key(path) {
            let text = read_saved_source(&self.project.join(safe_path(path, self.project)?))?;
            self.bytes += text.len();
            if self.bytes > MAX_REFERENCE_SOURCE_BYTES {
                return Err("The Kotlin navigation results span too much source text.".into());
            }
            self.files
                .insert(path.into(), (digest(text.as_bytes()), text));
        }
        let (fingerprint, text) = &self.files[path];
        if *sha256 != *fingerprint {
            return Err(format!(
                "A Kotlin result file changed. Run {} again.",
                self.action
            ));
        }
        checked(text)
    }

    fn checked_symbol(
        &mut self,
        symbol: &Value,
        provider: &str,
        provenance: &Value,
    ) -> Result<Value, String> {
        let invalid = INVALID_KOTLIN_NAVIGATION;
        if symbol["languageId"] != "kotlin"
            || symbol["providerId"] != provider
            || symbol["evidence"] != "compiler"
            || symbol["completeness"] != "semantic"
            || symbol["provenanceHash"] != *provenance
        {
            return Err(invalid.into());
        }
        let name = symbol["name"]
            .as_str()
            .filter(|name| {
                !name.is_empty() && name.len() <= 1024 && !name.chars().any(char::is_control)
            })
            .ok_or(invalid)?;
        let mut output = self.checked_location(&symbol["location"], &symbol["contentSha256"])?;
        output["name"] = json!(name);
        Ok(output)
    }

    fn into_saved_files(self) -> BTreeMap<String, String> {
        self.files
            .into_iter()
            .map(|(path, (_, text))| (format!("{}{path}", self.prefix), text))
            .collect()
    }
}

#[derive(Clone, Copy)]
enum KotlinNavigationQuery {
    Implementations,
    TypeHierarchy,
    CallHierarchy,
}

impl KotlinNavigationQuery {
    fn provider(self) -> &'static str {
        match self {
            Self::Implementations => KOTLIN_IMPLEMENTATIONS_PROVIDER,
            Self::TypeHierarchy => KOTLIN_TYPE_HIERARCHY_PROVIDER,
            Self::CallHierarchy => "kotlin-k2-fir-call-hierarchy-v1",
        }
    }

    fn action(self) -> &'static str {
        match self {
            Self::Implementations => "Find Implementations",
            Self::TypeHierarchy => "Show Type Hierarchy",
            Self::CallHierarchy => "Show Call Hierarchy",
        }
    }

    fn test_capability(self) -> &'static str {
        match self {
            Self::Implementations => "kotlinSavedTestImplementations",
            Self::TypeHierarchy => "kotlinSavedTestTypeHierarchy",
            Self::CallHierarchy => "kotlinSavedTestCallHierarchy",
        }
    }
}

fn read_saved_navigation(
    session: &mut Session,
    request: &Request,
    project_file: &str,
    toolchain: Value,
    position: Position,
    query: KotlinNavigationQuery,
    cancelled: Option<&AtomicBool>,
) -> Result<Value, KotlinEditorReadError> {
    check_editor_cancellation(cancelled)?;
    let (kind, feature, provider, scope, action) = match query {
        KotlinNavigationQuery::Implementations => (
            "implementations",
            "kotlinSavedSnapshotImplementations",
            KOTLIN_IMPLEMENTATIONS_PROVIDER,
            KOTLIN_IMPLEMENTATIONS_SCOPE,
            "Find Implementations",
        ),
        KotlinNavigationQuery::TypeHierarchy => (
            "typeHierarchy",
            "kotlinSavedSnapshotTypeHierarchy",
            KOTLIN_TYPE_HIERARCHY_PROVIDER,
            KOTLIN_TYPE_HIERARCHY_SCOPE,
            "Show Type Hierarchy",
        ),
        KotlinNavigationQuery::CallHierarchy => (
            "callHierarchy",
            "kotlinSavedSnapshotCallHierarchy",
            "kotlin-k2-fir-call-hierarchy-v1",
            KOTLIN_CALL_HIERARCHY_SCOPE,
            "Show Call Hierarchy",
        ),
    };
    let invalid = INVALID_KOTLIN_NAVIGATION;
    let (started, mixed) = start_semantic(
        session,
        request,
        toolchain,
        "intelligence.query",
        &[
            feature,
            "snapshotBound",
            "semanticLease",
            "mixedJvmJavaContext",
        ],
    )?;
    let mixed = mixed.ok_or(invalid)?;
    let generation = index_generation(session, &started["snapshotHash"])?;
    let params = json!({
            "requestId": request.request_id, "kind": kind, "languageId": "kotlin",
            "path": project_file, "position": {"line": position.line, "character": position.character},
            "limit": MAX_REFERENCES,
            "expectedSnapshotHash": started["snapshotHash"], "expectedIndexGeneration": generation,
            "semanticLease": started["semanticLease"], "javaContext": mixed.authority,
            "sourceAuthority": {"kind": "saved-snapshot"}
    });
    let read_direction = |session: &mut Session,
                          direction: Option<&str>|
     -> Result<Value, String> {
        let mut params = params.clone();
        if let Some(direction) = direction {
            params["direction"] = json!(direction);
        }
        if matches!(query, KotlinNavigationQuery::CallHierarchy) {
            let id = format!("{}-{}", request.request_id, direction.ok_or(invalid)?);
            if id.len() > 128 {
                return Err(invalid.into());
            }
            params["requestId"] = json!(id);
        }
        let result = kotlin_editor_query(session, params.clone(), TIMEOUT, Some(&mixed), cancelled)?;
        if result["schemaVersion"] != 1
            || result["kind"] != kind
            || result["requestId"] != params["requestId"]
            || result["snapshotHash"] != started["snapshotHash"]
            || result["indexGeneration"] != generation
        {
            return Err(invalid.into());
        }
        if result["status"] == "refused" {
            let message = match result["error"]["code"].as_str() {
            Some("kotlin.implementationsTargetUnsupported") =>
                "Select a Kotlin interface or class to find its implementations.",
            Some("kotlin.callHierarchyTargetUnsupported") =>
                "Select a Kotlin function declaration or call to show its call hierarchy.",
            Some("kotlin.callHierarchyUnavailable") =>
                "Kotlin call hierarchy is unavailable because the compiler could not verify this source set.",
            Some("kotlin.typeHierarchyTargetUnsupported") =>
                "Select a Kotlin type declaration or reference to show its hierarchy.",
            Some("kotlin.typeHierarchyUnavailable") =>
                "Kotlin type hierarchy is unavailable because the compiler could not verify this source set.",
            Some("kotlin.implementationsUnavailable") =>
                "Kotlin implementations are unavailable because the compiler could not verify this source set.",
            Some("jvm.javaCompilationFailed") =>
                "Kotlin analysis is unavailable because Java dependencies could not be compiled for analysis.",
            Some("intelligence.indexStale" | "intelligence.snapshotStale" | "intelligence.semanticLeaseStale") =>
                return Err(format!("The Kotlin project changed. Run {action} again.")),
            code => kotlin_refusal(code).unwrap_or("Kotlin navigation is unavailable for the saved cursor."),
        };
            return Err(message.into());
        }
        let source = &result["sourceAuthority"];
        let matches_target = match query {
            KotlinNavigationQuery::Implementations => result["targetKind"] == "type",
            KotlinNavigationQuery::TypeHierarchy => result["direction"] == params["direction"],
            KotlinNavigationQuery::CallHierarchy => {
                result["direction"] == params["direction"]
                    && result["targetScope"] == "kotlin-source-set"
            }
        };
        if result["status"] != "ready"
            || !matches_target
            || (result["sourceSetKind"] == "test"
                && (!mixed.test_features.contains(&query.test_capability())
                    || !mixed.accepts_test_java_evidence(&result["javaEvidence"])))
            || result["providerId"] != provider
            || result["evidence"] != "compiler"
            || !hash(&result["provenanceHash"])
            || !hash(&result["providerSnapshotHash"])
            || result["scope"] != scope
            || result["complete"] != false
            || result["completeness"] != "partial"
            || result["contextHash"] != mixed.authority["expectedContextHash"]
            || result["contextSchemaVersion"] != mixed.authority["contextSchemaVersion"]
            || result["platformIdentities"] != mixed.platform_identities
            || source["kind"] != "saved-snapshot"
            || source["path"] != project_file
            || source["contentSha256"] != digest(request.text.as_bytes())
        {
            return Err(invalid.into());
        }
        let items = result["items"]
            .as_array()
            .filter(|items| items.len() <= MAX_REFERENCES)
            .ok_or(invalid)?;
        let total = result["total"]
            .as_u64()
            .filter(|total| *total >= items.len() as u64)
            .ok_or(invalid)?;
        let truncated = total > items.len() as u64;
        if result["returned"] != items.len()
            || result["truncated"] != truncated
            || result["scopeComplete"] != !truncated
        {
            return Err(invalid.into());
        }

        Ok(result)
    };

    let project = session.root.clone();
    let mut sources = KotlinNavigationSources::new(&project, &request.path, project_file, action)?;
    if matches!(query, KotlinNavigationQuery::CallHierarchy) {
        let incoming = read_direction(session, Some("incoming"))?;
        let outgoing = read_direction(session, Some("outgoing"))?;
        if incoming["root"]["id"] != outgoing["root"]["id"]
            || incoming["root"]["symbolKind"] != "function"
            || outgoing["root"]["symbolKind"] != "function"
            || incoming["providerSnapshotHash"] != outgoing["providerSnapshotHash"]
            || incoming["sourceSetKind"] != outgoing["sourceSetKind"]
            || incoming["javaEvidence"] != outgoing["javaEvidence"]
        {
            return Err(invalid.into());
        }
        let root =
            sources.checked_symbol(&incoming["root"], provider, &incoming["provenanceHash"])?;
        if root
            != sources.checked_symbol(&outgoing["root"], provider, &outgoing["provenanceHash"])?
        {
            return Err(invalid.into());
        }
        let mut remaining_sites = 2000;
        let callers =
            checked_call_entries(&mut sources, &incoming, provider, &mut remaining_sites)?;
        let callees =
            checked_call_entries(&mut sources, &outgoing, provider, &mut remaining_sites)?;
        return Ok(json!({
            "requestId": request.request_id, "path": request.path, "root": root,
            "scopeComplete": incoming["scopeComplete"] == true && outgoing["scopeComplete"] == true,
            "callers": callers, "callees": callees, "savedFiles": sources.into_saved_files()
        }));
    }

    let direction = matches!(query, KotlinNavigationQuery::TypeHierarchy).then_some("both");
    let result = read_direction(session, direction)?;
    let items = result["items"].as_array().ok_or(invalid)?;
    let provenance = &result["provenanceHash"];
    let root = sources.checked_symbol(&result["root"], provider, provenance)?;
    let mut primary = Vec::with_capacity(items.len());
    let mut subtypes = Vec::new();
    for item in items {
        let group = match (query, item["relation"].as_str()) {
            (KotlinNavigationQuery::Implementations, Some("concreteType"))
            | (KotlinNavigationQuery::TypeHierarchy, Some("supertype")) => &mut primary,
            (KotlinNavigationQuery::TypeHierarchy, Some("subtype")) => &mut subtypes,
            _ => return Err(invalid.into()),
        };
        group.push(sources.checked_symbol(&item["symbol"], provider, provenance)?);
    }
    let saved_files = sources.into_saved_files();
    let mut output = json!({
        "requestId": request.request_id, "path": request.path,
        "scopeComplete": result["scopeComplete"], "savedFiles": saved_files
    });
    match query {
        KotlinNavigationQuery::Implementations => {
            output["rootName"] = root["name"].clone();
            output["implementations"] = json!(primary);
        }
        KotlinNavigationQuery::TypeHierarchy => {
            output["root"] = root;
            output["supertypes"] = json!(primary);
            output["subtypes"] = json!(subtypes);
        }
        KotlinNavigationQuery::CallHierarchy => return Err(invalid.into()),
    }
    Ok(output)
}

fn checked_call_entries(
    sources: &mut KotlinNavigationSources<'_>,
    result: &Value,
    provider: &str,
    remaining_sites: &mut usize,
) -> Result<Vec<Value>, String> {
    let invalid = INVALID_KOTLIN_NAVIGATION;
    let rows = result["items"].as_array().ok_or(invalid)?;
    let mut ids = BTreeSet::new();
    let mut entries = Vec::with_capacity(rows.len());
    for row in rows {
        let method = &row["method"];
        let identity = &row["methodIdentity"];
        let id = method["id"]
            .as_str()
            .filter(|id| !id.is_empty())
            .ok_or(invalid)?;
        let navigation = &row["sourceNavigation"];
        if !ids.insert(id)
            || method["symbolKind"] != "function"
            || identity["schemaVersion"] != "kotlin-callable-binding-identity-v1"
            || identity["bindingKey"] != id
            || identity["name"] != method["name"]
            || navigation["status"] != "available"
            || navigation["location"] != method["location"]
        {
            return Err(invalid.into());
        }
        let mut entry = sources.checked_symbol(method, provider, &result["provenanceHash"])?;
        let sites = row["callSites"]
            .as_array()
            .filter(|sites| !sites.is_empty())
            .ok_or(invalid)?;
        *remaining_sites = remaining_sites
            .checked_sub(sites.len())
            .ok_or("The Kotlin call hierarchy spans too many call sites.")?;
        let caller_path = if result["direction"] == "incoming" {
            &method["location"]["path"]
        } else {
            &result["root"]["location"]["path"]
        };
        let sites = sites
            .iter()
            .map(|site| {
                if site["path"] != *caller_path {
                    return Err(invalid.into());
                }
                sources.checked_location(site, &site["contentSha256"])
            })
            .collect::<Result<Vec<_>, String>>()?;
        entry["callSites"] = json!(sites);
        entries.push(entry);
    }
    Ok(entries)
}

struct SavedSource {
    native_generation: u64,
    binding: CurrentWorkspaceBinding,
    root: PathBuf,
    project: PathBuf,
    sdk: PathBuf,
    file: PathBuf,
    project_file: String,
    toolchain: Value,
}

impl SavedSource {
    fn is_current(&self) -> bool {
        active_workspace_generation() == self.native_generation
            && canonical_workspace().ok().as_ref() == Some(&self.root)
            && current_workspace_binding_is_current(&self.binding)
    }

    fn verify(&self, text: &str) -> Result<(), KotlinEditorReadError> {
        if !self.is_current() {
            return Err("The Kotlin workspace changed during the request.".into());
        }
        if require_kotlin_toolchain(configured_kotlin_toolchain(&self.sdk))? != self.toolchain {
            return Err("Kotlin compiler settings changed. Run the request again.".into());
        }
        source_matches(&self.file, text).map_err(Into::into)
    }
}

const KOTLIN_COMPILER_SETTINGS_REQUIRED: &str =
    "Configure the Kotlin compiler JAR and its dependencies in Settings → Languages.";

#[derive(Debug, Serialize)]
#[serde(untagged)]
pub enum KotlinEditorReadError {
    Message(String),
    SettingsRequired {
        code: &'static str,
        message: String,
    },
}

impl From<String> for KotlinEditorReadError {
    fn from(message: String) -> Self {
        Self::Message(message)
    }
}

impl KotlinEditorReadError {
    fn compiler_settings(message: String) -> Self {
        Self::SettingsRequired {
            code: "kotlin.compilerSettingsRequired",
            message,
        }
    }

    fn formatter_settings(message: String) -> Self {
        Self::SettingsRequired {
            code: "kotlin.formatterSettingsRequired",
            message,
        }
    }

    fn jdk_settings() -> Self {
        Self::SettingsRequired {
            code: "kotlin.projectJdkRequired",
            message: "RefactorKit cannot analyze Kotlin with the selected JDK version. Select a supported project JDK in Java Project.".into(),
        }
    }
}

impl From<KotlinEditorReadError> for String {
    fn from(error: KotlinEditorReadError) -> Self {
        match error {
            KotlinEditorReadError::Message(message)
            | KotlinEditorReadError::SettingsRequired { message, .. } => message,
        }
    }
}

impl From<&str> for KotlinEditorReadError {
    fn from(message: &str) -> Self {
        message.to_owned().into()
    }
}

fn require_kotlin_toolchain(configured: Result<Option<Value>, String>) -> Result<Value, KotlinEditorReadError> {
    configured
        .map_err(KotlinEditorReadError::compiler_settings)?
        .ok_or_else(|| KotlinEditorReadError::compiler_settings(KOTLIN_COMPILER_SETTINGS_REQUIRED.to_owned()))
}

fn saved_source(request: &Request) -> Result<SavedSource, KotlinEditorReadError> {
    saved_source_with_extension(request, ".kt")
}

fn saved_source_with_extension(
    request: &Request,
    extension: &str,
) -> Result<SavedSource, KotlinEditorReadError> {
    if request.text.len() > MAX_SOURCE_BYTES
        || !request.path.ends_with(extension)
        || request.request_id.is_empty()
        || request.request_id.len() > 128
        || !request
            .request_id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
    {
        return Err(format!("Kotlin structure requires a saved {extension} source within the editor size limit.").into());
    }
    let native_generation = active_workspace_generation();
    let root = canonical_workspace()?;
    let binding = current_workspace_binding_at(&root, &workspace_registry_path()?)?;
    if native_generation == 0 || binding.workspace_id != request.workspace_id {
        return Err("The Kotlin workspace is no longer active.".into());
    }
    let (project, sdk) = validate_operation_settings(
        &binding,
        request.workspace_generation,
        "java-project-context-v2",
        &request.project_path,
        &request.sdk_home,
        &request.maven_repository,
        &request.active_maven_profiles,
        &request.inactive_maven_profiles,
    )?;
    let file = root.join(safe_path(&request.path, &root)?);
    let relative = file
        .strip_prefix(&project)
        .map_err(|_| "The Kotlin source is outside the selected project.")?;
    let project_file = relative
        .to_str()
        .ok_or("The Kotlin source path is not UTF-8.")?
        .replace('\\', "/");
    source_matches(&file, &request.text)?;
    let toolchain = require_kotlin_toolchain(configured_kotlin_toolchain(&sdk))?;
    let saved = SavedSource {
        native_generation,
        binding,
        root,
        project,
        sdk,
        file,
        project_file,
        toolchain,
    };
    if !saved.is_current() {
        return Err("The Kotlin workspace is no longer active.".into());
    }
    Ok(saved)
}

fn checked_source_range(text: &str, value: &Value, require_nonempty: bool) -> Option<KotlinExpressionRange> {
    let range: KotlinExpressionRange = serde_json::from_value(value.clone()).ok()?;
    let start = (range.start.line, range.start.character);
    let end = (range.end.line, range.end.character);
    if !valid_position(text, &range.start) || !valid_position(text, &range.end)
        || start > end || (require_nonempty && start == end)
    {
        return None;
    }
    Some(range)
}

fn output_range(range: KotlinExpressionRange) -> Value {
    json!({
        "start": {"line": range.start.line, "character": range.start.character},
        "end": {"line": range.end.line, "character": range.end.character},
    })
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ScriptDraft {
    text: String,
    version: u64,
}

fn read<E: Into<KotlinEditorReadError>>(
    request: Request,
    shared: Option<std::sync::Arc<Manager>>,
    operation: impl FnOnce(&mut Session, &Request, &str, Value) -> Result<Value, E>,
) -> Result<Value, KotlinEditorReadError> {
    read_saved(request, shared, None, operation)
}

fn finish_shared_kotlin_read(active: &mut Active, expected_snapshot: &str) -> Result<bool, String> {
    let stopped = session_call(&mut active.session, "kotlin.semantic.stop", json!({}));
    if !stopped.is_ok_and(|reply| reply["languageId"] == "kotlin" && reply["stopped"].is_boolean()) {
        return Err(SESSION_RETIRED_MESSAGE.into());
    }
    let summary = session_call(&mut active.session, "project.summary", json!({}))
        .map_err(|_| SESSION_RETIRED_MESSAGE.to_string())?;
    let snapshot = summary["snapshotHash"].as_str().filter(|_| hash(&summary["snapshotHash"]))
        .ok_or(SESSION_RETIRED_MESSAGE)?;
    if snapshot == expected_snapshot {
        return Ok(true);
    }
    // Keep the evaluated build available to workspace.refresh after retiring the old source authority.
    active.retire_context();
    Ok(false)
}

const KOTLIN_CONTEXT_CHANGED: &str = "Project sources changed during Kotlin analysis. Wait for project context to refresh, then try again.";

fn read_saved<E: Into<KotlinEditorReadError>>(
    request: Request,
    shared: Option<std::sync::Arc<Manager>>,
    saved_edit: Option<SavedEdit>,
    operation: impl FnOnce(&mut Session, &Request, &str, Value) -> Result<Value, E>,
) -> Result<Value, KotlinEditorReadError> {
    let _query = QUERY
        .try_lock()
        .map_err(|_| "A Kotlin analysis request is already running.")?;
    if SHUTDOWN.load(Ordering::SeqCst) {
        return Err("The IDE is closing.".into());
    }
    let saved = saved_source(&request)?;
    let SavedSource {
        project,
        binding,
        project_file,
        toolchain,
        ..
    } = &saved;
    let result = if let Some(context) = &request.gradle_context {
        let shared = shared.ok_or("Synchronize the project before reading Kotlin source.")?;
        let expected =
            serde_json::to_value(context).map_err(|_| "Invalid Gradle project settings.")?;
        let gradle = !expected["gradle"].is_null();
        if context.project_path != request.project_path
            || context.sdk_home != request.sdk_home
            || (!gradle && !project.join("pom.xml").is_file())
        {
            return Err("The project settings changed. Synchronize the project and retry.".into());
        }
        with_selected_session(
            &shared,
            binding,
            request.workspace_generation,
            &expected,
            |active| {
                if (gradle && !active.has_gradle_evaluation())
                    || active.session.root != *project
                    || active
                        .opened
                        .as_ref()
                        .is_none_or(|(hash, _)| expected["snapshotHash"] != *hash)
                {
                    return Ok(Err(
                        "Synchronize the project before reading Kotlin source.".into()
                    ));
                }
                if !active.editor_reviews.is_empty()
                    || !active.editor_transactions.is_empty()
                    || !active.maven_module_rename_plans.is_empty()
                    || !active.maven_module_rename_transactions.is_empty()
                {
                    return Ok(Err(
                        "Resolve the active refactoring before reading Gradle Kotlin source."
                            .into(),
                    ));
                }
                if !advertised(&active.capabilities, "kotlin.semantic.stop", &[]) {
                    return Ok(Err("This RefactorKit runtime does not support saved Kotlin analysis in Gradle.".into()));
                }
                let mut result = operation(&mut active.session, &request, project_file, toolchain.clone()).map_err(Into::into);
                if !finish_shared_kotlin_read(active, &context.snapshot_hash)? {
                    return Ok(Err(KOTLIN_CONTEXT_CHANGED.into()));
                }
                if let Some(kind) = saved_edit {
                    active.kotlin_edit_plan = None;
                    let moved = if matches!(kind, SavedEdit::Move) {
                        match result.as_mut() {
                            Ok(preview) => {
                                let normalize = || {
                                    let files = MoveFiles::read(&saved, preview)?;
                                    let destination = workspace_edit_path(&saved, &files.to)?;
                                    let callers = files
                                        .callers
                                        .iter()
                                        .map(|path| workspace_edit_path(&saved, path))
                                        .collect::<Result<Vec<_>, _>>()?;
                                    Ok::<_, String>((files, destination, callers))
                                };
                                match normalize() {
                                    Ok((files, destination, callers)) => {
                                        preview["destination"] = json!(destination);
                                        preview["callers"] = json!(callers);
                                        Some(files)
                                    }
                                    Err(error) => return Ok(Err(error.into())),
                                }
                            }
                            Err(_) => None,
                        }
                    } else {
                        None
                    };
                    if let Ok(preview) = &mut result {
                        let modified = if preview["renameScope"] == "public-jvm"
                            || (matches!(kind, SavedEdit::ChangeParameterType | SavedEdit::ChangeReturnType) && preview.get("affectedFiles").is_some())
                        {
                            let reviewed = (|| {
                                let files = ModifiedFiles::read(&saved, &preview["affectedFiles"])?;
                                let paths = files.before.keys()
                                    .map(|path| workspace_edit_path(&saved, path))
                                    .collect::<Result<Vec<_>, _>>()?;
                                Ok::<_, String>((files, paths))
                            })();
                            match reviewed {
                                Ok((files, paths)) => {
                                    preview["affectedFiles"] = json!(paths);
                                    Some(files)
                                }
                                Err(error) => return Ok(Err(error.into())),
                            }
                        } else { None };
                        let verified = preview["planId"].is_string()
                            && kind.can_apply(&active.capabilities, preview);
                        preview["canApply"] = json!(verified);
                        if verified {
                            active.kotlin_edit_plan = Some(EditPlan {
                                kind,
                                preview: preview.clone(),
                                source_hash: digest(request.text.as_bytes()),
                                moved,
                                modified,
                            });
                        }
                    }
                }
                // A Kotlin refusal leaves the synchronized Java session usable after restoration.
                Ok(result)
            },
        )?
    } else {
        if !project.join("pom.xml").is_file() {
            return Err("Synchronize the Gradle project in Java Project before checking or navigating Kotlin source.".into());
        }
        let mut session =
            spawn_session(&request.workspace_id, request.workspace_generation, project)?;
        let result = operation(&mut session, &request, project_file, toolchain.clone()).map_err(Into::into);
        terminate(&mut session.child);
        result
    };
    saved.verify(&request.text)?;
    result
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SavedKotlinSelection {
    path: String,
    content_sha256: String,
    position: Option<Position>,
}

fn verify_saved_kotlin_selection(
    selection: &SavedKotlinSelection,
    project: &Path,
    workspace: &Path,
) -> Result<Value, String> {
    let unavailable = "Select a saved Kotlin source inside the synchronized project.";
    if !selection.path.ends_with(".kt") {
        return Err(unavailable.into());
    }
    let absolute = workspace.join(safe_path(&selection.path, workspace)?);
    let path = absolute
        .strip_prefix(project)
        .ok()
        .and_then(Path::to_str)
        .ok_or(unavailable)?;
    let source = read_saved_source(&absolute)?;
    if digest(source.as_bytes()) != selection.content_sha256 {
        return Err(
            "The selected editor content differs from the saved Kotlin launcher file.".into(),
        );
    }
    let mut result =
        json!({"path": path.replace('\\', "/"), "contentSha256": selection.content_sha256});
    if let Some(position) = &selection.position {
        if !valid_position(&source, position) {
            return Err("The Kotlin source cursor is outside the saved file.".into());
        }
        result["position"] = json!({"line": position.line, "character": position.character});
    }
    Ok(result)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TestSourceRequest {
    workspace_id: String,
    workspace_generation: u64,
    request_id: String,
    context: ProjectContext,
    provider_id: String,
    module_id: String,
    source_set_id: String,
    class_name: Option<String>,
    method_name: Option<String>,
    method_descriptor: Option<String>,
    #[serde(default)]
    class_method_candidates: Vec<TestSourceMethodCandidate>,
    source_selection: Option<SavedKotlinSelection>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct TestSourceMethodCandidate {
    method_name: String,
    method_descriptor: String,
}

const TEST_SOURCE_METHOD: &str = "kotlin.testSource";
const TEST_SOURCE_FEATURES: &[&str] = &["savedJvmTestIdentity"];
const VALUE_SOURCE_TEST_IDENTITY: &[&str] = &["savedJvmJupiterValueSourceTestIdentity"];
const MAX_CLASS_METHOD_CANDIDATES: usize = 4;

fn kotlin_value_source_descriptor(descriptor: &str) -> bool {
    matches!(descriptor, "(B)V" | "(C)V" | "(D)V" | "(F)V" | "(I)V" | "(J)V" | "(S)V" | "(Z)V" | "(Ljava/lang/String;)V")
}

fn read_test_source(
    request: TestSourceRequest,
    shared: std::sync::Arc<Manager>,
) -> Result<Value, KotlinEditorReadError> {
    let _query = QUERY
        .try_lock()
        .map_err(|_| "A Kotlin analysis request is already running.")?;
    if SHUTDOWN.load(Ordering::SeqCst) {
        return Err("The IDE is closing.".into());
    }
    if request.request_id.is_empty() || request.request_id.len() > 128
        || !request.request_id.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
        || !matches!(request.provider_id.as_str(), "maven-effective-v1" | "gradle-effective-v1")
        || [&request.module_id, &request.source_set_id]
            .into_iter().chain(request.class_name.iter()).chain(request.method_name.iter())
            .any(|part| part.is_empty() || part.len() > 512 || part.chars().any(char::is_control))
        || request.method_descriptor.as_deref().is_some_and(|descriptor|
            request.method_name.is_none() || !kotlin_value_source_descriptor(descriptor))
        || request.class_method_candidates.len() > MAX_CLASS_METHOD_CANDIDATES
        || (!request.class_method_candidates.is_empty()
            && (request.class_name.is_none() || request.method_name.is_some()))
        || request.class_method_candidates.iter().any(|candidate| {
            candidate.method_name.is_empty()
                || candidate.method_name.len() > 512
                || candidate.method_name.chars().any(char::is_control)
                || !kotlin_value_source_descriptor(&candidate.method_descriptor)
        })
        || !match (&request.source_selection, &request.class_name) {
            (None, Some(_)) => true,
            (Some(selection), None) => selection.position.is_some() && request.method_name.is_none(),
            _ => false,
        }
    {
        return Err("Opening a Kotlin test requires a scoped JVM test identity.".into());
    }
    let context = &request.context;
    let unavailable = || (json!({"requestId": request.request_id, "status": "unavailable"}), None);
    let root = canonical_workspace()?;
    let binding = current_workspace_binding_at(&root, &workspace_registry_path()?)?;
    if binding.workspace_id != request.workspace_id {
        return Err("The Kotlin test workspace is no longer active.".into());
    }
    let (project, sdk) = validate_operation_settings(
        &binding,
        request.workspace_generation,
        &context.context_schema_version,
        &context.project_path,
        &context.sdk_home,
        &context.maven_repository,
        &context.active_maven_profiles,
        &context.inactive_maven_profiles,
    )?;
    let expected = serde_json::to_value(context).map_err(|_| "Invalid Kotlin test project settings.")?;
    let (result, toolchain) = with_selected_session(&shared, &binding, request.workspace_generation, &expected, |active| {
        if !advertised(&active.capabilities, TEST_SOURCE_METHOD, TEST_SOURCE_FEATURES)
            || (request.method_descriptor.is_some()
                && !advertised(&active.capabilities, TEST_SOURCE_METHOD, VALUE_SOURCE_TEST_IDENTITY))
            || (request.source_selection.is_some()
                && !advertised(&active.capabilities, TEST_SOURCE_METHOD, &["savedJvmTestAtCursor"]))
        {
            return Ok(Ok(unavailable()));
        }
        if !advertised(&active.capabilities, "kotlin.semantic.start", &["explicitToolchain", "hashBoundProvenance", "noBuildExecution"])
            || !advertised(&active.capabilities, "kotlin.semantic.stop", &[])
            || active.session.root != project
            || active.opened.as_ref().is_none_or(|(hash, _)| context.snapshot_hash != *hash)
            || (request.provider_id == "gradle-effective-v1" && !active.has_gradle_evaluation())
        {
            return Ok(Err("Synchronize the project before opening a Kotlin test source.".into()));
        }
        if !active.editor_reviews.is_empty()
            || !active.editor_transactions.is_empty()
            || !active.maven_module_rename_plans.is_empty()
            || !active.maven_module_rename_transactions.is_empty()
        {
            return Ok(Err("Resolve the active refactoring before opening a Kotlin test source.".into()));
        }
        let selected_scope = || -> Result<Option<(String, bool)>, String> {
            let context = active.observed_context().ok_or("Synchronize the Kotlin test project.")?;
            let mut modules = context["modules"].as_array().into_iter().flatten().filter(|module|
                module["providerId"] == request.provider_id && module["id"] == request.module_id);
            let module = modules.next().ok_or("The test module is absent from the synchronized context.")?;
            if modules.next().is_some() {
                return Err("The test module has ambiguous source ownership.".into());
            }
            let sets = module["sourceSets"].as_array().ok_or("Missing synchronized test source sets.")?;
            let mut selected = sets.iter().filter(|set| set["id"] == request.source_set_id);
            let set = selected.next().ok_or("The test source set is absent from the synchronized context.")?;
            if selected.next().is_some() {
                return Err("The synchronized test source set is ambiguous.".into());
            }
            let integration = set["kind"] == "integration-test"
                && request.provider_id == "maven-effective-v1" && request.source_selection.is_some();
            if !integration && set["kind"] != "test" {
                return Err("The selected source set does not support Kotlin test lookup.".into());
            }
            if request.provider_id == "gradle-effective-v1" {
                let ownership = &set["kotlinSourceOwnership"];
                let has_kotlin_owner = ownership["availability"] == "complete"
                    && ownership["origin"] == "gradle-evaluated-kotlin-source-directory-set"
                    && ownership["pluginId"] == "org.jetbrains.kotlin.jvm";
                return Ok(Some((request.source_set_id.clone(), has_kotlin_owner)));
            }
            use super::java_execution_context::{
                maven_kotlin_source_set_for_output, maven_kotlin_source_set_for_test_analysis,
                maven_shared_integration_test_source_set,
            };
            let test = if integration {
                let Some(test) = maven_shared_integration_test_source_set(sets, set) else {
                    return Ok(None);
                };
                test
            } else {
                set
            };
            let mut kotlin = sets.iter().filter(|candidate| {
                if integration {
                    maven_kotlin_source_set_for_test_analysis(test, candidate)
                } else {
                    maven_kotlin_source_set_for_output(test, candidate)
                }
            });
            let Some(kotlin_set) = kotlin.next() else {
                return Ok(None);
            };
            if kotlin.next().is_some() {
                return Err("The Maven test output identifies multiple Kotlin source sets.".into());
            }
            let id = kotlin_set["id"].as_str().ok_or("The Kotlin source set has no provider identity.")?;
            Ok(Some((id.to_owned(), true)))
        };
        let (source_set, has_kotlin_owner) = match selected_scope() {
            Ok(Some(id)) => id,
            Ok(None) => return Ok(Ok(unavailable())),
            Err(reason) => return Ok(Err(reason.into())),
        };
        let configured = configured_kotlin_toolchain(&sdk);
        let toolchain = if request.source_selection.is_some() || has_kotlin_owner {
            match require_kotlin_toolchain(configured) {
                Ok(toolchain) => toolchain,
                Err(error) => return Ok(Err(error)),
            }
        } else {
            let Some(toolchain) = configured? else {
                return Ok(Ok(unavailable()));
            };
            toolchain
        };
        let capabilities = active.capabilities.clone();
        let result = query_test_source(&mut active.session, &request, &source_set, &capabilities, toolchain.clone(), &root);
        if !finish_shared_kotlin_read(active, &context.snapshot_hash)? {
            return Ok(Err(KOTLIN_CONTEXT_CHANGED.into()));
        }
        Ok(result.map(|result| (result, Some(toolchain))))
    })??;
    if let Some(toolchain) = toolchain {
        if configured_kotlin_toolchain(&sdk)?.as_ref() != Some(&toolchain) {
            return Err("Kotlin compiler settings changed. Open the test source again.".into());
        }
    }
    Ok(result)
}

fn query_test_source(
    session: &mut Session,
    request: &TestSourceRequest,
    source_set: &str,
    capabilities: &Value,
    toolchain: Value,
    root: &Path,
) -> Result<Value, KotlinEditorReadError> {
    let sdk_home = toolchain["jdkHome"].clone();
    let started = match request_open_semantic(session, toolchain) {
        Err(error) if error.rpc_refusal_code.as_deref() == Some("kotlin.jvmSourcesMissing") => {
            return Ok(json!({"requestId": request.request_id, "status": "unavailable"}));
        }
        result => validate_semantic_start(result.map_err(semantic_start_error)?)?,
    };
    let context = mixed_context(session, &started, sdk_home, TEST_SOURCE_METHOD, capabilities, false)?;
    if context.platform_identities != json!(request.context.platform_identities) {
        return Err("The Kotlin test project SDK changed. Synchronize and try again.".into());
    }
    let mut params = json!({
        "requestId": request.request_id,
        "expectedSnapshotHash": started["snapshotHash"],
        "semanticLease": started["semanticLease"],
        "javaContext": context.authority,
        "providerId": request.provider_id,
        "moduleId": request.module_id,
        "sourceSetId": source_set,
    });
    if let Some(selection) = &request.source_selection {
        params["sourceSelection"] = verify_saved_kotlin_selection(selection, &session.root, root)?;
    } else {
        params["className"] = json!(request.class_name);
        if let Some(method) = &request.method_name {
            params["methodName"] = json!(method);
            if let Some(descriptor) = &request.method_descriptor {
                params["methodDescriptor"] = json!(descriptor);
            }
        }
    }
    let result = session_call(session, TEST_SOURCE_METHOD, params.clone())?;
    if test_source_refusal_code(&result, &request.request_id) == Some("kotlin.testSourceUnavailable")
        && advertised(capabilities, TEST_SOURCE_METHOD, VALUE_SOURCE_TEST_IDENTITY)
    {
        for candidate in &request.class_method_candidates {
            params["methodName"] = json!(candidate.method_name);
            params["methodDescriptor"] = json!(candidate.method_descriptor);
            let reply = session_call(session, TEST_SOURCE_METHOD, params.clone())?;
            if matches!(test_source_refusal_code(&reply, &request.request_id),
                Some("kotlin.testSourceUnavailable" | "kotlin.testSourceIdentityUnsupported"))
            {
                continue;
            }
            return normalize_test_source_response(
                &reply, request, Some(candidate), &started, &context.authority, &session.root, root, capabilities,
            ).map_err(Into::into);
        }
    }
    normalize_test_source_response(
        &result, request, None, &started, &context.authority, &session.root, root, capabilities,
    ).map_err(Into::into)
}

fn test_source_refusal_code<'a>(result: &'a Value, request_id: &str) -> Option<&'a str> {
    if result["schemaVersion"] == 1
        && result["requestId"] == request_id
        && result["status"] == "refused"
        && result.get("classLocation").is_none()
        && result.get("methodLocation").is_none()
    {
        result["failure"]["code"].as_str()
    } else {
        None
    }
}

fn normalize_test_source_response(
    result: &Value,
    request: &TestSourceRequest,
    class_method_proof: Option<&TestSourceMethodCandidate>,
    started: &Value,
    authority: &Value,
    project: &Path,
    workspace: &Path,
    capabilities: &Value,
) -> Result<Value, String> {
    let invalid = "RefactorKit returned an invalid Kotlin test source.";
    if result["schemaVersion"] != 1 || result["requestId"] != request.request_id {
        return Err(invalid.into());
    }
    if result["status"] == "refused" {
        if result.get("classLocation").is_some() || result.get("methodLocation").is_some() {
            return Err(invalid.into());
        }
        let code = result["failure"]["code"].as_str().unwrap_or("");
        let reason = result["failure"]["message"].as_str()
            .filter(|message| !message.is_empty() && message.len() <= 1024 && !message.chars().any(char::is_control))
            .unwrap_or("RefactorKit refused the Kotlin test source lookup.");
        if class_method_proof.is_none()
            && matches!(code, "kotlin.testSourceClassNotFound" | "kotlin.testSourceOwnerUnavailable")
        {
            return Ok(json!({"requestId": request.request_id, "status": "unavailable", "reason": reason}));
        }
        return Err(reason.into());
    }
    if result["status"] != "ready"
        || result["snapshotHash"] != started["snapshotHash"]
        || result["contextHash"] != authority["expectedContextHash"]
        || result["semanticLease"] != started["semanticLease"]
    {
        return Err(invalid.into());
    }
    let (method_name, method_descriptor) = match class_method_proof {
        Some(proof) => (Some(proof.method_name.as_str()), Some(proof.method_descriptor.as_str())),
        None => (request.method_name.as_deref(), request.method_descriptor.as_deref()),
    };
    if let Some(descriptor) = method_descriptor {
        let identity = &result["testIdentity"];
        if identity["className"] != json!(request.class_name) ||
            identity["methodName"] != json!(method_name) ||
            identity["methodDescriptor"] != json!(descriptor) ||
            identity["framework"] != "junit-jupiter"
        {
            return Err(invalid.into());
        }
    }
    let verify = |location: &Value| -> Result<Value, String> {
        let relative = location["path"].as_str().filter(|value| value.ends_with(".kt")).ok_or(invalid)?;
        let absolute = project.join(safe_path(relative, project)?);
        let proof = &location["contentSha256"];
        let range = &location["range"];
        let start: Position = serde_json::from_value(range["start"].clone()).map_err(|_| invalid)?;
        let end: Position = serde_json::from_value(range["end"].clone()).map_err(|_| invalid)?;
        let saved = read_saved_source(&absolute)?;
        if !hash(proof) || *proof != digest(saved.as_bytes())
            || !valid_position(&saved, &start) || !valid_position(&saved, &end)
            || (start.line, start.character) >= (end.line, end.character)
        {
            return Err("The Kotlin test source changed or its location could not be verified.".into());
        }
        let path = absolute.strip_prefix(workspace).ok().and_then(Path::to_str).ok_or(invalid)?;
        Ok(json!({"path": path.replace('\\', "/"), "range": range, "savedText": saved}))
    };
    let class_location = verify(&result["classLocation"])?;
    let location = if method_name.is_some() || request.source_selection.is_some() {
        let method = verify(&result["methodLocation"])?;
        if method["path"] != class_location["path"] || method["savedText"] != class_location["savedText"] {
            return Err(invalid.into());
        }
        if class_method_proof.is_some() { class_location } else { method }
    } else {
        class_location
    };
    let mut response = json!({"requestId": request.request_id, "status": "ready", "location": location});
    if let Some(selection) = &request.source_selection {
        let identity = &result["testIdentity"];
        let plain_name = |name: &str| {
            let mut bytes = name.bytes();
            bytes.next().is_some_and(|byte| byte.is_ascii_alphabetic() || byte == b'_')
                && bytes.all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
        };
        let class_name = identity["className"].as_str().filter(|name|
            name.len() <= 512 && name.contains('.') && name.split('.').all(plain_name),
        ).ok_or(invalid)?;
        let method_name = identity["methodName"].as_str().filter(|name|
            name.len() <= 512 && plain_name(name),
        ).ok_or(invalid)?;
        let start: Position = serde_json::from_value(location["range"]["start"].clone()).map_err(|_| invalid)?;
        let end: Position = serde_json::from_value(location["range"]["end"].clone()).map_err(|_| invalid)?;
        let position = selection.position.as_ref().ok_or(invalid)?;
        let framework = match identity["framework"].as_str() {
            Some("junit4") => "junit4",
            Some("junit-jupiter") if advertised(capabilities, TEST_SOURCE_METHOD, &["savedJvmJupiterTestAtCursor"]) => "junit-jupiter",
            _ => return Err(invalid.into()),
        };
        let descriptor = identity["methodDescriptor"].as_str().ok_or(invalid)?;
        let value_source = framework == "junit-jupiter" &&
            advertised(capabilities, TEST_SOURCE_METHOD, &["savedJvmJupiterValueSourceTestAtCursor"]) &&
            kotlin_value_source_descriptor(descriptor);
        if (descriptor != "()V" && !value_source)
            || location["path"] != selection.path
            || digest(location["savedText"].as_str().ok_or(invalid)?.as_bytes()) != selection.content_sha256
            || (position.line, position.character) < (start.line, start.character)
            || (position.line, position.character) >= (end.line, end.character)
        {
            return Err(invalid.into());
        }
        response["testIdentity"] = json!({"className": class_name, "methodName": method_name,
            "methodDescriptor": descriptor, "framework": framework});
    }
    Ok(response)
}

#[tauri::command]
pub async fn read_refactorkit_kotlin_test_source(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, JavaProjectContextState>,
    request: TestSourceRequest,
) -> Result<Value, KotlinEditorReadError> {
    if window.label() != "main" {
        return Err("Kotlin test source lookup requires the main workspace window.".into());
    }
    let shared = state.shared();
    crate::commands::blocking::run_with_error(move || read_test_source(request, shared)).await
}

#[tauri::command]
pub async fn read_refactorkit_kotlin_structure<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    state: tauri::State<'_, JavaProjectContextState>,
    request: Request,
    draft: Option<ScriptDraft>,
    parameter_hint_lines: Option<LineRange>,
    on_registered: Option<tauri::ipc::JavaScriptChannelId>,
) -> Result<Value, KotlinEditorReadError> {
    if window.label() != "main" {
        return Err("Kotlin structure requires the main workspace window.".into());
    }
    let cancellation = if request.path.ends_with(".kts") {
        DraftCancellation::register_channel(&request, &DraftKind::DocumentSymbols, &window, on_registered)?
    } else {
        None
    };
    let shared = state.shared();
    crate::commands::blocking::run_with_error(move || {
        if request.path.ends_with(".kts") {
            if draft.as_ref().is_some_and(|draft| !valid_draft_version(draft.version) || draft.text.len() > MAX_SOURCE_BYTES) {
                return Err("The Kotlin script draft is invalid.".into());
            }
            let query = parameter_hint_lines.map_or(
                ScriptQuery::Outline { include_types: true, include_nested_types: true }, ScriptQuery::ParameterHints,
            );
            return read_standalone_script(request, query,
                draft.as_ref().map(|draft| (draft.text.as_str(), draft.version)),
                cancellation.as_ref().map(|registration| registration.0.as_ref()));
        }
        if draft.is_some() || parameter_hint_lines.is_some() {
            return Err("This Kotlin structure request requires a standalone script.".into());
        }
        read(request, Some(shared), read_symbols)
    }).await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TypeDefinitionDraft {
    text: String,
    version: u64,
    companions: Vec<Document>,
}

fn read_expression_type_definition(
    session: &mut Session,
    request: &Request,
    file: &str,
    toolchain: Value,
    position: Position,
    draft: Option<TypeDefinitionDraft>,
    cancelled: Option<&AtomicBool>,
) -> Result<Value, KotlinEditorReadError> {
    let invalid = "RefactorKit returned an invalid Kotlin type definition.";
    let mixed_overlay = draft.as_ref().is_some_and(|draft|
        draft.companions.iter().any(|doc| doc.path.ends_with(".java")));
    let feature = if mixed_overlay {
        "kotlinDraftLocalJavaOverlayExpressionTypeDefinition"
    } else if draft.is_some() {
        "kotlinDraftExpressionTypeDefinition"
    } else {
        "kotlinSavedExpressionTypeDefinition"
    };
    let (started, mixed) = start_semantic(
        session, request, toolchain, "intelligence.query", &["mixedJvmJavaContext", feature],
    )?;
    let mixed = mixed.ok_or(invalid)?;
    let generation = index_generation(session, &started["snapshotHash"])?;
    let mut params = json!({
        "requestId": request.request_id, "kind": "typeDefinition", "languageId": "kotlin", "path": file,
        "position": {"line": position.line, "character": position.character}, "expectedSnapshotHash": started["snapshotHash"], "expectedIndexGeneration": generation,
        "semanticLease": started["semanticLease"], "javaContext": mixed.authority,
        "sourceAuthority": {"kind": "saved-snapshot"},
    });
    if mixed.expression_type_dependency_sources && mixed.dependency_source_modules.is_some() {
        params["includeDependencySource"] = json!(true);
        if mixed.java_dependency_sources {
            params["includeJavaAttachments"] = json!(true);
        }
    }
    if mixed.expression_type_platform_context.is_some() {
        params["includePlatformSource"] = json!(true);
    }
    let documents = if let Some(draft) = draft {
        let suffixes: &[&str] = if mixed_overlay { &[".kt", ".java"] } else { &[".kt"] };
        let mut documents = draft_companion_paths(&canonical_workspace()?, &session.root, file, suffixes, draft.companions)?;
        documents.insert(0, Document { path: file.into(), version: draft.version, text: draft.text });
        params["sourceAuthority"] = json!({"kind": "immutable-editor-overlay", "documents": documents.iter().map(|doc|
            json!({"path": doc.path, "version": doc.version, "content": doc.text})).collect::<Vec<_>>()});
        params["expectedDocumentVersion"] = json!(documents[0].version);
        params["expectedDocumentSha256"] = json!(digest(documents[0].text.as_bytes()));
        params["expectedOverlayHash"] = json!(draft_outline_overlay_hash(&documents));
        documents
    } else {
        Vec::new()
    };
    let result = kotlin_editor_query(session, params.clone(), KOTLIN_DRAFT_WORKER_TIMEOUT, Some(&mixed), cancelled)?;
    if result["schemaVersion"] != 1 || result["requestId"] != request.request_id
        || result["kind"] != "typeDefinition" || result["snapshotHash"] != started["snapshotHash"]
        || result["indexGeneration"] != generation
    {
        return Err(invalid.into());
    }
    if result["status"] == "refused" {
        let code = result["error"]["code"].as_str();
        let attachment_refusal = match code {
            Some("java.sources.attachmentUnavailable" | "java.sources.sourceEntryUnavailable" | "java.sources.binaryUnavailable") =>
                Some("No source attachment is available for this inferred type."),
            Some("java.sources.binaryAmbiguous" | "java.sources.attachmentAmbiguous" | "java.sources.archiveAmbiguous") =>
                Some("RefactorKit found competing binary or source attachments for this inferred type."),
            Some("kotlin.dependencySourceDeclarationMismatch") =>
                Some("The attached source does not prove the declaration of this inferred type."),
            Some("java.platformSources.sourceArchiveUnavailable") =>
                Some("The selected JDK does not contain its standard lib/src.zip source archive."),
            Some("java.platformSources.releaseSourceUnqualified") =>
                Some("The selected JDK source archive does not attest the project's effective Java release."),
            Some("java.platformSources.binaryOriginAmbiguous" | "java.platformSources.declarationAmbiguous") =>
                Some("RefactorKit found competing JDK declarations for this inferred type."),
            _ => None,
        };
        return Err(attachment_refusal.or_else(|| kotlin_refusal(code))
            .unwrap_or("RefactorKit could not verify a source type for this Kotlin expression.").into());
    }
    if result["status"] != "ready" || result["providerId"] != "kotlin-k2-fir-type-definition-v1"
        || result["evidence"] != "compiler" || result["semanticLease"] != started["semanticLease"]
        || result["contextHash"] != mixed.authority["expectedContextHash"]
    {
        return Err(invalid.into());
    }
    let authority = &result["sourceAuthority"];
    if documents.is_empty() {
        if authority["kind"] != "saved-snapshot" || authority["path"] != file
            || authority["contentSha256"] != digest(request.text.as_bytes())
        {
            return Err(invalid.into());
        }
    } else {
        let rows = authority["documents"].as_array().ok_or(invalid)?;
        if authority["kind"] != "immutable-editor-overlay" || authority["baseSnapshotHash"] != started["snapshotHash"]
            || authority["overlayHash"] != params["expectedOverlayHash"] || rows.len() != documents.len()
            || documents.iter().any(|doc| !rows.contains(&json!({
                "path": doc.path, "version": doc.version, "contentSha256": digest(doc.text.as_bytes()),
            })))
        {
            return Err(invalid.into());
        }
    }
    let origin = result["definitionOrigin"].as_str();
    if origin == Some("platform-source") {
        let context = mixed.expression_type_platform_context.as_ref().ok_or(invalid)?;
        let platform = result.get("platformSource").ok_or(invalid)?;
        let issued_authority = &platform["sourceAuthority"];
        if params["includePlatformSource"] != true || result.get("locations").is_some()
            || result.get("dependencySource").is_some()
            || platform["snapshotHash"] != started["snapshotHash"]
            || platform["contextHash"] != mixed.authority["expectedContextHash"]
            || issued_authority["kind"] != authority["kind"]
            || issued_authority["baseSnapshotHash"] != started["snapshotHash"]
            || issued_authority["overlayHash"] != authority["overlayHash"]
            || issued_authority["documents"] != authority["documents"]
        {
            return Err(invalid.into());
        }
        let source = super::java_platform_source::normalize_kotlin_type_source(
            platform, context, &session.root, file, mixed.authority["sdkHome"].as_str().ok_or(invalid)?,
        )?;
        let content = source["content"].as_str().ok_or(invalid)?;
        let identity = source["association"]["jvmIdentity"]["ownerBinaryName"].as_str().ok_or(invalid)?;
        let name = identity.rsplit(['.', '$']).next().ok_or(invalid)?;
        let range = checked_source_range(content, &source["range"], true).ok_or(invalid)?;
        if !definition_range_matches_name(content, &range.start, &range.end, name) {
            return Err(invalid.into());
        }
        check_editor_cancellation(cancelled)?;
        return if let Some(selected) = documents.first() {
            Ok(json!({"requestId":request.request_id, "path":request.path, "kind":"typeDefinition",
                "version":selected.version, "platformSource":source}))
        } else {
            Ok(json!({"requestId":request.request_id, "path":request.path, "location":null, "platformSource":source}))
        };
    }
    if result.get("platformSource").is_some() { return Err(invalid.into()); }
    if origin == Some("dependency-source") {
        let attachment = result.get("dependencySource").ok_or(invalid)?;
        if params["includeDependencySource"] != true || result.get("locations").is_some()
            || attachment["jvmIdentity"]["kind"] != "type" || attachment.get("declarationName").is_some()
        {
            return Err(invalid.into());
        }
        let captured = (!documents.is_empty()).then_some(documents.as_slice());
        let source = checked_dependency_source(&mixed, &session.root, &params, &request.text, captured, attachment)?;
        check_editor_cancellation(cancelled)?;
        return if let Some(selected) = documents.first() {
            Ok(json!({"requestId":request.request_id, "path":request.path, "kind":"typeDefinition",
                "version":selected.version, "dependencySource":source}))
        } else {
            Ok(json!({"requestId":request.request_id, "path":request.path, "location":null, "dependencySource":source}))
        };
    }
    if result.get("dependencySource").is_some() { return Err(invalid.into()); }
    let [location] = result["locations"].as_array().ok_or(invalid)?.as_slice() else { return Err(invalid.into()); };
    let java = matches!(origin, Some("local-java-draft" | "local-java-saved" | "test-main-java-saved" | "upstream-java-saved"));
    let local_java_overlay = mixed_overlay && match result["sourceSetKind"].as_str() {
        Some("main") => result["javaEvidence"] == "draft-source-classes",
        Some("test") => mixed.test_java_overlay_expression_type_definition
            && mixed.accepts_test_java_evidence(&result["javaEvidence"]),
        _ => false,
    };
    let extension = if java { ".java" } else { ".kt" };
    let relative = location["path"].as_str().filter(|path| path.ends_with(extension)).ok_or(invalid)?;
    let target_path = session.root.join(safe_path(relative, &session.root)?);
    let prefix = request.path.strip_suffix(file).filter(|prefix| prefix.is_empty() || prefix.ends_with('/')).ok_or(invalid)?;
    let range = &location["range"];
    let mut target = json!({"path": format!("{prefix}{relative}"), "range": range});
    let saved;
    let text = if let Some(document) = documents.iter().find(|doc| doc.path == relative) {
        match origin {
            Some("same-source-set-kotlin-draft") => {}
            Some("local-java-draft") if local_java_overlay => {}
            Some("upstream-kotlin-draft") if mixed.upstream_draft_expression_type_definition && relative != file => {}
            _ => return Err(invalid.into()),
        }
        target["version"] = json!(document.version);
        &document.text
    } else {
        match origin {
            Some("same-source-set-kotlin-saved") => {}
            Some("upstream-kotlin-saved") if mixed.upstream_expression_type_definition && relative != file => {}
            Some("local-java-saved") if local_java_overlay => {}
            Some("local-java-saved") if mixed.local_java_expression_type_definition
                && !mixed_overlay && result["sourceSetKind"] == "main" && result["javaEvidence"] == "saved-source-classes" => {}
            Some("test-main-java-saved") if mixed.test_main_java_expression_type_definition
                && result["sourceSetKind"] == "test" && mixed.accepts_test_java_evidence(&result["javaEvidence"]) => {}
            Some("upstream-java-saved") if mixed.upstream_java_expression_type_definition
                && result["sourceSetKind"] == "main" => {}
            Some("upstream-java-saved") if mixed.test_upstream_java_expression_type_definition
                && result["sourceSetKind"] == "test" && mixed.accepts_test_java_evidence(&result["javaEvidence"]) => {}
            _ => return Err(invalid.into()),
        }
        saved = read_saved_source(&target_path)?;
        target["savedText"] = json!(&saved);
        &saved
    };
    verify_definition_digest(&result, relative, text)?;
    let start: Position = serde_json::from_value(range["start"].clone()).map_err(|_| invalid)?;
    let end: Position = serde_json::from_value(range["end"].clone()).map_err(|_| invalid)?;
    let name = result["typeName"].as_str().filter(|name| !name.is_empty()).ok_or(invalid)?;
    if !definition_range_matches_name(text, &start, &end, name) {
        return Err(invalid.into());
    }
    check_editor_cancellation(cancelled)?;
    let mut response = json!({"requestId": request.request_id, "path": request.path, "location": target});
    if let Some(selected) = documents.first() {
        response["kind"] = json!("typeDefinition");
        response["version"] = json!(selected.version);
    }
    Ok(response)
}

#[tauri::command]
pub async fn read_refactorkit_kotlin_definition<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    state: tauri::State<'_, JavaProjectContextState>,
    request: Request,
    position: Position,
    type_definition: Option<bool>,
    type_definition_draft: Option<TypeDefinitionDraft>,
    on_registered: Option<tauri::ipc::JavaScriptChannelId>,
) -> Result<Value, KotlinEditorReadError> {
    if window.label() != "main" {
        return Err("Kotlin Go to Definition requires the main workspace window.".into());
    }
    let expression_type = type_definition == Some(true);
    if (expression_type && !request.path.ends_with(".kt")) || (!expression_type && type_definition_draft.is_some()) {
        return Err("Kotlin Go to Type Definition requires a project source file.".into());
    }
    if let Some(draft) = &type_definition_draft {
        if !valid_draft_version(draft.version) || draft.text.len() > MAX_SOURCE_BYTES
            || draft.companions.len() >= MAX_DRAFT_OVERLAY_DOCUMENTS || draft.companions.iter().any(|doc| {
                !valid_draft_version(doc.version) || doc.text.len() > MAX_SOURCE_BYTES
            }) || draft.companions.iter().fold(draft.text.len(), |total, doc| total.saturating_add(doc.text.len()))
                > MAX_DRAFT_OVERLAY_BYTES
        {
            return Err("The captured Kotlin drafts are invalid.".into());
        }
    }
    let selected = type_definition_draft.as_ref().map_or(request.text.as_str(), |draft| draft.text.as_str());
    if !valid_position(selected, &position) {
        return Err("The Kotlin cursor is outside the saved source.".into());
    }
    let cancellation = DraftCancellation::register_channel(&request, &DraftKind::Definition, &window, on_registered)?;
    let shared = state.shared();
    crate::commands::blocking::run_with_error(move || {
        let cancelled = cancellation.as_ref().map(|registration| registration.0.as_ref());
        check_editor_cancellation(cancelled)?;
        if expression_type {
            return read(request, Some(shared), |session, request, file, toolchain| {
                read_expression_type_definition(session, request, file, toolchain, position, type_definition_draft, cancelled)
            });
        }
        if request.path.ends_with(".kts") {
            return read_standalone_script(request, ScriptQuery::Definition(&position), None, cancelled);
        }
        read(
            request,
            Some(shared),
            |session, request, file, toolchain| {
                read_definition(session, request, file, toolchain, position, cancelled)
            },
        )
    })
    .await
}

#[tauri::command]
pub async fn preview_refactorkit_kotlin_rename(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, JavaProjectContextState>,
    mut request: Request,
    context: Value,
    position: Position,
    new_name: String,
    accept_external_consumer_risk: Option<bool>,
) -> Result<Value, KotlinEditorReadError> {
    if window.label() != "main" {
        return Err("Kotlin rename requires the main workspace window.".into());
    }
    if !valid_position(&request.text, &position) || new_name.is_empty() || new_name.len() > 128 {
        return Err("The Kotlin rename cursor or name is invalid.".into());
    }
    request.gradle_context = Some(
        serde_json::from_value(context).map_err(|_| "Invalid Kotlin rename project context.")?,
    );
    let shared = state.shared();
    crate::commands::blocking::run_with_error(move || {
        read_saved(
            request,
            Some(shared),
            Some(SavedEdit::Rename),
            |session, request, file, toolchain| {
                read_rename_preview(session, request, file, toolchain, position, &new_name,
                    accept_external_consumer_risk.unwrap_or(false))
            },
        )
    })
    .await
}

#[tauri::command]
pub async fn preview_refactorkit_kotlin_organize_imports(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, JavaProjectContextState>,
    request: Request,
    context: Value,
) -> Result<Value, KotlinEditorReadError> {
    preview_kotlin_file_edit(
        window,
        state,
        request,
        context,
        SavedEdit::OrganizeImports,
        FileEditSelection::WholeFile,
    )
    .await
}

#[tauri::command]
pub async fn preview_refactorkit_kotlin_format(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, JavaProjectContextState>,
    request: Request,
    context: Value,
) -> Result<Value, KotlinEditorReadError> {
    preview_kotlin_file_edit(
        window,
        state,
        request,
        context,
        SavedEdit::Format,
        FileEditSelection::WholeFile,
    )
    .await
}

#[tauri::command]
pub async fn preview_refactorkit_kotlin_safe_delete(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, JavaProjectContextState>,
    request: Request,
    context: Value,
    position: Position,
) -> Result<Value, KotlinEditorReadError> {
    preview_kotlin_file_edit(
        window,
        state,
        request,
        context,
        SavedEdit::SafeDelete,
        FileEditSelection::Declaration(position),
    )
    .await
}

#[tauri::command]
pub async fn read_refactorkit_kotlin_parameters(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, JavaProjectContextState>,
    mut request: Request,
    context: Value,
    position: Position,
    operation: KotlinParameterOperation,
) -> Result<Value, KotlinEditorReadError> {
    if window.label() != "main" || !valid_position(&request.text, &position) {
        return Err("Select a saved Kotlin function in the main workspace window.".into());
    }
    request.gradle_context = Some(
        serde_json::from_value(context)
            .map_err(|_| "Invalid Kotlin Change Signature project context.")?,
    );
    let shared = state.shared();
    crate::commands::blocking::run_with_error(move || {
        read(
            request,
            Some(shared),
            |session, request, file, toolchain| {
                read_change_signature_parameters(
                    session, request, file, toolchain, position, operation,
                )
            },
        )
    })
    .await
}

#[tauri::command]
pub async fn preview_refactorkit_kotlin_reorder_parameters(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, JavaProjectContextState>,
    request: Request,
    context: Value,
    position: Position,
    order: Vec<String>,
) -> Result<Value, KotlinEditorReadError> {
    if !valid_position(&request.text, &position)
        || !(2..=MAX_KOTLIN_REORDER_PARAMETERS).contains(&order.len())
        || order.iter().collect::<BTreeSet<_>>().len() != order.len()
        || order.iter().any(|name| !kotlin_binding_name(name))
    {
        return Err("Choose a valid Kotlin parameter order from the saved function.".into());
    }
    preview_kotlin_file_edit(
        window,
        state,
        request,
        context,
        SavedEdit::ReorderParameters,
        FileEditSelection::Parameters { position, order },
    )
    .await
}

#[tauri::command]
pub async fn preview_refactorkit_kotlin_add_parameter(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, JavaProjectContextState>,
    request: Request,
    context: Value,
    position: Position,
    name: String,
    default_argument: i32,
) -> Result<Value, KotlinEditorReadError> {
    if !valid_position(&request.text, &position) || !kotlin_binding_name(&name) {
        return Err("Select a saved Kotlin function and enter the new Int parameter.".into());
    }
    preview_kotlin_file_edit(
        window,
        state,
        request,
        context,
        SavedEdit::AddParameter,
        FileEditSelection::AddedParameter {
            position,
            name,
            default_argument,
        },
    )
    .await
}

#[tauri::command]
pub async fn preview_refactorkit_kotlin_remove_parameter(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, JavaProjectContextState>,
    request: Request,
    context: Value,
    position: Position,
    name: String,
) -> Result<Value, KotlinEditorReadError> {
    if !valid_position(&request.text, &position) || !kotlin_binding_name(&name) {
        return Err("Choose the saved Kotlin parameter to remove.".into());
    }
    preview_kotlin_file_edit(
        window,
        state,
        request,
        context,
        SavedEdit::RemoveParameter,
        FileEditSelection::NamedParameter { position, name },
    )
    .await
}

#[tauri::command]
pub async fn preview_refactorkit_kotlin_change_return_type(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, JavaProjectContextState>,
    request: Request,
    context: Value,
    position: Position,
    target_type: Option<KotlinReturnType>,
    accept_external_consumer_risk: Option<bool>,
) -> Result<Value, KotlinEditorReadError> {
    preview_kotlin_file_edit(
        window,
        state,
        request,
        context,
        SavedEdit::ChangeReturnType,
        FileEditSelection::ReturnType {
            position,
            target_type: target_type.unwrap_or(KotlinReturnType::Long),
            accept_external_consumer_risk: accept_external_consumer_risk.unwrap_or(false),
        },
    )
    .await
}

#[tauri::command]
pub async fn preview_refactorkit_kotlin_change_parameter_type(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, JavaProjectContextState>,
    request: Request,
    context: Value,
    position: Position,
    name: String,
) -> Result<Value, KotlinEditorReadError> {
    if !valid_position(&request.text, &position) || !kotlin_binding_name(&name) {
        return Err("Choose the saved Kotlin Int parameter to review.".into());
    }
    preview_kotlin_file_edit(
        window,
        state,
        request,
        context,
        SavedEdit::ChangeParameterType,
        FileEditSelection::NamedParameter { position, name },
    )
    .await
}

#[tauri::command]
pub async fn preview_refactorkit_kotlin_inline_method(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, JavaProjectContextState>,
    mut request: Request,
    context: Value,
    position: Position,
) -> Result<Value, KotlinEditorReadError> {
    if window.label() != "main" || !valid_position(&request.text, &position) {
        return Err(
            "Kotlin Inline Method requires a saved cursor in the main workspace window.".into(),
        );
    }
    request.gradle_context = Some(
        serde_json::from_value(context)
            .map_err(|_| "Invalid Kotlin Inline Method project context.")?,
    );
    let shared = state.shared();
    crate::commands::blocking::run_with_error(move || {
        read_saved(
            request,
            Some(shared),
            Some(SavedEdit::InlineMethod),
            |session, request, file, toolchain| {
                read_inline_method_preview(session, request, file, toolchain, position)
            },
        )
    })
    .await
}

#[tauri::command]
pub async fn preview_refactorkit_kotlin_extract_method(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, JavaProjectContextState>,
    mut request: Request,
    context: Value,
    range: KotlinExpressionRange,
    new_name: String,
) -> Result<Value, KotlinEditorReadError> {
    if window.label() != "main"
        || (range.start.line, range.start.character) >= (range.end.line, range.end.character)
        || !valid_position(&request.text, &range.start)
        || !valid_position(&request.text, &range.end)
        || new_name.is_empty()
        || new_name.len() > 128
        || new_name.chars().any(char::is_control)
    {
        return Err("Kotlin Extract Method requires a saved expression and a helper name.".into());
    }
    request.gradle_context = Some(
        serde_json::from_value(context)
            .map_err(|_| "Invalid Kotlin Extract Method project context.")?,
    );
    let shared = state.shared();
    crate::commands::blocking::run_with_error(move || {
        read_saved(
            request,
            Some(shared),
            Some(SavedEdit::ExtractMethod),
            |session, request, file, toolchain| {
                read_extract_method_preview(session, request, file, toolchain, range, new_name)
            },
        )
    })
    .await
}

#[tauri::command]
pub async fn preview_refactorkit_kotlin_inline_variable(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, JavaProjectContextState>,
    request: Request,
    context: Value,
    position: Position,
) -> Result<Value, KotlinEditorReadError> {
    preview_kotlin_file_edit(
        window,
        state,
        request,
        context,
        SavedEdit::InlineVariable,
        FileEditSelection::Declaration(position),
    )
    .await
}

#[tauri::command]
pub async fn preview_refactorkit_kotlin_extract_variable(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, JavaProjectContextState>,
    request: Request,
    context: Value,
    range: KotlinExpressionRange,
    new_name: String,
) -> Result<Value, KotlinEditorReadError> {
    if !valid_position(&request.text, &range.start)
        || !valid_position(&request.text, &range.end)
        || (range.start.line, range.start.character) >= (range.end.line, range.end.character)
        || new_name.is_empty()
        || new_name.len() > 128
    {
        return Err(
            "Kotlin Extract Variable requires a nonempty saved selection and a variable name."
                .into(),
        );
    }
    preview_kotlin_file_edit(
        window,
        state,
        request,
        context,
        SavedEdit::ExtractVariable,
        FileEditSelection::Expression { range, new_name },
    )
    .await
}

#[tauri::command]
pub async fn preview_refactorkit_kotlin_move(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, JavaProjectContextState>,
    mut request: Request,
    context: Value,
    position: Position,
    target_package: String,
    accept_external_consumer_risk: bool,
) -> Result<Value, KotlinEditorReadError> {
    if window.label() != "main" || !accept_external_consumer_risk {
        return Err(
            "Review the external caller limitation before moving the Kotlin declaration.".into(),
        );
    }
    if !valid_position(&request.text, &position)
        || target_package.is_empty()
        || target_package.len() > 256
    {
        return Err("The Kotlin move cursor or target package is invalid.".into());
    }
    request.gradle_context =
        Some(serde_json::from_value(context).map_err(|_| "Invalid Kotlin move project context.")?);
    let shared = state.shared();
    crate::commands::blocking::run_with_error(move || {
        read_saved(
            request,
            Some(shared),
            Some(SavedEdit::Move),
            |session, request, file, toolchain| {
                read_move_preview(session, request, file, toolchain, position, &target_package)
            },
        )
    })
    .await
}

async fn preview_kotlin_file_edit(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, JavaProjectContextState>,
    mut request: Request,
    context: Value,
    edit: SavedEdit,
    selection: FileEditSelection,
) -> Result<Value, KotlinEditorReadError> {
    if window.label() != "main" {
        return Err("Kotlin editing requires the main workspace window.".into());
    }
    if let FileEditSelection::Declaration(position) | FileEditSelection::ReturnType { position, .. } = &selection {
        if !valid_position(&request.text, position) {
            return Err("The Kotlin cursor is outside the saved source.".into());
        }
    }
    request.gradle_context =
        Some(serde_json::from_value(context).map_err(|_| "Invalid Kotlin edit project context.")?);
    let shared = state.shared();
    crate::commands::blocking::run_with_error(move || {
        read_saved(
            request,
            Some(shared),
            Some(edit),
            |session, request, file, toolchain| {
                read_file_edit_preview(session, request, file, toolchain, edit, selection)
            },
        )
    })
    .await
}

fn edit_settings(request: &Request, context: Value) -> Result<Value, String> {
    let selected: ProjectContext =
        serde_json::from_value(context).map_err(|_| "Invalid Kotlin edit project context.")?;
    if selected.project_path != request.project_path || selected.sdk_home != request.sdk_home {
        return Err("The Kotlin edit project settings changed.".into());
    }
    serde_json::to_value(selected).map_err(|_| "Invalid Kotlin edit project context.".into())
}

#[derive(Clone, Copy)]
enum EditDiagnosticPhase {
    Preview,
    Apply,
    Rollback,
}

fn edit_diagnostics(
    edit: SavedEdit,
    result: &Value,
    phase: EditDiagnosticPhase,
) -> Option<Vec<&str>> {
    let diagnostics = result.as_array()?;
    if diagnostics.len() > 100
        || (matches!(edit, SavedEdit::Rename)
            && !matches!(phase, EditDiagnosticPhase::Rollback)
            && !diagnostics.is_empty())
    {
        return None;
    }
    let accepted: &[&str] = match phase {
        EditDiagnosticPhase::Preview => &["WARNING", "INFO"],
        EditDiagnosticPhase::Apply => &["warning", "information"],
        EditDiagnosticPhase::Rollback => &["error", "warning", "information"],
    };
    diagnostics
        .iter()
        .map(|row| {
            if !accepted.contains(&row["severity"].as_str()?) {
                return None;
            }
            row["message"]
                .as_str()
                .filter(|message| !message.is_empty() && message.len() <= 2048)
        })
        .collect()
}

fn edit_changes(result: &Value, path: &str) -> bool {
    modified_files(result, &BTreeSet::from([path]))
}

fn modified_files(result: &Value, expected: &BTreeSet<&str>) -> bool {
    path_set(&result["changedFilePaths"]).as_ref() == Some(expected)
        && result["changedFiles"].as_array().is_some_and(|changes| {
            changes.len() == expected.len() && changes.iter().map(|row| {
                (row["change"] == "modify" && row["previousPath"].is_null())
                    .then(|| row["path"].as_str()).flatten()
            }).collect::<Option<BTreeSet<_>>>().as_ref() == Some(expected)
        })
        && result["diagnosticsTruncated"] == false
        && hash(&result["snapshotHash"])
}

fn current_index(session: &mut Session) -> Result<(String, u64), String> {
    let index = session_call(session, "index.status", json!({}))?;
    let invalid = "RefactorKit did not attest the Kotlin project snapshot.";
    let generation = index["generation"]
        .as_u64()
        .filter(|generation| *generation > 0)
        .ok_or(invalid)?;
    let snapshot = index["snapshotHash"]
        .as_str()
        .filter(|_| hash(&index["snapshotHash"]))
        .ok_or(invalid)?;
    Ok((snapshot.into(), generation))
}

fn index_generation(session: &mut Session, snapshot: &Value) -> Result<u64, String> {
    let (current, generation) = current_index(session)?;
    if *snapshot != current {
        return Err("RefactorKit did not attest the Kotlin project snapshot.".into());
    }
    Ok(generation)
}

enum EditAttempt {
    Applied(Value),
    Refused(String),
    Uncertain,
}

fn apply_saved_edit(
    session: &mut Session,
    request: &Request,
    saved: &SavedSource,
    plan: &EditPlan,
) -> EditAttempt {
    let preview = &plan.preview;
    let authority = (|| {
        let (started, mixed) = start_semantic(
            session,
            request,
            saved.toolchain.clone(),
            "refactor.preview",
            plan.kind.preview_features(),
        )?;
        let mixed = mixed.ok_or("RefactorKit did not attest the Kotlin edit context.")?;
        if started["snapshotHash"] != preview["snapshotHash"]
            || started["toolchainProjectionHash"] != preview["toolchainProjectionHash"]
            || mixed.authority["expectedContextHash"] != preview["contextHash"]
        {
            return Err("The Kotlin project changed. Preview the edit again.".into());
        }
        let generation = index_generation(session, &started["snapshotHash"])?;
        saved.verify(&request.text)?;
        if let Some(files) = &plan.modified {
            if files.current_hashes(saved)? != files.before {
                return Err("A reviewed source file changed. Preview the edit again.".into());
            }
        }
        Ok(json!({
            "planId": preview["planId"], "expectedSnapshotHash": preview["snapshotHash"],
            "expectedIndexGeneration": generation, "semanticLease": started["semanticLease"],
            "javaContext": mixed.authority,
        }))
    })();
    let params = match authority {
        Ok(params) => params,
        Err(error) => return EditAttempt::Refused(error),
    };
    match session_call_until_shutdown_detailed(
        session,
        "refactor.apply",
        params,
        plan.kind.timeout(),
        &SHUTDOWN,
    ) {
        Ok(result) => EditAttempt::Applied(result),
        Err(error)
            if error.kind == SessionCallErrorKind::Rejected
                && matches!(
                    error.rpc_code,
                    Some(-32001 | -32002 | -32008 | -32009 | -32013 | -32014 | -32015)
                ) =>
        {
            EditAttempt::Refused(
                "RefactorKit refused to apply the Kotlin edit. Review the saved project again."
                    .into(),
            )
        }
        Err(_) => EditAttempt::Uncertain,
    }
}

fn transaction_id(result: &Value) -> Option<&str> {
    result["transactionId"].as_str().filter(|id| {
        id.starts_with("transaction-")
            && id.len() <= 128
            && id
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
    })
}

const UNKNOWN_EDIT_OUTCOME: &str = "RefactorKit did not confirm the Kotlin edit transaction. Check the source and project recovery before retrying.";

#[tauri::command]
pub async fn apply_refactorkit_kotlin_edit(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, JavaProjectContextState>,
    mut request: Request,
    context: Value,
    plan_id: String,
) -> Result<Value, String> {
    if window.label() != "main" {
        return Err("Kotlin edit requires the main workspace window.".into());
    }
    let settings = edit_settings(&request, context)?;
    request.gradle_context = Some(
        serde_json::from_value(settings.clone())
            .map_err(|_| "Invalid Kotlin edit project context.")?,
    );
    let shared = state.shared();
    crate::commands::blocking::run(move || {
        let _query = QUERY.try_lock().map_err(|_| "A Kotlin analysis request is already running.")?;
        if SHUTDOWN.load(Ordering::SeqCst) {
            return Err("The IDE is closing.".into());
        }
        let saved = saved_source(&request)?;
        let before = digest(request.text.as_bytes());
        with_selected_session(&shared, &saved.binding, request.workspace_generation, &settings, |active| {
            if active.session.root != saved.project
                || active.opened.as_ref().is_none_or(|(snapshot, _)| *snapshot != settings["snapshotHash"])
                || !active.editor_reviews.is_empty()
                || !active.editor_transactions.is_empty()
                || !active.maven_module_rename_plans.is_empty()
                || !active.maven_module_rename_transactions.is_empty()
            {
                return Ok(Err("The Kotlin edit can no longer be applied in this project.".into()));
            }
            let Some(plan) = active.kotlin_edit_plan.as_ref().filter(|plan| {
                plan.preview["planId"] == plan_id && plan.preview["path"] == request.path && plan.source_hash == before
            }) else {
                return Ok(Err("Preview this saved Kotlin edit before applying it.".into()));
            };
            if !plan.kind.can_apply(&active.capabilities, &plan.preview) {
                return Ok(Err("This runtime does not offer verified Apply for the Kotlin preview.".into()));
            }
            if let Some(moved) = &plan.moved {
                if moved.hashes(&saved)? != moved.before {
                    return Ok(Err("A reviewed Kotlin move file changed. Preview the move again.".into()));
                }
            }
            let attempt = apply_saved_edit(&mut active.session, &request, &saved, plan);
            let kind = plan.kind;
            let expected_context = plan.preview["contextHash"].clone();
            let EditPlan { mut moved, mut modified, .. } = active.kotlin_edit_plan.take().unwrap();
            let stopped = session_call(&mut active.session, "kotlin.semantic.stop", json!({}));
            if !matches!(stopped, Ok(ref result) if result["languageId"] == "kotlin" && result["stopped"].is_boolean()) {
                active.retire_context();
                return Ok(Err(UNKNOWN_EDIT_OUTCOME.into()));
            }
            match attempt {
                EditAttempt::Applied(result) => {
                    let verified = (|| {
                        let id = transaction_id(&result).ok_or(UNKNOWN_EDIT_OUTCOME)?;
                        let warnings = edit_diagnostics(kind, &result["diagnostics"], EditDiagnosticPhase::Apply).ok_or(UNKNOWN_EDIT_OUTCOME)?;
                        if result["status"] != "applied" || result["planId"] != plan_id
                            || result["appliedContextHash"] != expected_context
                            || !saved.is_current()
                        {
                            return Err(UNKNOWN_EDIT_OUTCOME.into());
                        }
                        let (path, after, changes) = if let Some(files) = &mut moved {
                            let changes = files.changes(&saved, &result, false)?;
                            let hashes = files.hashes(&saved)?;
                            let content = hashes[&files.to].clone().filter(|hash| hash != &before)
                                .ok_or(UNKNOWN_EDIT_OUTCOME)?;
                            if hashes[&files.from].is_some() || files.callers.iter()
                                .any(|path| hashes[path].is_none() || hashes[path] == files.before[path])
                            {
                                return Err(UNKNOWN_EDIT_OUTCOME.into());
                            }
                            files.after = Some(hashes);
                            (workspace_edit_path(&saved, &files.to)?, content, Some(changes))
                        } else if let Some(files) = &mut modified {
                            let changes = files.changes(&saved, &result)?;
                            let hashes = files.current_hashes(&saved)?;
                            if files.before.iter().any(|(path, hash)| hashes[path] == *hash) {
                                return Err(UNKNOWN_EDIT_OUTCOME.into());
                            }
                            let after = hashes[&saved.project_file].clone();
                            files.after = Some(hashes);
                            (request.path.clone(), after, Some(changes))
                        } else {
                            if !edit_changes(&result, &saved.project_file) {
                                return Err(UNKNOWN_EDIT_OUTCOME.into());
                            }
                            let after = digest(read_saved_source(&saved.file)?.as_bytes());
                            if after == before {
                                return Err(UNKNOWN_EDIT_OUTCOME.into());
                            }
                            (request.path.clone(), after, None)
                        };
                        let (snapshot, generation) = current_index(&mut active.session)?;
                        refresh_saved_authority(active, &snapshot, generation);
                        active.kotlin_edit_transaction = Some(EditTransaction {
                            kind, id: id.into(), path: path.clone(), before, after, moved, modified,
                        });
                        let mut response = json!({"path": path, "transactionId": id, "warnings": warnings});
                        if let Some(changes) = changes {
                            response["changedFiles"] = changes;
                        }
                        Ok(response)
                    })();
                    if verified.is_err() {
                        active.retire_context();
                    }
                    Ok(verified)
                }
                EditAttempt::Refused(error) if saved.verify(&request.text).is_ok()
                    && moved.as_ref().is_none_or(|files| files.hashes(&saved).is_ok_and(|hashes| hashes == files.before))
                    && modified.as_ref().is_none_or(|files| files.current_hashes(&saved).is_ok_and(|hashes| hashes == files.before))
                    && index_generation(&mut active.session, &settings["snapshotHash"]).is_ok() =>
                {
                    Ok(Err(error))
                }
                _ => {
                    active.retire_context();
                    Ok(Err(UNKNOWN_EDIT_OUTCOME.into()))
                }
            }
        })?
    }).await
}

#[tauri::command]
pub async fn rollback_refactorkit_kotlin_edit(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, JavaProjectContextState>,
    request: Request,
    context: Value,
    transaction_id: String,
) -> Result<Value, String> {
    if window.label() != "main" {
        return Err("Kotlin edit requires the main workspace window.".into());
    }
    let settings = edit_settings(&request, context)?;
    let shared = state.shared();
    crate::commands::blocking::run(move || {
        let _query = QUERY.try_lock().map_err(|_| "A Kotlin analysis request is already running.")?;
        if SHUTDOWN.load(Ordering::SeqCst) {
            return Err("The IDE is closing.".into());
        }
        let saved = saved_source(&request)?;
        with_workspace_session(&shared, &saved.binding, request.workspace_generation, &settings, |active| {
            let mut rollback_may_have_written = false;
            let verified = (|| {
                let transaction = active.kotlin_edit_transaction.as_ref().filter(|transaction| {
                    transaction.id == transaction_id && transaction.path == request.path
                        && transaction.after == digest(request.text.as_bytes())
                }).ok_or("The Kotlin edit transaction no longer matches this saved source.")?;
                if active.session.root != saved.project
                    || !advertised_access(&active.capabilities, "patch.rollback", &[], true)
                {
                    return Err("The Kotlin edit transaction is no longer available in this project.".into());
                }
                saved.verify(&request.text)?;
                if let Some(files) = &transaction.moved {
                    if Some(files.hashes(&saved)?) != files.after {
                        return Err("A saved Kotlin move file changed. Restore the reviewed files before undoing.".into());
                    }
                }
                if let Some(files) = &transaction.modified {
                    if Some(files.current_hashes(&saved)?) != files.after {
                        return Err("A saved source file changed. Restore the reviewed files before undoing.".into());
                    }
                }
                rollback_may_have_written = true;
                let response = session_call_until_shutdown_detailed(&mut active.session, "patch.rollback",
                    json!({"transactionId": transaction_id}),
                    if matches!(transaction.kind, SavedEdit::Rename) { transaction.kind.timeout() } else { TIMEOUT },
                    &SHUTDOWN);
                let result = match response {
                    Ok(result) => result,
                    Err(error) if error.kind == SessionCallErrorKind::Rejected
                        && saved.verify(&request.text).is_ok()
                        && transaction.moved.as_ref().is_none_or(|files|
                            files.hashes(&saved).is_ok_and(|hashes| Some(hashes) == files.after))
                        && transaction.modified.as_ref().is_none_or(|files|
                            files.current_hashes(&saved).is_ok_and(|hashes| Some(hashes) == files.after)) =>
                    {
                        rollback_may_have_written = false;
                        return Err("RefactorKit refused to undo the Kotlin edit. Check the saved source and recovery.".into());
                    }
                    Err(_) => return Err(UNKNOWN_EDIT_OUTCOME.into()),
                };
                let warnings = edit_diagnostics(transaction.kind, &result["diagnostics"], EditDiagnosticPhase::Rollback).ok_or(UNKNOWN_EDIT_OUTCOME)?;
                if result["status"] != "rolledBack" || result["rolledBack"] != true
                    || result["transactionId"] != transaction_id || !saved.is_current()
                {
                    return Err(UNKNOWN_EDIT_OUTCOME.into());
                }
                let mut normalized = json!({"path": request.path, "transactionId": transaction_id, "warnings": warnings});
                if let Some(files) = &transaction.moved {
                    if files.hashes(&saved)? != files.before {
                        return Err(UNKNOWN_EDIT_OUTCOME.into());
                    }
                    normalized["changedFiles"] = files.changes(&saved, &result, true)?;
                    normalized["path"] = json!(workspace_edit_path(&saved, &files.from)?);
                } else if let Some(files) = &transaction.modified {
                    if files.current_hashes(&saved)? != files.before {
                        return Err(UNKNOWN_EDIT_OUTCOME.into());
                    }
                    normalized["changedFiles"] = files.changes(&saved, &result)?;
                } else if !edit_changes(&result, &saved.project_file)
                    || digest(read_saved_source(&saved.file)?.as_bytes()) != transaction.before
                {
                    return Err(UNKNOWN_EDIT_OUTCOME.into());
                }
                let (snapshot, generation) = current_index(&mut active.session)?;
                refresh_saved_authority(active, &snapshot, generation);
                active.kotlin_edit_transaction = None;
                Ok(normalized)
            })();
            if verified.is_err() && rollback_may_have_written {
                active.retire_context();
            }
            Ok(verified)
        })?
    }).await
}

async fn read_kotlin_saved_navigation<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    state: tauri::State<'_, JavaProjectContextState>,
    request: Request,
    position: Position,
    query: KotlinNavigationQuery,
    on_registered: Option<tauri::ipc::JavaScriptChannelId>,
) -> Result<Value, KotlinEditorReadError> {
    if window.label() != "main" || !valid_position(&request.text, &position) {
        return Err("Kotlin navigation requires a saved cursor in the main workspace.".into());
    }
    let kind = match query {
        KotlinNavigationQuery::Implementations => DraftKind::Implementations,
        KotlinNavigationQuery::TypeHierarchy => DraftKind::TypeHierarchy,
        KotlinNavigationQuery::CallHierarchy => DraftKind::CallHierarchy,
    };
    let cancellation = DraftCancellation::register_channel(&request, &kind, &window, on_registered)?;
    let shared = state.shared();
    crate::commands::blocking::run_with_error(move || {
        let cancelled = cancellation.as_ref().map(|registration| registration.0.as_ref());
        check_editor_cancellation(cancelled)?;
        if request.path.ends_with(".kts") {
            let script_query = match query {
                KotlinNavigationQuery::CallHierarchy => ScriptQuery::CallHierarchy(&position),
                KotlinNavigationQuery::Implementations => ScriptQuery::Implementations(&position),
                KotlinNavigationQuery::TypeHierarchy => ScriptQuery::TypeHierarchy(&position),
            };
            return read_standalone_script(request, script_query, None, cancelled);
        }
        read(
            request,
            Some(shared),
            |session, request, file, toolchain| {
                read_saved_navigation(session, request, file, toolchain, position, query, cancelled)
            },
        )
    })
    .await
}

#[tauri::command]
pub async fn read_refactorkit_kotlin_implementations<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    state: tauri::State<'_, JavaProjectContextState>,
    request: Request,
    position: Position,
    on_registered: Option<tauri::ipc::JavaScriptChannelId>,
) -> Result<Value, KotlinEditorReadError> {
    read_kotlin_saved_navigation(
        window,
        state,
        request,
        position,
        KotlinNavigationQuery::Implementations,
        on_registered,
    )
    .await
}

#[tauri::command]
pub async fn read_refactorkit_kotlin_type_hierarchy<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    state: tauri::State<'_, JavaProjectContextState>,
    request: Request,
    position: Position,
    on_registered: Option<tauri::ipc::JavaScriptChannelId>,
) -> Result<Value, KotlinEditorReadError> {
    read_kotlin_saved_navigation(
        window,
        state,
        request,
        position,
        KotlinNavigationQuery::TypeHierarchy,
        on_registered,
    )
    .await
}

#[tauri::command]
pub async fn read_refactorkit_kotlin_call_hierarchy<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    state: tauri::State<'_, JavaProjectContextState>,
    request: Request,
    position: Position,
    on_registered: Option<tauri::ipc::JavaScriptChannelId>,
) -> Result<Value, KotlinEditorReadError> {
    read_kotlin_saved_navigation(
        window,
        state,
        request,
        position,
        KotlinNavigationQuery::CallHierarchy,
        on_registered,
    )
    .await
}

#[tauri::command]
pub async fn read_refactorkit_kotlin_references<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    state: tauri::State<'_, JavaProjectContextState>,
    request: Request,
    position: Position,
    on_registered: Option<tauri::ipc::JavaScriptChannelId>,
) -> Result<Value, KotlinEditorReadError> {
    if window.label() != "main" {
        return Err("Kotlin Find Usages requires the main workspace window.".into());
    }
    if !valid_position(&request.text, &position) {
        return Err("The Kotlin cursor is outside the saved source.".into());
    }
    let cancellation = DraftCancellation::register_channel(&request, &DraftKind::References, &window, on_registered)?;
    let shared = state.shared();
    crate::commands::blocking::run_with_error(move || {
        let cancelled = cancellation.as_ref().map(|registration| registration.0.as_ref());
        check_editor_cancellation(cancelled)?;
        if request.path.ends_with(".kts") {
            return read_standalone_script(request, ScriptQuery::References(&position), None, cancelled);
        }
        read(
            request,
            Some(shared),
            |session, request, file, toolchain| {
                read_references(session, request, file, toolchain, position, cancelled)
            },
        )
    })
    .await
}

#[tauri::command]
pub async fn read_refactorkit_kotlin_draft<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    state: tauri::State<'_, JavaProjectContextState>,
    request: Request,
    draft: Draft,
    saved_script_assistance: Option<bool>,
    format_lines: Option<LineRange>,
    parameter_hint_lines: Option<LineRange>,
    on_registered: Option<tauri::ipc::JavaScriptChannelId>,
) -> Result<Value, KotlinEditorReadError> {
    if window.label() != "main" {
        return Err("Kotlin editor assistance requires the main workspace window.".into());
    }
    if !valid_draft_version(draft.version)
        || format_lines.is_some_and(|lines| !matches!(draft.kind, DraftKind::Format) || !lines.valid(&draft.text))
        || parameter_hint_lines.is_some_and(|lines|
            !matches!(draft.kind, DraftKind::DocumentSymbols) || request.path.ends_with(".kts") ||
            lines.start_line > lines.end_line || lines.end_line > draft.text.bytes().filter(|byte| *byte == b'\n').count())
        || draft.companions.len() >= MAX_DRAFT_OVERLAY_DOCUMENTS
        || draft
            .companions
            .iter()
            .any(|document| !valid_draft_version(document.version))
        || draft
            .companions
            .iter()
            .fold(draft.text.len(), |total, document| {
                total.saturating_add(document.text.len())
            })
            > MAX_DRAFT_OVERLAY_BYTES
        || match (&draft.kind, &draft.position) {
            (DraftKind::Diagnostics | DraftKind::DocumentSymbols | DraftKind::Highlighting | DraftKind::Format | DraftKind::OrganizeImports, None) => false,
            (DraftKind::Diagnostics | DraftKind::DocumentSymbols | DraftKind::Highlighting | DraftKind::Format | DraftKind::OrganizeImports, Some(_)) | (_, None) => true,
            (_, Some(position)) => !valid_position(&draft.text, position),
        }
    {
        return Err("The Kotlin draft or cursor is invalid.".into());
    }
    let cancellation = DraftCancellation::register_channel(&request, &draft.kind, &window, on_registered)?;
    let shared = state.shared();
    crate::commands::blocking::run_with_error(move || {
        let cancelled = cancellation.as_ref().map(|registration| registration.0.as_ref());
        check_editor_cancellation(cancelled)?;
        if request.path.ends_with(".kts") {
            let query = match (&draft.kind, &draft.position) {
                (DraftKind::Diagnostics, None) => ScriptQuery::Diagnostics,
                (DraftKind::Format, None) => ScriptQuery::Format(format_lines),
                (DraftKind::Definition, Some(position)) => ScriptQuery::Definition(position),
                (DraftKind::References, Some(position)) => ScriptQuery::References(position),
                (DraftKind::CallHierarchy, Some(position)) => ScriptQuery::CallHierarchy(position),
                (DraftKind::Implementations, Some(position)) => ScriptQuery::Implementations(position),
                (DraftKind::TypeHierarchy, Some(position)) => ScriptQuery::TypeHierarchy(position),
                (DraftKind::Hover, Some(position)) => ScriptQuery::Hover(position),
                (DraftKind::Completion, Some(position)) => ScriptQuery::Completion(position),
                (DraftKind::SignatureHelp, Some(position)) => ScriptQuery::SignatureHelp(position),
                _ => return Err("This form of editor assistance is unavailable for standalone Kotlin scripts.".into()),
            };
            if !draft.companions.is_empty() || draft.text.len() > MAX_SOURCE_BYTES {
                return Err("Standalone Kotlin script analysis requires a single buffer within the editor size limit.".into());
            }
            if saved_script_assistance == Some(true) {
                if !matches!(query, ScriptQuery::Hover(_) | ScriptQuery::Completion(_) | ScriptQuery::SignatureHelp(_))
                    || draft.text != request.text
                {
                    return Err("The Kotlin script editor request no longer matches the saved source.".into());
                }
                let mut response = read_standalone_script(request, query, None, cancelled)?;
                response["version"] = json!(draft.version);
                return Ok(response);
            }
            return read_standalone_script(request, query, Some((&draft.text, draft.version)), cancelled);
        }
        read(
            request,
            Some(shared),
            |session, request, file, toolchain| {
                read_draft_with_line_range(
                    session, request, file, toolchain, draft, cancelled, format_lines.or(parameter_hint_lines),
                )
            },
        )
    })
    .await
}

#[tauri::command]
pub fn cancel_refactorkit_kotlin_draft(
    window: tauri::WebviewWindow,
    cancellation: DraftCancellationId,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Kotlin editor assistance requires the main workspace window.".into());
    }
    cancel_draft(&cancellation)
}


#[cfg(test)]
mod tests;
