pub mod ai_agent;
mod blocking;
pub mod clipboard;
pub mod editor;
pub mod editor_disk;
pub mod editor_recovery;
pub mod file_tree;
pub mod git_diff_review;
pub mod git_workspace;
pub mod http_client;
#[cfg(target_os = "linux")]
mod installed_agent;
pub mod java_database;
pub mod java_execution;
pub mod java_language;
pub mod java_project_declaration;
pub mod java_project_scaffold;
pub mod java_project_text_search;
mod jdk;
pub mod key_value_database;
pub mod local_discovery;
#[cfg(all(feature = "mongodb-metadata", target_os = "linux"))]
pub mod mongodb_metadata_supervisor;
pub mod pi_workspace_agent;
#[cfg(target_os = "linux")]
mod pty_io;
pub mod refactorkit;
pub mod refactorkit_daemon;
pub mod refactorkit_lsp;
mod rooted_file;
pub mod self_upgrade;
pub mod terminal;
pub mod workspace_registry;
pub mod xcom2_module_configuration;
pub mod xcom2_module_evidence;
pub mod xcom2_native_activation;
pub mod xcom2_project_foundry;
pub mod xcom2_setup_monitor;
pub mod xcom2_setup_transaction;
