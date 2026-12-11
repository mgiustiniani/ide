use std::collections::{BTreeMap, BTreeSet};
use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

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
        "kotlin.testMainBootstrapUnavailable" => "RefactorKit could not compile the saved main sources for Kotlin test analysis. Check the main source diagnostics.",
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
    let range = script_range(content, &reply["range"], true).map_err(|_| invalid())?;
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

const DRAFT_DIAGNOSTIC_LIMIT: usize = 200;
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

fn draft_outline_overlay_hash(documents: &[Document]) -> String {
    let mut ordered: Vec<_> = documents.iter().collect();
    ordered.sort_unstable_by(|left, right| left.path.encode_utf16().cmp(right.path.encode_utf16()));
    let mut hasher = Sha256::new();
    for document in ordered {
        for field in [&document.path, &document.version.to_string(), &document.text] {
            hasher.update(field.as_bytes());
            hasher.update([0]);
        }
    }
    format!("{:x}", hasher.finalize())
}

fn draft_diagnostics(result: &Value, document: &Document) -> Result<Value, &'static str> {
    let invalid = "RefactorKit returned invalid Kotlin draft diagnostics.";
    let items = result["items"].as_array().ok_or(invalid)?;
    let total = result["total"]
        .as_u64()
        .filter(|total| *total <= u64::from(u32::MAX))
        .ok_or(invalid)?;
    let returned = items.len() as u64;
    let truncated = returned < total;
    if result["path"] != document.path
        || result["coverage"] != "compiler-diagnostics"
        || result["returned"] != returned
        || returned != total.min(DRAFT_DIAGNOSTIC_LIMIT as u64)
        || result["truncated"] != truncated
        || result["complete"] != !truncated
    {
        return Err(invalid);
    }
    let lines: Vec<_> = document.text.split('\n').collect();
    let diagnostics: Vec<Value> = items
        .iter()
        .map(|item| {
            let location = &item["location"];
            if location["path"] != document.path {
                return Err(invalid);
            }
            let range: KotlinExpressionRange =
                serde_json::from_value(location["range"].clone()).map_err(|_| invalid)?;
            let (mut start, mut end) = (range.start, range.end);
            if !valid_position(&document.text, &start)
                || !valid_position(&document.text, &end)
                || (start.line, start.character) > (end.line, end.character)
            {
                return Err(invalid);
            }
            let source = match item["locationPrecision"].as_str() {
                Some("exact-range") => "Kotlin compiler (draft)",
                Some("line-only") if start.line == end.line => {
                    start.character = 0;
                    end.character = lines[start.line as usize]
                        .trim_end_matches('\r')
                        .encode_utf16()
                        .count() as u64;
                    "Kotlin compiler (draft, line only)"
                }
                _ => return Err(invalid),
            };
            let severity = match item["severity"].as_str() {
                Some(severity @ ("error" | "warning" | "hint")) => severity,
                Some("info" | "information") => "information",
                _ => return Err(invalid),
            };
            let message = item["message"]
                .as_str()
                .filter(|value| !value.is_empty() && value.len() <= 4096)
                .ok_or(invalid)?;
            let mut diagnostic = json!({"source": source, "severity": severity, "message": message,
            "range": {
                "start": {"line": start.line, "character": start.character},
                "end": {"line": end.line, "character": end.character},
            }});
            if !item["code"].is_null() {
                let code = item["code"]
                    .as_str()
                    .filter(|value| !value.is_empty() && value.len() <= 256)
                    .ok_or(invalid)?;
                diagnostic["code"] = json!(code);
            }
            Ok(diagnostic)
        })
        .collect::<Result<_, _>>()?;
    Ok(json!({
        "diagnostics": diagnostics, "total": total, "truncated": truncated,
    }))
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

fn kotlin_import_identifier(name: &str) -> bool {
    let mut bytes = name.bytes();
    bytes.next().is_some_and(|byte| byte.is_ascii_alphabetic() || byte == b'_')
        && bytes.all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
}

fn kotlin_after_header_comments(mut text: &str) -> Option<&str> {
    loop {
        text = text.trim_start_matches([' ', '\t', '\r', '\n']);
        if text.starts_with("//") {
            text = text.split_once('\n')?.1;
        } else if let Some(comment) = text.strip_prefix("/*") {
            let mut depth = 1;
            text = comment;
            while depth != 0 {
                let marker = &text[text.find(['/', '*'])?..];
                if marker.starts_with("/*") {
                    depth += 1;
                    text = &marker[2..];
                } else if marker.starts_with("*/") {
                    depth -= 1;
                    text = &marker[2..];
                } else {
                    text = &marker[1..];
                }
            }
        } else {
            return Some(text);
        }
    }
}

fn kotlin_after_annotation_literal(text: &str) -> Option<&str> {
    if let Some(raw) = text.strip_prefix("\"\"\"") {
        let (body, rest) = raw.split_once("\"\"\"")?;
        return (!body.contains("${")).then_some(rest);
    }
    let quote = text.chars().next()?;
    let mut escaped = false;
    for (offset, ch) in text[1..].char_indices() {
        if matches!(ch, '\r' | '\n') {
            return None;
        }
        if escaped {
            escaped = false;
        } else if ch == quote {
            return Some(&text[offset + 2..]);
        } else if ch == '\\' {
            escaped = true;
        } else if quote == '"' && ch == '$' && text[offset + 2..].starts_with('{') {
            return None;
        }
    }
    None
}

fn kotlin_after_annotation_arguments(mut text: &str) -> Option<&str> {
    let mut closing = Vec::new();
    loop {
        if text.starts_with("//") || text.starts_with("/*") {
            text = kotlin_after_header_comments(text)?;
            continue;
        }
        let ch = text.chars().next()?;
        if matches!(ch, '"' | '\'') {
            text = kotlin_after_annotation_literal(text)?;
            continue;
        }
        text = &text[ch.len_utf8()..];
        match ch {
            '(' => closing.push(')'),
            '[' => closing.push(']'),
            ')' | ']' => {
                if closing.pop() != Some(ch) {
                    return None;
                }
                if closing.is_empty() {
                    return Some(text);
                }
            }
            '{' | '}' | '`' => return None,
            _ => {}
        }
    }
}

fn kotlin_after_file_header(mut text: &str) -> Option<&str> {
    loop {
        text = kotlin_after_header_comments(text)?;
        let Some(annotation) = text.strip_prefix("@file").and_then(|tail| tail.trim_start_matches([' ', '\t']).strip_prefix(':'))
        else { return Some(text) };
        let annotation = annotation.trim_start_matches([' ', '\t']);
        let after = if annotation.starts_with('[') {
            kotlin_after_annotation_arguments(annotation)?
        } else {
            let end = annotation.find(|ch: char| !(ch.is_ascii_alphanumeric() || ch == '_' || ch == '.'))
                .unwrap_or(annotation.len());
            if !annotation[..end].split('.').all(kotlin_import_identifier) {
                return None;
            }
            let after_name = annotation[end..].trim_start_matches([' ', '\t']);
            if after_name.starts_with('(') { kotlin_after_annotation_arguments(after_name)? } else { after_name }
        };
        let after = after.trim_start_matches([' ', '\t', '\r']);
        if !after.starts_with('\n') && !after.starts_with("//") {
            return None;
        }
        text = after;
    }
}

fn kotlin_package_directive(line: &str) -> bool {
    let mut words = line.split_ascii_whitespace();
    words.next() == Some("package")
        && words.next().is_some_and(|name| name.split('.').all(kotlin_import_identifier))
        && words.next().is_none()
}

fn kotlin_import_preamble(prefix: &str) -> bool {
    kotlin_after_file_header(prefix).is_some_and(|header| {
        header.is_empty() || header.split_once('\n').is_some_and(|(line, remaining)| {
            kotlin_package_directive(line) && remaining.trim_matches([' ', '\t', '\r', '\n']).is_empty()
        })
    })
}

fn check_missing_import_edit(source: &str, edit: &Value, name: &str, invalid: &'static str) -> Result<(), String> {
    let start: Position = serde_json::from_value(edit["range"]["start"].clone()).map_err(|_| invalid)?;
    let from = saved_parameter_offset(source, &start).ok_or(invalid)?;
    let header = kotlin_after_file_header(source).filter(|text| !text.is_empty()).ok_or(invalid)?;
    let (line, after_line) = header.split_once('\n').map_or((header, None), |(line, rest)| (line, Some(rest)));
    let token_offset = source.len() - header.len();
    let line_start = source[..token_offset].rfind('\n').map_or(0, |offset| offset + 1);
    if source[line_start..token_offset].contains(|ch| ch != ' ' && ch != '\t') {
        return Err(invalid.into());
    }
    let expected = if kotlin_package_directive(line) {
        source.len() - after_line.ok_or(invalid)?.len()
    } else {
        if line.starts_with("@file") || line.split_ascii_whitespace().next() == Some("package") {
            return Err(invalid.into());
        }
        line_start
    };
    let eol = if line.ends_with('\r') { "\r\n" } else { "\n" };
    if from != expected || start.character != 0 || edit["range"]["start"] != edit["range"]["end"]
        || edit["newText"] != format!("{eol}import {name}{eol}")
    {
        return Err(invalid.into());
    }
    Ok(())
}

fn check_import_organization_edit(source: &str, edit: &Value, invalid: &'static str) -> Result<(), String> {
    let start: Position = serde_json::from_value(edit["range"]["start"].clone()).map_err(|_| invalid)?;
    let end: Position = serde_json::from_value(edit["range"]["end"].clone()).map_err(|_| invalid)?;
    let from = saved_parameter_offset(source, &start).ok_or(invalid)?;
    let to = saved_parameter_offset(source, &end).ok_or(invalid)?;
    if start.character != 0 || from >= to
        || !kotlin_import_preamble(&source[..from])
        || !matches!(source.as_bytes().get(to), None | Some(b'\n' | b'\r'))
    {
        return Err(invalid.into());
    }
    let directives = |text: &str| -> Option<Vec<String>> {
        text.lines().filter(|line| !line.trim().is_empty()).map(|line| {
            let fields: Vec<_> = line.split_ascii_whitespace().collect();
            let name = match fields.as_slice() {
                ["import", name] => *name,
                ["import", name, "as", alias] if kotlin_import_identifier(alias) && !name.ends_with(".*") => *name,
                _ => return None,
            };
            let name = name.strip_suffix(".*").unwrap_or(name);
            name.contains('.').then_some(())?;
            name.split('.').all(kotlin_import_identifier).then(|| fields.join(" "))
        }).collect()
    };
    let mut before = directives(&source[from..to]).filter(|rows| !rows.is_empty()).ok_or(invalid)?;
    let replacement = edit["newText"].as_str().filter(|text| text.len() <= 64 * 1024).ok_or(invalid)?;
    for directive in directives(replacement).ok_or(invalid)? {
        let index = before.iter().position(|old| *old == directive).ok_or(invalid)?;
        before.swap_remove(index);
    }
    Ok(())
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

fn read_diagnostics(
    session: &mut Session,
    request: &Request,
    project_file: &str,
    toolchain: Value,
) -> Result<Value, KotlinEditorReadError> {
    let invalid = "RefactorKit returned invalid Kotlin diagnostics.";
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
    let timeout = if mixed.as_ref().is_some_and(|context| context.test_features.contains(&"kotlinSavedTestLocalJavaDiagnostics")) {
        KOTLIN_DRAFT_WORKER_TIMEOUT
    } else {
        TIMEOUT
    };
    let result = session_call_until_shutdown(session, "kotlin.diagnostics", params, timeout, &SHUTDOWN)?;
    if result["schemaVersion"] != 1
        || result["languageId"] != "kotlin"
        || result["requestId"] != request.request_id
        || result["snapshotHash"] != started["snapshotHash"]
        || result["semanticLease"] != started["semanticLease"]
    {
        return Err(invalid.into());
    }
    if result["status"] != "ready" {
        return Err(kotlin_refusal(result["failure"]["code"].as_str())
            .unwrap_or("RefactorKit could not check this saved Kotlin project.")
            .into());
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
        || !compiler_process_attested(&result)
    {
        return Err(invalid.into());
    }
    if let Some(mixed) = &mixed {
        if result["contextHash"] != mixed.authority["expectedContextHash"]
            || !hash(&result["providerSnapshotHash"])
        {
            return Err(invalid.into());
        }
    }
    if result["sourceSetKind"] == "test"
        && (!mixed
            .as_ref()
            .is_some_and(|context| context.accepts_test_java_evidence(&result["javaEvidence"]))
            || !hash(&result["ephemeralClasspathHash"]))
    {
        return Err(invalid.into());
    }
    let rows = result["diagnostics"]
        .as_array()
        .filter(|rows| rows.len() <= 2000)
        .ok_or(invalid)?;
    let lines: Vec<&str> = request.text.split('\n').collect();
    let mut diagnostics = Vec::new();
    for row in rows.iter().filter(|row| row["file"] == project_file) {
        let severity = match row["severity"].as_str() {
            Some(severity @ ("error" | "warning")) => severity,
            Some("info" | "information") => "information",
            Some("hint") => "hint",
            _ => return Err(invalid.into()),
        };
        let message = row["message"]
            .as_str()
            .filter(|text| !text.is_empty() && text.len() <= 4096)
            .ok_or(invalid)?;
        let line = row["line"].as_u64().ok_or(invalid)?;
        let (start, end, source) = match row["locationPrecision"].as_str() {
            Some("line-only") => {
                let text = usize::try_from(line)
                    .ok()
                    .and_then(|index| lines.get(index))
                    .ok_or(invalid)?;
                (
                    Position { line, character: 0 },
                    Position {
                        line,
                        character: text.trim_end_matches('\r').encode_utf16().count() as u64,
                    },
                    "Kotlin compiler (line only)",
                )
            }
            Some("exact-range") => (
                Position {
                    line,
                    character: row["character"].as_u64().ok_or(invalid)?,
                },
                Position {
                    line: row["endLine"].as_u64().ok_or(invalid)?,
                    character: row["endCharacter"].as_u64().ok_or(invalid)?,
                },
                "Kotlin compiler",
            ),
            _ => return Err(invalid.into()),
        };
        if !valid_position(&request.text, &start)
            || !valid_position(&request.text, &end)
            || (start.line, start.character) > (end.line, end.character)
        {
            return Err(invalid.into());
        }
        diagnostics.push(
            json!({"severity": severity, "message": message, "source": source, "range": {
                "start": {"line": start.line, "character": start.character},
                "end": {"line": end.line, "character": end.character},
            }}),
        );
    }
    Ok(
        json!({"requestId": request.request_id, "path": request.path,
        "otherDiagnostics": rows.len() - diagnostics.len(), "diagnostics": diagnostics}),
    )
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

const SCRIPT_QUERY: &str = "kotlin.script.query";

#[derive(Clone, Copy)]
enum ScriptQuery<'a> {
    Diagnostics,
    Format(Option<LineRange>),
    Definition(&'a Position),
    References(&'a Position),
    CallHierarchy(&'a Position),
    Implementations(&'a Position),
    TypeHierarchy(&'a Position),
    Outline { include_types: bool, include_nested_types: bool },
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

    fn parameters(self, path: &str) -> (&'static str, &'static str, &'static str, Option<&'a Position>) {
        match self {
            Self::Diagnostics if path.ends_with(".gradle.kts") => (
                "diagnostics", "gradleDslSavedSyntaxDiagnostics", "gradleDslDraftSyntaxDiagnostics", None,
            ),
            Self::Diagnostics => ("diagnostics", "standaloneSavedDiagnostics", "standaloneDraftDiagnostics", None),
            Self::Format(_) => ("format", "editorBufferFormat", "editorBufferFormat", None),
            Self::Definition(position) => ("definition", "standaloneSavedDefinition", "standaloneDraftDefinition", Some(position)),
            Self::References(position) => ("references", "standaloneSavedReferences", "standaloneDraftReferences", Some(position)),
            Self::CallHierarchy(position) => (
                "callHierarchy", "standaloneSavedCallHierarchy", "standaloneDraftCallHierarchy", Some(position),
            ),
            Self::Implementations(position) => (
                "implementations", "standaloneSavedImplementations", "standaloneDraftImplementations", Some(position),
            ),
            Self::TypeHierarchy(position) => (
                "typeHierarchy", "standaloneSavedTypeHierarchy", "standaloneDraftTypeHierarchy", Some(position),
            ),
            Self::Outline { .. } => ("outline", "standaloneSavedOutline", "standaloneDraftOutline", None),
            Self::Hover(position) => ("hover", "standaloneSavedHover", "standaloneDraftHover", Some(position)),
            Self::ParameterHints(_) => ("parameterHints", "standaloneSavedParameterHints", "standaloneDraftParameterHints", None),
            Self::Completion(position) => ("completion", "standaloneSavedCompletion", "standaloneDraftCompletion", Some(position)),
            Self::SignatureHelp(position) => ("signatureHelp", "standaloneSavedSignatureHelp", "standaloneDraftSignatureHelp", Some(position)),
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ScriptDraft {
    text: String,
    version: u64,
}

fn read_standalone_script(
    mut request: Request,
    query: ScriptQuery<'_>,
    draft: Option<(&str, u64)>,
    cancelled: Option<&AtomicBool>,
) -> Result<Value, KotlinEditorReadError> {
    check_editor_cancellation(cancelled)?;
    let _query = QUERY.try_lock().map_err(|_| "A Kotlin analysis request is already running.")?;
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
    let mut session = spawn_session(&request.workspace_id, request.workspace_generation, &saved.root)?;
    let result = query_standalone_script_with_cancellation(
        &mut session, &request, &saved.project_file, saved.toolchain.clone(), query, draft, cancelled,
    );
    terminate(&mut session.child);
    check_editor_cancellation(cancelled)?;
    saved.verify(&request.text)?;
    result
}

#[cfg(test)]
fn query_standalone_script(
    session: &mut Session,
    request: &Request,
    path: &str,
    toolchain: Value,
    query: ScriptQuery<'_>,
    draft: Option<(&str, u64)>,
) -> Result<Value, String> {
    query_standalone_script_with_cancellation(session, request, path, toolchain, query, draft, None).map_err(Into::into)
}

fn query_standalone_script_with_cancellation(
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
    let feature = if draft.is_some() { draft_feature } else { saved_feature };
    let caps = session_call(session, "server.capabilities", json!({}))?;
    if caps["apiVersion"] != "0.2" || !advertised(&caps, SCRIPT_QUERY, &[feature]) {
        return Err("This RefactorKit runtime does not offer the requested Kotlin script analysis.".into());
    }
    let can_cancel = advertised(&caps, SCRIPT_QUERY, &["cooperativeCancellation"])
        && advertises_draft_cancellation(&caps);
    let read = |session: &mut Session, params|
        cancellable_editor_read(session, SCRIPT_QUERY, params, TIMEOUT, can_cancel, cancelled);
    let query = match query {
        ScriptQuery::Outline { include_types: true, include_nested_types } => {
            let feature = if draft.is_some() { "standaloneDraftTypeOutline" } else { "standaloneSavedTypeOutline" };
            let nested_feature = if draft.is_some() { "standaloneDraftNestedTypeOutline" } else { "standaloneSavedNestedTypeOutline" };
            let include_types = advertised(&caps, SCRIPT_QUERY, &[feature]);
            ScriptQuery::Outline {
                include_types,
                include_nested_types: include_types && include_nested_types && advertised(&caps, SCRIPT_QUERY, &[nested_feature]),
            }
        }
        _ => query,
    };
    check_editor_cancellation(cancelled)?;
    let opened = session_call(session, "project.open", json!({
        "root": session.root, "resolveDependencies": false,
    }))?;
    if opened["root"].as_str().and_then(|root| Path::new(root).canonicalize().ok()).as_ref()
        != Some(&session.root) || !hash(&opened["snapshotHash"])
    {
        return Err("RefactorKit did not confirm the Kotlin script workspace.".into());
    }
    let base_digest = digest(request.text.as_bytes());
    let snapshot = &opened["snapshotHash"];
    let mut params = json!({
        "requestId": request.request_id, "kind": kind, "path": path, "host": query.host(path),
        "expectedSnapshotHash": snapshot, "toolchain": toolchain,
    });
    let source = if let Some((text, version)) = draft {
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
    };
    if let Some(position) = position {
        params["position"] = json!({"line": position.line, "character": position.character});
    }
    if let ScriptQuery::Format(lines) = query {
        if draft.is_none() {
            return Err("Kotlin script formatting requires an editor buffer.".into());
        }
        params["formatterJar"] = json!(super::kotlin_toolchain::formatter_jar().map_err(KotlinEditorReadError::formatter_settings)?);
        if let Some(lines) = lines {
            if !advertised(&caps, SCRIPT_QUERY, &["editorBufferFormatSelection"]) {
                return Err("This RefactorKit runtime does not offer Kotlin script selection formatting.".into());
            }
            params["formatLines"] = json!(lines);
        }
    }
    if let ScriptQuery::Outline { include_types, include_nested_types } = query {
        if include_types {
            params["includeTypes"] = json!(true);
        }
        if include_nested_types {
            params["includeNestedTypes"] = json!(true);
        }
    }
    if let ScriptQuery::ParameterHints(lines) = query {
        let text = draft.map_or(request.text.as_str(), |(text, _)| text);
        if lines.start_line > lines.end_line || lines.end_line >= text.split('\n').count() {
            return Err("The Kotlin script parameter hint lines are outside the buffer.".into());
        }
        params["parameterHintLines"] = json!(lines);
    }
    let include_overloads = matches!(query, ScriptQuery::SignatureHelp(_))
        && advertised(&caps, SCRIPT_QUERY, &["standaloneSignatureOverloads"]);
    if include_overloads {
        params["includeOverloads"] = json!(true);
    }
    if matches!(query, ScriptQuery::References(_)) {
        params["includeDeclaration"] = json!(false);
        params["limit"] = json!(MAX_REFERENCES);
    }
    if matches!(query, ScriptQuery::Implementations(_) | ScriptQuery::TypeHierarchy(_)) {
        params["limit"] = json!(MAX_REFERENCES);
    }
    if matches!(query, ScriptQuery::TypeHierarchy(_)) {
        params["direction"] = json!("both");
    }
    if matches!(query, ScriptQuery::CallHierarchy(_)) {
        params["limit"] = json!(MAX_REFERENCES);
        let mut read_direction = |direction| {
            let id = format!("{}-{direction}", request.request_id);
            if id.len() > 128 {
                return Err("The Kotlin script call hierarchy request is invalid.".into());
            }
            params["requestId"] = json!(id);
            params["direction"] = json!(direction);
            let result = read(session, params.clone())?;
            validate_standalone_script_response(&result, &id, kind, query.host(path), &source, snapshot)?;
            Ok::<_, KotlinEditorReadError>(result)
        };
        let incoming = read_direction("incoming")?;
        let outgoing = read_direction("outgoing")?;
        return normalize_script_call_hierarchy(request, &source, draft, &incoming, &outgoing).map_err(Into::into);
    }
    let result = read(session, params)?;
    if matches!(query, ScriptQuery::Definition(_)) && result.get("definitionTargetKind").is_some() {
        let feature = if draft.is_some() { "standaloneDraftTypeDefinition" } else { "standaloneSavedTypeDefinition" };
        if !advertised(&caps, SCRIPT_QUERY, &[feature]) {
            return Err(INVALID_SCRIPT_ANALYSIS.into());
        }
    }
    if matches!(query, ScriptQuery::SignatureHelp(_))
        && result["signatures"].as_array().is_some_and(|rows| rows.len() > 1)
        && !include_overloads
    {
        return Err(INVALID_SCRIPT_ANALYSIS.into());
    }
    normalize_standalone_script(&result, request, query, &source, snapshot, draft)
}

fn validate_standalone_script_response(
    result: &Value,
    request_id: &str,
    kind: &str,
    host: &str,
    source: &Value,
    snapshot: &Value,
) -> Result<(), KotlinEditorReadError> {
    let invalid = INVALID_SCRIPT_ANALYSIS;
    if result["schemaVersion"] != 1 || result["requestId"] != request_id || result["kind"] != kind {
        return Err(invalid.into());
    }
    if result["status"] == "refused" {
        return Err(match result["error"]["code"].as_str() {
            Some("kotlin.scriptAuthorityStale") => "The saved Kotlin script changed. Reload it and retry.",
            Some("kotlin.scriptOverlayStale") => "The Kotlin script draft changed. Check the current buffer again.",
            Some("kotlin.scriptGradleDslUnsupported") => "Kotlin script analysis is unavailable for Gradle Kotlin DSL files.",
            Some("kotlin.scriptDirectiveUnsupported") => "Kotlin script analysis is unavailable for scripts with external dependencies or directives.",
            Some("kotlin.scriptHostUnsupported") => "Kotlin script analysis requires a supported standalone script.",
            Some("kotlin.scriptDefinitionUnavailable") => "No local declaration could be verified at the Kotlin script cursor.",
            Some("kotlin.scriptReferencesUnavailable") => "Select a function, property or type declared in this Kotlin script, or a resolved use of it.",
            Some("kotlin.scriptCallHierarchyUnavailable") => "Kotlin call hierarchy requires a locally resolved function in a script the compiler can analyze.",
            Some("kotlin.scriptImplementationsUnavailable") => "Kotlin implementations require a resolved declaration in this script.",
            Some("kotlin.scriptTypeHierarchyUnavailable") => "Kotlin type hierarchy requires a resolved declaration in this script.",
            Some("kotlin.scriptOutlineUnavailable") => "The Kotlin compiler could not verify this script's declarations.",
            Some("kotlin.scriptHoverUnavailable") => "No local binding could be verified at the Kotlin script cursor.",
            Some("kotlin.scriptCompletionUnavailable") => "No local Kotlin script completion could be verified.",
            Some("kotlin.scriptSignatureHelpUnavailable") => "No local Kotlin script signature could be verified.",
            Some("kotlin.scriptParameterHintsUnavailable") => "The Kotlin script parameter hints could not be verified.",
            Some("kotlin.scriptToolchainUnavailable") => {
                if result["host"] != host || result["snapshotHash"] != *snapshot {
                    return Err(invalid.into());
                }
                return Err(KotlinEditorReadError::SettingsRequired {
                    code: "kotlin.scriptToolchainRequired",
                    message: "RefactorKit could not use the configured JDK and compiler for this Kotlin script. Check both settings.".into(),
                });
            }
            code if kind == "format" => return Err(kotlin_buffer_format_refusal(code)),
            _ => "RefactorKit could not analyze this saved Kotlin script.",
        }.into());
    }
    let analysis_mode = match (kind, host) {
        ("format", _) => "ktlint-kotlin-syntax",
        ("diagnostics", "gradle-kotlin-dsl") => "kotlin-psi-syntax-only",
        _ => "k2-psi-frontend-only",
    };
    if result["status"] != "ready"
        || result["host"] != host
        || result["snapshotHash"] != *snapshot
        || result["sourceAuthority"] != *source
        || result["analysisMode"] != analysis_mode
        || !hash(&result["scriptContextHash"])
    {
        return Err(invalid.into());
    }

    Ok(())
}

const INVALID_SCRIPT_ANALYSIS: &str = "RefactorKit returned invalid Kotlin script analysis.";

fn script_range(text: &str, value: &Value, require_nonempty: bool) -> Result<KotlinExpressionRange, String> {
    let range: KotlinExpressionRange = serde_json::from_value(value.clone()).map_err(|_| INVALID_SCRIPT_ANALYSIS)?;
    let start = (range.start.line, range.start.character);
    let end = (range.end.line, range.end.character);
    if !valid_position(text, &range.start) || !valid_position(text, &range.end)
        || start > end || (require_nonempty && start == end)
    {
        return Err(INVALID_SCRIPT_ANALYSIS.into());
    }
    Ok(range)
}

fn output_range(range: KotlinExpressionRange) -> Value {
    json!({
        "start": {"line": range.start.line, "character": range.start.character},
        "end": {"line": range.end.line, "character": range.end.character},
    })
}

fn checked_script_navigation_location(
    request_path: &str,
    path: &str,
    text: &str,
    location: &Value,
    name: &str,
) -> Result<Value, String> {
    let range = script_range(text, &location["range"], true)?;
    if location["path"] != path
        || (!definition_range_matches_name(text, &range.start, &range.end, name)
            && !definition_range_matches_name(text, &range.start, &range.end, &format!("`{name}`")))
    {
        return Err(INVALID_SCRIPT_ANALYSIS.into());
    }
    Ok(json!({"path": request_path, "range": output_range(range)}))
}

fn checked_script_declaration(
    request: &Request,
    document: &Value,
    text: &str,
    declaration: &Value,
) -> Result<Value, String> {
    let invalid = INVALID_SCRIPT_ANALYSIS;
    let path = document["path"].as_str().ok_or(invalid)?;
    let name = declaration["name"].as_str().filter(|name| kotlin_binding_name(name)).ok_or(invalid)?;
    if !declaration["id"].as_str().is_some_and(|id| !id.is_empty() && id.len() <= 4096)
        || declaration["contentSha256"] != document["contentSha256"]
    {
        return Err(invalid.into());
    }
    let mut result = checked_script_navigation_location(&request.path, path, text, &declaration["location"], name)?;
    result["name"] = json!(name);
    Ok(result)
}

fn script_navigation_items<'a>(result: &'a Value, scope: &str) -> Result<(&'a [Value], bool), String> {
    let invalid = INVALID_SCRIPT_ANALYSIS;
    let items = result["items"].as_array().filter(|items| items.len() <= MAX_REFERENCES).ok_or(invalid)?;
    let total = result["total"].as_u64().ok_or(invalid)?;
    let truncated = total > items.len() as u64;
    if result["scope"] != scope || result["complete"] != false || result["scopeComplete"] != !truncated
        || result["truncated"] != truncated || result["returned"] != items.len()
        || items.len() as u64 != total.min(MAX_REFERENCES as u64)
    {
        return Err(invalid.into());
    }
    Ok((items, !truncated))
}

fn normalize_script_call_hierarchy(
    request: &Request,
    source: &Value,
    draft: Option<(&str, u64)>,
    incoming: &Value,
    outgoing: &Value,
) -> Result<Value, String> {
    let invalid = INVALID_SCRIPT_ANALYSIS;
    if incoming["scriptContextHash"] != outgoing["scriptContextHash"] || incoming["root"] != outgoing["root"] {
        return Err(invalid.into());
    }
    let text = draft.map(|(text, _)| text).unwrap_or(&request.text);
    let document = if draft.is_some() { &source["documents"][0] } else { source };
    let path = document["path"].as_str().ok_or(invalid)?;
    let hash = &document["contentSha256"];
    let checked_declaration = |declaration: &Value| checked_script_declaration(request, document, text, declaration);
    let root = checked_declaration(&incoming["root"])?;
    let root_name = root["name"].as_str().ok_or(invalid)?;
    let entries = |result: &Value, direction: &str| {
        let (items, scope_complete) = script_navigation_items(result, "same-script-kotlin-direct-calls")?;
        if result["direction"] != direction {
            return Err(invalid.into());
        }
        let mut declaration_ids = BTreeSet::new();
        let mut site_positions = BTreeSet::new();
        let mut output = Vec::with_capacity(items.len());
        for item in items {
            let method = &item["method"];
            let mut entry = checked_declaration(method)?;
            let id = method["id"].as_str().ok_or(invalid)?;
            if !declaration_ids.insert(id) {
                return Err(invalid.into());
            }
            let name = if direction == "incoming" { root_name } else { entry["name"].as_str().ok_or(invalid)? };
            let sites = item["callSites"].as_array().filter(|sites| !sites.is_empty()).ok_or(invalid)?;
            let mut call_sites = Vec::with_capacity(sites.len());
            for site in sites {
                let location = checked_script_navigation_location(&request.path, path, text, site, name)?;
                let start = &location["range"]["start"];
                let line = start["line"].as_u64().ok_or(invalid)?;
                let character = start["character"].as_u64().ok_or(invalid)?;
                if site["contentSha256"] != *hash || !site_positions.insert((line, character)) {
                    return Err(invalid.into());
                }
                call_sites.push(location);
            }
            entry["callSites"] = json!(call_sites);
            output.push(entry);
        }
        Ok::<_, String>((output, scope_complete))
    };
    let (callers, incoming_complete) = entries(incoming, "incoming")?;
    let (callees, outgoing_complete) = entries(outgoing, "outgoing")?;
    let mut response = json!({
        "requestId": request.request_id, "path": request.path, "root": root,
        "scopeComplete": incoming_complete && outgoing_complete, "callers": callers, "callees": callees,
        "savedFiles": {},
    });
    if let Some((_, version)) = draft {
        response["kind"] = json!("callHierarchy");
        response["version"] = json!(version);
        response["draftVersions"] = json!({(&request.path): version});
    } else {
        response["savedFiles"] = json!({(&request.path): text});
    }
    Ok(response)
}

fn normalize_standalone_script(
    result: &Value,
    request: &Request,
    query: ScriptQuery<'_>,
    source: &Value,
    snapshot: &Value,
    draft: Option<(&str, u64)>,
) -> Result<Value, KotlinEditorReadError> {
    let (kind, _, _, _) = query.parameters(&request.path);
    validate_standalone_script_response(result, &request.request_id, kind, query.host(&request.path), source, snapshot)?;
    let invalid = INVALID_SCRIPT_ANALYSIS;
    let text = draft.map(|(text, _)| text).unwrap_or(&request.text);
    let mut response = json!({"requestId": request.request_id, "path": request.path});
    if let Some((_, version)) = draft {
        response["kind"] = json!(kind);
        response["version"] = json!(version);
    }
    if let ScriptQuery::Format(lines) = query {
        let document = &source["documents"][0];
        if draft.is_none() || result["path"] != document["path"] || result["writeAuthority"] != "editor-buffer" {
            return Err(invalid.into());
        }
        response["formattedText"] = json!(checked_formatted_text(result, text, lines, invalid)?);
        return Ok(response);
    }
    let checked_range = |range: &Value, require_nonempty| script_range(text, range, require_nonempty);
    if matches!(query, ScriptQuery::Implementations(_) | ScriptQuery::TypeHierarchy(_)) {
        let implementations = matches!(query, ScriptQuery::Implementations(_));
        let scope = if implementations { "same-script-kotlin-direct-implementations" }
            else { "same-script-kotlin-type-hierarchy" };
        let (items, scope_complete) = script_navigation_items(result, scope)?;
        if !implementations && result["direction"] != "both" {
            return Err(invalid.into());
        }
        let document = if draft.is_some() { &source["documents"][0] } else { source };
        let root = checked_script_declaration(request, document, text, &result["root"])?;
        let mut ids = BTreeSet::new();
        ids.insert(result["root"]["id"].as_str().ok_or(invalid)?);
        let mut primary = Vec::with_capacity(items.len());
        let mut subtypes = Vec::new();
        for item in items {
            let group = match (implementations, item["relation"].as_str()) {
                (true, Some("concreteType")) | (false, Some("supertype")) => &mut primary,
                (false, Some("subtype")) => &mut subtypes,
                _ => return Err(invalid.into()),
            };
            let symbol = &item["symbol"];
            if !ids.insert(symbol["id"].as_str().ok_or(invalid)?) {
                return Err(invalid.into());
            }
            group.push(checked_script_declaration(request, document, text, symbol)?);
        }
        response["scopeComplete"] = json!(scope_complete);
        response["savedFiles"] = json!({});
        if let Some((_, version)) = draft {
            response["draftVersions"] = json!({(&request.path): version});
        } else {
            response["savedFiles"] = json!({(&request.path): text});
        }
        if implementations {
            response["rootName"] = root["name"].clone();
            response["implementations"] = json!(primary);
        } else {
            response["root"] = root;
            response["supertypes"] = json!(primary);
            response["subtypes"] = json!(subtypes);
        }
        return Ok(response);
    }
    if matches!(query, ScriptQuery::References(_)) {
        let rows = result["references"].as_array().filter(|rows| rows.len() <= MAX_REFERENCES).ok_or(invalid)?;
        let total = result["total"].as_u64().ok_or(invalid)?;
        let truncated = total > rows.len() as u64;
        let coverage = result["coverage"].as_str()
            .filter(|coverage| matches!(*coverage, "same-script-kotlin-direct-calls"
                | "same-script-kotlin-property-accesses" | "same-script-kotlin-parameter-references"
                | "same-script-kotlin-type-references"))
            .ok_or(invalid)?;
        if result["complete"] != false || result["returned"] != rows.len() || result["truncated"] != truncated
            || rows.len() as u64 != total.min(MAX_REFERENCES as u64)
        {
            return Err(invalid.into());
        }
        let document = if draft.is_some() { &source["documents"][0] } else { source };
        let path = document["path"].as_str().ok_or(invalid)?;
        let hashes = if rows.is_empty() { json!({}) } else { json!({(path): document["contentSha256"]}) };
        if result["referenceContentSha256"] != hashes {
            return Err(invalid.into());
        }
        let includes_callable = match result.get("includesCallableReferences") {
            None => false,
            Some(Value::Bool(true)) => true,
            _ => return Err(invalid.into()),
        };
        let mut spans = BTreeSet::new();
        let mut has_callable_site = false;
        let mut references = Vec::with_capacity(rows.len());
        for row in rows {
            let range = script_range(text, &row["range"], true)?;
            if row["path"] != path || range.start.line != range.end.line
                || !spans.insert((range.start.line, range.start.character, range.end.character))
            {
                return Err(invalid.into());
            }
            let mut reference = json!({"path": request.path, "range": output_range(range)});
            match row.get("accessKind") {
                None => {}
                Some(kind) if kind == "callable-reference" && includes_callable => {
                    reference["accessKind"] = kind.clone();
                    has_callable_site = true;
                }
                _ => return Err(invalid.into()),
            }
            references.push(reference);
        }
        if includes_callable && !truncated && !has_callable_site {
            return Err(invalid.into());
        }
        if includes_callable {
            response["scriptIncludesCallableReferences"] = json!(true);
        }
        response["scriptCoverage"] = json!(coverage);
        response["references"] = json!(references);
        response["total"] = json!(total);
        response["truncated"] = json!(truncated);
        response["complete"] = json!(false);
        response["savedFiles"] = if draft.is_none() && !rows.is_empty() {
            json!({(&request.path): text})
        } else {
            json!({})
        };
        if let Some((_, version)) = draft {
            response["draftVersions"] = if rows.is_empty() { json!({}) } else { json!({(&request.path): version}) };
        }
        return Ok(response);
    }
    if let ScriptQuery::Completion(position) = query {
        normalize_kotlin_completion(result, &mut response, |range, label, new_text| {
            let range = checked_range(range, false).map_err(|_| invalid)?;
            if range.start.line != position.line || range.end.line != position.line
                || range.end.character != position.character
                || !label.chars().all(|ch| ch == '_' || ch.is_alphanumeric())
                || (new_text != label && new_text.strip_suffix("()") != Some(label)
                    && new_text.strip_suffix(" = ") != Some(label))
            {
                return Err(invalid);
            }
            let line = text.split('\n').nth(position.line as usize).ok_or(invalid)?;
            let length = (range.end.character - range.start.character) as usize;
            if length == 0 {
                let preceding = line.encode_utf16().take(position.character as usize);
                let anchored = if new_text.strip_suffix(" = ") == Some(label) {
                    let non_space = |unit: &u16| !char::from_u32(u32::from(*unit)).is_some_and(char::is_whitespace);
                    let delimiter = preceding.filter(non_space).last().or_else(|| {
                        text.split('\n').take(position.line as usize)
                            .filter_map(|row| row.encode_utf16().filter(non_space).last()).last()
                    });
                    delimiter.is_some_and(|unit| unit == u16::from(b'(') || unit == u16::from(b','))
                } else {
                    preceding.last() == Some(u16::from(b'.'))
                };
                if !anchored {
                    return Err(invalid);
                }
            }
            let prefix = line.encode_utf16().skip(range.start.character as usize).take(length);
            if label.encode_utf16().count() < length || !prefix.eq(label.encode_utf16().take(length)) {
                return Err(invalid);
            }
            Ok(())
        })?;
        response["kind"] = json!(kind);
        return Ok(response);
    }
    if let ScriptQuery::ParameterHints(lines) = query {
        response["parameterHintLines"] = json!(lines);
        response["parameterHints"] = draft_parameter_hints(result, text, Some(lines))?;
        if let Some(hints) = inferred_type_hints(result, text, lines)? {
            response["inferredTypeHints"] = hints;
        }
        response["symbols"] = json!([]);
        response["truncated"] = json!(false);
        return Ok(response);
    }
    if matches!(query, ScriptQuery::SignatureHelp(_)) {
        let signatures = result["signatures"].as_array().ok_or(invalid)?;
        if result["activeSignature"] != 0 || signatures.is_empty() || signatures.len() > 8
            || signatures.len() > 1 && signatures.iter().any(|row| row["activeParameter"].as_u64().is_none())
        {
            return Err(invalid.into());
        }
        normalize_kotlin_signature_help(result, &mut response)?;
        response["kind"] = json!(kind);
        return Ok(response);
    }
    if let ScriptQuery::Hover(position) = query {
        let hover = &result["hover"];
        let range = checked_range(&hover["range"], true)?;
        let cursor = (position.line, position.character);
        if cursor < (range.start.line, range.start.character)
            || cursor >= (range.end.line, range.end.character)
        {
            return Err(invalid.into());
        }
        let label = hover["text"].as_str().filter(|label| !label.trim().is_empty() && label.len() <= 4096)
            .ok_or(invalid)?;
        response["kind"] = json!(kind);
        response["text"] = json!(label);
        response["range"] = output_range(range);
        return Ok(response);
    }
    if let ScriptQuery::Outline { include_types, include_nested_types } = query {
        let rows = result["symbols"].as_array().filter(|rows| rows.len() <= 500).ok_or(invalid)?;
        let mut symbols = Vec::with_capacity(rows.len());
        let mut containers: BTreeMap<_, String> = BTreeMap::new();
        let mut last_start = None;
        for row in rows {
            let name = row["name"].as_str().filter(|name| {
                !name.is_empty() && name.len() <= 512 && !name.chars().any(char::is_control)
            }).ok_or(invalid)?;
            let declaration = match row["kind"].as_str() {
                Some(kind @ ("function" | "property")) => kind,
                Some(kind @ ("class" | "interface")) if include_types => kind,
                Some("object") if include_nested_types => "object",
                _ => return Err(invalid.into()),
            };
            let range = script_range(text, &row["range"], true)?;
            let start = (range.start.line, range.start.character);
            if last_start.is_some_and(|previous| previous >= start) {
                return Err(invalid.into());
            }
            last_start = Some(start);
            if !definition_range_matches_name(text, &range.start, &range.end, name)
                && !definition_range_matches_name(text, &range.start, &range.end, &format!("`{name}`"))
            {
                return Err(invalid.into());
            }
            let is_container = matches!(declaration, "class" | "interface" | "object");
            let key = (start.0, start.1, range.end.line, range.end.character);
            let mut symbol = json!({"name":name,"kind":declaration,"range":output_range(range)});
            if is_container {
                let qualified = if let Some(container) = row.get("containerRange") {
                    if !include_nested_types { return Err(invalid.into()); }
                    let owner = script_range(text, container, true)?;
                    let owner_key = (owner.start.line, owner.start.character, owner.end.line, owner.end.character);
                    let owner_name = containers.get(&owner_key).ok_or(invalid)?;
                    let qualified = format!("{owner_name}.{name}");
                    symbol["qualifiedName"] = json!(qualified);
                    qualified
                } else {
                    name.to_owned()
                };
                containers.insert(key, qualified);
            } else if row.get("containerRange").is_some() {
                return Err(invalid.into());
            }
            symbols.push(symbol);
        }
        response["symbols"] = json!(symbols);
        response["truncated"] = json!(result["truncated"].as_bool().ok_or(invalid)?);
        return Ok(response);
    }
    if matches!(query, ScriptQuery::Definition(_)) {
        let document = if draft.is_some() { &source["documents"][0] } else { source };
        let path = document["path"].as_str().ok_or(invalid)?;
        let destinations = result["locations"].as_array().filter(|rows| rows.len() == 1).ok_or(invalid)?;
        let location = &destinations[0];
        if location["path"] != path || result["definitionContentSha256"] != json!({(path): document["contentSha256"]}) {
            return Err(invalid.into());
        }
        let range = checked_range(&location["range"], true)?;
        if let Some(target) = result.get("definitionTargetKind") {
            if !matches!(target.as_str(), Some("class" | "interface" | "object")) || range.start.line != range.end.line {
                return Err(invalid.into());
            }
        }
        response["location"] = json!({"path": request.path, "range": output_range(range)});
        if let Some((_, version)) = draft {
            response["location"]["version"] = json!(version);
        }
        return Ok(response);
    }

    let rows = result["diagnostics"].as_array().filter(|rows| rows.len() <= 2000).ok_or(invalid)?;
    let mut diagnostics = Vec::with_capacity(rows.len());
    for row in rows {
        let severity = match row["severity"].as_str() {
            Some("error") => "error",
            Some("warning") => "warning",
            Some("info" | "information") => "information",
            Some("hint") => "hint",
            _ => return Err(invalid.into()),
        };
        let message = row["message"].as_str().filter(|text| !text.is_empty() && text.len() <= 4096).ok_or(invalid)?;
        let code = row["code"].as_str().filter(|text| !text.is_empty() && text.len() <= 128).ok_or(invalid)?;
        if let Some(range) = row.get("range") {
            diagnostics.push(json!({"source":"Kotlin compiler", "range":output_range(checked_range(range, false)?),
                                     "severity":severity, "message":message, "code":code}));
        }
    }
    response["otherDiagnostics"] = json!(rows.len() - diagnostics.len());
    response["diagnostics"] = json!(diagnostics);
    if draft.is_some() {
        response["total"] = json!(rows.len());
        response["truncated"] = json!(false);
    }
    Ok(response)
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
    source_selection: Option<KotlinEntryPointSelection>,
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
        params["sourceSelection"] = kotlin_entry_point_selection(selection, &session.root, root)?;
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

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkspaceSymbolRequest {
    workspace_id: String,
    workspace_generation: u64,
    request_id: String,
    context: ProjectContext,
    query: String,
}

const WORKSPACE_SYMBOL_FEATURES: &[&str] = &["evaluatedWorkspaceSymbols", "compilerBacked", "exactUtf16Range", "semanticLease"];
const WORKSPACE_SYMBOL_LIMIT: u64 = 100;

fn workspace_symbol_search(
    request: WorkspaceSymbolRequest,
    shared: Arc<Manager>,
    cancelled: Option<&AtomicBool>,
) -> Result<Value, KotlinEditorReadError> {
    let WorkspaceSymbolRequest { workspace_id, workspace_generation, request_id, context, query } = request;
    let query = query.trim();
    if query.is_empty() || query.encode_utf16().count() > 512 || query.chars().any(char::is_control) {
        return Err("Enter a Kotlin symbol name with at most 512 UTF-16 units.".into());
    }
    read_kotlin_project(
        DraftCancellationId { workspace_id, workspace_generation, request_id }, context, shared, cancelled,
        "kotlin.symbols", WORKSPACE_SYMBOL_FEATURES,
        "The selected RefactorKit runtime does not support Kotlin workspace symbol search.",
        |_, _, _| Ok(serde_json::Map::from_iter([("workspaceSymbols".into(), json!(true)), ("query".into(), json!(query))])),
        |result, id, started, authority, generation, project, workspace, _|
            normalize_workspace_symbols(result, id, started, authority, generation, project, workspace),
    )
}

fn read_kotlin_project(
    id: DraftCancellationId,
    context: ProjectContext,
    shared: Arc<Manager>,
    cancelled: Option<&AtomicBool>,
    method: &str,
    features: &[&str],
    unavailable: &str,
    prepare_arguments: impl FnOnce(&Value, &Path, &Path) -> Result<serde_json::Map<String, Value>, String>,
    normalize: impl FnOnce(Value, &str, &Value, &Value, u64, &Path, &Path, &Value) -> Result<Value, String>,
) -> Result<Value, KotlinEditorReadError> {
    let _query = QUERY.try_lock().map_err(|_| "A Kotlin analysis request is already running.")?;
    check_editor_cancellation(cancelled)?;
    if SHUTDOWN.load(Ordering::SeqCst) {
        return Err("The IDE is closing.".into());
    }
    if !id.valid() {
        return Err("Invalid Kotlin project query identity.".into());
    }
    let DraftCancellationId { workspace_id, workspace_generation, request_id } = id;
    let root = canonical_workspace()?;
    let binding = current_workspace_binding_at(&root, &workspace_registry_path()?)?;
    if binding.workspace_id != workspace_id {
        return Err("The Kotlin project workspace is no longer active.".into());
    }
    let (project, sdk) = validate_operation_settings(
        &binding, workspace_generation, &context.context_schema_version, &context.project_path,
        &context.sdk_home, &context.maven_repository, &context.active_maven_profiles, &context.inactive_maven_profiles,
    )?;
    let toolchain = require_kotlin_toolchain(configured_kotlin_toolchain(&sdk))?;
    let expected = serde_json::to_value(&context).map_err(|_| "Invalid Kotlin project settings.")?;
    let result = with_selected_session(&shared, &binding, workspace_generation, &expected, |active| {
        if !advertised(&active.capabilities, method, features)
            || !advertised(&active.capabilities, "kotlin.semantic.start", &["explicitToolchain", "hashBoundProvenance", "noBuildExecution"])
            || !advertised(&active.capabilities, "kotlin.semantic.stop", &[])
        {
            return Ok(Err(unavailable.into()));
        }
        if active.session.root != project || active.opened.as_ref().is_none_or(|(hash, _)| context.snapshot_hash != *hash)
            || (!expected["gradle"].is_null() && !active.has_gradle_evaluation())
        {
            return Ok(Err("Synchronize the project before querying Kotlin sources.".into()));
        }
        if !active.editor_reviews.is_empty() || !active.editor_transactions.is_empty()
            || !active.maven_module_rename_plans.is_empty() || !active.maven_module_rename_transactions.is_empty()
        {
            return Ok(Err("Resolve the active refactoring before querying Kotlin sources.".into()));
        }
        let capabilities = &active.capabilities;
        let session = &mut active.session;
        let result = (|| -> Result<Value, KotlinEditorReadError> {
            check_editor_cancellation(cancelled)?;
            let arguments = prepare_arguments(capabilities, &project, &root)?;
            let selected_source = arguments.get("sourceSelection").cloned().unwrap_or(Value::Null);
            let started = start_open_semantic(session, toolchain.clone())?;
            let mixed = mixed_context(session, &started, toolchain["jdkHome"].clone(), method, capabilities, false)?;
            if mixed.platform_identities != json!(context.platform_identities) {
                return Err("The Kotlin project SDK changed. Synchronize and try again.".into());
            }
            let generation = index_generation(session, &started["snapshotHash"])?;
            let mut params = json!({
                "requestId": request_id, "limit": WORKSPACE_SYMBOL_LIMIT,
                "expectedSnapshotHash": started["snapshotHash"], "semanticLease": started["semanticLease"],
                "expectedIndexGeneration": generation, "javaContext": mixed.authority,
            });
            params.as_object_mut().expect("query parameters are an object").extend(arguments);
            let result = cancellable_editor_read(session, method, params, Duration::from_secs(120),
                advertises_draft_cancellation(capabilities), cancelled)?;
            normalize(result, &request_id, &started, &mixed.authority, generation, &project, &root, &selected_source)
                .map_err(Into::into)
        })();
        if !finish_shared_kotlin_read(active, &context.snapshot_hash)? {
            return Ok(Err(KOTLIN_CONTEXT_CHANGED.into()));
        }
        Ok(result)
    })??;
    if configured_kotlin_toolchain(&sdk)?.as_ref() != Some(&toolchain) {
        return Err("Kotlin compiler settings changed. Repeat the Kotlin project query.".into());
    }
    check_editor_cancellation(cancelled)?;
    Ok(result)
}

fn normalize_workspace_symbols(
    result: Value, id: &str, started: &Value, authority: &Value, generation: u64, project: &Path, workspace: &Path,
) -> Result<Value, String> {
    let invalid = "RefactorKit returned an invalid Kotlin symbol catalogue.";
    if result["schemaVersion"] != 1 || result["requestId"] != id || result["languageId"] != "kotlin"
        || result["providerId"] != "kotlin-k2-evaluated-workspace-symbols-v1"
        || result["snapshotHash"] != started["snapshotHash"] || result["semanticLease"] != started["semanticLease"]
        || result["indexGeneration"] != generation
    {
        return Err(invalid.into());
    }
    if result["status"] == "refused" && result["symbols"].as_array().is_some_and(Vec::is_empty) {
        return Err(result["failure"]["message"].as_str().filter(|value|
            !value.is_empty() && value.len() <= 1024 && !value.chars().any(char::is_control))
            .unwrap_or("RefactorKit refused the Kotlin symbol search.").into());
    }
    let rows = result["symbols"].as_array().filter(|rows| rows.len() as u64 <= WORKSPACE_SYMBOL_LIMIT).ok_or(invalid)?;
    let total = result["total"].as_u64().ok_or(invalid)?;
    let truncated = total > rows.len() as u64;
    let omitted = result["omittedSourceSets"].as_array().filter(|items| items.len() <= 4096).ok_or(invalid)?;
    let searched = result["searchedSourceSets"].as_array().filter(|items| (1..=16).contains(&items.len())).ok_or(invalid)?;
    let unowned = result["unownedFiles"].as_u64().ok_or(invalid)?;
    let complete = !truncated && unowned == 0 && omitted.is_empty();
    if result["status"] != "ready" || !result["failure"].is_null()
        || result["coverage"] != "evaluated-kotlin-jvm-source-sets" || result["contextHash"] != authority["expectedContextHash"]
        || result["returned"] != rows.len() as u64 || total < rows.len() as u64
        || result["truncated"] != truncated || result["complete"] != complete
    {
        return Err(invalid.into());
    }
    let label = |value: &Value| value.as_str().is_some_and(|text|
        !text.is_empty() && text.len() <= 512 && !text.chars().any(char::is_control));
    let scope = |value: &Value| {
        matches!(value["buildModelProviderId"].as_str(), Some("maven-effective-v1" | "gradle-effective-v1"))
            && label(&value["moduleId"]) && label(&value["sourceSetId"])
            && matches!(value["sourceSetKind"].as_str(), Some("main" | "test"))
    };
    if searched.iter().any(|set| !scope(set)) || omitted.iter().any(|set| !scope(set) || !label(&set["code"])) {
        return Err(invalid.into());
    }
    let mut verified = BTreeMap::new();
    let mut symbols = Vec::with_capacity(rows.len());
    for row in rows {
        if !label(&row["id"]) || !label(&row["name"]) || !label(&row["kind"])
            || !searched.contains(&row["sourceSet"]) || !hash(&row["contentSha256"])
        {
            return Err(invalid.into());
        }
        let location = &row["location"];
        let relative = location["path"].as_str().filter(|value| value.ends_with(".kt")).ok_or(invalid)?;
        let absolute = project.join(safe_path(relative, project)?);
        if !verified.contains_key(&absolute) {
            let text = read_saved_source(&absolute)?;
            verified.insert(absolute.clone(), (digest(text.as_bytes()), text));
        }
        let (sha, text) = &verified[&absolute];
        let range = &location["range"];
        let start: Position = serde_json::from_value(range["start"].clone()).map_err(|_| invalid)?;
        let end: Position = serde_json::from_value(range["end"].clone()).map_err(|_| invalid)?;
        if row["contentSha256"] != *sha || !valid_position(text, &start) || !valid_position(text, &end)
            || (start.line, start.character) >= (end.line, end.character)
        {
            return Err("A saved Kotlin symbol changed or its location could not be verified.".into());
        }
        let path = absolute.strip_prefix(workspace).ok().and_then(Path::to_str).ok_or(invalid)?;
        symbols.push(json!({"id": row["id"], "name": row["name"], "kind": row["kind"],
            "location": {"path": path.replace('\\', "/"), "range": range},
            "contentSha256": sha, "sourceSet": row["sourceSet"]}));
    }
    Ok(json!({"requestId": id, "complete": complete, "truncated": truncated, "total": total,
        "unownedFiles": unowned, "omittedSourceSets": omitted, "symbols": symbols}))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct KotlinEntryPointRequest {
    workspace_id: String,
    workspace_generation: u64,
    request_id: String,
    context: ProjectContext,
    scope: KotlinEntryPointScope,
    source_selection: Option<KotlinEntryPointSelection>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct KotlinEntryPointSelection {
    path: String,
    content_sha256: String,
    position: Option<Position>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct KotlinEntryPointScope {
    provider_id: String,
    module_id: String,
    source_set_id: String,
}

const KOTLIN_ENTRY_POINT_FEATURES: &[&str] = &[
    "evaluatedMainSourceSet", "compilerBacked", "exactUtf16Range", "semanticLease",
    "verifiedJvmLauncher", "cooperativeCancellation",
];

fn kotlin_entry_point_selection(
    selection: &KotlinEntryPointSelection, project: &Path, workspace: &Path,
) -> Result<Value, String> {
    let unavailable = "Select a saved Kotlin source inside the synchronized project.";
    if !selection.path.ends_with(".kt") {
        return Err(unavailable.into());
    }
    let absolute = workspace.join(safe_path(&selection.path, workspace)?);
    let path = absolute.strip_prefix(project).ok().and_then(Path::to_str).ok_or(unavailable)?;
    let source = read_saved_source(&absolute)?;
    if digest(source.as_bytes()) != selection.content_sha256 {
        return Err("The selected editor content differs from the saved Kotlin launcher file.".into());
    }
    let mut result = json!({"path": path.replace('\\', "/"), "contentSha256": selection.content_sha256});
    if let Some(position) = &selection.position {
        if !valid_position(&source, position) {
            return Err("The Kotlin source cursor is outside the saved file.".into());
        }
        result["position"] = json!({"line": position.line, "character": position.character});
    }
    Ok(result)
}

fn normalize_kotlin_entry_points(
    result: Value, id: &str, started: &Value, authority: &Value, generation: u64,
    project: &Path, workspace: &Path, scope: &KotlinEntryPointScope, selection: &Value,
) -> Result<Value, String> {
    let invalid = "RefactorKit returned an invalid Kotlin main-class catalogue.";
    if result["schemaVersion"] != 1 || result["requestId"] != id || result["languageId"] != "kotlin"
        || result["providerId"] != "kotlin-k2-jvm-entry-points-v1"
        || result["snapshotHash"] != started["snapshotHash"] || result["semanticLease"] != started["semanticLease"]
        || result["indexGeneration"] != generation
    {
        return Err(invalid.into());
    }
    if result["status"] == "refused" && result["candidates"].as_array().is_some_and(Vec::is_empty) {
        return Err(result["failure"]["message"].as_str().filter(|value|
            !value.is_empty() && value.len() <= 1024 && !value.chars().any(char::is_control))
            .unwrap_or("RefactorKit refused Kotlin main-class discovery.").into());
    }
    let matches_module = |set: &Value| set["buildModelProviderId"] == scope.provider_id
        && set["moduleId"] == scope.module_id && set["sourceSetKind"] == "main";
    let searched = result["searchedSourceSets"].as_array().ok_or(invalid)?;
    let rows = result["candidates"].as_array().filter(|rows| rows.len() as u64 <= WORKSPACE_SYMBOL_LIMIT).ok_or(invalid)?;
    let total = result["total"].as_u64().ok_or(invalid)?;
    let returned = rows.len() as u64;
    let truncated = total > returned;
    if result["status"] != "ready" || !result["failure"].is_null()
        || result["coverage"] != "kotlin-jvm-declared-launchers" || result["complete"] != false
        || result["contextHash"] != authority["expectedContextHash"] || !matches_module(&result["scope"])
        || result["scope"]["sourceSetId"] != scope.source_set_id || &result["sourceSelection"] != selection
        || result["returned"] != returned || total < returned || result["truncated"] != truncated
        || searched.iter().any(|set| !matches_module(set))
    {
        return Err(invalid.into());
    }
    let selected_position = if selection["position"].is_null() { None } else {
        let position: Position = serde_json::from_value(selection["position"].clone()).map_err(|_| invalid)?;
        Some((position.line, position.character))
    };
    if let Some(path) = selection["path"].as_str() {
        let absolute = project.join(safe_path(path, project)?);
        if selection["contentSha256"] != digest(read_saved_source(&absolute)?.as_bytes()) {
            return Err("The selected Kotlin launcher file changed during discovery.".into());
        }
    }
    let mut candidates = Vec::with_capacity(rows.len());
    let mut binary_names = BTreeSet::new();
    for row in rows {
        let binary_name = row["binaryName"].as_str().filter(|name|
            name.len() <= 1024 && name.split('.').all(|segment|
                !segment.is_empty() && segment.chars().all(|c| c.is_alphanumeric() || c == '_' || c == '$')))
            .ok_or(invalid)?;
        if !binary_names.insert(binary_name) || !searched.contains(&row["sourceSet"])
            || row["name"] != "main" || row["kind"] != "function" || row["descriptor"] != "([Ljava/lang/String;)V"
        {
            return Err(invalid.into());
        }
        let location = &row["location"];
        let relative = location["path"].as_str().filter(|path| path.ends_with(".kt")).ok_or(invalid)?;
        let absolute = project.join(safe_path(relative, project)?);
        let source = read_saved_source(&absolute)?;
        let range = &location["range"];
        let start: Position = serde_json::from_value(range["start"].clone()).map_err(|_| invalid)?;
        let end: Position = serde_json::from_value(range["end"].clone()).map_err(|_| invalid)?;
        let sha = digest(source.as_bytes());
        if (!selection.is_null() && (selection["path"] != relative || selection["contentSha256"] != sha))
            || selected_position.is_some_and(|point| point < (start.line, start.character) || point >= (end.line, end.character))
        {
            return Err(invalid.into());
        }
        if row["contentSha256"] != sha || !definition_range_matches_name(&source, &start, &end, "main")
        {
            return Err("A saved Kotlin main changed or its location could not be verified.".into());
        }
        let path = absolute.strip_prefix(workspace).ok().and_then(Path::to_str).ok_or(invalid)?;
        candidates.push(json!({"binaryName": binary_name, "contentSha256": sha,
            "source": {"path": path.replace('\\', "/"), "range": range}}));
    }
    Ok(json!({"requestId": id, "complete": false, "truncated": truncated, "total": total, "candidates": candidates}))
}

#[tauri::command]
pub async fn discover_refactorkit_kotlin_entry_points<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    state: tauri::State<'_, JavaProjectContextState>,
    request: KotlinEntryPointRequest,
    on_registered: Option<tauri::ipc::JavaScriptChannelId>,
) -> Result<Value, KotlinEditorReadError> {
    if window.label() != "main" {
        return Err("Kotlin main discovery requires the main workspace window.".into());
    }
    let KotlinEntryPointRequest { workspace_id, workspace_generation, request_id, context, scope, source_selection } = request;
    let id = DraftCancellationId { workspace_id, workspace_generation, request_id };
    let cancellation = on_registered.map(|channel| -> Result<DraftCancellation, String> {
        let registration = DraftCancellation::register(DraftCancellationId {
            workspace_id: id.workspace_id.clone(), workspace_generation: id.workspace_generation,
            request_id: id.request_id.clone(),
        })?;
        channel.channel_on::<_, ()>(window.as_ref().clone()).send(())
            .map_err(|_| "The Kotlin editor is no longer available.")?;
        Ok(registration)
    }).transpose()?;
    let shared = state.shared();
    crate::commands::blocking::run_with_error(move ||
        read_kotlin_project(
            id, context, shared, cancellation.as_ref().map(|registration| registration.0.as_ref()),
            "kotlin.entryPoints", KOTLIN_ENTRY_POINT_FEATURES,
            "The selected RefactorKit runtime does not support Kotlin main-class discovery.",
            |capabilities, project, workspace| {
                let mut arguments = serde_json::Map::from_iter([("scope".into(), json!(scope))]);
                if let Some(selection) = &source_selection {
                    let verified = kotlin_entry_point_selection(selection, project, workspace)?;
                    if advertised(capabilities, "kotlin.entryPoints", &["sourceSelection"]) {
                        arguments.insert("sourceSelection".into(), verified);
                    }
                }
                Ok(arguments)
            },
            |result, id, started, authority, generation, project, workspace, selection|
                normalize_kotlin_entry_points(result, id, started, authority, generation, project, workspace, &scope, selection),
        )
    ).await
}

#[tauri::command]
pub async fn search_refactorkit_kotlin_workspace_symbols<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    state: tauri::State<'_, JavaProjectContextState>,
    request: WorkspaceSymbolRequest,
    on_registered: Option<tauri::ipc::JavaScriptChannelId>,
) -> Result<Value, KotlinEditorReadError> {
    if window.label() != "main" {
        return Err("Kotlin symbol search requires the main workspace window.".into());
    }
    let cancellation = on_registered.map(|channel| -> Result<DraftCancellation, String> {
        let registration = DraftCancellation::register(DraftCancellationId {
            workspace_id: request.workspace_id.clone(), workspace_generation: request.workspace_generation,
            request_id: request.request_id.clone(),
        })?;
        channel.channel_on::<_, ()>(window.as_ref().clone()).send(())
            .map_err(|_| "The Kotlin editor is no longer available.")?;
        Ok(registration)
    }).transpose()?;
    let shared = state.shared();
    crate::commands::blocking::run_with_error(move ||
        workspace_symbol_search(request, shared, cancellation.as_ref().map(|registration| registration.0.as_ref()))
    ).await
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
        let range = script_range(content, &source["range"], true).map_err(|_| invalid)?;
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

#[tauri::command]
pub async fn read_refactorkit_kotlin_diagnostics<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    state: tauri::State<'_, JavaProjectContextState>,
    request: Request,
    on_registered: Option<tauri::ipc::JavaScriptChannelId>,
) -> Result<Value, KotlinEditorReadError> {
    if window.label() != "main" {
        return Err("Kotlin diagnostics require the main workspace window.".into());
    }
    let cancellation = if request.path.ends_with(".kts") {
        DraftCancellation::register_channel(&request, &DraftKind::Diagnostics, &window, on_registered)?
    } else {
        None
    };
    let shared = state.shared();
    crate::commands::blocking::run_with_error(move || {
        if request.path.ends_with(".kts") {
            return read_standalone_script(request, ScriptQuery::Diagnostics, None,
                cancellation.as_ref().map(|registration| registration.0.as_ref()));
        }
        read(request, Some(shared), read_diagnostics)
    }).await
}

#[cfg(test)]
mod tests {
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
        assert_eq!(saved.unwrap()["diagnostics"], json!([]));
        let draft = draft.unwrap();
        assert_eq!(draft["version"], 4);
        assert!(draft["diagnostics"].as_array().unwrap().iter().any(|row| {
            row["code"] == "SYNTAX" && row["range"]["start"] ==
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
            source_selection: Some(KotlinEntryPointSelection {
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
    fn draft_diagnostics_validate_utf16_locations_and_coverage() {
        let document = Document {
            path: "Probe.kt".into(),
            version: 8,
            text: "ab😀xyz".into(),
        };
        let mut result = json!({
            "path":"Probe.kt", "coverage":"compiler-diagnostics", "complete":true,
            "total":1, "returned":1, "truncated":false, "items":[{
                "severity":"error", "code":"KOTLIN_UNRESOLVED_REFERENCE", "message":"Unresolved reference xyz",
                "locationPrecision":"exact-range", "location":{"path":"Probe.kt","range":{
                    "start":{"line":0,"character":4},"end":{"line":0,"character":7}
                }}
            }]
        });
        let diagnostics = draft_diagnostics(&result, &document).unwrap();
        assert_eq!(
            diagnostics["diagnostics"][0]["range"]["start"]["character"],
            4
        );
        assert_eq!(
            diagnostics["diagnostics"][0]["range"]["end"]["character"],
            7
        );
        result["items"][0]["locationPrecision"] = json!("line-only");
        let diagnostics = draft_diagnostics(&result, &document).unwrap();
        assert_eq!(
            diagnostics["diagnostics"][0]["range"]["start"]["character"],
            0
        );
        result["items"][0]["location"]["range"]["start"]["character"] = json!(3);
        assert!(draft_diagnostics(&result, &document).is_err());
        result["items"][0]["location"]["range"]["start"]["character"] = json!(4);
        result["total"] = json!(2);
        assert!(draft_diagnostics(&result, &document).is_err());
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
                let range = script_range(content, &source["range"], true).unwrap();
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
}
