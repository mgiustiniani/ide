//! Thin Tauri inbound command wrappers for TypeScript refactoring previews
//! and managed multi-language RefactorKit daemon operations (Rust, Python,
//! C/C++, Go, Scala, Objective-C/C++, Swift, Groovy, C#, Clojure).

use serde_json::Value;
use tauri::{Manager, State};

use super::rust_python::{self, RustPythonRefactoringState};
use super::saved_snapshot_semantic::{self, SavedSnapshotSemanticError, SavedSnapshotSemanticState};
use super::RefactorKitDaemonState;

#[tauri::command]
pub fn list_refactorkit_typescript_refactorings(
    language_id: String,
    state: State<'_, SavedSnapshotSemanticState>,
) -> Result<Value, SavedSnapshotSemanticError> {
    saved_snapshot_semantic::list_refactorings(&language_id, &state)
}

#[tauri::command]
pub fn preview_refactorkit_typescript_refactoring(
    request: saved_snapshot_semantic::TypeScriptRefactoringPreviewRequest,
    state: State<'_, SavedSnapshotSemanticState>,
) -> Result<Value, SavedSnapshotSemanticError> {
    saved_snapshot_semantic::preview_typescript_refactoring(request, &state)
}

#[tauri::command]
pub async fn get_refactorkit_rust_capabilities<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
) -> Result<Value, String> {
    crate::commands::blocking::run(move || {
        rust_python::get_rust_capabilities(&app.state::<RefactorKitDaemonState>())
    })
    .await
}

#[tauri::command]
pub async fn get_refactorkit_python_capabilities<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
) -> Result<Value, String> {
    crate::commands::blocking::run(move || {
        rust_python::get_python_capabilities(&app.state::<RefactorKitDaemonState>())
    })
    .await
}

#[tauri::command]
pub async fn get_refactorkit_cpp_capabilities<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
) -> Result<Value, String> {
    crate::commands::blocking::run(move || {
        rust_python::get_cpp_capabilities(&app.state::<RefactorKitDaemonState>())
    })
    .await
}

#[tauri::command]
pub async fn get_refactorkit_language_capabilities<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    language_id: String,
) -> Result<Value, String> {
    crate::commands::blocking::run(move || {
        rust_python::get_language_capabilities(
            &language_id,
            &app.state::<RefactorKitDaemonState>(),
        )
    })
    .await
}

#[tauri::command]
pub async fn check_refactorkit_language_diagnostics<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    language_id: String,
    file: Option<String>,
    standard: Option<String>,
) -> Result<Value, String> {
    crate::commands::blocking::run(move || {
        rust_python::check_language_diagnostics(
            &language_id,
            file,
            standard,
            &app.state::<RefactorKitDaemonState>(),
        )
    })
    .await
}

#[tauri::command]
pub async fn preview_refactorkit_cpp_format<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    request: rust_python::CppFormatPreviewRequest,
) -> Result<Value, String> {
    crate::commands::blocking::run(move || {
        rust_python::preview_cpp_format(
            request,
            &app.state::<RefactorKitDaemonState>(),
            &app.state::<RustPythonRefactoringState>(),
        )
    })
    .await
}

#[tauri::command]
pub async fn preview_refactorkit_language_format<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    request: rust_python::LanguageFormatPreviewRequest,
) -> Result<Value, String> {
    crate::commands::blocking::run(move || {
        rust_python::preview_language_format(
            request,
            &app.state::<RefactorKitDaemonState>(),
            &app.state::<RustPythonRefactoringState>(),
        )
    })
    .await
}

#[tauri::command]
pub async fn preview_refactorkit_rust_format<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    request: rust_python::RustFormatPreviewRequest,
) -> Result<Value, String> {
    crate::commands::blocking::run(move || {
        rust_python::preview_rust_format(
            request,
            &app.state::<RefactorKitDaemonState>(),
            &app.state::<RustPythonRefactoringState>(),
        )
    })
    .await
}

#[tauri::command]
pub async fn preview_refactorkit_language_rename<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    request: rust_python::LanguageRenamePreviewRequest,
) -> Result<Value, String> {
    crate::commands::blocking::run(move || {
        rust_python::preview_language_rename(
            request,
            &app.state::<RefactorKitDaemonState>(),
            &app.state::<RustPythonRefactoringState>(),
        )
    })
    .await
}

#[tauri::command]
pub async fn apply_refactorkit_language_plan<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    plan_id: String,
) -> Result<Value, String> {
    crate::commands::blocking::run(move || {
        rust_python::apply_language_plan(
            plan_id,
            &app.state::<RefactorKitDaemonState>(),
            &app.state::<RustPythonRefactoringState>(),
        )
    })
    .await
}

#[tauri::command]
pub async fn discard_refactorkit_language_plan<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    plan_id: String,
) -> Result<(), String> {
    crate::commands::blocking::run(move || {
        rust_python::discard_language_plan(
            plan_id,
            &app.state::<RefactorKitDaemonState>(),
            &app.state::<RustPythonRefactoringState>(),
        )
    })
    .await
}

#[tauri::command]
pub async fn rollback_refactorkit_language_transaction<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    transaction_id: String,
) -> Result<Value, String> {
    crate::commands::blocking::run(move || {
        rust_python::rollback_language_transaction(
            transaction_id,
            &app.state::<RefactorKitDaemonState>(),
            &app.state::<RustPythonRefactoringState>(),
        )
    })
    .await
}

#[tauri::command]
pub async fn query_refactorkit_language_definition<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    request: rust_python::LanguageNavigationRequest,
) -> Result<Value, String> {
    crate::commands::blocking::run(move || {
        rust_python::query_language_definition(
            request,
            &app.state::<RefactorKitDaemonState>(),
        )
    })
    .await
}

#[tauri::command]
pub async fn query_refactorkit_language_references<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    request: rust_python::LanguageNavigationRequest,
) -> Result<Value, String> {
    crate::commands::blocking::run(move || {
        rust_python::query_language_references(
            request,
            &app.state::<RefactorKitDaemonState>(),
        )
    })
    .await
}

#[tauri::command]
pub async fn query_refactorkit_language_document_symbols<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    request: rust_python::LanguageDocumentSymbolsRequest,
) -> Result<Value, String> {
    crate::commands::blocking::run(move || {
        rust_python::query_language_document_symbols(
            request,
            &app.state::<RefactorKitDaemonState>(),
        )
    })
    .await
}

#[tauri::command]
pub async fn query_refactorkit_language_workspace_symbols<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    request: rust_python::LanguageWorkspaceSymbolsRequest,
) -> Result<Value, String> {
    crate::commands::blocking::run(move || {
        rust_python::query_language_workspace_symbols(
            request,
            &app.state::<RefactorKitDaemonState>(),
        )
    })
    .await
}

#[tauri::command]
pub async fn query_refactorkit_language_hover<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    request: rust_python::LanguageHoverRequest,
) -> Result<Value, String> {
    crate::commands::blocking::run(move || {
        rust_python::query_language_hover(
            request,
            &app.state::<RefactorKitDaemonState>(),
        )
    })
    .await
}

#[tauri::command]
pub async fn query_refactorkit_language_completion<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    request: rust_python::LanguageCompletionRequest,
) -> Result<Value, String> {
    crate::commands::blocking::run(move || {
        rust_python::query_language_completion(
            request,
            &app.state::<RefactorKitDaemonState>(),
        )
    })
    .await
}

#[tauri::command]
pub async fn query_refactorkit_language_signature_help<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    request: rust_python::LanguageSignatureHelpRequest,
) -> Result<Value, String> {
    crate::commands::blocking::run(move || {
        rust_python::query_language_signature_help(
            request,
            &app.state::<RefactorKitDaemonState>(),
        )
    })
    .await
}

#[tauri::command]
pub async fn query_refactorkit_language_code_actions<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    request: rust_python::LanguageCodeActionsRequest,
) -> Result<Value, String> {
    crate::commands::blocking::run(move || {
        rust_python::query_language_code_actions(
            request,
            &app.state::<RefactorKitDaemonState>(),
        )
    })
    .await
}

#[tauri::command]
pub async fn preview_refactorkit_language_organize_imports<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    request: rust_python::LanguageOrganizeImportsPreviewRequest,
) -> Result<Value, String> {
    crate::commands::blocking::run(move || {
        rust_python::preview_language_organize_imports(
            request,
            &app.state::<RefactorKitDaemonState>(),
            &app.state::<RustPythonRefactoringState>(),
        )
    })
    .await
}

#[tauri::command]
pub async fn preview_refactorkit_language_extract<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    request: rust_python::LanguageExtractPreviewRequest,
) -> Result<Value, String> {
    crate::commands::blocking::run(move || {
        rust_python::preview_language_extract(
            request,
            &app.state::<RefactorKitDaemonState>(),
            &app.state::<RustPythonRefactoringState>(),
        )
    })
    .await
}

#[tauri::command]
pub async fn preview_refactorkit_language_relocate_file<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    request: rust_python::LanguageRelocateFilePreviewRequest,
) -> Result<Value, String> {
    crate::commands::blocking::run(move || {
        rust_python::preview_language_relocate_file(
            request,
            &app.state::<RefactorKitDaemonState>(),
            &app.state::<RustPythonRefactoringState>(),
        )
    })
    .await
}

#[tauri::command]
pub async fn query_refactorkit_language_type_definition<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    request: rust_python::LanguageNavigationRequest,
) -> Result<Value, String> {
    crate::commands::blocking::run(move || {
        rust_python::query_language_type_definition(
            request,
            &app.state::<RefactorKitDaemonState>(),
        )
    })
    .await
}

#[tauri::command]
pub async fn query_refactorkit_language_implementation<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    request: rust_python::LanguageNavigationRequest,
) -> Result<Value, String> {
    crate::commands::blocking::run(move || {
        rust_python::query_language_implementation(
            request,
            &app.state::<RefactorKitDaemonState>(),
        )
    })
    .await
}

#[tauri::command]
pub async fn query_refactorkit_language_call_hierarchy<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    request: rust_python::LanguageCallHierarchyRequest,
) -> Result<Value, String> {
    crate::commands::blocking::run(move || {
        rust_python::query_language_call_hierarchy(
            request,
            &app.state::<RefactorKitDaemonState>(),
        )
    })
    .await
}

#[tauri::command]
pub async fn inspect_refactorkit_enterprise_workspace<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    request: Option<rust_python::EnterpriseInspectRequest>,
) -> Result<Value, String> {
    crate::commands::blocking::run(move || {
        rust_python::inspect_enterprise_workspace(
            request.unwrap_or_default(),
            &app.state::<RefactorKitDaemonState>(),
        )
    })
    .await
}

#[tauri::command]
pub async fn preview_refactorkit_enterprise_config_rename<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    request: rust_python::EnterpriseConfigRenamePreviewRequest,
) -> Result<Value, String> {
    crate::commands::blocking::run(move || {
        rust_python::preview_enterprise_config_rename(
            request,
            &app.state::<RefactorKitDaemonState>(),
            &app.state::<RustPythonRefactoringState>(),
        )
    })
    .await
}

#[tauri::command]
pub async fn preview_refactorkit_language_safe_delete<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    request: rust_python::LanguageCursorRefactorPreviewRequest,
) -> Result<Value, String> {
    crate::commands::blocking::run(move || {
        rust_python::preview_language_safe_delete(
            request,
            &app.state::<RefactorKitDaemonState>(),
            &app.state::<RustPythonRefactoringState>(),
        )
    })
    .await
}

#[tauri::command]
pub async fn preview_refactorkit_language_inline<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    request: rust_python::LanguageCursorRefactorPreviewRequest,
) -> Result<Value, String> {
    crate::commands::blocking::run(move || {
        rust_python::preview_language_inline(
            request,
            &app.state::<RefactorKitDaemonState>(),
            &app.state::<RustPythonRefactoringState>(),
        )
    })
    .await
}

#[tauri::command]
pub async fn inspect_refactorkit_language_signature<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    request: rust_python::LanguageCursorRefactorPreviewRequest,
) -> Result<Value, String> {
    crate::commands::blocking::run(move || {
        rust_python::inspect_language_signature(
            request,
            &app.state::<RefactorKitDaemonState>(),
        )
    })
    .await
}

#[tauri::command]
pub async fn preview_refactorkit_language_change_signature<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    request: rust_python::LanguageChangeSignaturePreviewRequest,
) -> Result<Value, String> {
    crate::commands::blocking::run(move || {
        rust_python::preview_language_change_signature(
            request,
            &app.state::<RefactorKitDaemonState>(),
            &app.state::<RustPythonRefactoringState>(),
        )
    })
    .await
}

#[tauri::command]
pub async fn inspect_refactorkit_java_annotation_processors<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    request: Option<rust_python::JavaAnnotationProcessorsInspectRequest>,
) -> Result<Value, String> {
    crate::commands::blocking::run(move || {
        rust_python::inspect_java_annotation_processors(
            request.unwrap_or_default(),
            &app.state::<RefactorKitDaemonState>(),
        )
    })
    .await
}

#[tauri::command]
pub async fn preview_refactorkit_java_modernize<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    request: rust_python::JavaModernizePreviewRequest,
) -> Result<Value, String> {
    crate::commands::blocking::run(move || {
        rust_python::preview_java_modernize(
            request,
            &app.state::<RefactorKitDaemonState>(),
            &app.state::<RustPythonRefactoringState>(),
        )
    })
    .await
}
