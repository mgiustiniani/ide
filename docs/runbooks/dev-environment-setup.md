# Development Environment & Toolchain Bootstrap Runbook

This runbook lists every system package, compiler, language server, container
runtime, and user-level tool required to rebuild, test, package, and qualify
**Paranoid IDE** and **RefactorKit** on a freshly installed Linux workstation
(with primary package commands for Arch / CachyOS and portable upstream notes
for other distributions).

> **Scope note:** Distinguish between *currently required* dependencies for
> building/testing implemented features, *packaging/release* dependencies, and
> *planned ADR 0009 (`v1.0.0`) language toolchains* required only when
> qualifying those language adapters.

---

## 1. Base OS, Desktop GUI, and Tauri Build Dependencies

### Arch / CachyOS (`pacman`)

```bash
sudo pacman -S --needed \
  base-devel git openssh curl wget pkgconf openssl sqlite file \
  desktop-file-utils patchelf squashfs-tools fuse2 \
  dbus xorg-server-xvfb xdotool \
  webkit2gtk-4.1 gtk3 librsvg libayatana-appindicator \
  podman cmake ninja clang lld llvm python maven
```

### Rootless Podman Setup (for Ubuntu 24.04 Self-Contained AppImage Builds)

Ensure your user has subordinate UID/GID ranges in `/etc/subuid` and
`/etc/subgid` (for example `<user>:100000:65536`), then run:

```bash
podman system migrate
```

Rebuild the reusable Ubuntu 24.04 packaging image (`GLIBC <= 2.39`) from the
repository root:

```bash
podman build --platform linux/amd64 \
  --file scripts/ubuntu24-appimage.Containerfile \
  --tag localhost/ide-ubuntu24-builder:local scripts
```

---

## 2. Core Build Runtimes (Required for IDE + RefactorKit)

| Tool | Required Version / Target | Installation |
|---|---|---|
| **Node.js** | `22.x` LTS (tested on `22.23.0`) | `fnm` / `nvm` / official tarball (`node-v22.x-linux-x64`) |
| **pnpm** | `11.9.0` (pinned in `package.json`) | `corepack enable && corepack prepare pnpm@11.9.0 --activate` or `npm i -g pnpm@11.9.0` |
| **Rust (`rustup`)** | `>= 1.89` stable (tested on `1.96.1`) | `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs \| sh` |
| **Rust components** | `rustfmt`, `clippy`, `rust-analyzer`, `rust-src` | `rustup component add rustfmt clippy rust-analyzer rust-src` |
| **JDK 21 LTS** | `21.x` (mandatory for RefactorKit source builds) | Oracle GraalVM 21 or Eclipse Temurin 21 (`export JAVA_HOME=...`) |
| **JDK 25 LTS** | `25.x` (optional, for Java 25 qualification tests) | Oracle GraalVM 25 or Eclipse Temurin 25 |
| **Gradle** | Uses `./gradlew` wrapper in RefactorKit | No global install required |
| **Maven** | `3.9+` (for Java project qualification) | `sudo pacman -S maven` |

### Optional Native GUI E2E & Packaging Helpers

```bash
cargo install tauri-driver
```

Tauri caches `linuxdeploy` and `AppRun-x86_64` automatically under
`$HOME/.cache/tauri/` during `tauri build`. The pinned Linux x86-64 AppImage
runtime is fetched and SHA-256 verified by
[`scripts/linux-appimage-runtime.mjs`](../../scripts/linux-appimage-runtime.mjs).

---

## 3. Language Toolchains for Implemented RefactorKit Adapters

| Language | Required Binaries | Installation / Discovery |
|---|---|---|
| **Java** | JDK 21 (+ optional JDK 25), Maven, Gradle, optional Eclipse JDT LS | `JAVA_HOME` pointing to JDK 21; JDT LS via `IDE_JDTLS_HOME` when qualifying Java LSP |
| **TypeScript / JS** | Node.js `22.x`, `typescript` (`tsserver` via workspace `node_modules`) | Installed via `pnpm install --frozen-lockfile` |
| **Kotlin** | Bundled Kotlin K2 compiler via RefactorKit Gradle dependencies | No separate host install required |
| **C (`c89`..`c23`) & C++ (`c++98`..`c++26`)** | `clang`, `clang++`, `clangd`, `clang-format` (`23.x` reference target), `cmake`, `ninja` | `sudo pacman -S clang cmake ninja` |
| **Python** | `python3` (`3.12+`), `pyright`, `pyright-langserver`, optional `ruff` | `sudo pacman -S python ruff` + user-local pyright install below |
| **Rust** | `rustc`, `cargo`, `rustfmt`, `rust-analyzer` | `rustup component add rustfmt clippy rust-analyzer rust-src` |

### User-Local `pyright` & `pyright-langserver` Installation

RefactorKit's `PythonToolchain` automatically checks `PATH` and
`${XDG_DATA_HOME:-$HOME/.local/share}/refactorkit-tools/node_modules/.bin`:

```bash
mkdir -p "${XDG_DATA_HOME:-$HOME/.local/share}/refactorkit-tools"
npm --prefix "${XDG_DATA_HOME:-$HOME/.local/share}/refactorkit-tools" install pyright
```

---

## 4. Remaining ADR 0009 (`v1.0.0`) Multi-Language Toolchains

Install these in strict ADR 0009 order as each language adapter is qualified
against live compilers and language servers:

| Order | Language | Required Binaries | Arch / CachyOS Installation |
|---:|---|---|---|
| 1 | **Go** *(module implemented; live qualification pending toolchain)* | `go`, `gofmt`, `gopls` | `sudo pacman -S go gopls` |
| 2 | **Scala** *(planned)* | `scala`, `scalac`, `sbt`, `metals` | `sudo pacman -S sbt` + Coursier (`cs install scala3-compiler scalac scala metals`, since `scala` is not in official Arch repos; or AUR `coursier`) |
| 3 | **Objective-C / Objective-C++** *(planned)* | `clang`, `clangd`, `clang-format` (+ GNUstep headers on Linux if full runtime tests are needed) | `clang` already installed; optional `gnustep-base` / `libobjc2` |
| 4 | **Swift** *(planned)* | `swift`, `swiftc`, `sourcekit-lsp` | Official Linux tarball from `swift.org` or AUR `swift-bin` |
| 5 | **Groovy** *(planned)* | `groovy`, `groovyc` (uses JDK 21) | `sudo pacman -S groovy` |
| 6 | **C# (.NET)** *(planned)* | `dotnet` SDK, `csharp-ls` (Roslyn LSP) | `sudo pacman -S dotnet-sdk` + `dotnet tool install -g csharp-ls` |
| 7 | **Clojure** *(final pre-1.0 integration)* | `clojure`, `clj-kondo`, `clojure-lsp` | `sudo pacman -S clojure` + `clj-kondo` & `clojure-lsp` (AUR or GitHub releases) |

One-shot Arch / CachyOS install for all official-repo ADR 0009 toolchains (verified with `pacman -Si`):

```bash
sudo pacman -S --needed go gopls ruff sbt groovy dotnet-sdk clojure
dotnet tool install --global csharp-ls

# Scala 3 + scalac + Metals LSP via official Coursier launcher (not in official Arch repos)
curl -fL "https://github.com/coursier/launchers/raw/master/cs-x86_64-pc-linux.gz" | gzip -d > "$HOME/.local/bin/cs"
chmod +x "$HOME/.local/bin/cs"
"$HOME/.local/bin/cs" install scala3-compiler scalac scala metals
```

---

## 5. Documentation & Architecture Verification Tools

- **AsciiDoc / PDF export (`arc42` & User Manual):**
  - Native: `asciidoctor` and `asciidoctor-pdf` (Ruby gems), or
  - Containerized: `podman run --rm -v "$PWD":/documents docker.io/asciidoctor/docker-asciidoctor:latest asciidoctor-pdf ...`
- **Repository doc gates:** `pnpm validate:docs` (runs via Node.js/pnpm).

---

## 6. Pre-Reinstall Backup & Post-Reinstall Clone Checklist

### Back up before wiping the OS

1. **`$HOME/.ssh/`** — GitHub SSH key (for `ide` and `refactorkit` repos) and
   SSH key for the LAN update server (`192.168.5.161`, see
   [`docs/runbooks/self-upgrade.md`](self-upgrade.md)).
2. **`$HOME/.gitconfig`** — Git identity and signing configuration.
3. **Uncommitted local work check:** verify `git status` on every local
   repository/worktree (in particular check any older uncommitted changes on
   `refactorkit` `main` before formatting disks).
4. **Optional caches to avoid re-downloading (all regenerable):**
   - `$HOME/.local/share/paranoid-ide/` (IDE user preferences & saved sessions)
   - `$HOME/.cache/tauri/` (`linuxdeploy` AppImage tools)
   - `$HOME/.local/share/refactorkit/` (installed RefactorKit runtime, or
     rebuild directly from `refactorkit` `develop`)

### Clone and verify after OS reinstall

```bash
mkdir -p "$HOME/workspace"
git clone -b develop git@github.com:mgiustiniani/ide.git "$HOME/workspace/ide"
git clone -b develop git@github.com:mgiustiniani/refactorkit.git "$HOME/workspace/refactorkit"

# Verify Paranoid IDE
cd "$HOME/workspace/ide"
pnpm install --frozen-lockfile
pnpm check:boundaries
pnpm validate:docs
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --locked --lib

# Verify RefactorKit (requires JAVA_HOME set to JDK 21)
cd "$HOME/workspace/refactorkit"
JAVA_HOME=/path/to/jdk-21 ./gradlew :modules:refactorkit-python:test \
  :modules:refactorkit-rust:test :modules:refactorkit-cpp:test :modules:refactorkit-go:test
```
