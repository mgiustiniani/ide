# Packaging, Build, and Verification Runbook

> **Appendix C of [arc42](../arc42/arc42-template.adoc).** Operational instructions for packaging, AppImage installation/replacement, external runtime selection, development commands, and M0 regression gates.


### 7.1 Supported Packaging Scope

The [Linux AppImage deployment view](../c4/deployment-linux-appimage.md) maps the desktop core, WebView and the Java tooling processes onto a developer workstation. It describes the qualified Linux Java workflow. The platform and installer scope below applies to each package separately.

The 0.1.0-alpha prerelease targets a Linux x86-64 AppImage, a macOS arm64 disk image, and a Windows x64 NSIS installer. The [release packaging workflow](../../.github/workflows/desktop-release-packages.yml) stages those packages from `release/**` branches, automatically updates the rolling **`preview-develop`** GitHub prerelease when app/build files change on `develop`, and publishes versioned releases (including the Windows `.exe` installer and `SHA256SUMS.txt`) on `v*` tags or when dispatched manually with `publish_release=true`. The macOS alpha uses ad-hoc signing and the Windows installer uses the default WebView2 installation mode. Native workflow qualification is currently concentrated on Linux. Focused Linux/X11 acceptance verifies native window discovery and close, Java language intelligence, typing templates, core execution and source creation. It also covers selected Gradle composite workflows with a separately supplied JDK, Gradle and RefactorKit runtime. KWin Wayland acceptance covers Java editing, navigation, execution, debugging and selected Maven and Gradle refactoring workflows. Section 10.1 records the verified scope for each environment. Manual desktop registration and replacement between two builds of the same version are qualified on the controlled Linux host. Automated installation, FUSE launch, upgrades between versions, additional compositors, Windows and macOS require separate qualification. Signed updates and an operating-system compatibility matrix are roadmap items.

The Linux bundling hook locates the WebKitGTK 4.1 runtime selected by `pkg-config` and stages its web process, network process, injected bundle and, when present, GPU process in the AppImage. This also covers builds against an installation outside the standard system directories. Packaging stops if a required helper is missing. The Linux x86-64 release workflow builds on Ubuntu 24.04 and checks the actual extracted AppImage against glibc 2.39 before uploading the artifact. The GUI acceptance command can launch a freshly built package or replay the exact package identified by its artifact manifest.

The Linux release workflow obtains the [AppImage type 2 runtime release 20251108](https://github.com/AppImage/type2-runtime/releases/tag/20251108) for x86-64 and verifies its SHA-256 before supplying it to the [linuxdeploy AppImage plugin](https://github.com/linuxdeploy/linuxdeploy-plugin-appimage#environment-variables). Before extracting or running the finished package, the workflow checks that it embeds the selected runtime and that the filesystem begins immediately after it. It allows the archive digest field written by appimagetool. The extracted package must also contain the XCOM 2 setup executable and pass user installation. [Runtime pin decision](../adr/0041-pin-the-linux-appimage-runtime.md) · [Local verification](../arc42/verification/desktop-workspace.md#linux-appimage-installation)

To install the Linux AppImage for the current user, make the downloaded file executable and run it with `--install-appimage`.

```sh
chmod u+x ./IDE_0.1.0-alpha_amd64.AppImage
./IDE_0.1.0-alpha_amd64.AppImage --install-appimage
```

The command copies the executable to `paranoid-ide-appimage/Paranoid IDE.AppImage` and registers `applications/com.ide.desktop.desktop` in the user data directory, which defaults to `~/.local/share`. The desktop entry uses the installed executable and the copied icon. The Linux packaging workflow checks installation from the built package in an isolated user data directory before uploading it. [XDG Base Directory Specification](https://specifications.freedesktop.org/basedir/latest/) · [Desktop Entry Specification](https://specifications.freedesktop.org/desktop-entry/latest/exec-variables.html)

To replace a registered installation, close the IDE and run the new executable AppImage with `--replace-appimage`. The command completes the new copy before replacing the executable at the stable path. The desktop entry, icon, settings and recovery data remain available to the next process. Installing the same package again can finish an interrupted registration. An existing registration outside this installation is preserved and the command refuses to overwrite it. Keep the previous AppImage separately if you want to reinstall it. Package selection and replacement are explicit. Signed distribution, an update service and version compatibility across arbitrary releases remain release work.

The workspace lockfile selects Tauri CLI 2.12.5. Its bundler lets GTK select the session backend. The earlier bundler forced X11, which prevented startup when a Wayland session had no XWayland server. [Tauri bundler release notes](https://v2.tauri.app/release/tauri-bundler/v2.10.0/)

Monaco is bundled locally. External tools are discovered at runtime; they are not automatically redistributed with the application. Java execution requires a compatible full JDK and the relevant project build tool or wrapper. JDK selection can be set through `IDE_JAVA_HOME` or `JAVA_HOME`; otherwise the Java runtime discovered on PATH identifies its JDK.

RefactorKit remains an external installation. The CLI searches executable launchers in absolute `PATH` entries first, then the standard `HOME/.local/share/refactorkit/bin` directory. The daemon and RefactorKit LSP retain their existing sibling lookup beside a CLI found on `PATH`, followed by the same standard user directory. Standard-directory discovery requires an absolute `HOME`; relative home and path entries do not select a workspace-local launcher. Executable installation links are resolved to their canonical files. Engine capability discovery uses the same installation lookup as CLI availability. When only the daemon is reachable, its catalog can still enable supported editor reads, including Kotlin Go to Definition. Operations that require the CLI report that it is unavailable. If a launcher exits unsuccessfully during its version check, the IDE treats the CLI as unavailable even when the process prints a version. It skips further CLI capability probes and can still use the daemon's catalog. When replacing an external RefactorKit runtime, close the IDE and reopen the project before acquiring a fresh Java context. Capabilities are probed from the discovered distribution, and unsupported operations remain explicitly unavailable. Development override controls remain opt-in. The native verification in [section 10.1](../arc42/verification/index.md) covers CLI status, daemon project context, guarded navigation and the packaged Maven and Gradle development workflows with standard-directory discovery. RefactorKit LSP, installers and other operating systems require separate verification.

On Linux, extract a qualified RefactorKit archive into a separate directory. In **Settings → Languages → RefactorKit runtime**, enter the absolute path to the extracted directory that contains `bin`, save, and restart the IDE. The setting is shared across workspaces. The IDE selects the CLI and daemon from that distribution and uses its LSP launcher if present. If the selected distribution cannot be opened, operations that need it report unavailability. **Use automatic discovery** restores the existing discovery rules at the next restart. The IDE leaves the standard installation in place. The [native desktop scenario](../../features/refactorkit/native-java-project-context.feature) passes on X11 and KWin Wayland in the Linux x86-64 AppImage. It switches from the standard installation to an extracted candidate, opens JDK declarations from saved and unsaved Maven Kotlin production and test files, and restores automatic discovery after another restart. The external distribution qualified for Kotlin type alias navigation, highlighting and symbol search also passes this settings and restart scenario on both display backends.

With automatic discovery enabled, a terminal can also select an extracted runtime for one launch. Set `runtime_dir` to the extracted `refactorkit` directory and `appimage` to the executable AppImage, then close the running IDE and launch a new process.

```sh
PATH="$runtime_dir/bin:$PATH" refactorkit --version
PATH="$runtime_dir/bin:$PATH" "$appimage"
```

The CLI and daemon come from the same directory when it contains both launchers. This selection applies to the new process and leaves the standard installation in place. Check the discovered capabilities in Java Intelligence, then synchronize the project with its selected JDK. The version command identifies the CLI. Kotlin editor actions depend on the daemon capabilities, which can differ between builds with the same version. The inspected 0.7.0 installation lacks the Kotlin expression type queries. The qualified 0.8.0 candidate advertises the saved and draft queries and the upstream Java capabilities described in [section 6.6](../runtime-reference.md).

The Java project JDK and Eclipse JDT LS runtime can be different installations. Settings can persist a separate absolute runtime home. The IDE checks that selection against the installed server's minimum before stopping a running service. With no saved selection, an explicit `IDE_JDTLS_JAVA_HOME` is authoritative. An unusable explicit runtime produces an error.

Automatic discovery tries `IDE_JAVA_HOME` and `JAVA_HOME` before scanning absolute `PATH` directories in order. It resolves each Java launcher to a complete JDK and uses the compiler from that installation. The JDT LS probe checks that `java` and `javac` report the same major version, then checks the server's minimum. It continues past incomplete or incompatible automatic candidates. [Runtime discovery verification](../arc42/verification/java-intelligence-and-refactoring.md#jdt-ls-runtime-discovery)

JDI attachment requires the selected full JDK's debugger module and an external JVM already listening on the configured JDWP socket. It does not require a project build tool. The helper belongs to the IDE's native process lifecycle; the external target and its output belong to the launcher that started it. Current debugger availability requires Unix process ownership; runtime qualification is bounded to the Linux cases in section 10.1.

The [existing third-party notice](../../apps/desktop/src-tauri/THIRD_PARTY_LICENSES.md) lists the clipboard, HTTP-client, OpenAPI-parsing and JDT bundle-reading dependencies; it is not a complete distribution license inventory. Full dependency and license review remains a release gate.

### 7.2 Development and Verification Commands

The [native desktop build workflow](../../.github/workflows/desktop-native-build.yml) compiles the Tauri application on GitHub-hosted Linux x64, macOS arm64, and Windows x64 runners. It builds from the JavaScript and Rust lockfiles and uploads the executable for each successful job. One GitHub Actions run verified all three compilation targets and executable uploads. The workflow skips installer creation and signing. Startup, Java tooling and native GUI acceptance require separate verification. The XCOM Foundry write transaction is compiled only on Linux because it requires Linux filesystem primitives; other desktop builds retain its existing refusal.

For an isolated Linux x86-64 packaging build, prepare the Ubuntu 24.04 environment below. Supply Node.js 22, pnpm 11.9 and a compatible Rust toolchain in the container. Use a source copy and a fresh Cargo target directory. Fetch the locked dependencies before disabling network access for compilation and packaging. Run `pnpm install --frozen-lockfile` and `pnpm --filter @ide/desktop tauri build --ci --bundles appimage -- --locked` in that environment. An offline package build also needs the cached Tauri AppImage tools and runtime. [Ubuntu build environment](../../scripts/ubuntu24-appimage.Containerfile)

```sh
podman build --platform linux/amd64 --file scripts/ubuntu24-appimage.Containerfile \
  --tag localhost/ide-ubuntu24-builder:local scripts
```

From the repository root:

```bash
pnpm install
pnpm --filter @ide/desktop tauri dev
pnpm build:web
pnpm build:desktop
pnpm check:boundaries
pnpm typecheck:bdd
pnpm validate:docs
pnpm test:spec
pnpm test
pnpm test:story:refactor-kit-java-build-run
IDE_ALLOW_REFACTORKIT_LSP_OVERRIDE=1 \
IDE_REFACTORKIT_LSP=/path/to/refactorkit-lsp \
IDE_REAL_REFACTORKIT_DAEMON=/path/to/refactorkit-daemon \
IDE_REFACTORKIT_ENGINE=/path/to/refactorkit \
IDE_JAVA_CONTEXT_TEST_JDK=/path/to/jdk-21 \
IDE_JAVA_CONTEXT_MAVEN_REPOSITORY=/path/to/maven-repository \
  pnpm test:story:req-ide-java-sdk-refactoring-native-001:lsp
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --locked --lib
```

The RefactorKit LSP GUI profile requires a source-built LSP, daemon and engine, plus a full project JDK and populated Maven cache. It runs against a Linux release/no-bundle build and needs Tauri Driver, WebKitWebDriver, Xvfb and a D-Bus session launcher. The scenario uses Maven offline and does not qualify an installed package or another operating system.

Native recovery uses the standard library's file-lock API and requires Rust 1.89 or newer to build. The frontend build commands compile TypeScript and Vite assets. To build the Linux x86-64 AppImage with the same runtime as the release workflow, prepare the runtime first and pass its path to Tauri.

```bash
(
  set -e
  runtime_dir=$(mktemp -d)
  trap 'rm -rf "$runtime_dir"' EXIT
  node scripts/linux-appimage-runtime.mjs prepare "$runtime_dir/runtime-x86_64"
  LDAI_RUNTIME_FILE="$runtime_dir/runtime-x86_64" APPIMAGE_EXTRACT_AND_RUN=1 \
    pnpm --filter @ide/desktop tauri build --target x86_64-unknown-linux-gnu --bundles appimage --ci -- --locked
)
```

Real Java tool acceptance is opt-in because it needs installed tools and Maven/Gradle dependency access:

```bash
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --locked --lib \
  commands::java_execution::tests::real_ -- --ignored --test-threads=1
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --locked --lib \
  test_discovery_tests -- --ignored --test-threads=1
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --locked --lib \
  real_jdi_ -- --ignored --test-threads=1
pnpm test:story:req-ide-java-execution-native-001:attach
IDE_JAVA_HOME=/absolute/path/to/jdk-25 \
IDE_JDTLS_HOME=/absolute/path/to/eclipse-jdt-ls \
  pnpm test:story:req-ide-java-language-001:appimage
```

Generated project wrappers can be qualified with empty tool caches. Set the environment variables to full JDK installations; the tests download pinned distributions and project dependencies, so network access is required:

```bash
IDE_JAVA_HOME_21=/absolute/path/to/jdk-21 \
  cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --locked --lib \
  generated_maven_wrapper_bootstraps_pinned_distribution_and_runs_starter \
  -- --ignored --test-threads=1
IDE_JAVA_HOME_21=/absolute/path/to/jdk-21 \
IDE_JAVA_HOME_25=/absolute/path/to/jdk-25 \
  cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --locked --lib \
  generated_gradle_wrappers_bootstrap_pinned_distributions_and_run_starters \
  -- --ignored --test-threads=1
```

Install and verify JDT LS using `pnpm tools:install-jdtls` and `pnpm tools:verify-jdtls`. Preparation requires Python 3.9 or later, `patch`, and a full JDK 17 or later; `IDE_JDTLS_JAVA_HOME`, then `JAVA_HOME`, then `java` on PATH selects the build runtime. The language server itself still requires JDK 25. The installer verifies the pinned archive, prepares the compiler correction from pinned source, verifies its class and unchanged resources, and atomically selects the new installation. For offline preparation, `IDE_JDTLS_ARCHIVE_CACHE` and `IDE_JDTLS_TYPE_DECLARATION_SOURCE_CACHE` may identify local files; their bytes must match the same pins. Modified source and the original signed compiler remain in the installation. The optional `test:tools:jdtls-compact-names` command requires `--derived-home`, `--jdk-home` and a new `--artifacts` directory and compares actual compiler results with JDK 25. Use a JDK supported by the installed build-tool version; a Java launcher on PATH and an unrelated debugger from another JDK are not an acceptable pairing. To qualify an explicit Java Run selection against a different default installation, export `IDE_TEST_ALTERNATE_JDK_HOME` with that other full JDK's absolute directory and run the four launch-setting checks:

```bash
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --locked --lib \
  _launch_preserves_literal_arguments_environment_and_selected_jdk \
  -- --ignored --test-threads=1
```

With the real RefactorKit executable installed on PATH, qualify the bounded saved-source refactorings separately:

```bash
IDE_REAL_REFACTORKIT_ENGINE="$(command -v refactorkit)" \
  cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --locked --lib \
  installed_refactorkit_previews_and_applies_a_saved_java_method_rename \
  -- --ignored --test-threads=1
```

For saved-file formatting and import organization, use the same installed engine:

```bash
IDE_REAL_REFACTORKIT_ENGINE="$(command -v refactorkit)" \
  cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --locked --lib \
  installed_refactorkit_file_operations_review_apply_compile_and_rollback \
  -- --ignored --test-threads=1
```

The file-operation cases compile and execute changed Java source with `javac` and `java` from PATH and verify rollback. Set `JAVA_HOME` and prepend the selected JDK's `bin` directory to PATH when qualifying another full JDK. These native-library checks do not exercise Monaco or native window interactions.

Export `IDE_REAL_REFACTORKIT_DAEMON` with the absolute executable path of an installed API 0.2 daemon, then run the saved-source cursor qualification separately. The daemon need not be on PATH.

```bash
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --locked --lib \
  installed_refactorkit_java_navigation_uses_utf16_and_exact_bindings \
  -- --ignored --test-threads=1
pnpm test:story:req-ide-java-cursor-navigation-native-001
```

The second command builds and launches the real Linux release/no-bundle application with an isolated fixture workspace. Its focused requirement remains partial; a passing run does not qualify broader Java project behavior or a packaged installer.


### 10.2 Repeatable M0 Regression and Required Production Gates

Run the repository's [regression runner](../../scripts/run-m0-regression.mjs) from the repository root. Start with the check plan when selecting a profile or provisioning a clean host.

| Command | Coverage |
| --- | --- |
| `node scripts/run-m0-regression.mjs --suite all --plan` | Lists the fixed core and native checks without executing them. |
| `pnpm verify:m0` | Checks documentation, architecture boundaries, BDD types, lint, unit/spec/scaffolding tests, the locked Rust library and the web build. |
| `pnpm verify:m0:native` | Exercises the baseline Linux GUI profiles with fresh release builds. |
| `pnpm verify:m0:all` | Runs the core and native plans together. |
| `pnpm probe:startup:native --attempts 10` | Repeats a native opening scenario against one executable. Add `--profile editorExternalChangesNativeGui` to repeat the passive-change scenario. |

The runner records pass, failure and unrun checks with exit status and deadlines. It stops on the first failure and has a 90-minute overall cancellation budget. Logs in `test-results/m0-regression/` remain private because they can contain source paths and fixture output. Rust tests marked ignored and opt-in real-provider tests require explicit execution. The profile checks verify Cucumber bindings and selected scenarios without running step bodies. Native invocations execute the selected scenarios with their own lifecycle and deadlines.

#### Native prerequisites

Install the [native build prerequisites](#72-development-and-verification-commands), `tauri-driver`, `WebKitWebDriver` and a D-Bus session launcher. The X11 runner uses Xvfb. KWin profiles also require `kwin_wayland`, `qdbus6` and `dbus-update-activation-environment`. Profiles that exercise Wayland clipboard input need `wl-clipboard` 2.3 or later. The Linux runner declares all executable and profile requirements. [Native Story runner](../../scripts/run-native-desktop-story.mjs)

Select the required full JDK and provider for each Java profile. The baseline uses JDK 21 with JDI. Java 26 and 27 preview profiles use their own selected JDK and compatible JDT LS. Build-tool cases require real Maven or Gradle with access to the fixture's dependencies or a populated offline cache. Set `IDE_JAVA_CONTEXT_TRACE=1` for the project-context synchronization checks. The delayed-startup case needs an installed RefactorKit CLI selected by `IDE_REAL_REFACTORKIT_CLI`. The storage-full case needs Bubblewrap with private mount namespaces. Source leases, JUnit XML and clipboard cases require their stated Linux and Python prerequisites. [Baseline fixture details](../arc42/verification/regression-gates.md)

#### Release checks

The [M0 GitHub Actions workflow](../../.github/workflows/m0-core.yml) configures the core check on Linux. Hosted execution, required branch checks, native GUI CI and the supported-platform release matrix require separate evidence. For an extracted Linux AppImage, run `pnpm verify:linux-package:glibc <extracted-appimage-directory> <maximum-glibc-version>` with GNU `readelf`. The Linux release workflow checks all packaged ELF imports against its target. Dependency resolution, package startup, installation and replacement need runtime checks as well. See the [package scope](#71-supported-packaging-scope).

Before general release, require passing automation and architecture checks, native GUI evidence across supported operating systems, package and update verification, a dependency and license review, accessibility checks and performance budgets on representative large workspaces. Coverage reporting is available. The project has yet to adopt mandatory coverage thresholds or a qualified large-project performance budget. [Recorded regression and package runs](../arc42/verification/regression-gates.md)
