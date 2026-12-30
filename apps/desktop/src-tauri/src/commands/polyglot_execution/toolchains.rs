use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use serde::Serialize;

use crate::workspace::resolve_existing_path_in_root;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PolyglotToolchainCapability {
    pub id: &'static str,
    pub label: &'static str,
    pub available: bool,
    pub version: Option<String>,
    pub test_runner_available: bool,
    pub test_runner_version: Option<String>,
    pub detected_manifests: Vec<String>,
    pub actions: Vec<&'static str>,
}

#[derive(Debug, Clone)]
pub struct ResolvedPythonTools {
    pub python: Option<PathBuf>,
    pub pytest_standalone: Option<PathBuf>,
    pub has_module_pytest: bool,
    pub pytest_version: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ResolvedNodeTools {
    pub node: Option<PathBuf>,
    pub node_version: Option<String>,
    pub node_major: Option<u32>,
    pub tsc: Option<PathBuf>,
    pub tsc_version: Option<String>,
    pub vitest: Option<PathBuf>,
    pub vitest_version: Option<String>,
    pub tsx: Option<PathBuf>,
}

pub fn find_binary(name: &str, extra_dirs: &[PathBuf]) -> Option<PathBuf> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    if let Some(path_os) = env::var_os("PATH") {
        dirs.extend(env::split_paths(&path_os));
    }
    for extra in extra_dirs {
        if !dirs.contains(extra) {
            dirs.push(extra.clone());
        }
    }
    for dir in dirs {
        let candidate = dir.join(name);
        if is_executable_file(&candidate) {
            return Some(candidate);
        }
    }
    None
}

pub fn user_toolchain_dirs() -> Vec<PathBuf> {
    let Some(home) = env::var_os("HOME").map(PathBuf::from) else {
        return Vec::new();
    };
    let mut dirs = vec![
        home.join(".cargo/bin"),
        home.join(".local/bin"),
        home.join(".dotnet/tools"),
        home.join("go/bin"),
        home.join(".local/share/refactorkit-tools/node_modules/.bin"),
        home.join(".local/share/pnpm"),
        home.join(".nvm/current/bin"),
        home.join(".volta/bin"),
    ];
    let pi_node_root = home.join(".local/share/pi-node");
    if let Ok(entries) = fs::read_dir(&pi_node_root) {
        let mut node_dirs: Vec<PathBuf> = entries
            .flatten()
            .map(|e| e.path().join("bin"))
            .filter(|p| p.is_dir())
            .collect();
        node_dirs.sort();
        node_dirs.reverse();
        dirs.extend(node_dirs);
    }
    dirs
}

fn is_executable_file(path: &Path) -> bool {
    let Ok(meta) = fs::metadata(path) else {
        return false;
    };
    if !meta.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        meta.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        true
    }
}

const APPIMAGE_PATH_LIST_ENV_KEYS: &[&str] = &[
    "PYTHONHOME",
    "PYTHONPATH",
    "LD_LIBRARY_PATH",
    "PERLLIB",
    "GI_TYPELIB_PATH",
    "GSETTINGS_SCHEMA_DIR",
    "QT_PLUGIN_PATH",
    "GTK_PATH",
    "GTK_EXE_PREFIX",
    "GDK_PIXBUF_MODULE_FILE",
    "GDK_PIXBUF_MODULEDIR",
];

fn sanitize_command_for_appdir<F>(command: &mut Command, app_dir: &Path, read_env: F)
where
    F: Fn(&str) -> Option<std::ffi::OsString>,
{
    for key in ["APPDIR", "APPIMAGE", "ARGV0", "OWD"] {
        if read_env(key).is_some() {
            command.env_remove(key);
        }
    }
    for key in APPIMAGE_PATH_LIST_ENV_KEYS {
        let Some(value) = read_env(key) else {
            continue;
        };
        let entries: Vec<PathBuf> = env::split_paths(&value).collect();
        if entries.iter().any(|entry| entry.starts_with(app_dir)) {
            let host_entries: Vec<&PathBuf> = entries
                .iter()
                .filter(|entry| !entry.as_os_str().is_empty() && !entry.starts_with(app_dir))
                .collect();
            if host_entries.is_empty() {
                command.env_remove(key);
            } else if let Ok(joined) = env::join_paths(host_entries) {
                command.env(key, joined);
            } else {
                command.env_remove(key);
            }
        }
    }
}

/// Remove AppImage-injected runtime overrides (`$APPDIR/...`) before spawning
/// external host toolchains (`python3`, `pytest`, `gdb`, `cargo`, `go`, `dotnet`, `cmake`).
pub fn sanitize_host_toolchain_command(command: &mut Command) {
    #[cfg(target_os = "linux")]
    if let Some(app_dir) = env::var_os("APPDIR")
        .map(PathBuf::from)
        .filter(|dir| dir.is_absolute())
    {
        sanitize_command_for_appdir(command, &app_dir, |key| env::var_os(key));
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = command;
        let _ = sanitize_command_for_appdir::<fn(&str) -> Option<std::ffi::OsString>>;
    }
}

pub fn probe_version(program: &Path, args: &[&str]) -> Option<String> {
    let mut cmd = Command::new(program);
    sanitize_host_toolchain_command(&mut cmd);
    let output = cmd
        .args(args)
        .env("DOTNET_CLI_TELEMETRY_OPTOUT", "1")
        .env("DOTNET_NOLOGO", "1")
        .env("LC_ALL", "C")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&output.stdout);
    let first = text
        .lines()
        .find(|line| !line.trim().is_empty())
        .map(|line| line.trim().to_string());
    if first.is_some() {
        return first;
    }
    let err_text = String::from_utf8_lossy(&output.stderr);
    err_text
        .lines()
        .find(|line| !line.trim().is_empty())
        .map(|line| line.trim().to_string())
}

pub fn resolve_python_tools(workspace_root: &Path) -> ResolvedPythonTools {
    let extra = user_toolchain_dirs();
    let venv_python = [".venv/bin/python", "venv/bin/python"]
        .into_iter()
        .find_map(|rel| {
            resolve_existing_path_in_root(workspace_root, rel)
                .ok()
                .filter(|p| is_executable_file(p))
        });
    let python = venv_python
        .or_else(|| find_binary("python3", &extra))
        .or_else(|| find_binary("python", &extra));

    let venv_pytest = [".venv/bin/pytest", "venv/bin/pytest"]
        .into_iter()
        .find_map(|rel| {
            resolve_existing_path_in_root(workspace_root, rel)
                .ok()
                .filter(|p| is_executable_file(p))
        });
    if let Some(py) = &python {
        if let Some(ver) = probe_version(py, &["-m", "pytest", "--version"]) {
            return ResolvedPythonTools {
                python,
                pytest_standalone: venv_pytest,
                has_module_pytest: true,
                pytest_version: Some(ver),
            };
        }
    }
    let standalone = venv_pytest.or_else(|| find_binary("pytest", &extra));
    let pytest_version = standalone
        .as_deref()
        .and_then(|bin| probe_version(bin, &["--version"]));
    ResolvedPythonTools {
        python,
        pytest_standalone: standalone,
        has_module_pytest: false,
        pytest_version,
    }
}

fn find_workspace_node_bin(
    workspace_root: &Path,
    working_dir: &Path,
    name: &str,
) -> Option<PathBuf> {
    let rel = format!("node_modules/.bin/{name}");
    for base in [working_dir, workspace_root] {
        let candidate = base.join(&rel);
        if let Ok(resolved) = resolve_existing_path_in_root(workspace_root, &candidate) {
            if is_executable_file(&resolved) {
                return Some(resolved);
            }
        }
    }
    None
}

pub fn parse_node_major(version_line: &str) -> Option<u32> {
    let trimmed = version_line.trim().strip_prefix('v').unwrap_or(version_line.trim());
    trimmed.split('.').next()?.parse::<u32>().ok()
}

pub fn resolve_node_tools(workspace_root: &Path, working_dir: &Path) -> ResolvedNodeTools {
    let extra = user_toolchain_dirs();
    let node = find_binary("node", &extra);
    let node_version = node.as_deref().and_then(|b| probe_version(b, &["--version"]));
    let node_major = node_version.as_deref().and_then(parse_node_major);

    let tsc = find_workspace_node_bin(workspace_root, working_dir, "tsc")
        .or_else(|| find_binary("tsc", &extra));
    let tsc_version = tsc.as_deref().and_then(|b| probe_version(b, &["--version"]));

    let vitest = find_workspace_node_bin(workspace_root, working_dir, "vitest");
    let vitest_version = vitest
        .as_deref()
        .and_then(|b| probe_version(b, &["--version"]));

    let tsx = find_workspace_node_bin(workspace_root, working_dir, "tsx");

    ResolvedNodeTools {
        node,
        node_version,
        node_major,
        tsc,
        tsc_version,
        vitest,
        vitest_version,
        tsx,
    }
}

struct WorkspaceManifestScan {
    rust: Vec<String>,
    python: Vec<String>,
    go: Vec<String>,
    dotnet: Vec<String>,
    cmake: Vec<String>,
    nodejs: Vec<String>,
}

fn scan_workspace_manifests(root: &Path) -> WorkspaceManifestScan {
    const IGNORED_DIRS: &[&str] = &[
        ".git",
        "node_modules",
        "target",
        "build",
        "dist",
        "out",
        ".venv",
        "venv",
        ".gradle",
        ".idea",
    ];
    let mut scan = WorkspaceManifestScan {
        rust: Vec::new(),
        python: Vec::new(),
        go: Vec::new(),
        dotnet: Vec::new(),
        cmake: Vec::new(),
        nodejs: Vec::new(),
    };

    let mut inspect_dir = |dir: &Path, prefix: &str| {
        let Ok(entries) = fs::read_dir(dir) else {
            return;
        };
        for entry in entries.flatten().take(128) {
            let name = entry.file_name();
            let Some(name_str) = name.to_str() else {
                continue;
            };
            let Ok(ft) = entry.file_type() else {
                continue;
            };
            if !ft.is_file() {
                continue;
            }
            let rel = if prefix.is_empty() {
                name_str.to_string()
            } else {
                format!("{prefix}/{name_str}")
            };
            let lower = name_str.to_ascii_lowercase();
            if name_str == "Cargo.toml" && scan.rust.len() < 8 {
                scan.rust.push(rel.clone());
            }
            if matches!(
                lower.as_str(),
                "pyproject.toml" | "pytest.ini" | "setup.py" | "requirements.txt"
            ) && scan.python.len() < 8
            {
                scan.python.push(rel.clone());
            } else if lower.ends_with(".py") && scan.python.is_empty() {
                scan.python.push(rel.clone());
            }
            if name_str == "go.mod" && scan.go.len() < 8 {
                scan.go.push(rel.clone());
            } else if lower.ends_with(".go") && scan.go.is_empty() {
                scan.go.push(rel.clone());
            }
            if (lower.ends_with(".sln")
                || lower.ends_with(".slnx")
                || lower.ends_with(".csproj")
                || lower.ends_with(".fsproj"))
                && scan.dotnet.len() < 8
            {
                scan.dotnet.push(rel.clone());
            }
            if name_str == "CMakeLists.txt" && scan.cmake.len() < 8 {
                scan.cmake.push(rel.clone());
            }
            if matches!(
                lower.as_str(),
                "package.json" | "tsconfig.json" | "jsconfig.json"
            ) && scan.nodejs.len() < 8
            {
                scan.nodejs.push(rel);
            } else if (lower.ends_with(".ts")
                || lower.ends_with(".tsx")
                || lower.ends_with(".mts")
                || lower.ends_with(".js")
                || lower.ends_with(".mjs"))
                && scan.nodejs.is_empty()
            {
                scan.nodejs.push(rel);
            }
        }
    };

    inspect_dir(root, "");
    if let Ok(entries) = fs::read_dir(root) {
        for entry in entries.flatten().take(48) {
            let Ok(ft) = entry.file_type() else {
                continue;
            };
            if !ft.is_dir() {
                continue;
            }
            let name = entry.file_name();
            let Some(name_str) = name.to_str() else {
                continue;
            };
            if name_str.starts_with('.') || IGNORED_DIRS.contains(&name_str) {
                continue;
            }
            inspect_dir(&entry.path(), name_str);
        }
    }

    scan
}

pub fn discover_toolchains(
    workspace_root: &Path,
) -> (Vec<PolyglotToolchainCapability>, Option<&'static str>) {
    let extra = user_toolchain_dirs();
    let manifests = scan_workspace_manifests(workspace_root);

    let cargo = find_binary("cargo", &extra);
    let cargo_ver = cargo.as_deref().and_then(|b| probe_version(b, &["--version"]));
    let rust_cap = PolyglotToolchainCapability {
        id: "rust",
        label: "Rust (Cargo)",
        available: cargo.is_some(),
        version: cargo_ver.clone(),
        test_runner_available: cargo.is_some(),
        test_runner_version: cargo_ver,
        detected_manifests: manifests.rust,
        actions: if cargo.is_some() {
            vec!["build", "test", "run"]
        } else {
            Vec::new()
        },
    };

    let py = resolve_python_tools(workspace_root);
    let py_ver = py
        .python
        .as_deref()
        .and_then(|b| probe_version(b, &["--version"]));
    let pytest_ok = py.has_module_pytest || py.pytest_standalone.is_some();
    let mut py_actions = Vec::new();
    if py.python.is_some() {
        py_actions.push("build");
        if pytest_ok {
            py_actions.push("test");
        }
        py_actions.push("run");
    }
    let python_cap = PolyglotToolchainCapability {
        id: "python",
        label: "Python / pytest",
        available: py.python.is_some(),
        version: py_ver,
        test_runner_available: pytest_ok,
        test_runner_version: py.pytest_version,
        detected_manifests: manifests.python,
        actions: py_actions,
    };

    let go = find_binary("go", &extra);
    let go_ver = go.as_deref().and_then(|b| probe_version(b, &["version"]));
    let go_cap = PolyglotToolchainCapability {
        id: "go",
        label: "Go",
        available: go.is_some(),
        version: go_ver.clone(),
        test_runner_available: go.is_some(),
        test_runner_version: go_ver,
        detected_manifests: manifests.go,
        actions: if go.is_some() {
            vec!["build", "test", "run"]
        } else {
            Vec::new()
        },
    };

    let dotnet = find_binary("dotnet", &extra);
    let dotnet_ver = dotnet
        .as_deref()
        .and_then(|b| probe_version(b, &["--version"]))
        .map(|v| format!(".NET {v}"));
    let dotnet_cap = PolyglotToolchainCapability {
        id: "dotnet",
        label: ".NET (dotnet)",
        available: dotnet.is_some(),
        version: dotnet_ver.clone(),
        test_runner_available: dotnet.is_some(),
        test_runner_version: dotnet_ver,
        detected_manifests: manifests.dotnet,
        actions: if dotnet.is_some() {
            vec!["build", "test", "run"]
        } else {
            Vec::new()
        },
    };

    let cmake = find_binary("cmake", &extra);
    let ctest = find_binary("ctest", &extra);
    let cmake_ver = cmake
        .as_deref()
        .and_then(|b| probe_version(b, &["--version"]));
    let ctest_ver = ctest
        .as_deref()
        .and_then(|b| probe_version(b, &["--version"]));
    let mut cmake_actions = Vec::new();
    if cmake.is_some() {
        cmake_actions.push("build");
        if ctest.is_some() {
            cmake_actions.push("test");
        }
        cmake_actions.push("run");
    }
    let cmake_cap = PolyglotToolchainCapability {
        id: "cmake",
        label: "C / C++ (CMake & CTest)",
        available: cmake.is_some(),
        version: cmake_ver,
        test_runner_available: ctest.is_some(),
        test_runner_version: ctest_ver,
        detected_manifests: manifests.cmake,
        actions: cmake_actions,
    };

    let node_tools = resolve_node_tools(workspace_root, workspace_root);
    let node_available = node_tools.node.is_some();
    let node_display_ver = match (&node_tools.node_version, &node_tools.tsc_version) {
        (Some(nv), Some(tv)) => Some(format!("Node {nv} · TypeScript ({tv})")),
        (Some(nv), None) => Some(format!("Node {nv}")),
        _ => None,
    };
    let node_test_ok =
        node_tools.vitest.is_some() || node_tools.node_major.is_some_and(|m| m >= 18);
    let node_test_ver = node_tools.vitest_version.or_else(|| {
        if node_test_ok {
            Some("node --test".to_string())
        } else {
            None
        }
    });
    let nodejs_cap = PolyglotToolchainCapability {
        id: "nodejs",
        label: "Node.js / TypeScript",
        available: node_available,
        version: node_display_ver,
        test_runner_available: node_test_ok,
        test_runner_version: node_test_ver,
        detected_manifests: manifests.nodejs,
        actions: if node_available {
            vec!["build", "test", "run"]
        } else {
            Vec::new()
        },
    };

    let list = vec![rust_cap, python_cap, go_cap, dotnet_cap, cmake_cap, nodejs_cap];
    let recommended = list
        .iter()
        .find(|cap| cap.available && !cap.detected_manifests.is_empty())
        .or_else(|| list.iter().find(|cap| cap.available))
        .map(|cap| cap.id);

    (list, recommended)
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;
    use std::ffi::{OsStr, OsString};
    use std::path::Path;
    use std::process::Command;

    use super::sanitize_command_for_appdir;

    #[test]
    fn strips_appimage_python_and_ld_paths_while_preserving_host_entries() {
        let app_dir = Path::new("/tmp/appimage_extracted_demo");
        let fake_env: HashMap<&str, OsString> = HashMap::from([
            ("APPDIR", OsString::from("/tmp/appimage_extracted_demo")),
            ("PYTHONHOME", OsString::from("/tmp/appimage_extracted_demo/usr")),
            (
                "PYTHONPATH",
                OsString::from("/tmp/appimage_extracted_demo/usr/share/pyshared:/opt/custom/py"),
            ),
            (
                "LD_LIBRARY_PATH",
                OsString::from("/tmp/appimage_extracted_demo/usr/lib"),
            ),
        ]);

        let mut cmd = Command::new("/bin/true");
        sanitize_command_for_appdir(&mut cmd, app_dir, |k| fake_env.get(k).cloned());

        let envs: HashMap<&OsStr, Option<&OsStr>> = cmd.get_envs().collect();
        assert_eq!(envs.get(OsStr::new("APPDIR")), Some(&None));
        assert_eq!(envs.get(OsStr::new("PYTHONHOME")), Some(&None));
        assert_eq!(envs.get(OsStr::new("LD_LIBRARY_PATH")), Some(&None));
        assert_eq!(
            envs.get(OsStr::new("PYTHONPATH")),
            Some(&Some(OsStr::new("/opt/custom/py")))
        );
    }
}
