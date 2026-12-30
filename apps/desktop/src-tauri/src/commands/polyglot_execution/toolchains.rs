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
    vec![
        home.join(".cargo/bin"),
        home.join(".local/bin"),
        home.join(".dotnet/tools"),
        home.join("go/bin"),
    ]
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

pub fn probe_version(program: &Path, args: &[&str]) -> Option<String> {
    let output = Command::new(program)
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

struct WorkspaceManifestScan {
    rust: Vec<String>,
    python: Vec<String>,
    go: Vec<String>,
    dotnet: Vec<String>,
    cmake: Vec<String>,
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
                scan.cmake.push(rel);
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

    let list = vec![rust_cap, python_cap, go_cap, dotnet_cap, cmake_cap];
    let recommended = list
        .iter()
        .find(|cap| cap.available && !cap.detected_manifests.is_empty())
        .or_else(|| list.iter().find(|cap| cap.available))
        .map(|cap| cap.id);

    (list, recommended)
}
