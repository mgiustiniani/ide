use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::commands::polyglot_execution::toolchains::{
    find_binary, parse_node_major, probe_version, resolve_python_tools, user_toolchain_dirs,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NativeAdapterFlavor {
    LldbDap,
    GdbDap,
}

#[derive(Debug, Clone)]
pub enum ResolvedDapLauncher {
    Native {
        binary: PathBuf,
        flavor: NativeAdapterFlavor,
        display_name: String,
    },
    PythonDebugpy {
        python: PathBuf,
        display_name: String,
    },
    GoDelve {
        dlv: PathBuf,
        display_name: String,
    },
    DotnetNetCoreDbg {
        netcoredbg: PathBuf,
        display_name: String,
    },
    NodeJsInspector {
        node: PathBuf,
        display_name: String,
    },
    BrowserChromiumCdp {
        node: PathBuf,
        browser: PathBuf,
        display_name: String,
    },
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DapAdapterCapability {
    pub id: &'static str,
    pub label: &'static str,
    pub languages: Vec<&'static str>,
    pub available: bool,
    pub adapter_binary: Option<String>,
    pub version: Option<String>,
    pub install_hint: Option<&'static str>,
}

fn parse_gdb_major(version_line: &str) -> Option<u32> {
    for token in version_line.split(|c: char| !c.is_ascii_digit() && c != '.') {
        if token.contains('.') {
            if let Some(first) = token.split('.').next() {
                if let Ok(major) = first.parse::<u32>() {
                    if major >= 7 {
                        return Some(major);
                    }
                }
            }
        }
    }
    None
}

pub fn resolve_native_adapter() -> Option<(ResolvedDapLauncher, String)> {
    let extra = user_toolchain_dirs();
    for candidate in ["lldb-dap", "lldb-vscode", "codelldb"] {
        if let Some(bin) = find_binary(candidate, &extra) {
            let ver = probe_version(&bin, &["--version"])
                .unwrap_or_else(|| candidate.to_string());
            return Some((
                ResolvedDapLauncher::Native {
                    binary: bin,
                    flavor: NativeAdapterFlavor::LldbDap,
                    display_name: candidate.to_string(),
                },
                ver,
            ));
        }
    }
    if let Some(gdb) = find_binary("gdb", &extra) {
        if let Some(ver) = probe_version(&gdb, &["--version"]) {
            if parse_gdb_major(&ver).is_some_and(|major| major >= 14) {
                return Some((
                    ResolvedDapLauncher::Native {
                        binary: gdb,
                        flavor: NativeAdapterFlavor::GdbDap,
                        display_name: "gdb -i dap".to_string(),
                    },
                    ver,
                ));
            }
        }
    }
    None
}

pub fn resolve_python_debugpy(workspace_root: &Path) -> Option<(ResolvedDapLauncher, String)> {
    let py_tools = resolve_python_tools(workspace_root);
    let python = py_tools.python?;
    let ver = probe_version(&python, &["-c", "import debugpy; print(debugpy.__version__)"])?;
    Some((
        ResolvedDapLauncher::PythonDebugpy {
            python,
            display_name: "debugpy.adapter".to_string(),
        },
        format!("debugpy {ver}"),
    ))
}

pub fn resolve_go_delve() -> Option<(ResolvedDapLauncher, String)> {
    let dlv = find_binary("dlv", &user_toolchain_dirs())?;
    let ver = probe_version(&dlv, &["version"]).unwrap_or_else(|| "dlv".to_string());
    Some((
        ResolvedDapLauncher::GoDelve {
            dlv,
            display_name: "dlv dap".to_string(),
        },
        ver,
    ))
}

pub fn resolve_dotnet_netcoredbg() -> Option<(ResolvedDapLauncher, String)> {
    let bin = find_binary("netcoredbg", &user_toolchain_dirs())?;
    let ver = probe_version(&bin, &["--version"]).unwrap_or_else(|| "netcoredbg".to_string());
    Some((
        ResolvedDapLauncher::DotnetNetCoreDbg {
            netcoredbg: bin,
            display_name: "netcoredbg".to_string(),
        },
        ver,
    ))
}

pub fn resolve_nodejs_inspector() -> Option<(ResolvedDapLauncher, String)> {
    let node = find_binary("node", &user_toolchain_dirs())?;
    let ver = probe_version(&node, &["--version"])?;
    let major = parse_node_major(&ver)?;
    if major < 21 {
        return None;
    }
    Some((
        ResolvedDapLauncher::NodeJsInspector {
            node,
            display_name: "node --inspect-brk (V8 Inspector DAP)".to_string(),
        },
        format!("Node {ver} (V8 Inspector)"),
    ))
}

pub fn resolve_browser_chromium_cdp() -> Option<(ResolvedDapLauncher, String)> {
    let extra = user_toolchain_dirs();
    let node = find_binary("node", &extra)?;
    let node_ver = probe_version(&node, &["--version"])?;
    if parse_node_major(&node_ver)? < 21 {
        return None;
    }
    const BROWSER_CANDIDATES: &[&str] = &[
        "chromium",
        "chromium-browser",
        "google-chrome",
        "google-chrome-stable",
        "brave",
        "brave-browser",
        "microsoft-edge",
        "microsoft-edge-stable",
    ];
    for candidate in BROWSER_CANDIDATES {
        if let Some(browser) = find_binary(candidate, &extra) {
            let browser_ver = probe_version(&browser, &["--version"])
                .unwrap_or_else(|| (*candidate).to_string());
            return Some((
                ResolvedDapLauncher::BrowserChromiumCdp {
                    node,
                    browser,
                    display_name: format!("{candidate} (CDP → DAP)"),
                },
                format!("{browser_ver} · Node {node_ver}"),
            ));
        }
    }
    None
}

pub fn resolve_adapter_for_kind(
    kind: &str,
    workspace_root: &Path,
) -> Result<ResolvedDapLauncher, String> {
    match kind {
        "native-lldb-gdb" => resolve_native_adapter()
            .map(|(l, _)| l)
            .ok_or_else(|| {
                "No native DAP adapter (`lldb-dap` or GNU `gdb >= 14`) was found on PATH."
                    .to_string()
            }),
        "python-debugpy" => resolve_python_debugpy(workspace_root)
            .map(|(l, _)| l)
            .ok_or_else(|| {
                "`debugpy` is not installed in the active Python environment (`python3 -m pip install debugpy`)."
                    .to_string()
            }),
        "go-delve" => resolve_go_delve()
            .map(|(l, _)| l)
            .ok_or_else(|| {
                "Delve (`dlv`) is not installed on PATH (`go install github.com/go-delve/delve/cmd/dlv@latest`)."
                    .to_string()
            }),
        "dotnet-netcoredbg" => resolve_dotnet_netcoredbg()
            .map(|(l, _)| l)
            .ok_or_else(|| "`netcoredbg` is not installed on PATH.".to_string()),
        "nodejs-inspector" => resolve_nodejs_inspector()
            .map(|(l, _)| l)
            .ok_or_else(|| {
                "Node.js (`node >= 22`) is not installed on PATH for V8 Inspector DAP debugging."
                    .to_string()
            }),
        "browser-chromium-cdp" => resolve_browser_chromium_cdp()
            .map(|(l, _)| l)
            .ok_or_else(|| {
                "A Chromium-family browser (`chromium`, `google-chrome`, `brave`, or `microsoft-edge`) and Node.js (`node >= 22`) are required for Browser CDP debugging."
                    .to_string()
            }),
        other => Err(format!("Unsupported DAP adapter kind: {other}")),
    }
}

pub fn discover_dap_adapters(
    workspace_root: &Path,
) -> (Vec<DapAdapterCapability>, Option<&'static str>) {
    let native = resolve_native_adapter();
    let native_cap = DapAdapterCapability {
        id: "native-lldb-gdb",
        label: "Rust / C / C++ (LLDB / GDB DAP)",
        languages: vec!["rust", "c", "cpp", "objc"],
        available: native.is_some(),
        adapter_binary: native.as_ref().map(|(l, _)| match l {
            ResolvedDapLauncher::Native { display_name, .. } => display_name.clone(),
            _ => "native".to_string(),
        }),
        version: native.map(|(_, v)| v),
        install_hint: Some("Install `lldb` (`lldb-dap`) or GNU `gdb >= 14` (`gdb -i dap`)."),
    };

    let py = resolve_python_debugpy(workspace_root);
    let py_cap = DapAdapterCapability {
        id: "python-debugpy",
        label: "Python (debugpy)",
        languages: vec!["python"],
        available: py.is_some(),
        adapter_binary: py.as_ref().map(|_| "python3 -m debugpy.adapter".to_string()),
        version: py.map(|(_, v)| v),
        install_hint: Some("Install `debugpy` (`python3 -m pip install debugpy` or `pacman -S python-debugpy`)."),
    };

    let go = resolve_go_delve();
    let go_cap = DapAdapterCapability {
        id: "go-delve",
        label: "Go (Delve DAP)",
        languages: vec!["go"],
        available: go.is_some(),
        adapter_binary: go.as_ref().map(|_| "dlv dap".to_string()),
        version: go.map(|(_, v)| v),
        install_hint: Some("Install Delve (`go install github.com/go-delve/delve/cmd/dlv@latest` or `pacman -S delve`)."),
    };

    let net = resolve_dotnet_netcoredbg();
    let net_cap = DapAdapterCapability {
        id: "dotnet-netcoredbg",
        label: "C# / .NET (NetCoreDbg)",
        languages: vec!["csharp"],
        available: net.is_some(),
        adapter_binary: net.as_ref().map(|_| "netcoredbg".to_string()),
        version: net.map(|(_, v)| v),
        install_hint: Some("Install `netcoredbg` on PATH to debug .NET assemblies via DAP."),
    };

    let node = resolve_nodejs_inspector();
    let node_cap = DapAdapterCapability {
        id: "nodejs-inspector",
        label: "Node.js / TypeScript (V8 Inspector DAP)",
        languages: vec!["typescript", "javascript"],
        available: node.is_some(),
        adapter_binary: node.as_ref().map(|_| "node --inspect-brk".to_string()),
        version: node.map(|(_, v)| v),
        install_hint: Some("Install Node.js (`node >= 22`) on PATH to debug JavaScript and TypeScript via V8 Inspector."),
    };

    let browser = resolve_browser_chromium_cdp();
    let browser_cap = DapAdapterCapability {
        id: "browser-chromium-cdp",
        label: "Browser Chromium / Chrome / Edge (CDP → DAP)",
        languages: vec!["html", "vue", "svelte", "typescript", "javascript"],
        available: browser.is_some(),
        adapter_binary: browser.as_ref().map(|(l, _)| match l {
            ResolvedDapLauncher::BrowserChromiumCdp { display_name, .. } => display_name.clone(),
            _ => "chromium".to_string(),
        }),
        version: browser.map(|(_, v)| v),
        install_hint: Some(
            "Install `chromium` (or `google-chrome` / `brave` / `microsoft-edge`) and Node.js (`node >= 22`) on PATH.",
        ),
    };

    let list = vec![native_cap, py_cap, go_cap, net_cap, node_cap, browser_cap];
    let recommended = list.iter().find(|c| c.available).map(|c| c.id);
    (list, recommended)
}
