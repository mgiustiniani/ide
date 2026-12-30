//! Workspace-confined starter project scaffolding for Rust (Cargo),
//! Python (pyproject.toml + pytest), Go (go.mod), .NET (SDK-style csproj),
//! and C/C++ (CMake + CTest).
//!
//! Creation is atomic with respect to existing workspace content: the target
//! directory must not already exist, every file is written inside the newly
//! reserved folder, and any partial failure cleans up the new folder.

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::WebviewWindow;

use crate::app_config::workspace_registry_path;
use crate::commands::polyglot_execution::toolchains::{
    find_binary, probe_version, user_toolchain_dirs,
};
use crate::commands::workspace_registry::{current_workspace_binding_at, with_root_activation};
use crate::workspace::{ensure_within_root, resolve_new_path_in_root, workspace_root};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PolyglotProjectScaffoldRequest {
    pub workspace_id: String,
    pub generation: u64,
    pub language: String,
    pub template: String,
    pub project_name: String,
    #[serde(default)]
    pub language_standard_or_module: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PolyglotProjectScaffoldResult {
    pub workspace_id: String,
    pub generation: u64,
    pub project_path: String,
    pub entry_file: String,
    pub toolchain: &'static str,
    pub created_files: Vec<String>,
}

fn validate_project_name(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 63 {
        return Err("Project name must be between 1 and 63 characters.".to_string());
    }
    let mut chars = trimmed.chars();
    let first_ok = chars.next().is_some_and(|c| c.is_ascii_alphabetic());
    let rest_ok = chars.all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if !first_ok || !rest_ok {
        return Err(
            "Project name must start with an ASCII letter and contain only letters, digits, '-', or '_'."
                .to_string(),
        );
    }
    Ok(trimmed.to_string())
}

fn snake_ident(project_name: &str) -> String {
    project_name
        .chars()
        .map(|c| {
            if c == '-' {
                '_'
            } else {
                c.to_ascii_lowercase()
            }
        })
        .collect()
}

fn pascal_ident(project_name: &str) -> String {
    project_name
        .split(['-', '_'])
        .filter(|part| !part.is_empty())
        .map(|part| {
            let mut ch = part.chars();
            match ch.next() {
                Some(first) => {
                    let mut s = String::new();
                    s.push(first.to_ascii_uppercase());
                    s.push_str(&ch.as_str().to_ascii_lowercase());
                    s
                }
                None => String::new(),
            }
        })
        .collect()
}

fn validate_go_module_path(raw: Option<&str>, project_name: &str) -> Result<String, String> {
    let default_mod = format!("example.com/{project_name}");
    let candidate = raw
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&default_mod);
    if candidate.len() > 128
        || candidate.starts_with('/')
        || candidate.ends_with('/')
        || candidate.contains("..")
        || !candidate
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | '/'))
    {
        return Err(
            "Invalid Go module path (example: `example.com/my-service`).".to_string(),
        );
    }
    Ok(candidate.to_string())
}

fn detect_installed_dotnet_tfm() -> String {
    if let Some(dotnet) = find_binary("dotnet", &user_toolchain_dirs()) {
        if let Some(ver) = probe_version(&dotnet, &["--version"]) {
            if let Some(major_str) = ver.trim().split('.').next() {
                if let Ok(major) = major_str.parse::<u32>() {
                    if (6..=20).contains(&major) {
                        return format!("net{major}.0");
                    }
                }
            }
        }
    }
    "net8.0".to_string()
}

fn resolve_dotnet_tfm(raw: Option<&str>) -> Result<String, String> {
    let Some(val) = raw.map(str::trim).filter(|s| !s.is_empty() && *s != "auto") else {
        return Ok(detect_installed_dotnet_tfm());
    };
    const ALLOWED: &[&str] = &["net8.0", "net9.0", "net10.0", "net11.0"];
    if ALLOWED.contains(&val) {
        Ok(val.to_string())
    } else {
        Err(format!("Unsupported .NET target framework: {val}"))
    }
}

struct GeneratedTemplate {
    toolchain: &'static str,
    entry_rel: String,
    files: Vec<(String, String)>,
}

fn build_template_files(
    language: &str,
    template: &str,
    project_name: &str,
    opt: Option<&str>,
) -> Result<GeneratedTemplate, String> {
    let snake = snake_ident(project_name);
    let pascal = pascal_ident(project_name);

    match (language, template) {
        ("rust", "rust-binary" | "rust-library") => {
            let edition = match opt.map(str::trim).filter(|s| !s.is_empty()) {
                None | Some("2021") => "2021",
                Some("2024") => "2024",
                Some(other) => return Err(format!("Unsupported Rust edition: {other}")),
            };
            let cargo_toml = format!(
                "[package]\nname = \"{project_name}\"\nversion = \"0.1.0\"\nedition = \"{edition}\"\n\n[dependencies]\n"
            );
            let lib_rs = [
                "pub fn add(left: i32, right: i32) -> i32 {",
                "    left + right",
                "}",
                "",
                "#[cfg(test)]",
                "mod tests {",
                "    use super::add;",
                "",
                "    #[test]",
                "    fn adds_numbers() {",
                "        assert_eq!(add(20, 22), 42);",
                "    }",
                "}",
                "",
            ]
            .join("\n");

            let mut files = vec![
                (".gitignore".to_string(), "/target\n".to_string()),
                ("Cargo.toml".to_string(), cargo_toml),
                ("src/lib.rs".to_string(), lib_rs),
            ];
            let entry_rel = if template == "rust-binary" {
                let main_rs = format!(
                    "use {snake}::add;\n\nfn main() {{\n    println!(\"{project_name}: 20 + 22 = {{}}\", add(20, 22));\n}}\n"
                );
                files.push(("src/main.rs".to_string(), main_rs));
                "src/main.rs".to_string()
            } else {
                "src/lib.rs".to_string()
            };
            Ok(GeneratedTemplate {
                toolchain: "rust",
                entry_rel,
                files,
            })
        }
        ("python", "python-app" | "python-package") => {
            let pyproject = format!(
                "[project]\nname = \"{project_name}\"\nversion = \"0.1.0\"\nrequires-python = \">=3.10\"\n\n[tool.pytest.ini_options]\npythonpath = [\"src\", \".\"]\ntestpaths = [\"tests\"]\n"
            );
            let pkg_init = [
                "def compute_sum(a: int, b: int) -> int:",
                "    \"\"\"Return the sum of two integers.\"\"\"",
                "    return a + b",
                "",
            ]
            .join("\n");
            let test_py = format!(
                "from {snake} import compute_sum\n\n\ndef test_compute_sum() -> None:\n    assert compute_sum(20, 22) == 42\n"
            );
            let mut files = vec![
                (
                    ".gitignore".to_string(),
                    "__pycache__/\n.pytest_cache/\n.venv/\nvenv/\n".to_string(),
                ),
                ("pyproject.toml".to_string(), pyproject),
                (format!("src/{snake}/__init__.py"), pkg_init),
                ("tests/test_core.py".to_string(), test_py),
            ];
            let entry_rel = if template == "python-app" {
                let app_py = format!(
                    "from pathlib import Path\nimport sys\n\nsys.path.insert(0, str(Path(__file__).resolve().parent / \"src\"))\n\nfrom {snake} import compute_sum\n\n\ndef main() -> None:\n    print(f\"{project_name}: 20 + 22 = {{compute_sum(20, 22)}}\")\n\n\nif __name__ == \"__main__\":\n    main()\n"
                );
                files.push(("app.py".to_string(), app_py));
                "app.py".to_string()
            } else {
                format!("src/{snake}/__init__.py")
            };
            Ok(GeneratedTemplate {
                toolchain: "python",
                entry_rel,
                files,
            })
        }
        ("go", "go-app" | "go-library") => {
            let module_path = validate_go_module_path(opt, project_name)?;
            let pkg_name = if template == "go-app" {
                "main"
            } else {
                snake.as_str()
            };
            let go_mod = format!("module {module_path}\n\ngo 1.22\n");
            let calc_go = format!(
                "package {pkg_name}\n\nfunc Add(a int, b int) int {{\n\treturn a + b\n}}\n"
            );
            let calc_test = format!(
                "package {pkg_name}\n\nimport \"testing\"\n\nfunc TestAdd(t *testing.T) {{\n\tif got := Add(20, 22); got != 42 {{\n\t\tt.Fatalf(\"expected 42, got %d\", got)\n\t}}\n}}\n"
            );
            let mut files = vec![
                (".gitignore".to_string(), "/bin/\n".to_string()),
                ("go.mod".to_string(), go_mod),
                ("calc.go".to_string(), calc_go),
                ("calc_test.go".to_string(), calc_test),
            ];
            let entry_rel = if template == "go-app" {
                let main_go = format!(
                    "package main\n\nimport \"fmt\"\n\nfunc main() {{\n\tfmt.Printf(\"{project_name}: 20 + 22 = %d\\n\", Add(20, 22))\n}}\n"
                );
                files.push(("main.go".to_string(), main_go));
                "main.go".to_string()
            } else {
                "calc.go".to_string()
            };
            Ok(GeneratedTemplate {
                toolchain: "go",
                entry_rel,
                files,
            })
        }
        ("dotnet", "dotnet-console" | "dotnet-classlib") => {
            let tfm = resolve_dotnet_tfm(opt)?;
            let output_type = if template == "dotnet-console" {
                "    <OutputType>Exe</OutputType>\n"
            } else {
                ""
            };
            let csproj_name = format!("{pascal}.csproj");
            let csproj = format!(
                "<Project Sdk=\"Microsoft.NET.Sdk\">\n  <PropertyGroup>\n{output_type}    <TargetFramework>{tfm}</TargetFramework>\n    <ImplicitUsings>enable</ImplicitUsings>\n    <Nullable>enable</Nullable>\n  </PropertyGroup>\n</Project>\n"
            );
            let calc_cs = format!(
                "namespace {pascal};\n\npublic static class Calculator\n{{\n    public static int Add(int a, int b) => a + b;\n}}\n"
            );
            let mut files = vec![
                (".gitignore".to_string(), "bin/\nobj/\n".to_string()),
                (csproj_name, csproj),
                ("Calculator.cs".to_string(), calc_cs),
            ];
            let entry_rel = if template == "dotnet-console" {
                let program_cs = format!(
                    "using {pascal};\n\nConsole.WriteLine($\"{project_name}: 20 + 22 = {{Calculator.Add(20, 22)}}\");\n"
                );
                files.push(("Program.cs".to_string(), program_cs));
                "Program.cs".to_string()
            } else {
                "Calculator.cs".to_string()
            };
            Ok(GeneratedTemplate {
                toolchain: "dotnet",
                entry_rel,
                files,
            })
        }
        ("cmake", "cmake-cpp") => {
            let std_ver = match opt.map(str::trim).filter(|s| !s.is_empty()) {
                None | Some("20") => "20",
                Some(v @ ("11" | "14" | "17" | "23")) => v,
                Some(other) => return Err(format!("Unsupported C++ standard for CMake: {other}")),
            };
            let cmake_lists = format!(
                "cmake_minimum_required(VERSION 3.16)\nproject({snake} LANGUAGES CXX)\n\nset(CMAKE_CXX_STANDARD {std_ver})\nset(CMAKE_CXX_STANDARD_REQUIRED ON)\nset(CMAKE_EXPORT_COMPILE_COMMANDS ON)\n\nadd_library({snake}_core STATIC src/calc.cpp)\ntarget_include_directories({snake}_core PUBLIC include)\n\nadd_executable({snake} src/main.cpp)\ntarget_link_libraries({snake} PRIVATE {snake}_core)\n\nenable_testing()\nadd_executable(test_calc tests/test_calc.cpp)\ntarget_link_libraries(test_calc PRIVATE {snake}_core)\nadd_test(NAME calc_unit_test COMMAND test_calc)\n"
            );
            let header = "#pragma once\n\nnamespace calc {\nint add(int a, int b);\n}\n".to_string();
            let impl_cpp = "#include \"calc.hpp\"\n\nnamespace calc {\nint add(int a, int b) {\n    return a + b;\n}\n}\n".to_string();
            let main_cpp = format!(
                "#include <iostream>\n#include \"calc.hpp\"\n\nint main() {{\n    std::cout << \"{project_name}: 20 + 22 = \" << calc::add(20, 22) << '\\n';\n    return 0;\n}}\n"
            );
            let test_cpp = "#include \"calc.hpp\"\n\nint main() {\n    return calc::add(20, 22) == 42 ? 0 : 1;\n}\n".to_string();
            let clang_fmt = "BasedOnStyle: LLVM\nIndentWidth: 4\nColumnLimit: 100\n".to_string();
            Ok(GeneratedTemplate {
                toolchain: "cmake",
                entry_rel: "src/main.cpp".to_string(),
                files: vec![
                    (".gitignore".to_string(), "/build/\n".to_string()),
                    (".clang-format".to_string(), clang_fmt),
                    ("CMakeLists.txt".to_string(), cmake_lists),
                    ("include/calc.hpp".to_string(), header),
                    ("src/calc.cpp".to_string(), impl_cpp),
                    ("src/main.cpp".to_string(), main_cpp),
                    ("tests/test_calc.cpp".to_string(), test_cpp),
                ],
            })
        }
        ("cmake", "cmake-c") => {
            let std_ver = match opt.map(str::trim).filter(|s| !s.is_empty()) {
                None | Some("17") => "17",
                Some(v @ ("99" | "11" | "23")) => v,
                Some(other) => return Err(format!("Unsupported C standard for CMake: {other}")),
            };
            let cmake_lists = format!(
                "cmake_minimum_required(VERSION 3.16)\nproject({snake} LANGUAGES C)\n\nset(CMAKE_C_STANDARD {std_ver})\nset(CMAKE_C_STANDARD_REQUIRED ON)\nset(CMAKE_EXPORT_COMPILE_COMMANDS ON)\n\nadd_library({snake}_core STATIC src/calc.c)\ntarget_include_directories({snake}_core PUBLIC include)\n\nadd_executable({snake} src/main.c)\ntarget_link_libraries({snake} PRIVATE {snake}_core)\n\nenable_testing()\nadd_executable(test_calc tests/test_calc.c)\ntarget_link_libraries(test_calc PRIVATE {snake}_core)\nadd_test(NAME calc_unit_test COMMAND test_calc)\n"
            );
            let header = "#ifndef CALC_H\n#define CALC_H\n\nint calc_add(int a, int b);\n\n#endif\n".to_string();
            let impl_c = "#include \"calc.h\"\n\nint calc_add(int a, int b) {\n    return a + b;\n}\n".to_string();
            let main_c = format!(
                "#include <stdio.h>\n#include \"calc.h\"\n\nint main(void) {{\n    printf(\"{project_name}: 20 + 22 = %d\\n\", calc_add(20, 22));\n    return 0;\n}}\n"
            );
            let test_c = "#include \"calc.h\"\n\nint main(void) {\n    return calc_add(20, 22) == 42 ? 0 : 1;\n}\n".to_string();
            let clang_fmt = "BasedOnStyle: LLVM\nIndentWidth: 4\nColumnLimit: 100\n".to_string();
            Ok(GeneratedTemplate {
                toolchain: "cmake",
                entry_rel: "src/main.c".to_string(),
                files: vec![
                    (".gitignore".to_string(), "/build/\n".to_string()),
                    (".clang-format".to_string(), clang_fmt),
                    ("CMakeLists.txt".to_string(), cmake_lists),
                    ("include/calc.h".to_string(), header),
                    ("src/calc.c".to_string(), impl_c),
                    ("src/main.c".to_string(), main_c),
                    ("tests/test_calc.c".to_string(), test_c),
                ],
            })
        }
        ("nodejs", "node-ts-app") => {
            let package_json = format!(
                "{{\n  \"name\": \"{project_name}\",\n  \"version\": \"0.1.0\",\n  \"private\": true,\n  \"type\": \"module\",\n  \"scripts\": {{\n    \"build\": \"tsc --noEmit\",\n    \"test\": \"node --test\",\n    \"start\": \"node src/index.ts\"\n  }}\n}}\n"
            );
            let tsconfig_json = [
                "{",
                "  \"compilerOptions\": {",
                "    \"target\": \"ES2022\",",
                "    \"module\": \"ESNext\",",
                "    \"moduleResolution\": \"Bundler\",",
                "    \"allowImportingTsExtensions\": true,",
                "    \"strict\": true,",
                "    \"noEmit\": true,",
                "    \"skipLibCheck\": true",
                "  },",
                "  \"include\": [\"src/**/*.ts\", \"tests/**/*.ts\"]",
                "}",
                "",
            ]
            .join("\n");
            let env_dts = [
                "declare module \"node:test\" {",
                "  const test: (name: string, fn: () => void | Promise<void>) => void;",
                "  export default test;",
                "  export { test };",
                "}",
                "declare module \"node:assert/strict\" {",
                "  export function equal<T>(actual: T, expected: T, message?: string): void;",
                "  export function ok(value: unknown, message?: string): void;",
                "}",
                "",
            ]
            .join("\n");
            let math_ts = [
                "export function add(left: number, right: number): number {",
                "  return left + right;",
                "}",
                "",
            ]
            .join("\n");
            let index_ts = format!(
                "import {{ add }} from \"./math.ts\";\n\nconst total = add(20, 22);\nconsole.log(`{project_name}: 20 + 22 = ${{total}}`);\n"
            );
            let test_ts = [
                "import test from \"node:test\";",
                "import { equal } from \"node:assert/strict\";",
                "import { add } from \"../src/math.ts\";",
                "",
                "test(\"adds two numbers\", () => {",
                "  equal(add(20, 22), 42);",
                "});",
                "",
            ]
            .join("\n");
            Ok(GeneratedTemplate {
                toolchain: "nodejs",
                entry_rel: "src/index.ts".to_string(),
                files: vec![
                    (
                        ".gitignore".to_string(),
                        "node_modules/\ndist/\n".to_string(),
                    ),
                    ("package.json".to_string(), package_json),
                    ("tsconfig.json".to_string(), tsconfig_json),
                    ("src/env.d.ts".to_string(), env_dts),
                    ("src/math.ts".to_string(), math_ts),
                    ("src/index.ts".to_string(), index_ts),
                    ("tests/math.test.ts".to_string(), test_ts),
                ],
            })
        }
        ("nodejs", "node-js-app") => {
            let package_json = format!(
                "{{\n  \"name\": \"{project_name}\",\n  \"version\": \"0.1.0\",\n  \"private\": true,\n  \"type\": \"module\",\n  \"scripts\": {{\n    \"test\": \"node --test\",\n    \"start\": \"node src/index.mjs\"\n  }}\n}}\n"
            );
            let jsconfig_json = [
                "{",
                "  \"compilerOptions\": {",
                "    \"target\": \"ES2022\",",
                "    \"module\": \"ESNext\",",
                "    \"moduleResolution\": \"Bundler\",",
                "    \"checkJs\": false",
                "  },",
                "  \"include\": [\"src/**/*.mjs\", \"tests/**/*.mjs\"]",
                "}",
                "",
            ]
            .join("\n");
            let math_mjs = [
                "export function add(left, right) {",
                "  return left + right;",
                "}",
                "",
            ]
            .join("\n");
            let index_mjs = format!(
                "import {{ add }} from \"./math.mjs\";\n\nconst total = add(20, 22);\nconsole.log(`{project_name}: 20 + 22 = ${{total}}`);\n"
            );
            let test_mjs = [
                "import test from \"node:test\";",
                "import assert from \"node:assert/strict\";",
                "import { add } from \"../src/math.mjs\";",
                "",
                "test(\"adds two numbers\", () => {",
                "  assert.equal(add(20, 22), 42);",
                "});",
                "",
            ]
            .join("\n");
            Ok(GeneratedTemplate {
                toolchain: "nodejs",
                entry_rel: "src/index.mjs".to_string(),
                files: vec![
                    (
                        ".gitignore".to_string(),
                        "node_modules/\ndist/\n".to_string(),
                    ),
                    ("package.json".to_string(), package_json),
                    ("jsconfig.json".to_string(), jsconfig_json),
                    ("src/math.mjs".to_string(), math_mjs),
                    ("src/index.mjs".to_string(), index_mjs),
                    ("tests/math.test.mjs".to_string(), test_mjs),
                ],
            })
        }
        (other_lang, other_tpl) => Err(format!(
            "Unsupported polyglot scaffold template `{other_tpl}` for `{other_lang}`."
        )),
    }
}

pub(crate) fn create_polyglot_project_at(
    workspace_root: &Path,
    request: &PolyglotProjectScaffoldRequest,
) -> Result<PolyglotProjectScaffoldResult, String> {
    let project_name = validate_project_name(&request.project_name)?;
    let target_dir: PathBuf = resolve_new_path_in_root(workspace_root, &project_name)?;
    ensure_within_root(workspace_root, &target_dir)?;
    if target_dir.exists() {
        return Err(format!(
            "A file or folder named `{project_name}` already exists in this workspace."
        ));
    }

    let generated = build_template_files(
        request.language.trim(),
        request.template.trim(),
        &project_name,
        request.language_standard_or_module.as_deref(),
    )?;

    fs::create_dir(&target_dir)
        .map_err(|e| format!("Could not create project directory `{project_name}`: {e}"))?;

    let write_all = || -> Result<Vec<String>, String> {
        let mut created = Vec::with_capacity(generated.files.len());
        for (rel, content) in &generated.files {
            let full = target_dir.join(rel);
            if let Some(parent) = full.parent() {
                fs::create_dir_all(parent)
                    .map_err(|e| format!("Could not create directory `{}`: {e}", parent.display()))?;
            }
            fs::write(&full, content.as_bytes())
                .map_err(|e| format!("Could not write `{rel}`: {e}"))?;
            created.push(format!("{project_name}/{rel}"));
        }
        Ok(created)
    };

    match write_all() {
        Ok(created_files) => Ok(PolyglotProjectScaffoldResult {
            workspace_id: request.workspace_id.clone(),
            generation: request.generation,
            entry_file: format!("{project_name}/{}", generated.entry_rel),
            project_path: project_name,
            toolchain: generated.toolchain,
            created_files,
        }),
        Err(err) => {
            let _ = fs::remove_dir_all(&target_dir);
            Err(err)
        }
    }
}

#[tauri::command]
pub async fn create_polyglot_project(
    window: WebviewWindow,
    request: PolyglotProjectScaffoldRequest,
) -> Result<PolyglotProjectScaffoldResult, String> {
    if window.label() != "main" {
        return Err("Project creation is restricted to the main workspace window.".to_string());
    }
    crate::commands::blocking::run(move || {
        with_root_activation(|| {
            let root = workspace_root()?;
            let binding = current_workspace_binding_at(&root, &workspace_registry_path()?)?;
            if binding.workspace_id != request.workspace_id {
                return Err("The active workspace changed before project creation.".to_string());
            }
            if request.generation == 0 || request.generation > 9_007_199_254_740_991 {
                return Err("Invalid workspace generation for project creation.".to_string());
            }
            create_polyglot_project_at(&binding.canonical_root, &request)
        })
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::{create_polyglot_project_at, PolyglotProjectScaffoldRequest};
    use std::fs;

    #[test]
    fn scaffolds_all_five_polyglot_stacks_and_refuses_existing_or_unsafe_names() {
        let tmp = std::env::temp_dir().join(format!("ide-polyglot-scaffold-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();
        let root = tmp.canonicalize().unwrap();

        let cases = [
            ("rust", "rust-binary", "demo-rust", None, "demo-rust/src/main.rs"),
            ("python", "python-app", "demo-py", None, "demo-py/app.py"),
            ("go", "go-app", "demo-go", Some("example.com/demo-go"), "demo-go/main.go"),
            ("dotnet", "dotnet-console", "demo-cs", Some("auto"), "demo-cs/Program.cs"),
            ("cmake", "cmake-cpp", "demo-cpp", Some("20"), "demo-cpp/src/main.cpp"),
            ("cmake", "cmake-c", "demo-c", Some("17"), "demo-c/src/main.c"),
            ("nodejs", "node-ts-app", "demo-ts", None, "demo-ts/src/index.ts"),
            ("nodejs", "node-js-app", "demo-js", None, "demo-js/src/index.mjs"),
        ];

        for (lang, tpl, name, opt, expected_entry) in cases {
            let res = create_polyglot_project_at(
                &root,
                &PolyglotProjectScaffoldRequest {
                    workspace_id: "ws-1".to_string(),
                    generation: 1,
                    language: lang.to_string(),
                    template: tpl.to_string(),
                    project_name: name.to_string(),
                    language_standard_or_module: opt.map(str::to_string),
                },
            )
            .unwrap();
            assert_eq!(res.entry_file, expected_entry);
            assert!(root.join(&res.entry_file).is_file());
        }

        // Duplicate project folder must be refused without overwriting
        let dup = create_polyglot_project_at(
            &root,
            &PolyglotProjectScaffoldRequest {
                workspace_id: "ws-1".to_string(),
                generation: 1,
                language: "rust".to_string(),
                template: "rust-binary".to_string(),
                project_name: "demo-rust".to_string(),
                language_standard_or_module: None,
            },
        );
        assert!(dup.is_err());

        // Traversal / invalid names must be refused
        for bad in ["../escape", "bad/name", "123starts_digit", ""] {
            let err = create_polyglot_project_at(
                &root,
                &PolyglotProjectScaffoldRequest {
                    workspace_id: "ws-1".to_string(),
                    generation: 1,
                    language: "go".to_string(),
                    template: "go-app".to_string(),
                    project_name: bad.to_string(),
                    language_standard_or_module: None,
                },
            );
            assert!(err.is_err(), "Expected error for `{bad}`");
        }

        let _ = fs::remove_dir_all(&tmp);
    }
}
