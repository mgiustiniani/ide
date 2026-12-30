//! Workspace-scoped polyglot Build, Test, and Run execution subsystem
//! (Cargo/Rust, Python/pytest, Go, .NET, and CMake/CTest).
//!
//! Child processes run in isolated Unix process groups inside the authorized
//! workspace root without shell interpolation (`sh -c`), capture bounded live
//! output, and terminate cleanly on Stop, workspace switches, or IDE exit.

pub mod diagnostics;
pub mod toolchains;

use std::fs;
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{
    atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering},
    Arc, Mutex,
};
use std::thread;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Runtime};

use crate::commands::workspace_registry::current_workspace_binding;
use crate::workspace::{
    ensure_within_root, resolve_existing_path_in_root, resolve_new_path_in_root, workspace_root,
};

use self::diagnostics::{extract_output_locations, PolyglotOutputLocation};
use self::toolchains::{
    discover_toolchains, find_binary, resolve_node_tools, resolve_python_tools,
    user_toolchain_dirs, PolyglotToolchainCapability,
};

const MAX_OUTPUT_BYTES: usize = 256 * 1024;
const MAX_ARG_COUNT: usize = 32;
const MAX_ARG_LEN: usize = 512;
static NEXT_POLYGLOT_SESSION: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PolyglotExecutionContext {
    pub workspace_id: String,
    pub generation: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PolyglotExecutionCapabilities {
    pub workspace_id: String,
    pub generation: u64,
    pub toolchains: Vec<PolyglotToolchainCapability>,
    pub recommended_toolchain: Option<&'static str>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PolyglotExecutionRequest {
    pub workspace_id: String,
    pub generation: u64,
    pub toolchain: String,
    pub action: String,
    #[serde(default)]
    pub working_directory: Option<String>,
    #[serde(default)]
    pub target: Option<String>,
    #[serde(default)]
    pub test_filter: Option<String>,
    #[serde(default)]
    pub cmake_build_dir: Option<String>,
    #[serde(default)]
    pub release: Option<bool>,
    #[serde(default)]
    pub program_args: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PolyglotExecutionSnapshot {
    pub workspace_id: String,
    pub generation: u64,
    pub session_id: u64,
    pub toolchain: String,
    pub action: String,
    pub status: String,
    pub command_display: String,
    pub working_directory: String,
    pub output: String,
    pub output_truncated: bool,
    pub exit_code: Option<i32>,
    pub duration_ms: u64,
    pub locations: Vec<PolyglotOutputLocation>,
}

struct PlannedCommandStep {
    program: PathBuf,
    args: Vec<String>,
    extra_env: Vec<(String, String)>,
    cleanup_dir: Option<PathBuf>,
}

struct ExecutionBuffer {
    status: &'static str,
    output: String,
    output_truncated: bool,
    exit_code: Option<i32>,
    finished_duration_ms: Option<u64>,
    locations: Vec<PolyglotOutputLocation>,
}

struct ExecutionSession {
    session_id: u64,
    workspace_id: String,
    generation: u64,
    workspace_root: PathBuf,
    working_dir: PathBuf,
    working_dir_display: String,
    toolchain: String,
    action: String,
    command_display: String,
    started_at: Instant,
    cancelled: AtomicBool,
    active_pid: AtomicU32,
    buffer: Mutex<ExecutionBuffer>,
}

impl ExecutionSession {
    fn append_output(&self, chunk: &str) {
        if chunk.is_empty() {
            return;
        }
        if let Ok(mut buf) = self.buffer.lock() {
            if buf.output_truncated {
                return;
            }
            let remaining = MAX_OUTPUT_BYTES.saturating_sub(buf.output.len());
            if chunk.len() <= remaining {
                buf.output.push_str(chunk);
            } else {
                let mut end = remaining;
                while end > 0 && !chunk.is_char_boundary(end) {
                    end -= 1;
                }
                buf.output.push_str(&chunk[..end]);
                buf.output
                    .push_str("\n[output truncated at 256 KiB limit]\n");
                buf.output_truncated = true;
            }
        }
    }

    fn stop(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
        let pid = self.active_pid.load(Ordering::SeqCst);
        if pid != 0 {
            terminate_process_tree(pid);
        }
    }

    fn snapshot(&self) -> PolyglotExecutionSnapshot {
        let elapsed = self.started_at.elapsed().as_millis() as u64;
        let (status, output, truncated, exit_code, duration_ms, mut locations) =
            match self.buffer.lock() {
                Ok(buf) => (
                    buf.status.to_string(),
                    buf.output.clone(),
                    buf.output_truncated,
                    buf.exit_code,
                    buf.finished_duration_ms.unwrap_or(elapsed),
                    buf.locations.clone(),
                ),
                Err(_) => (
                    "failed".to_string(),
                    String::new(),
                    false,
                    None,
                    elapsed,
                    Vec::new(),
                ),
            };
        if status == "running" && !output.is_empty() {
            locations = extract_output_locations(&output, &self.working_dir, &self.workspace_root);
        }
        PolyglotExecutionSnapshot {
            workspace_id: self.workspace_id.clone(),
            generation: self.generation,
            session_id: self.session_id,
            toolchain: self.toolchain.clone(),
            action: self.action.clone(),
            status,
            command_display: self.command_display.clone(),
            working_directory: self.working_dir_display.clone(),
            output,
            output_truncated: truncated,
            exit_code,
            duration_ms,
            locations,
        }
    }
}

#[derive(Default)]
pub struct PolyglotExecutionState {
    active: Mutex<Option<Arc<ExecutionSession>>>,
}

impl PolyglotExecutionState {
    pub fn shutdown_all(&self) {
        let session = self.active.lock().ok().and_then(|mut slot| slot.take());
        if let Some(sess) = session {
            sess.stop();
        }
    }
}

#[cfg(unix)]
fn terminate_process_tree(pid: u32) {
    let pgid = pid as i32;
    if pgid <= 1 {
        return;
    }
    // SAFETY: `killpg` sends SIGTERM/SIGKILL to the dedicated process group
    // created via `process_group(0)` when spawning the child process.
    unsafe {
        let _ = libc::killpg(pgid, libc::SIGTERM);
    }
    for _ in 0..6 {
        thread::sleep(Duration::from_millis(40));
        let alive = unsafe { libc::killpg(pgid, 0) == 0 };
        if !alive {
            return;
        }
    }
    unsafe {
        let _ = libc::killpg(pgid, libc::SIGKILL);
    }
}

#[cfg(not(unix))]
fn terminate_process_tree(_pid: u32) {}

fn validate_safe_token(label: &str, raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(format!("{label} cannot be empty."));
    }
    if trimmed.len() > MAX_ARG_LEN || trimmed.chars().any(|c| c == '\0' || c == '\n' || c == '\r')
    {
        return Err(format!("Invalid {label}."));
    }
    Ok(trimmed.to_string())
}

fn validate_relative_subpath(raw: &str) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed == "." {
        return Ok(PathBuf::new());
    }
    if trimmed.contains('\0') || trimmed.contains('\\') {
        return Err("Paths must use workspace-relative forward slashes.".to_string());
    }
    let path = Path::new(trimmed);
    if path.is_absolute() {
        return Err("Absolute paths are not permitted; use a workspace-relative path.".to_string());
    }
    for comp in path.components() {
        if matches!(
            comp,
            Component::ParentDir | Component::RootDir | Component::Prefix(_)
        ) {
            return Err("Path cannot escape the active workspace directory.".to_string());
        }
    }
    Ok(path.to_path_buf())
}

fn resolve_working_directory(
    root: &Path,
    requested: Option<&str>,
) -> Result<(PathBuf, String), String> {
    let Some(raw) = requested.map(str::trim).filter(|s| !s.is_empty() && *s != ".") else {
        return Ok((root.to_path_buf(), ".".to_string()));
    };
    let rel = validate_relative_subpath(raw)?;
    let resolved = resolve_existing_path_in_root(root, &rel)?;
    if !resolved.is_dir() {
        return Err(format!("Working directory is not an existing folder: {raw}"));
    }
    let display = resolved
        .strip_prefix(root)
        .ok()
        .and_then(|p| p.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or(".")
        .to_string();
    Ok((resolved, display))
}

fn validate_program_args(raw: Option<&Vec<String>>) -> Result<Vec<String>, String> {
    let Some(items) = raw else {
        return Ok(Vec::new());
    };
    if items.len() > MAX_ARG_COUNT {
        return Err(format!("At most {MAX_ARG_COUNT} program arguments are supported."));
    }
    let mut out = Vec::with_capacity(items.len());
    for item in items {
        if item.len() > MAX_ARG_LEN || item.chars().any(|c| c == '\0' || c == '\n' || c == '\r') {
            return Err("Program arguments contain disallowed control characters.".to_string());
        }
        if !item.is_empty() {
            out.push(item.clone());
        }
    }
    Ok(out)
}

fn plan_commands(
    request: &PolyglotExecutionRequest,
    workspace_root: &Path,
    working_dir: &Path,
) -> Result<(Vec<PlannedCommandStep>, String), String> {
    let extra_dirs = user_toolchain_dirs();
    let release = request.release.unwrap_or(false);
    let target = request
        .target
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let filter = request
        .test_filter
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let prog_args = validate_program_args(request.program_args.as_ref())?;

    let steps: Vec<PlannedCommandStep> = match (
        request.toolchain.trim(),
        request.action.trim(),
    ) {
        ("rust", action @ ("build" | "test" | "run")) => {
            let cargo = find_binary("cargo", &extra_dirs)
                .ok_or_else(|| "Cargo (`cargo`) is not installed on PATH.".to_string())?;
            let mut args = vec![action.to_string()];
            if release {
                args.push("--release".to_string());
            }
            if let Some(t) = target {
                let tok = validate_safe_token("Cargo target", t)?;
                if tok.starts_with('-') {
                    return Err("Cargo target name cannot start with '-'.".to_string());
                }
                if action == "run" {
                    args.push("--bin".to_string());
                    args.push(tok);
                } else {
                    args.push("--package".to_string());
                    args.push(tok);
                }
            }
            if action == "test" {
                if let Some(f) = filter {
                    let tok = validate_safe_token("Test filter", f)?;
                    if tok.starts_with('-') {
                        return Err("Test filter cannot start with '-'.".to_string());
                    }
                    args.push(tok);
                }
                args.push("--".to_string());
                args.push("--nocapture".to_string());
            } else if action == "run" && !prog_args.is_empty() {
                args.push("--".to_string());
                args.extend(prog_args);
            }
            vec![PlannedCommandStep {
                program: cargo,
                args,
                extra_env: vec![("CARGO_TERM_COLOR".to_string(), "never".to_string())],
                cleanup_dir: None,
            }]
        }
        ("python", "build") => {
            let py_tools = resolve_python_tools(workspace_root);
            let python = py_tools
                .python
                .ok_or_else(|| "Python interpreter (`python3`) is not installed on PATH.".to_string())?;
            let pycache_tmp = std::env::temp_dir().join(format!(
                "ide-pycache-{}-{}",
                std::process::id(),
                NEXT_POLYGLOT_SESSION.load(Ordering::Relaxed)
            ));
            let _ = fs::create_dir_all(&pycache_tmp);
            let check_target = if let Some(t) = target {
                let rel = validate_relative_subpath(t)?;
                let resolved = resolve_existing_path_in_root(workspace_root, working_dir.join(&rel))?;
                ensure_within_root(workspace_root, &resolved)?;
                rel.to_string_lossy().into_owned()
            } else {
                ".".to_string()
            };
            let args = if check_target.ends_with(".py") {
                vec!["-B".to_string(), "-m".to_string(), "py_compile".to_string(), check_target]
            } else {
                vec![
                    "-B".to_string(),
                    "-m".to_string(),
                    "compileall".to_string(),
                    "-q".to_string(),
                    check_target,
                ]
            };
            vec![PlannedCommandStep {
                program: python,
                args,
                extra_env: vec![
                    ("PYTHONNOUSERSITE".to_string(), "1".to_string()),
                    (
                        "PYTHONPYCACHEPREFIX".to_string(),
                        pycache_tmp.to_string_lossy().into_owned(),
                    ),
                ],
                cleanup_dir: Some(pycache_tmp),
            }]
        }
        ("python", "test") => {
            let py_tools = resolve_python_tools(workspace_root);
            let (program, mut args) = if py_tools.has_module_pytest {
                let py = py_tools.python.ok_or_else(|| {
                    "Python interpreter (`python3`) is not installed on PATH.".to_string()
                })?;
                (
                    py,
                    vec![
                        "-m".to_string(),
                        "pytest".to_string(),
                        "-v".to_string(),
                        "--tb=short".to_string(),
                        "--color=no".to_string(),
                    ],
                )
            } else if let Some(pytest_bin) = py_tools.pytest_standalone {
                (
                    pytest_bin,
                    vec![
                        "-v".to_string(),
                        "--tb=short".to_string(),
                        "--color=no".to_string(),
                    ],
                )
            } else {
                return Err("`pytest` is not installed in the active virtualenv or on PATH.".to_string());
            };
            if let Some(f) = filter {
                args.push("-k".to_string());
                args.push(validate_safe_token("pytest filter", f)?);
            }
            if let Some(t) = target {
                let rel = validate_relative_subpath(t)?;
                let resolved = resolve_existing_path_in_root(workspace_root, working_dir.join(&rel))?;
                ensure_within_root(workspace_root, &resolved)?;
                args.push(rel.to_string_lossy().into_owned());
            }
            vec![PlannedCommandStep {
                program,
                args,
                extra_env: vec![("PYTHONUNBUFFERED".to_string(), "1".to_string())],
                cleanup_dir: None,
            }]
        }
        ("python", "run") => {
            let py_tools = resolve_python_tools(workspace_root);
            let python = py_tools
                .python
                .ok_or_else(|| "Python interpreter (`python3`) is not installed on PATH.".to_string())?;
            let script_rel = if let Some(t) = target {
                validate_relative_subpath(t)?
            } else if working_dir.join("main.py").is_file() {
                PathBuf::from("main.py")
            } else if working_dir.join("app.py").is_file() {
                PathBuf::from("app.py")
            } else {
                return Err(
                    "Specify a workspace-relative `.py` script target (or open a `.py` file) to run."
                        .to_string(),
                );
            };
            let resolved = resolve_existing_path_in_root(workspace_root, working_dir.join(&script_rel))?;
            if !resolved.is_file() {
                return Err(format!("Python script does not exist: {}", script_rel.display()));
            }
            let mut args = vec!["-u".to_string(), script_rel.to_string_lossy().into_owned()];
            args.extend(prog_args);
            vec![PlannedCommandStep {
                program: python,
                args,
                extra_env: vec![("PYTHONUNBUFFERED".to_string(), "1".to_string())],
                cleanup_dir: None,
            }]
        }
        ("go", action @ ("build" | "test" | "run")) => {
            let go = find_binary("go", &extra_dirs)
                .ok_or_else(|| "Go toolchain (`go`) is not installed on PATH.".to_string())?;
            let mut args = vec![action.to_string()];
            if action == "test" {
                args.push("-v".to_string());
                if let Some(f) = filter {
                    args.push("-run".to_string());
                    args.push(validate_safe_token("Go test filter", f)?);
                }
            }
            let pkg = if let Some(t) = target {
                let tok = validate_safe_token("Go target", t)?;
                if tok.starts_with('-') || tok.contains("..") {
                    return Err("Invalid Go package or file target.".to_string());
                }
                tok
            } else if action == "run" {
                ".".to_string()
            } else {
                "./...".to_string()
            };
            args.push(pkg);
            if action == "run" && !prog_args.is_empty() {
                args.extend(prog_args);
            }
            vec![PlannedCommandStep {
                program: go,
                args,
                extra_env: vec![("GOTOOLCHAIN".to_string(), "local".to_string())],
                cleanup_dir: None,
            }]
        }
        ("dotnet", action @ ("build" | "test" | "run")) => {
            let dotnet = find_binary("dotnet", &extra_dirs)
                .ok_or_else(|| ".NET SDK (`dotnet`) is not installed on PATH.".to_string())?;
            let mut args = vec![action.to_string(), "--nologo".to_string()];
            if release {
                args.push("-c".to_string());
                args.push("Release".to_string());
            }
            if let Some(t) = target {
                let rel = validate_relative_subpath(t)?;
                let resolved = resolve_existing_path_in_root(workspace_root, working_dir.join(&rel))?;
                ensure_within_root(workspace_root, &resolved)?;
                if action == "run" {
                    args.push("--project".to_string());
                }
                args.push(rel.to_string_lossy().into_owned());
            }
            if action == "test" {
                if let Some(f) = filter {
                    args.push("--filter".to_string());
                    args.push(validate_safe_token("dotnet test filter", f)?);
                }
            } else if action == "run" && !prog_args.is_empty() {
                args.push("--".to_string());
                args.extend(prog_args);
            }
            vec![PlannedCommandStep {
                program: dotnet,
                args,
                extra_env: vec![
                    ("DOTNET_CLI_TELEMETRY_OPTOUT".to_string(), "1".to_string()),
                    ("DOTNET_NOLOGO".to_string(), "1".to_string()),
                    ("DOTNET_CLI_UI_LANGUAGE".to_string(), "en".to_string()),
                ],
                cleanup_dir: None,
            }]
        }
        ("cmake", "build") => {
            let cmake = find_binary("cmake", &extra_dirs)
                .ok_or_else(|| "CMake (`cmake`) is not installed on PATH.".to_string())?;
            let raw_build = request
                .cmake_build_dir
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("build");
            let build_rel = validate_relative_subpath(raw_build)?;
            if build_rel.as_os_str().is_empty() {
                return Err("CMake build directory must be a non-root subdirectory (e.g. `build`).".to_string());
            }
            let resolved_build = resolve_new_path_in_root(workspace_root, working_dir.join(&build_rel))?;
            ensure_within_root(workspace_root, &resolved_build)?;
            let build_arg = build_rel.to_string_lossy().into_owned();
            let mut config_args = vec![
                "-S".to_string(),
                ".".to_string(),
                "-B".to_string(),
                build_arg.clone(),
                "-DCMAKE_EXPORT_COMPILE_COMMANDS=ON".to_string(),
            ];
            config_args.push(format!(
                "-DCMAKE_BUILD_TYPE={}",
                if release { "Release" } else { "Debug" }
            ));
            let mut build_args = vec![
                "--build".to_string(),
                build_arg,
                "--parallel".to_string(),
            ];
            if let Some(t) = target {
                let tok = validate_safe_token("CMake target", t)?;
                if tok.starts_with('-') {
                    return Err("CMake target name cannot start with '-'.".to_string());
                }
                build_args.push("--target".to_string());
                build_args.push(tok);
            }
            vec![
                PlannedCommandStep {
                    program: cmake.clone(),
                    args: config_args,
                    extra_env: Vec::new(),
                    cleanup_dir: None,
                },
                PlannedCommandStep {
                    program: cmake,
                    args: build_args,
                    extra_env: Vec::new(),
                    cleanup_dir: None,
                },
            ]
        }
        ("cmake", "test") => {
            let ctest = find_binary("ctest", &extra_dirs)
                .ok_or_else(|| "CTest (`ctest`) is not installed on PATH.".to_string())?;
            let raw_build = request
                .cmake_build_dir
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("build");
            let build_rel = validate_relative_subpath(raw_build)?;
            let resolved_build = resolve_existing_path_in_root(workspace_root, working_dir.join(&build_rel))
                .map_err(|_| {
                    format!(
                        "CMake build directory `{raw_build}` does not exist yet. Run Build first."
                    )
                })?;
            ensure_within_root(workspace_root, &resolved_build)?;
            let mut args = vec![
                "--test-dir".to_string(),
                build_rel.to_string_lossy().into_owned(),
                "--output-on-failure".to_string(),
            ];
            if let Some(f) = filter {
                args.push("-R".to_string());
                args.push(validate_safe_token("CTest filter", f)?);
            }
            vec![PlannedCommandStep {
                program: ctest,
                args,
                extra_env: Vec::new(),
                cleanup_dir: None,
            }]
        }
        ("cmake", "run") => {
            let raw_target = target.ok_or_else(|| {
                "Enter the workspace-relative executable path to run (for example `build/my_app`)."
                    .to_string()
            })?;
            let exe_rel = validate_relative_subpath(raw_target)?;
            let resolved_exe =
                resolve_existing_path_in_root(workspace_root, working_dir.join(&exe_rel))
                    .map_err(|_| format!("Built executable `{raw_target}` does not exist. Run Build first."))?;
            ensure_within_root(workspace_root, &resolved_exe)?;
            if !resolved_exe.is_file() {
                return Err(format!("Target `{raw_target}` is not a regular executable file."));
            }
            vec![PlannedCommandStep {
                program: resolved_exe,
                args: prog_args,
                extra_env: Vec::new(),
                cleanup_dir: None,
            }]
        }
        ("nodejs", "build") => {
            let node_tools = resolve_node_tools(workspace_root, working_dir);
            let node = node_tools
                .node
                .ok_or_else(|| "Node.js (`node`) is not installed on PATH.".to_string())?;
            if let Some(t) = target {
                let rel = validate_relative_subpath(t)?;
                let resolved =
                    resolve_existing_path_in_root(workspace_root, working_dir.join(&rel))?;
                ensure_within_root(workspace_root, &resolved)?;
                let lower = t.to_ascii_lowercase();
                let is_js = lower.ends_with(".js")
                    || lower.ends_with(".mjs")
                    || lower.ends_with(".cjs");
                if is_js && !working_dir.join("tsconfig.json").is_file() {
                    vec![PlannedCommandStep {
                        program: node,
                        args: vec!["--check".to_string(), rel.to_string_lossy().into_owned()],
                        extra_env: Vec::new(),
                        cleanup_dir: None,
                    }]
                } else if let Some(tsc) = node_tools.tsc {
                    let args = if lower.ends_with("tsconfig.json") {
                        vec![
                            "-p".to_string(),
                            rel.to_string_lossy().into_owned(),
                            "--noEmit".to_string(),
                            "--pretty".to_string(),
                            "false".to_string(),
                        ]
                    } else if working_dir.join("tsconfig.json").is_file() {
                        vec![
                            "-p".to_string(),
                            "tsconfig.json".to_string(),
                            "--noEmit".to_string(),
                            "--pretty".to_string(),
                            "false".to_string(),
                        ]
                    } else {
                        vec![
                            "--noEmit".to_string(),
                            "--pretty".to_string(),
                            "false".to_string(),
                            "--strict".to_string(),
                            "--target".to_string(),
                            "ES2022".to_string(),
                            "--moduleResolution".to_string(),
                            "bundler".to_string(),
                            rel.to_string_lossy().into_owned(),
                        ]
                    };
                    vec![PlannedCommandStep {
                        program: tsc,
                        args,
                        extra_env: Vec::new(),
                        cleanup_dir: None,
                    }]
                } else if is_js {
                    vec![PlannedCommandStep {
                        program: node,
                        args: vec!["--check".to_string(), rel.to_string_lossy().into_owned()],
                        extra_env: Vec::new(),
                        cleanup_dir: None,
                    }]
                } else {
                    return Err(
                        "TypeScript compiler (`tsc`) was not found for `.ts` type-checking."
                            .to_string(),
                    );
                }
            } else if working_dir.join("tsconfig.json").is_file() {
                let tsc = node_tools.tsc.ok_or_else(|| {
                    "TypeScript compiler (`tsc`) was not found on PATH or `node_modules/.bin`."
                        .to_string()
                })?;
                vec![PlannedCommandStep {
                    program: tsc,
                    args: vec![
                        "-p".to_string(),
                        "tsconfig.json".to_string(),
                        "--noEmit".to_string(),
                        "--pretty".to_string(),
                        "false".to_string(),
                    ],
                    extra_env: Vec::new(),
                    cleanup_dir: None,
                }]
            } else {
                let js_entry = ["src/index.mjs", "src/index.js", "index.mjs", "index.js", "app.js"]
                    .into_iter()
                    .find(|cand| working_dir.join(cand).is_file())
                    .ok_or_else(|| {
                        "Add a `tsconfig.json` or specify a `.ts` / `.js` target file to check."
                            .to_string()
                    })?;
                vec![PlannedCommandStep {
                    program: node,
                    args: vec!["--check".to_string(), js_entry.to_string()],
                    extra_env: Vec::new(),
                    cleanup_dir: None,
                }]
            }
        }
        ("nodejs", "test") => {
            let node_tools = resolve_node_tools(workspace_root, working_dir);
            if let Some(vitest) = node_tools.vitest {
                let mut args = vec!["run".to_string(), "--no-color".to_string()];
                if let Some(f) = filter {
                    args.push("-t".to_string());
                    args.push(validate_safe_token("Vitest filter", f)?);
                }
                if let Some(t) = target {
                    let rel = validate_relative_subpath(t)?;
                    let resolved =
                        resolve_existing_path_in_root(workspace_root, working_dir.join(&rel))?;
                    ensure_within_root(workspace_root, &resolved)?;
                    args.push(rel.to_string_lossy().into_owned());
                }
                vec![PlannedCommandStep {
                    program: vitest,
                    args,
                    extra_env: vec![("CI".to_string(), "1".to_string())],
                    cleanup_dir: None,
                }]
            } else {
                let node = node_tools
                    .node
                    .ok_or_else(|| "Node.js (`node`) is not installed on PATH.".to_string())?;
                let mut args = Vec::new();
                if node_tools.node_major == Some(22) {
                    args.push("--experimental-strip-types".to_string());
                }
                args.push("--test".to_string());
                if let Some(f) = filter {
                    let tok = validate_safe_token("Node test filter", f)?;
                    args.push(format!("--test-name-pattern={tok}"));
                }
                if let Some(t) = target {
                    let rel = validate_relative_subpath(t)?;
                    let resolved =
                        resolve_existing_path_in_root(workspace_root, working_dir.join(&rel))?;
                    ensure_within_root(workspace_root, &resolved)?;
                    args.push(rel.to_string_lossy().into_owned());
                }
                vec![PlannedCommandStep {
                    program: node,
                    args,
                    extra_env: vec![("NO_COLOR".to_string(), "1".to_string())],
                    cleanup_dir: None,
                }]
            }
        }
        ("nodejs", "run") => {
            let node_tools = resolve_node_tools(workspace_root, working_dir);
            let node = node_tools
                .node
                .ok_or_else(|| "Node.js (`node`) is not installed on PATH.".to_string())?;
            let script_rel = if let Some(t) = target {
                validate_relative_subpath(t)?
            } else {
                let fallback = [
                    "src/index.ts",
                    "src/main.ts",
                    "index.ts",
                    "main.ts",
                    "src/index.mts",
                    "src/index.mjs",
                    "src/index.js",
                    "index.mjs",
                    "index.js",
                    "app.ts",
                    "app.js",
                ]
                .into_iter()
                .find(|cand| working_dir.join(cand).is_file())
                .ok_or_else(|| {
                    "Specify a workspace-relative `.ts` or `.js` entry script to run.".to_string()
                })?;
                PathBuf::from(fallback)
            };
            let resolved =
                resolve_existing_path_in_root(workspace_root, working_dir.join(&script_rel))?;
            ensure_within_root(workspace_root, &resolved)?;
            if !resolved.is_file() {
                return Err(format!(
                    "Node.js entry script does not exist: {}",
                    script_rel.display()
                ));
            }
            let lower = script_rel.to_string_lossy().to_ascii_lowercase();
            let (program, mut args) = if (lower.ends_with(".tsx") || lower.ends_with(".jsx"))
                && node_tools.tsx.is_some()
            {
                (
                    node_tools.tsx.unwrap(),
                    vec![script_rel.to_string_lossy().into_owned()],
                )
            } else {
                let mut node_args = Vec::new();
                if (lower.ends_with(".ts") || lower.ends_with(".mts") || lower.ends_with(".cts"))
                    && node_tools.node_major == Some(22)
                {
                    node_args.push("--experimental-strip-types".to_string());
                }
                node_args.push(script_rel.to_string_lossy().into_owned());
                (node, node_args)
            };
            args.extend(prog_args);
            vec![PlannedCommandStep {
                program,
                args,
                extra_env: Vec::new(),
                cleanup_dir: None,
            }]
        }
        (other_tc, other_act) => {
            return Err(format!(
                "Unsupported polyglot execution action `{other_act}` for toolchain `{other_tc}`."
            ));
        }
    };

    let display = steps
        .iter()
        .map(|step| {
            let prog = step
                .program
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("cmd");
            if step.args.is_empty() {
                prog.to_string()
            } else {
                format!("{prog} {}", step.args.join(" "))
            }
        })
        .collect::<Vec<_>>()
        .join(" && ");

    Ok((steps, display))
}

fn spawn_session_worker(session: Arc<ExecutionSession>, steps: Vec<PlannedCommandStep>) {
    thread::spawn(move || {
        let mut last_exit_code: Option<i32> = None;
        let mut failed = false;

        for (idx, step) in steps.into_iter().enumerate() {
            if session.cancelled.load(Ordering::SeqCst) {
                break;
            }
            if idx > 0 {
                session.append_output(&format!(
                    "\n$ {} {}\n",
                    step.program.display(),
                    step.args.join(" ")
                ));
            }
            let mut cmd = Command::new(&step.program);
            toolchains::sanitize_host_toolchain_command(&mut cmd);
            cmd.args(&step.args)
                .current_dir(&session.working_dir)
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());
            for (k, v) in &step.extra_env {
                cmd.env(k, v);
            }
            #[cfg(unix)]
            {
                use std::os::unix::process::CommandExt;
                cmd.process_group(0);
            }

            let mut child = match cmd.spawn() {
                Ok(child) => child,
                Err(err) => {
                    session.append_output(&format!(
                        "Failed to start `{}`: {err}\n",
                        step.program.display()
                    ));
                    failed = true;
                    break;
                }
            };

            let pid = child.id();
            session.active_pid.store(pid, Ordering::SeqCst);
            if session.cancelled.load(Ordering::SeqCst) {
                terminate_process_tree(pid);
                let _ = child.kill();
            }

            let stdout_reader = child.stdout.take().map(|mut out| {
                let sess = Arc::clone(&session);
                thread::spawn(move || {
                    let mut buf = [0u8; 4096];
                    while let Ok(n) = out.read(&mut buf) {
                        if n == 0 {
                            break;
                        }
                        sess.append_output(&String::from_utf8_lossy(&buf[..n]));
                    }
                })
            });

            let stderr_reader = child.stderr.take().map(|mut err| {
                let sess = Arc::clone(&session);
                thread::spawn(move || {
                    let mut buf = [0u8; 4096];
                    while let Ok(n) = err.read(&mut buf) {
                        if n == 0 {
                            break;
                        }
                        sess.append_output(&String::from_utf8_lossy(&buf[..n]));
                    }
                })
            });

            let status_res = child.wait();
            session.active_pid.store(0, Ordering::SeqCst);
            if let Some(h) = stdout_reader {
                let _ = h.join();
            }
            if let Some(h) = stderr_reader {
                let _ = h.join();
            }
            if let Some(cleanup) = step.cleanup_dir {
                let _ = fs::remove_dir_all(cleanup);
            }

            match status_res {
                Ok(status) => {
                    last_exit_code = status.code();
                    if !status.success() {
                        failed = true;
                        break;
                    }
                }
                Err(err) => {
                    session.append_output(&format!("\nProcess wait error: {err}\n"));
                    failed = true;
                    break;
                }
            }
        }

        let elapsed = session.started_at.elapsed().as_millis() as u64;
        let stopped = session.cancelled.load(Ordering::SeqCst);
        if let Ok(mut buf) = session.buffer.lock() {
            buf.exit_code = last_exit_code;
            buf.finished_duration_ms = Some(elapsed);
            buf.status = if stopped {
                "stopped"
            } else if failed {
                "failed"
            } else {
                "succeeded"
            };
            buf.locations = extract_output_locations(
                &buf.output,
                &session.working_dir,
                &session.workspace_root,
            );
        }
    });
}

fn verify_workspace_authority(expected_workspace_id: &str) -> Result<PathBuf, String> {
    let root = workspace_root()?;
    let binding = current_workspace_binding(&root)?;
    if binding.workspace_id != expected_workspace_id {
        return Err("Workspace changed; refresh the active workspace before running.".to_string());
    }
    Ok(binding.canonical_root)
}

#[tauri::command]
pub async fn get_polyglot_execution_capabilities(
    context: PolyglotExecutionContext,
) -> Result<PolyglotExecutionCapabilities, String> {
    crate::commands::blocking::run(move || {
        let root = verify_workspace_authority(&context.workspace_id)?;
        let (toolchains, recommended_toolchain) = discover_toolchains(&root);
        Ok(PolyglotExecutionCapabilities {
            workspace_id: context.workspace_id,
            generation: context.generation,
            toolchains,
            recommended_toolchain,
        })
    })
    .await
}

#[tauri::command]
pub async fn start_polyglot_execution<R: Runtime>(
    app: AppHandle<R>,
    request: PolyglotExecutionRequest,
) -> Result<PolyglotExecutionSnapshot, String> {
    crate::commands::blocking::run(move || {
        let root = verify_workspace_authority(&request.workspace_id)?;
        let (working_dir, working_dir_display) =
            resolve_working_directory(&root, request.working_directory.as_deref())?;
        let (steps, command_display) = plan_commands(&request, &root, &working_dir)?;

        let state = app.state::<PolyglotExecutionState>();
        let previous = state.active.lock().ok().and_then(|mut slot| slot.take());
        if let Some(prev) = previous {
            prev.stop();
        }

        let session_id = NEXT_POLYGLOT_SESSION.fetch_add(1, Ordering::SeqCst);
        let initial_banner = format!("$ {command_display}\n");
        let session = Arc::new(ExecutionSession {
            session_id,
            workspace_id: request.workspace_id.clone(),
            generation: request.generation,
            workspace_root: root,
            working_dir,
            working_dir_display,
            toolchain: request.toolchain.trim().to_string(),
            action: request.action.trim().to_string(),
            command_display,
            started_at: Instant::now(),
            cancelled: AtomicBool::new(false),
            active_pid: AtomicU32::new(0),
            buffer: Mutex::new(ExecutionBuffer {
                status: "running",
                output: initial_banner,
                output_truncated: false,
                exit_code: None,
                finished_duration_ms: None,
                locations: Vec::new(),
            }),
        });

        let snapshot = session.snapshot();
        if let Ok(mut slot) = state.active.lock() {
            *slot = Some(Arc::clone(&session));
        }
        spawn_session_worker(session, steps);
        Ok(snapshot)
    })
    .await
}

#[tauri::command]
pub fn get_polyglot_execution_snapshot<R: Runtime>(
    app: AppHandle<R>,
    context: PolyglotExecutionContext,
) -> Result<Option<PolyglotExecutionSnapshot>, String> {
    let _ = verify_workspace_authority(&context.workspace_id)?;
    let state = app.state::<PolyglotExecutionState>();
    let current = state.active.lock().ok().and_then(|slot| slot.clone());
    Ok(current
        .filter(|sess| {
            sess.workspace_id == context.workspace_id && sess.generation == context.generation
        })
        .map(|sess| sess.snapshot()))
}

#[tauri::command]
pub async fn stop_polyglot_execution<R: Runtime>(
    app: AppHandle<R>,
    context: PolyglotExecutionContext,
    session_id: u64,
) -> Result<Option<PolyglotExecutionSnapshot>, String> {
    crate::commands::blocking::run(move || {
        let _ = verify_workspace_authority(&context.workspace_id)?;
        let state = app.state::<PolyglotExecutionState>();
        let current = state.active.lock().ok().and_then(|slot| slot.clone());
        let Some(sess) = current.filter(|s| {
            s.workspace_id == context.workspace_id
                && s.generation == context.generation
                && s.session_id == session_id
        }) else {
            return Ok(None);
        };
        sess.stop();
        for _ in 0..10 {
            let snap = sess.snapshot();
            if snap.status != "running" {
                return Ok(Some(snap));
            }
            thread::sleep(Duration::from_millis(30));
        }
        Ok(Some(sess.snapshot()))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::{
        plan_commands, spawn_session_worker, validate_relative_subpath, ExecutionBuffer,
        ExecutionSession, PolyglotExecutionRequest, NEXT_POLYGLOT_SESSION,
    };
    use std::fs;
    use std::sync::{
        atomic::{AtomicBool, AtomicU32, Ordering},
        Arc, Mutex,
    };
    use std::thread;
    use std::time::{Duration, Instant};

    #[test]
    fn rejects_unsafe_relative_paths_and_flag_injection() {
        assert!(validate_relative_subpath("../outside").is_err());
        assert!(validate_relative_subpath("/etc/passwd").is_err());
        assert!(validate_relative_subpath("a\\b").is_err());
        assert!(validate_relative_subpath("src/app.py").is_ok());

        let tmp = std::env::temp_dir().join(format!("ide-polyglot-plan-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();
        let root = tmp.canonicalize().unwrap();

        let bad_req = PolyglotExecutionRequest {
            workspace_id: "ws-1".to_string(),
            generation: 1,
            toolchain: "rust".to_string(),
            action: "test".to_string(),
            working_directory: None,
            target: None,
            test_filter: Some("--manifest-path=/etc/Cargo.toml".to_string()),
            cmake_build_dir: None,
            release: None,
            program_args: None,
        };
        if super::toolchains::find_binary("cargo", &super::toolchains::user_toolchain_dirs())
            .is_some()
        {
            assert!(plan_commands(&bad_req, &root, &root).is_err());
        }
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn runs_live_python_script_and_supports_clean_process_group_stop() {
        let tmp = std::env::temp_dir().join(format!("ide-polyglot-run-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();
        let root = tmp.canonicalize().unwrap();

        let Some(_py) = super::toolchains::resolve_python_tools(&root).python else {
            let _ = fs::remove_dir_all(&tmp);
            return;
        };

        fs::write(root.join("hello.py"), "print('polyglot-ok', 21 * 2)\n").unwrap();
        let req = PolyglotExecutionRequest {
            workspace_id: "ws-test".to_string(),
            generation: 1,
            toolchain: "python".to_string(),
            action: "run".to_string(),
            working_directory: None,
            target: Some("hello.py".to_string()),
            test_filter: None,
            cmake_build_dir: None,
            release: None,
            program_args: None,
        };
        let (steps, display) = plan_commands(&req, &root, &root).unwrap();
        let session = Arc::new(ExecutionSession {
            session_id: NEXT_POLYGLOT_SESSION.fetch_add(1, Ordering::SeqCst),
            workspace_id: "ws-test".to_string(),
            generation: 1,
            workspace_root: root.clone(),
            working_dir: root.clone(),
            working_dir_display: ".".to_string(),
            toolchain: "python".to_string(),
            action: "run".to_string(),
            command_display: display,
            started_at: Instant::now(),
            cancelled: AtomicBool::new(false),
            active_pid: AtomicU32::new(0),
            buffer: Mutex::new(ExecutionBuffer {
                status: "running",
                output: String::new(),
                output_truncated: false,
                exit_code: None,
                finished_duration_ms: None,
                locations: Vec::new(),
            }),
        });
        spawn_session_worker(Arc::clone(&session), steps);
        for _ in 0..50 {
            if session.snapshot().status != "running" {
                break;
            }
            thread::sleep(Duration::from_millis(40));
        }
        let snap = session.snapshot();
        assert_eq!(snap.status, "succeeded");
        assert!(snap.output.contains("polyglot-ok 42"));

        // Verify process-group Stop terminates a long-running child cleanly
        fs::write(
            root.join("sleeper.py"),
            "import time\nprint('started', flush=True)\ntime.sleep(30)\n",
        )
        .unwrap();
        let sleep_req = PolyglotExecutionRequest {
            target: Some("sleeper.py".to_string()),
            ..req
        };
        let (sleep_steps, sleep_display) = plan_commands(&sleep_req, &root, &root).unwrap();
        let sleep_sess = Arc::new(ExecutionSession {
            session_id: NEXT_POLYGLOT_SESSION.fetch_add(1, Ordering::SeqCst),
            workspace_id: "ws-test".to_string(),
            generation: 1,
            workspace_root: root.clone(),
            working_dir: root.clone(),
            working_dir_display: ".".to_string(),
            toolchain: "python".to_string(),
            action: "run".to_string(),
            command_display: sleep_display,
            started_at: Instant::now(),
            cancelled: AtomicBool::new(false),
            active_pid: AtomicU32::new(0),
            buffer: Mutex::new(ExecutionBuffer {
                status: "running",
                output: String::new(),
                output_truncated: false,
                exit_code: None,
                finished_duration_ms: None,
                locations: Vec::new(),
            }),
        });
        spawn_session_worker(Arc::clone(&sleep_sess), sleep_steps);
        for _ in 0..40 {
            if sleep_sess.active_pid.load(Ordering::SeqCst) != 0 {
                break;
            }
            thread::sleep(Duration::from_millis(25));
        }
        sleep_sess.stop();
        for _ in 0..40 {
            if sleep_sess.snapshot().status != "running" {
                break;
            }
            thread::sleep(Duration::from_millis(30));
        }
        assert_eq!(sleep_sess.snapshot().status, "stopped");

        let _ = fs::remove_dir_all(&tmp);
    }
}
