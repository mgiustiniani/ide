pub mod app_config;
pub mod commands;
#[cfg(all(feature = "mongodb-metadata", target_os = "linux"))]
mod mongodb_document_id;
#[cfg(all(feature = "mongodb-metadata", target_os = "linux"))]
mod mongodb_index_catalog;
#[cfg(all(feature = "mongodb-metadata", target_os = "linux"))]
mod mongodb_metadata_names;
#[cfg(all(feature = "mongodb-metadata", target_os = "linux"))]
mod mongodb_read_result;
#[cfg(all(feature = "mongodb-metadata", target_os = "linux"))]
#[path = "mongodb_metadata_worker/request.rs"]
mod mongodb_metadata_request;
#[cfg(test)]
mod test_environment;
pub mod workspace;
pub mod xcom2_setup_cli;

use tauri::Manager;

fn native_lifecycle_trace(event: &str) {
    commands::refactorkit_daemon::trace_java_application_lifecycle(event);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    commands::refactorkit::runtime::initialize();
    let java_project_context = commands::refactorkit_daemon::JavaProjectContextState::default();
    let java_navigation =
        commands::refactorkit_daemon::JavaNavigationState::new(&java_project_context);
    let builder = tauri::Builder::default();
    #[cfg(target_os = "linux")]
    let builder = builder.manage(commands::terminal::conversation_history::HistoryState::default());
    #[cfg(all(feature = "mongodb-metadata", target_os = "linux"))]
    let builder = builder.manage(
        commands::mongodb_metadata_supervisor::lifecycle::MongoMetadataLifecycle::default(),
    );
    let app = builder
        .plugin(tauri_plugin_dialog::init())
        .manage(commands::java_language::JavaLanguageServiceState::default())
        .manage(commands::java_execution::JavaExecutionState::new(&java_project_context))
        .manage(commands::polyglot_execution::PolyglotExecutionState::default())
        .manage(commands::dap_debugger::DapDebuggerState::default())
        .manage(commands::terminal::WorkspaceTerminalState::default())
        .manage(commands::java_database::session::JavaDatabaseSessionState::default())
        .manage(commands::key_value_database::KeyValueDatabaseState::default())
        .manage(commands::editor_recovery::EditorRecoveryState::default())
        .manage(commands::editor_disk::EditorDiskInspectionState::default())
        .manage(commands::workspace_registry::folder::WorkspaceFolderSelectionState::default())
        .manage(commands::pi_workspace_agent::PiWorkspaceAgentState::default())
        .manage(commands::pi_workspace_agent::DetachedPiNavigationState::default())
        .manage(commands::refactorkit_daemon::RefactorKitDaemonState::default())
        .manage(commands::refactorkit_daemon::RustPythonRefactoringState::default())
        .manage(commands::refactorkit_lsp::RefactorKitLspState::default())
        .manage(commands::refactorkit_daemon::SavedSnapshotSemanticState::default())
        .manage(commands::refactorkit_daemon::c_symbol_query::SavedCSymbolState::default())
        .manage(commands::refactorkit_daemon::c_symbol_query::rename::SavedCRenameState::default())
        .manage(java_navigation)
        .manage(commands::refactorkit_daemon::JavaReadRequests::default())
        .manage(java_project_context)
        .manage(commands::xcom2_setup_monitor::Xcom2SetupMonitorState::default())
        .manage(commands::xcom2_setup_transaction::Xcom2SetupTransactionState::default())
        .manage(commands::xcom2_native_activation::Xcom2NativeActivationState::default())
        .manage(commands::xcom2_project_foundry::Xcom2ProjectFoundryState::default())
        .on_page_load(|webview, payload| {
            if webview.label() == "main" && payload.event() == tauri::webview::PageLoadEvent::Started {
                webview.state::<commands::workspace_registry::folder::WorkspaceFolderSelectionState>().retire_document();
                webview.state::<commands::refactorkit_daemon::JavaReadRequests>().retire_dependency_cycle_reads();
                #[cfg(target_os = "linux")]
                webview.state::<commands::terminal::conversation_history::HistoryState>().retire_document();
                webview.state::<commands::java_language::JavaLanguageServiceState>()
                    .main_document_changed();
                if let Err(error) = webview.state::<commands::key_value_database::KeyValueDatabaseState>().retire_all() {
                    eprintln!("Key browser document retirement failed: {error}");
                }
                webview.state::<commands::refactorkit_daemon::c_symbol_query::SavedCSymbolState>().retire_document();
                webview.state::<commands::refactorkit_daemon::c_symbol_query::rename::SavedCRenameState>().retire();
                webview.state::<commands::refactorkit_daemon::RustPythonRefactoringState>().clear();
                webview.state::<commands::polyglot_execution::PolyglotExecutionState>().shutdown_all();
                webview.state::<commands::dap_debugger::DapDebuggerState>().shutdown_all();
                #[cfg(all(feature = "mongodb-metadata", target_os = "linux"))]
                {
                    let mongo = webview.state::<
                        commands::mongodb_metadata_supervisor::lifecycle::MongoMetadataLifecycle,
                    >();
                    if mongo.retire().is_err() {
                        let _ = mongo.shutdown();
                        eprintln!("MongoDB metadata service was shut down after document retirement failed.");
                    }
                }
            }
            if webview.label() == "pi-agent" && payload.event() == tauri::webview::PageLoadEvent::Started {
                commands::pi_workspace_agent::detached_navigation::retire_detached_renderer(webview.app_handle());
            }
        })
        .on_window_event(|window, event| {
            if window.label() == "pi-agent" && matches!(event, tauri::WindowEvent::Destroyed) {
                commands::pi_workspace_agent::detached_navigation::retire_detached_renderer(window.app_handle());
            }
            if window.label() == "main" {
                match event {
                    tauri::WindowEvent::CloseRequested { api, .. } => {
                        native_lifecycle_trace("main-window-close-requested");
                        #[cfg(target_os = "linux")]
                        if window.state::<commands::workspace_registry::folder::WorkspaceFolderSelectionState>().cancel_clone_before_window_close() {
                            api.prevent_close();
                        }
                        if commands::git_workspace::mutation_in_progress() || window.app_handle().state::<commands::java_database::session::JavaDatabaseSessionState>()
                            .transition_allowed().is_err() {
                            api.prevent_close();
                        }
                    }
                    tauri::WindowEvent::Destroyed => {
                        native_lifecycle_trace("main-window-destroyed");
                        window.state::<commands::workspace_registry::folder::WorkspaceFolderSelectionState>().retire_document();
                        window.state::<commands::refactorkit_daemon::JavaReadRequests>().retire_dependency_cycle_reads();
                        #[cfg(target_os = "linux")]
                        window.state::<commands::terminal::conversation_history::HistoryState>().retire_document();
                        window.app_handle().state::<commands::java_database::session::JavaDatabaseSessionState>().shutdown_all();
                        window.app_handle().state::<commands::polyglot_execution::PolyglotExecutionState>().shutdown_all();
                        window.app_handle().state::<commands::dap_debugger::DapDebuggerState>().shutdown_all();
                        if let Err(error) = window.state::<commands::key_value_database::KeyValueDatabaseState>().retire_all() {
                            eprintln!("Key browser shutdown failed: {error}");
                        }
                        #[cfg(all(feature = "mongodb-metadata", target_os = "linux"))]
                        {
                            let mongo = window.app_handle().state::<
                                commands::mongodb_metadata_supervisor::lifecycle::MongoMetadataLifecycle,
                            >();
                            if mongo.shutdown().is_err() {
                                eprintln!("MongoDB metadata service shutdown could not confirm admission state.");
                            }
                        }
                        window.app_handle().exit(0);
                    }
                    _ => {}
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            #[cfg(all(feature = "mongodb-metadata", target_os = "linux"))]
            commands::mongodb_metadata_supervisor::ipc::local_mongodb_metadata_available,
            #[cfg(all(feature = "mongodb-metadata", target_os = "linux"))]
            commands::mongodb_metadata_supervisor::ipc::prepare_local_mongodb_metadata,
            #[cfg(all(feature = "mongodb-metadata", target_os = "linux"))]
            commands::mongodb_metadata_supervisor::ipc::list_local_mongodb_metadata,
            #[cfg(all(feature = "mongodb-metadata", target_os = "linux"))]
            commands::mongodb_metadata_supervisor::ipc::cancel_local_mongodb_metadata,
            #[cfg(all(feature = "mongodb-metadata", target_os = "linux"))]
            commands::mongodb_metadata_supervisor::ipc::retry_local_mongodb_metadata_cleanup,
            commands::key_value_database::open_local_key_value_database,
            commands::key_value_database::scan_local_key_value_database,
            commands::key_value_database::inspect_local_key_value_database,
            commands::key_value_database::close_local_key_value_database,
            commands::file_tree::list_directory,
            commands::file_tree::search_workspace_files,
            commands::file_tree::create_file,
            commands::git_diff_review::git_status_modified,
            commands::git_workspace::git_workspace_status,
            commands::git_workspace::git_workspace_review,
            commands::git_workspace::blame::git_workspace_blame,
            commands::git_workspace::history::git_workspace_history,
            commands::git_workspace::branch_delete::git_workspace_branch_delete_plan,
            commands::git_workspace::history::git_workspace_commit_review,
            commands::git_workspace::rebase::git_workspace_rebase_plan,
            commands::git_workspace::worktrees::git_workspace_worktrees,
            commands::git_workspace::worktrees::git_workspace_add_worktree,
            commands::git_workspace::worktrees::git_workspace_remove_worktree,
            commands::self_upgrade::check_for_ide_update,
            commands::self_upgrade::apply_ide_update,
            commands::self_upgrade::restart_ide_app,
            commands::editor_session::read_editor_session,
            commands::editor_session::save_editor_session,
            commands::local_discovery::browse_local_services,
            commands::git_workspace::git_workspace_mutate,
            commands::git_diff_review::git_diff_hunks,
            commands::git_diff_review::editor_open_range,
            commands::file_tree::create_directory,
            commands::file_tree::delete_path,
            commands::file_tree::rename_path,
            commands::java_project_text_search::search_java_project_text,
            commands::http_client::send_http_request,
            commands::http_client::oauth::request_oauth_client_credentials_token,
            commands::http_client::oauth::authorization::begin_oauth_authorization,
            commands::http_client::oauth::authorization::complete_oauth_authorization,
            commands::http_client::oauth::authorization::cancel_oauth_authorization,
            commands::http_client::library::load_http_library,
            commands::http_client::library::save_http_library,
            commands::http_client::library::export_http_library,
            commands::http_client::library::export_http_library_as,
            commands::java_database::inspect_java_database,
            commands::java_database::execute_java_database,
            commands::java_database::result_export::export_java_database_result,
            commands::java_database::session::connect_java_database_session,
            commands::java_database::session::inspect_java_database_session,
            commands::java_database::session::indexes::inspect_java_database_indexes,
            commands::java_database::session::constraints::inspect_java_database_constraints,
            commands::java_database::session::execute_java_database_session,
            commands::java_database::session::explain_java_database_session,
            commands::java_database::session::control_java_database_session,
            commands::java_database::session::close_java_database_session,
            commands::java_database::session::cancel_java_database_session,
            commands::clipboard::read_clipboard_text,
            commands::editor::read_file,
            commands::editor::read_preview_image,
            commands::editor::write_file,
            commands::editor_disk::inspect_editor_disk_status,
            commands::editor_disk::read_kotlin_style_revisions,
            commands::editor_recovery::start_editor_recovery,
            commands::editor_recovery::checkpoint_editor_recovery,
            commands::editor_recovery::list_editor_recovery,
            commands::editor_recovery::read_editor_recovery,
            commands::editor_recovery::remove_editor_recovery,
            commands::editor_recovery::stop_editor_recovery,
            commands::terminal::get_workspace_terminal_capabilities,
            commands::terminal::reattach_workspace_terminals,
            commands::terminal::get_workspace_terminal_models,
            #[cfg(target_os = "linux")]
            commands::terminal::conversation_history::read_agent_conversation_history,
            #[cfg(target_os = "linux")]
            commands::terminal::conversation_history::turns::send_agent_conversation_turn,
            #[cfg(target_os = "linux")]
            commands::terminal::conversation_history::turns::stop_agent_conversation_turn,
            commands::terminal::model_presets::read_local_model_presets,
            commands::terminal::model_presets::write_local_model_presets,
            commands::terminal::start_workspace_terminal,
            commands::terminal::cancel_workspace_terminal_launch,
            commands::terminal::read_workspace_terminal,
            commands::terminal::write_workspace_terminal,
            commands::terminal::resize_workspace_terminal,
            commands::terminal::stop_workspace_terminal,
            commands::terminal::close_workspace_terminal,
            commands::pi_workspace_agent::attach_pi_workspace_agent,
            commands::pi_workspace_agent::detach_pi_workspace_agent,
            commands::pi_workspace_agent::write_pi_workspace_agent,
            commands::pi_workspace_agent::resize_pi_workspace_agent,
            commands::pi_workspace_agent::start_pi_workspace_agent,
            commands::pi_workspace_agent::stop_pi_workspace_agent,
            commands::pi_workspace_agent::get_pi_workspace_agent_snapshot,
            commands::pi_workspace_agent::get_pi_workspace_agent_accessories,
            commands::pi_workspace_agent::open_pi_workspace_agent_window,
            commands::pi_workspace_agent::get_pi_workspace_agent_detached_binding,
            commands::pi_workspace_agent::review_detached_pi_changes,
            commands::pi_workspace_agent::detached_navigation::request_detached_pi_navigation,
            commands::pi_workspace_agent::detached_navigation::claim_detached_pi_navigation,
            commands::pi_workspace_agent::detached_navigation::validate_detached_pi_navigation,
            commands::pi_workspace_agent::detached_navigation::complete_detached_pi_navigation,
            commands::refactorkit::get_refactorkit_status,
            commands::refactorkit::runtime::read_refactorkit_runtime_preference,
            commands::refactorkit::runtime::save_refactorkit_runtime_preference,
            commands::refactorkit_daemon::get_refactorkit_capabilities,
            commands::refactorkit_lsp::get_refactorkit_lsp_capabilities,
            commands::refactorkit_lsp::preview_refactorkit_lsp_java_refactoring,
            commands::refactorkit_daemon::preview_refactorkit_maven_module_rename,
            commands::refactorkit_daemon::apply_refactorkit_maven_module_rename,
            commands::refactorkit_daemon::rollback_refactorkit_maven_module_rename,
            commands::refactorkit_daemon::discard_refactorkit_maven_module_rename_preview,
            commands::refactorkit_daemon::preview_refactorkit_external_java_import,
            commands::refactorkit_daemon::apply_refactorkit_plan,
            commands::refactorkit_daemon::discard_refactorkit_plan,
            commands::refactorkit_daemon::rollback_refactorkit_transaction,
            commands::refactorkit_daemon::preview_refactorkit_refactoring,
            commands::refactorkit_daemon::apply_refactorkit_refactoring,
            commands::refactorkit_daemon::rollback_refactorkit_refactoring,
            commands::refactorkit_daemon::discard_refactorkit_refactoring,
            commands::refactorkit_daemon::shutdown_refactorkit_daemon,
            commands::refactorkit_daemon::start_refactorkit_saved_snapshot_semantic_session,
            commands::refactorkit_daemon::language_commands::list_refactorkit_typescript_refactorings,
            commands::refactorkit_daemon::language_commands::preview_refactorkit_typescript_refactoring,
            commands::refactorkit_daemon::language_commands::get_refactorkit_rust_capabilities,
            commands::refactorkit_daemon::language_commands::get_refactorkit_python_capabilities,
            commands::refactorkit_daemon::language_commands::get_refactorkit_cpp_capabilities,
            commands::refactorkit_daemon::language_commands::get_refactorkit_language_capabilities,
            commands::refactorkit_daemon::language_commands::check_refactorkit_language_diagnostics,
            commands::refactorkit_daemon::language_commands::preview_refactorkit_rust_format,
            commands::refactorkit_daemon::language_commands::preview_refactorkit_cpp_format,
            commands::refactorkit_daemon::language_commands::preview_refactorkit_language_format,
            commands::refactorkit_daemon::language_commands::preview_refactorkit_language_rename,
            commands::refactorkit_daemon::language_commands::apply_refactorkit_language_plan,
            commands::refactorkit_daemon::language_commands::discard_refactorkit_language_plan,
            commands::refactorkit_daemon::language_commands::rollback_refactorkit_language_transaction,
            commands::refactorkit_daemon::language_commands::query_refactorkit_language_definition,
            commands::refactorkit_daemon::language_commands::query_refactorkit_language_references,
            commands::refactorkit_daemon::language_commands::query_refactorkit_language_document_symbols,
            commands::refactorkit_daemon::language_commands::query_refactorkit_language_workspace_symbols,
            commands::refactorkit_daemon::language_commands::query_refactorkit_language_hover,
            commands::refactorkit_daemon::language_commands::query_refactorkit_language_completion,
            commands::refactorkit_daemon::language_commands::query_refactorkit_language_signature_help,
            commands::refactorkit_daemon::language_commands::query_refactorkit_language_code_actions,
            commands::refactorkit_daemon::language_commands::preview_refactorkit_language_organize_imports,
            commands::refactorkit_daemon::language_commands::preview_refactorkit_language_extract,
            commands::refactorkit_daemon::language_commands::preview_refactorkit_language_relocate_file,
            commands::refactorkit_daemon::language_commands::query_refactorkit_language_type_definition,
            commands::refactorkit_daemon::language_commands::query_refactorkit_language_implementation,
            commands::refactorkit_daemon::language_commands::query_refactorkit_language_call_hierarchy,
            commands::refactorkit_daemon::language_commands::inspect_refactorkit_enterprise_workspace,
            commands::refactorkit_daemon::language_commands::preview_refactorkit_enterprise_config_rename,
            commands::refactorkit_daemon::language_commands::preview_refactorkit_language_safe_delete,
            commands::refactorkit_daemon::language_commands::preview_refactorkit_language_inline,
            commands::refactorkit_daemon::language_commands::inspect_refactorkit_language_signature,
            commands::refactorkit_daemon::language_commands::preview_refactorkit_language_change_signature,
            commands::refactorkit_daemon::language_commands::inspect_refactorkit_java_annotation_processors,
            commands::refactorkit_daemon::language_commands::preview_refactorkit_java_modernize,
            commands::refactorkit_daemon::java_context_commands::query_refactorkit_java_navigation,
            commands::refactorkit_daemon::c_symbol_query::approve_saved_c_symbol_session,
            commands::refactorkit_daemon::c_symbol_query::detect_saved_c_toolchain,
            commands::refactorkit_daemon::c_symbol_query::withdraw_saved_c_symbol_session,
            commands::refactorkit_daemon::c_symbol_query::query_saved_c_symbols,
            commands::refactorkit_daemon::c_symbol_query::cancel_saved_c_symbol_query,
            commands::refactorkit_daemon::c_symbol_query::rename::preview_saved_c_rename,
            commands::refactorkit_daemon::c_symbol_query::rename::discard_saved_c_rename,
            commands::refactorkit_daemon::c_symbol_query::rename::apply_saved_c_rename,
            commands::refactorkit_daemon::c_symbol_query::rename::rollback_saved_c_rename,
            commands::refactorkit_daemon::java_context_commands::query_refactorkit_java_editor_diagnostics,
            commands::refactorkit_daemon::java_context_commands::cancel_refactorkit_java_navigation_query,
            commands::refactorkit_daemon::java_source_commands::lookup_java_dependency_source,
            commands::refactorkit_daemon::java_source_commands::read_java_dependency_source,
            commands::refactorkit_daemon::java_source_commands::resolve_java_dependency_source_declaration,
            commands::refactorkit_daemon::java_source_commands::lookup_java_platform_source,
            commands::refactorkit_daemon::java_source_commands::read_java_platform_source,
            commands::refactorkit_daemon::java_source_commands::resolve_java_platform_source_declaration,
            commands::refactorkit_daemon::java_context_commands::stop_refactorkit_java_navigation,
            commands::refactorkit_daemon::java_context_commands::query_refactorkit_java_project_context,
            commands::refactorkit_daemon::java_context_commands::inspect_refactorkit_project_dependency_cycles,
            commands::refactorkit_daemon::java_context_commands::cancel_refactorkit_project_dependency_cycles,
            commands::refactorkit_daemon::kotlin_structure::read_refactorkit_kotlin_structure,
            commands::refactorkit_daemon::kotlin_structure::project_queries::entry_points::discover_refactorkit_kotlin_entry_points,
            commands::refactorkit_daemon::kotlin_structure::project_queries::workspace_symbols::search_refactorkit_kotlin_workspace_symbols,
            commands::refactorkit_daemon::kotlin_structure::read_refactorkit_kotlin_definition,
            commands::refactorkit_daemon::kotlin_structure::read_refactorkit_kotlin_test_source,
            commands::refactorkit_daemon::kotlin_structure::preview_refactorkit_kotlin_rename,
            commands::refactorkit_daemon::kotlin_structure::preview_refactorkit_kotlin_organize_imports,
            commands::refactorkit_daemon::kotlin_structure::preview_refactorkit_kotlin_format,
            commands::refactorkit_daemon::kotlin_structure::preview_refactorkit_kotlin_move,
            commands::refactorkit_daemon::kotlin_structure::preview_refactorkit_kotlin_safe_delete,
            commands::refactorkit_daemon::kotlin_structure::preview_refactorkit_kotlin_extract_variable,
            commands::refactorkit_daemon::kotlin_structure::preview_refactorkit_kotlin_inline_variable,
            commands::refactorkit_daemon::kotlin_structure::preview_refactorkit_kotlin_inline_method,
            commands::refactorkit_daemon::kotlin_structure::preview_refactorkit_kotlin_extract_method,
            commands::refactorkit_daemon::kotlin_structure::read_refactorkit_kotlin_parameters,
            commands::refactorkit_daemon::kotlin_structure::preview_refactorkit_kotlin_reorder_parameters,
            commands::refactorkit_daemon::kotlin_structure::preview_refactorkit_kotlin_add_parameter,
            commands::refactorkit_daemon::kotlin_structure::preview_refactorkit_kotlin_remove_parameter,
            commands::refactorkit_daemon::kotlin_structure::preview_refactorkit_kotlin_change_parameter_type,
            commands::refactorkit_daemon::kotlin_structure::preview_refactorkit_kotlin_change_return_type,
            commands::refactorkit_daemon::kotlin_structure::apply_refactorkit_kotlin_edit,
            commands::refactorkit_daemon::kotlin_structure::rollback_refactorkit_kotlin_edit,
            commands::refactorkit_daemon::kotlin_structure::read_refactorkit_kotlin_references,
            commands::refactorkit_daemon::kotlin_structure::read_refactorkit_kotlin_implementations,
            commands::refactorkit_daemon::kotlin_structure::read_refactorkit_kotlin_type_hierarchy,
            commands::refactorkit_daemon::kotlin_structure::read_refactorkit_kotlin_call_hierarchy,
            commands::refactorkit_daemon::kotlin_structure::read_refactorkit_kotlin_draft,
            commands::refactorkit_daemon::kotlin_structure::cancel_refactorkit_kotlin_draft,
            commands::refactorkit_daemon::kotlin_structure::diagnostics::read_refactorkit_kotlin_diagnostics,
            commands::refactorkit_daemon::kotlin_toolchain::read_kotlin_compiler_settings,
            commands::refactorkit_daemon::kotlin_toolchain::discover_kotlin_compiler,
            commands::refactorkit_daemon::kotlin_toolchain::save_kotlin_compiler_settings,
            commands::refactorkit_daemon::java_context_commands::recover_refactorkit_java_saved_sources,
            commands::refactorkit_daemon::java_context_commands::query_refactorkit_java_entry_points,
            commands::refactorkit_daemon::java_context_commands::cancel_refactorkit_java_entry_points,
            commands::refactorkit_daemon::java_context_commands::query_refactorkit_java_saved_symbols,
            commands::refactorkit_daemon::java_context_commands::cancel_refactorkit_java_saved_symbols,
            commands::refactorkit_daemon::java_context_commands::apply_refactorkit_java_project_language_settings,
            commands::refactorkit_daemon::java_context_commands::refactorkit_java_editor_transaction,
            commands::refactorkit_daemon::java_context_commands::stop_refactorkit_java_project_context,
            commands::refactorkit_daemon::java_context_commands::clear_refactorkit_java_project_language_settings,
            commands::refactorkit_daemon::java_context_commands::watch_refactorkit_java_project_inputs,
            commands::refactorkit_daemon::java_context_commands::stop_refactorkit_java_project_watch,
            commands::refactorkit_daemon::stop_refactorkit_saved_snapshot_semantic_session,
            commands::refactorkit_daemon::search_refactorkit_saved_snapshot_symbols,
            commands::refactorkit_daemon::read_refactorkit_typescript_document_symbols,
            commands::refactorkit_daemon::resolve_refactorkit_saved_snapshot_definition,
            commands::refactorkit::run_refactorkit_scan,
            commands::refactorkit::run_refactorkit_diagnostics,
            commands::refactorkit::run_refactorkit_symbols,
            commands::refactorkit::run_refactorkit_definition,
            commands::refactorkit::run_refactorkit_references,
            commands::refactorkit_daemon::get_refactorkit_engine_capabilities,
            commands::refactorkit_daemon::preview_refactorkit_engine_refactoring,
            commands::refactorkit_daemon::apply_refactorkit_engine_refactoring,
            commands::refactorkit_daemon::rollback_refactorkit_engine_refactoring,
            commands::refactorkit_daemon::discard_refactorkit_engine_refactoring,
            commands::refactorkit_daemon::run_refactorkit_engine_scan,
            commands::refactorkit_daemon::run_refactorkit_engine_symbols,
            commands::refactorkit_daemon::run_refactorkit_engine_definition,
            commands::refactorkit_daemon::run_refactorkit_engine_references,
            commands::refactorkit_daemon::run_refactorkit_engine_diagnostics,
            commands::java_execution::get_java_execution_capabilities,
            commands::java_project_scaffold::create_java_project,
            commands::polyglot_project_scaffold::create_polyglot_project,
            commands::java_project_declaration::create_java_project_declaration,
            commands::java_execution::start_java_execution,
            commands::java_execution::start_java_project_execution,
            commands::java_execution::get_java_execution_snapshot,
            commands::java_execution::analyze_java_flight_recording,
            commands::java_execution::read_java_flight_recording_timeline,
            commands::java_execution::stop_java_execution,
            commands::java_execution::rerun_java_failed_tests,
            commands::java_execution::restart_java_execution,
            commands::java_execution::send_java_debug_command,
            commands::java_execution::send_java_application_input,
            commands::java_execution::send_java_debug_action,
            commands::java_execution::reload_java_classes,
            commands::java_execution::build_java_for_class_reload,
            commands::java_execution::get_java_debug_source,
            commands::java_execution::toggle_java_source_breakpoint,
            commands::java_execution::run_java_to_cursor,
            commands::polyglot_execution::get_polyglot_execution_capabilities,
            commands::polyglot_execution::start_polyglot_execution,
            commands::polyglot_execution::get_polyglot_execution_snapshot,
            commands::polyglot_execution::stop_polyglot_execution,
            commands::dap_debugger::get_dap_debugger_capabilities,
            commands::dap_debugger::launch_dap_debugger,
            commands::dap_debugger::get_dap_debugger_snapshot,
            commands::dap_debugger::control_dap_debugger,
            commands::dap_debugger::select_dap_debugger_frame,
            commands::dap_debugger::set_dap_debugger_breakpoints,
            commands::dap_debugger::evaluate_dap_debugger_expression,
            commands::dap_debugger::stop_dap_debugger,
            commands::java_language::list_java_formatter_profiles,
            commands::java_language::get_java_language_service_status,
            commands::java_language::start_java_language_service,
            commands::java_language::stop_java_language_service,
            commands::java_language::restart_java_language_service,
            commands::java_language::poll_java_language_service_events,
            commands::java_language::open_java_language_document,
            commands::java_language::change_java_language_document,
            commands::java_language::save_java_language_document,
            commands::java_language::close_java_language_document,
            commands::java_language::revalidate_java_language_document,
            commands::java_language::notify_java_language_workspace_file_saved,
            commands::java_language::request_java_completion,
            commands::java_language::request_java_hover,
            commands::java_language::request_java_signature_help,
            commands::java_language::request_java_document_symbols,
            commands::java_language::request_java_workspace_symbols,
            commands::java_language::request_java_document_highlights,
            commands::java_language::request_java_definitions,
            commands::java_language::request_java_type_definitions,
            commands::java_language::request_java_implementations,
            commands::java_language::request_java_call_hierarchy,
            commands::java_language::request_java_references,
            commands::java_language::request_java_semantic_tokens,
            commands::java_language::request_java_inlay_hints,
            commands::java_language::request_java_formatting,
            commands::java_language::request_java_code_actions,
            commands::java_language::request_java_rename,
            commands::java_language::cancel_java_semantic_request,
            commands::workspace_registry::ensure_current_workspace,
            commands::workspace_registry::list_workspaces,
            commands::workspace_registry::switch_workspace,
            commands::workspace_registry::folder::choose_workspace_folder,
            commands::workspace_registry::folder::workspace_clone_available,
            #[cfg(target_os = "linux")]
            commands::workspace_registry::folder::clone::choose_workspace_clone_parent,
            #[cfg(target_os = "linux")]
            commands::workspace_registry::folder::clone::clone_workspace_repository,
            #[cfg(target_os = "linux")]
            commands::workspace_registry::folder::clone::cancel_workspace_clone,
            commands::workspace_registry::folder::activate_workspace_folder,
            commands::workspace_registry::folder::discard_workspace_folder,
            commands::xcom2_module_configuration::read_xcom2_module_configuration,
            commands::xcom2_module_evidence::scan_xcom2_module_evidence,
            commands::xcom2_native_activation::begin_xcom2_native_activation_evidence,
            commands::xcom2_native_activation::acknowledge_xcom2_native_activation_evidence,
            commands::xcom2_native_activation::revoke_xcom2_native_activation_evidence,
            commands::xcom2_native_activation::inspect_xcom2_project_build_recipe,
            commands::xcom2_project_foundry::authorize_xcom2_project_foundry_source_repository,
            commands::xcom2_project_foundry::resolve_xcom2_project_foundry_source_object,
            commands::xcom2_project_foundry::render_xcom2_project_foundry_preview,
            commands::xcom2_project_foundry::authorize_xcom2_project_foundry_destination_parent_selection,
            commands::xcom2_project_foundry::authorize_xcom2_project_foundry_destination_parent,
            commands::xcom2_project_foundry::inspect_xcom2_project_foundry_destination,
            commands::xcom2_project_foundry::apply_xcom2_project_foundry,
            commands::xcom2_project_foundry::revoke_xcom2_project_foundry_operation_grants,
            commands::xcom2_project_foundry::revoke_all_xcom2_project_foundry_preview_grants,
            commands::xcom2_setup_monitor::get_xcom2_setup_monitor_snapshot,
            commands::xcom2_setup_monitor::refresh_xcom2_setup_monitor_snapshot,
            commands::xcom2_setup_monitor::poll_xcom2_setup_monitor_events,
            commands::xcom2_setup_transaction::prepare_xcom2_setup_transaction,
            commands::xcom2_setup_transaction::apply_xcom2_setup_transaction,
            commands::xcom2_setup_transaction::get_xcom2_setup_transaction,
            commands::xcom2_setup_transaction::list_xcom2_setup_transactions,
            commands::xcom2_setup_transaction::cancel_xcom2_setup_transaction,
            commands::xcom2_setup_transaction::rollback_xcom2_setup_transaction,
            commands::xcom2_setup_transaction::recover_xcom2_setup_transaction,
            commands::xcom2_setup_transaction::poll_xcom2_setup_transaction_events,
            commands::ai_agent::get_pi_agent_settings,
            commands::ai_agent::update_pi_agent_settings,
            commands::ai_agent::get_pi_agent_status,
            commands::ai_agent::install_pi_agent,
            commands::ai_agent::send_pi_agent_prompt,
            commands::ai_agent::get_pi_agent_session_messages,
            commands::ai_agent::list_pi_agent_commands,
            commands::ai_agent::list_agent_runs,
            commands::ai_agent::get_agent_run_trace,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app_handle, event| {
        if let tauri::RunEvent::ExitRequested { api, .. } = &event {
            if app_handle.state::<commands::java_database::session::JavaDatabaseSessionState>()
                .transition_allowed().is_err() {
                api.prevent_exit();
            }
        }
        if matches!(event, tauri::RunEvent::Exit) {
            native_lifecycle_trace("exit-begin");
            #[cfg(all(feature = "mongodb-metadata", target_os = "linux"))]
            {
                let mongo = app_handle.state::<
                    commands::mongodb_metadata_supervisor::lifecycle::MongoMetadataLifecycle,
                >();
                if mongo.shutdown().is_err() {
                    eprintln!("MongoDB metadata service shutdown could not confirm admission state.");
                }
            }
            app_handle.state::<commands::pi_workspace_agent::DetachedPiNavigationState>().shutdown();
            commands::refactorkit_daemon::kotlin_structure::shutdown();
            app_handle
                .state::<commands::java_language::JavaLanguageServiceState>()
                .begin_application_exit();
            app_handle.state::<commands::java_database::session::JavaDatabaseSessionState>().shutdown_all();
            app_handle
                .state::<commands::refactorkit_daemon::JavaProjectContextState>()
                .shutdown_all();
            native_lifecycle_trace("exit-after-java-project-context");
            app_handle
                .state::<commands::terminal::WorkspaceTerminalState>()
                .shutdown_all();
            native_lifecycle_trace("exit-after-terminal");
            app_handle
                .state::<commands::editor_recovery::EditorRecoveryState>()
                .shutdown_all();
            native_lifecycle_trace("exit-after-editor-recovery");
            app_handle
                .state::<commands::java_execution::JavaExecutionState>()
                .shutdown_all();
            app_handle
                .state::<commands::polyglot_execution::PolyglotExecutionState>()
                .shutdown_all();
            app_handle
                .state::<commands::dap_debugger::DapDebuggerState>()
                .shutdown_all();
            native_lifecycle_trace("exit-after-java-execution");
            app_handle
                .state::<commands::xcom2_native_activation::Xcom2NativeActivationState>()
                .revoke(commands::xcom2_native_activation::ActivationRevocationCode::AppExit);
            app_handle
                .state::<commands::java_language::JavaLanguageServiceState>()
                .shutdown_all();
            native_lifecycle_trace("exit-after-java-language");
            app_handle
                .state::<commands::pi_workspace_agent::PiWorkspaceAgentState>()
                .shutdown_all();
            app_handle
                .state::<commands::refactorkit_daemon::RefactorKitDaemonState>()
                .shutdown_all();
            native_lifecycle_trace("exit-after-refactorkit");
            app_handle
                .state::<commands::refactorkit_daemon::SavedSnapshotSemanticState>()
                .shutdown_all();
            app_handle.state::<commands::refactorkit_daemon::c_symbol_query::SavedCSymbolState>().shutdown();
            app_handle.state::<commands::refactorkit_daemon::c_symbol_query::rename::SavedCRenameState>().shutdown();
            app_handle
                .state::<commands::refactorkit_daemon::JavaNavigationState>()
                .shutdown_all();
            commands::xcom2_setup_transaction::flush_xcom2_setup_transactions(
                &app_handle
                    .state::<commands::xcom2_setup_transaction::Xcom2SetupTransactionState>(),
            );
            native_lifecycle_trace("exit-complete");
        }
    });
}
