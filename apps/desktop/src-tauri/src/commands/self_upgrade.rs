//! Explicit self-upgrade release manifest check and verified Linux AppImage install (ADR 0045).
//! Read-only on check; download+install verifies exact sizeBytes and SHA-256 before
//! invoking the staged AppImage with `--replace-appimage`.
use reqwest::redirect::Policy;
use reqwest::Url;
use serde::{Deserialize, Serialize};
#[cfg(target_os = "linux")]
use sha2::{Digest, Sha256};
use std::fs;
#[cfg(target_os = "linux")]
use std::io::{Read, Write};
use std::path::Path;
#[cfg(target_os = "linux")]
use std::path::PathBuf;
use std::time::Duration;

const MAX_MANIFEST_BYTES: usize = 262_144;
#[cfg(target_os = "linux")]
const MAX_ARTIFACT_BYTES: u64 = 512 * 1024 * 1024;
const HTTP_TIMEOUT: Duration = Duration::from_secs(10);
#[cfg(target_os = "linux")]
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(300);

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ReleaseChannel {
    Preview,
    Stable,
}

impl ReleaseChannel {
    fn as_str(&self) -> &'static str {
        match self {
            Self::Preview => "preview",
            Self::Stable => "stable",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReleaseManifest {
    pub schema_version: u32,
    pub product: String,
    pub platform: String,
    pub format: String,
    pub channel: ReleaseChannel,
    pub version: String,
    pub filename: String,
    pub size_bytes: u64,
    pub sha256: String,
    #[serde(default)]
    pub glibc_max: Option<String>,
    pub artifact_url: String,
    #[serde(default)]
    pub signature: Option<String>,
    #[serde(default)]
    pub published_at: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckRequest {
    pub manifest_source: String,
    pub channel: ReleaseChannel,
    #[serde(default)]
    pub allow_insecure_lan_http: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub channel: ReleaseChannel,
    pub manifest_source: String,
    pub manifest: ReleaseManifest,
    pub update_available: bool,
    pub signature_present: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateApplyResult {
    pub installed_version: String,
    pub installed_path: String,
    pub sha256: String,
    pub size_bytes: u64,
    pub restart_required: bool,
}

fn is_sha256_hex(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

fn is_loopback_host(url: &Url) -> bool {
    match url.host_str() {
        Some("localhost") | Some("127.0.0.1") | Some("::1") | Some("[::1]") => true,
        _ => false,
    }
}

fn is_private_lan_ip(url: &Url) -> bool {
    match url.host() {
        Some(url::Host::Ipv4(ip)) => ip.is_private() || ip.is_link_local() || ip.is_loopback(),
        Some(url::Host::Ipv6(ip)) => {
            ip.is_loopback()
                || (ip.segments()[0] & 0xfe00) == 0xfc00
                || (ip.segments()[0] & 0xffc0) == 0xfe80
        }
        _ => false,
    }
}

enum ManifestSource {
    LocalPath(String),
    HttpUrl(Url),
}

fn classify_source(raw: &str, allow_insecure_lan_http: bool) -> Result<ManifestSource, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 4096 || trimmed.contains('\0') {
        return Err("Provide an absolute manifest file path or an HTTPS URL.".into());
    }
    if trimmed.contains("://") {
        let url = Url::parse(trimmed).map_err(|_| "Manifest URL is malformed.".to_owned())?;
        if !url.username().is_empty() || url.password().is_some() {
            return Err("Manifest URL must not embed credentials.".into());
        }
        match url.scheme() {
            "https" => Ok(ManifestSource::HttpUrl(url)),
            "http" if is_loopback_host(&url) => Ok(ManifestSource::HttpUrl(url)),
            "http" if allow_insecure_lan_http && is_private_lan_ip(&url) => {
                Ok(ManifestSource::HttpUrl(url))
            }
            "http" if allow_insecure_lan_http => Err(
                "Plain HTTP is allowed only for loopback or private LAN IP addresses (e.g. 192.168.x.x)."
                    .into(),
            ),
            "http" => Err(
                "Remote HTTP manifest URLs require HTTPS, or enable the private LAN HTTP opt-in for RFC 1918 addresses."
                    .into(),
            ),
            _ => Err(
                "Unsupported manifest URL scheme; use HTTPS, loopback HTTP, private LAN HTTP (opt-in), or an absolute file path."
                    .into(),
            ),
        }
    } else if Path::new(trimmed).is_absolute() {
        Ok(ManifestSource::LocalPath(trimmed.to_owned()))
    } else {
        Err("Local manifest path must be absolute.".into())
    }
}

#[cfg(target_os = "linux")]
fn resolve_artifact_source(
    manifest_source: &str,
    artifact_url: &str,
    allow_insecure_lan_http: bool,
) -> Result<ManifestSource, String> {
    let trimmed_artifact = artifact_url.trim();
    if trimmed_artifact.is_empty() || trimmed_artifact.contains('\0') {
        return Err("Release manifest has an invalid artifactUrl.".into());
    }
    if trimmed_artifact.contains("://") || Path::new(trimmed_artifact).is_absolute() {
        return classify_source(trimmed_artifact, allow_insecure_lan_http);
    }
    if manifest_source.contains("://") {
        let base = Url::parse(manifest_source)
            .map_err(|_| "Manifest URL is malformed.".to_owned())?;
        let joined = base
            .join(trimmed_artifact)
            .map_err(|_| "Could not resolve relative artifactUrl against manifest URL.".to_owned())?;
        classify_source(joined.as_str(), allow_insecure_lan_http)
    } else {
        let base_dir = Path::new(manifest_source)
            .parent()
            .ok_or_else(|| "Could not resolve parent directory of local manifest.".to_owned())?;
        let joined = base_dir
            .join(trimmed_artifact)
            .canonicalize()
            .map_err(|_| "Referenced local update artifact could not be found.".to_owned())?;
        classify_source(&joined.to_string_lossy(), allow_insecure_lan_http)
    }
}

fn parse_and_validate_manifest(
    bytes: &[u8],
    expected_channel: &ReleaseChannel,
    current_version: &str,
    manifest_source: &str,
) -> Result<UpdateCheckResult, String> {
    if bytes.is_empty() {
        return Err("Release manifest is empty.".into());
    }
    if bytes.len() > MAX_MANIFEST_BYTES {
        return Err("Release manifest exceeds the 256 KiB size limit.".into());
    }
    let manifest: ReleaseManifest = serde_json::from_slice(bytes)
        .map_err(|_| "Release manifest is not valid JSON matching schema v1.".to_owned())?;
    if manifest.schema_version != 1 || manifest.product != "paranoid-ide" {
        return Err("Unsupported release manifest schema or product identity.".into());
    }
    if &manifest.channel != expected_channel {
        return Err(format!(
            "Release manifest channel mismatch: expected \"{}\", got \"{}\".",
            expected_channel.as_str(),
            manifest.channel.as_str()
        ));
    }
    if manifest.version.trim().is_empty() || manifest.version.len() > 64 {
        return Err("Release manifest is missing a valid version.".into());
    }
    if manifest.filename.trim().is_empty() || manifest.filename.len() > 512 {
        return Err("Release manifest is missing a valid filename.".into());
    }
    if manifest.size_bytes == 0 {
        return Err("Release manifest has invalid sizeBytes.".into());
    }
    if !is_sha256_hex(&manifest.sha256) {
        return Err("Release manifest has invalid sha256 digest.".into());
    }
    if manifest.artifact_url.trim().is_empty() || manifest.artifact_url.len() > 4096 {
        return Err("Release manifest is missing artifactUrl.".into());
    }
    let update_available = manifest.version.trim() != current_version.trim();
    let signature_present = manifest
        .signature
        .as_deref()
        .map(|sig| !sig.trim().is_empty())
        .unwrap_or(false);
    Ok(UpdateCheckResult {
        current_version: current_version.to_owned(),
        channel: expected_channel.clone(),
        manifest_source: manifest_source.to_owned(),
        manifest,
        update_available,
        signature_present,
    })
}

fn read_local_manifest(path: &str) -> Result<Vec<u8>, String> {
    let metadata = fs::metadata(path).map_err(|_| "Manifest file could not be read.".to_owned())?;
    if !metadata.is_file() {
        return Err("Manifest path must refer to a regular file.".into());
    }
    if metadata.len() > MAX_MANIFEST_BYTES as u64 {
        return Err("Release manifest exceeds the 256 KiB size limit.".into());
    }
    fs::read(path).map_err(|_| "Manifest file could not be read.".to_owned())
}

async fn fetch_http_manifest(url: Url) -> Result<Vec<u8>, String> {
    let client = reqwest::Client::builder()
        .timeout(HTTP_TIMEOUT)
        .redirect(Policy::limited(3))
        .build()
        .map_err(|_| "Could not initialize HTTP client for update check.".to_owned())?;
    let mut response = client
        .get(url)
        .send()
        .await
        .map_err(|_| "Could not reach release manifest URL.".to_owned())?;
    if !response.status().is_success() {
        return Err(format!(
            "Release manifest server returned HTTP {}.",
            response.status().as_u16()
        ));
    }
    if let Some(length) = response.content_length() {
        if length > MAX_MANIFEST_BYTES as u64 {
            return Err("Release manifest exceeds the 256 KiB size limit.".into());
        }
    }
    let mut buffer = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "Failed while reading release manifest response.".to_owned())?
    {
        if buffer.len().saturating_add(chunk.len()) > MAX_MANIFEST_BYTES {
            return Err("Release manifest exceeds the 256 KiB size limit.".into());
        }
        buffer.extend_from_slice(&chunk);
    }
    Ok(buffer)
}

#[cfg(target_os = "linux")]
struct TempArtifact(PathBuf);

#[cfg(target_os = "linux")]
impl TempArtifact {
    fn create(filename: &str) -> Result<Self, String> {
        use std::os::unix::fs::OpenOptionsExt;
        let base_name = Path::new(filename)
            .file_name()
            .and_then(|n| n.to_str())
            .filter(|s| !s.is_empty() && !s.contains('\0'))
            .unwrap_or("update.AppImage");
        let dir = std::env::temp_dir().join(format!(
            "paranoid-ide-update-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        fs::create_dir(&dir)
            .map_err(|_| "Could not create temporary directory for update download.".to_owned())?;
        #[allow(clippy::permissions_set_readonly_false)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&dir, fs::Permissions::from_mode(0o700));
        }
        let path = dir.join(base_name);
        fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o700)
            .open(&path)
            .map_err(|_| "Could not create temporary file for update download.".to_owned())?;
        Ok(Self(path))
    }

    fn path(&self) -> &Path {
        &self.0
    }
}

#[cfg(target_os = "linux")]
impl Drop for TempArtifact {
    fn drop(&mut self) {
        if let Some(parent) = self.0.parent() {
            let _ = fs::remove_dir_all(parent);
        }
    }
}

#[cfg(target_os = "linux")]
fn hex_lower(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        out.push_str(&format!("{byte:02x}"));
    }
    out
}

#[cfg(target_os = "linux")]
fn copy_local_and_verify(
    source_path: &str,
    dest_path: &Path,
    expected_size: u64,
    expected_sha256: &str,
) -> Result<(), String> {
    let metadata = fs::metadata(source_path)
        .map_err(|_| "Local update artifact could not be read.".to_owned())?;
    if !metadata.is_file() || metadata.len() != expected_size {
        return Err("Local update artifact size does not match release manifest.".into());
    }
    let mut src = fs::File::open(source_path)
        .map_err(|_| "Local update artifact could not be opened.".to_owned())?;
    let mut dst = fs::File::create(dest_path)
        .map_err(|_| "Could not stage update artifact.".to_owned())?;
    let mut hasher = Sha256::new();
    let mut total = 0u64;
    let mut buf = [0u8; 65_536];
    loop {
        let n = src
            .read(&mut buf)
            .map_err(|_| "Failed reading local update artifact.".to_owned())?;
        if n == 0 {
            break;
        }
        total = total.saturating_add(n as u64);
        if total > expected_size || total > MAX_ARTIFACT_BYTES {
            return Err("Update artifact exceeded expected size.".into());
        }
        hasher.update(&buf[..n]);
        dst.write_all(&buf[..n])
            .map_err(|_| "Failed writing staged update artifact.".to_owned())?;
    }
    dst.flush()
        .map_err(|_| "Failed flushing staged update artifact.".to_owned())?;
    if total != expected_size {
        return Err("Update artifact size does not match release manifest.".into());
    }
    let actual = hex_lower(&hasher.finalize());
    if actual != expected_sha256 {
        return Err(format!(
            "Artifact SHA-256 mismatch: expected {expected_sha256}, got {actual}."
        ));
    }
    Ok(())
}

#[cfg(target_os = "linux")]
async fn download_and_verify(
    url: Url,
    dest_path: &Path,
    expected_size: u64,
    expected_sha256: &str,
) -> Result<(), String> {
    if expected_size > MAX_ARTIFACT_BYTES {
        return Err("Release artifact exceeds the 512 MiB safety limit.".into());
    }
    let client = reqwest::Client::builder()
        .timeout(DOWNLOAD_TIMEOUT)
        .redirect(Policy::limited(3))
        .build()
        .map_err(|_| "Could not initialize HTTP client for update download.".to_owned())?;
    let mut response = client
        .get(url)
        .send()
        .await
        .map_err(|_| "Could not download release artifact.".to_owned())?;
    if !response.status().is_success() {
        return Err(format!(
            "Release artifact server returned HTTP {}.",
            response.status().as_u16()
        ));
    }
    if let Some(len) = response.content_length() {
        if len != expected_size {
            return Err("Remote update artifact size does not match release manifest.".into());
        }
    }
    let mut file = fs::File::create(dest_path)
        .map_err(|_| "Could not stage downloaded update artifact.".to_owned())?;
    let mut hasher = Sha256::new();
    let mut total = 0u64;
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "Download interrupted while fetching update artifact.".to_owned())?
    {
        total = total.saturating_add(chunk.len() as u64);
        if total > expected_size || total > MAX_ARTIFACT_BYTES {
            return Err("Downloaded update artifact exceeded expected size.".into());
        }
        hasher.update(&chunk);
        file.write_all(&chunk)
            .map_err(|_| "Failed writing downloaded update artifact.".to_owned())?;
    }
    file.flush()
        .map_err(|_| "Failed flushing downloaded update artifact.".to_owned())?;
    if total != expected_size {
        return Err("Downloaded update artifact size does not match release manifest.".into());
    }
    let actual = hex_lower(&hasher.finalize());
    if actual != expected_sha256 {
        return Err(format!(
            "Artifact SHA-256 mismatch: expected {expected_sha256}, got {actual}."
        ));
    }
    Ok(())
}

#[cfg(target_os = "linux")]
fn invoke_replace_appimage(appimage_path: &Path) -> Result<String, String> {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(appimage_path, fs::Permissions::from_mode(0o700))
        .map_err(|_| "Could not mark downloaded AppImage executable.".to_owned())?;
    let output = std::process::Command::new(appimage_path)
        .arg("--replace-appimage")
        .env("APPIMAGE_EXTRACT_AND_RUN", "1")
        .output()
        .map_err(|_| "Could not launch the downloaded AppImage to replace the installation.".to_owned())?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_owned();
        if stderr.is_empty() {
            return Err("The AppImage replacement command failed.".into());
        }
        return Err(stderr);
    }
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_owned();
    let installed_path = stdout
        .strip_prefix("Paranoid IDE AppImage installed at ")
        .map(str::to_owned)
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| {
            std::env::var("XDG_DATA_HOME")
                .map(PathBuf::from)
                .or_else(|_| std::env::var("HOME").map(|h| PathBuf::from(h).join(".local/share")))
                .map(|d| d.join("paranoid-ide-appimage/Paranoid IDE.AppImage").to_string_lossy().into_owned())
                .unwrap_or_else(|_| "Paranoid IDE.AppImage".into())
        });
    Ok(installed_path)
}

#[tauri::command]
pub async fn check_for_ide_update(
    request: UpdateCheckRequest,
) -> Result<UpdateCheckResult, String> {
    let source_text = request.manifest_source.trim().to_owned();
    let source = classify_source(&source_text, request.allow_insecure_lan_http)?;
    let bytes = match source {
        ManifestSource::LocalPath(path) => {
            super::blocking::run(move || read_local_manifest(&path)).await?
        }
        ManifestSource::HttpUrl(url) => fetch_http_manifest(url).await?,
    };
    parse_and_validate_manifest(
        &bytes,
        &request.channel,
        env!("CARGO_PKG_VERSION"),
        &source_text,
    )
}

#[cfg(target_os = "linux")]
#[tauri::command]
pub async fn apply_ide_update(request: UpdateCheckRequest) -> Result<UpdateApplyResult, String> {
    let source_text = request.manifest_source.trim().to_owned();
    let source = classify_source(&source_text, request.allow_insecure_lan_http)?;
    let manifest_bytes = match source {
        ManifestSource::LocalPath(path) => {
            super::blocking::run(move || read_local_manifest(&path)).await?
        }
        ManifestSource::HttpUrl(url) => fetch_http_manifest(url).await?,
    };
    let check = parse_and_validate_manifest(
        &manifest_bytes,
        &request.channel,
        env!("CARGO_PKG_VERSION"),
        &source_text,
    )?;
    if check.manifest.platform != "linux-x86_64" || check.manifest.format != "appimage" {
        return Err("In-app replacement supports only linux-x86_64 AppImage manifests.".into());
    }
    let artifact_source = resolve_artifact_source(
        &source_text,
        &check.manifest.artifact_url,
        request.allow_insecure_lan_http,
    )?;
    let temp = TempArtifact::create(&check.manifest.filename)?;
    match artifact_source {
        ManifestSource::LocalPath(path) => {
            let dest = temp.path().to_path_buf();
            let size = check.manifest.size_bytes;
            let sha = check.manifest.sha256.clone();
            super::blocking::run(move || copy_local_and_verify(&path, &dest, size, &sha)).await?;
        }
        ManifestSource::HttpUrl(url) => {
            download_and_verify(
                url,
                temp.path(),
                check.manifest.size_bytes,
                &check.manifest.sha256,
            )
            .await?;
        }
    }
    let replace_path = temp.path().to_path_buf();
    let installed_path =
        super::blocking::run(move || invoke_replace_appimage(&replace_path)).await?;
    Ok(UpdateApplyResult {
        installed_version: check.manifest.version,
        installed_path,
        sha256: check.manifest.sha256,
        size_bytes: check.manifest.size_bytes,
        restart_required: true,
    })
}

#[cfg(target_os = "linux")]
fn default_installed_appimage_path() -> Option<PathBuf> {
    std::env::var_os("XDG_DATA_HOME")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
        .or_else(|| {
            std::env::var_os("HOME")
                .map(PathBuf::from)
                .filter(|path| path.is_absolute())
                .map(|home| home.join(".local/share"))
        })
        .map(|base| base.join("paranoid-ide-appimage/Paranoid IDE.AppImage"))
}

#[cfg(target_os = "linux")]
fn resolve_restart_executable(
    requested_path: Option<&str>,
    expected_appimage: Option<&Path>,
) -> Result<PathBuf, String> {
    use std::os::unix::fs::PermissionsExt;

    let Some(expected) = expected_appimage else {
        return Err("Cannot determine the installed AppImage location.".into());
    };
    let candidate = match requested_path {
        Some(raw) => {
            let path = Path::new(raw);
            if !path.is_absolute() || path != expected {
                return Err(
                    "Refusing to restart an executable outside the registered AppImage path."
                        .into(),
                );
            }
            path.to_path_buf()
        }
        None => expected.to_path_buf(),
    };
    let meta = fs::symlink_metadata(&candidate)
        .map_err(|_| "The installed AppImage could not be found for restart.".to_owned())?;
    if meta.file_type().is_symlink() || !meta.is_file() {
        return Err("The installed AppImage path must be a regular file.".into());
    }
    if meta.permissions().mode() & 0o111 == 0 {
        return Err("The installed AppImage is not executable.".into());
    }
    Ok(candidate)
}

#[cfg(target_os = "linux")]
#[tauri::command]
pub async fn restart_ide_app(
    app: tauri::AppHandle,
    installed_path: Option<String>,
) -> Result<(), String> {
    use std::os::unix::process::CommandExt;
    use std::process::{Command, Stdio};

    let expected = default_installed_appimage_path();
    let executable = resolve_restart_executable(installed_path.as_deref(), expected.as_deref())?;

    let mut command = Command::new(&executable);
    // Strip mount-specific AppImage environment variables so the newly launched
    // binary mounts its own SquashFS and loads its own bundled libraries.
    for key in ["APPDIR", "APPIMAGE", "ARGV0", "OWD", "LD_LIBRARY_PATH"] {
        command.env_remove(key);
    }
    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    unsafe {
        command.pre_exec(|| {
            if libc::setsid() == -1 {
                return Err(std::io::Error::last_os_error());
            }
            Ok(())
        });
    }
    command
        .spawn()
        .map_err(|err| format!("Could not launch the updated AppImage: {err}"))?;

    app.exit(0);
    Ok(())
}

#[cfg(not(target_os = "linux"))]
#[tauri::command]
pub async fn restart_ide_app(
    _app: tauri::AppHandle,
    _installed_path: Option<String>,
) -> Result<(), String> {
    Err("Automatic in-app restart is currently supported only for Linux AppImage builds.".into())
}

#[cfg(not(target_os = "linux"))]
#[tauri::command]
pub async fn apply_ide_update(_request: UpdateCheckRequest) -> Result<UpdateApplyResult, String> {
    Err("In-app update installation is currently supported only for Linux AppImage builds.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_manifest(channel: &str, version: &str, signature: Option<&str>) -> String {
        serde_json::json!({
            "schemaVersion": 1,
            "product": "paranoid-ide",
            "platform": "linux-x86_64",
            "format": "appimage",
            "channel": channel,
            "version": version,
            "filename": format!("IDE_{version}_amd64.AppImage"),
            "sizeBytes": 123456,
            "sha256": "a".repeat(64),
            "glibcMax": "2.39",
            "artifactUrl": format!("https://example.invalid/releases/{version}/IDE.AppImage"),
            "signature": signature,
            "publishedAt": "2026-12-25T18:00:00Z"
        })
        .to_string()
    }

    #[test]
    fn validates_sources_and_rejects_remote_plaintext_http() {
        assert!(classify_source("/tmp/preview.json", false).is_ok());
        assert!(
            classify_source("https://updates.example.invalid/channels/stable.json", false).is_ok()
        );
        assert!(classify_source("http://127.0.0.1:8080/channels/preview.json", false).is_ok());
        assert!(classify_source("http://192.168.5.161:8080/channels/preview.json", false).is_err());
        assert!(classify_source("http://192.168.5.161:8080/channels/preview.json", true).is_ok());
        assert!(classify_source("http://10.0.0.5/channels/preview.json", true).is_ok());
        assert!(classify_source("http://8.8.8.8/channels/stable.json", true).is_err());
        assert!(
            classify_source("http://updates.example.invalid/channels/stable.json", true).is_err()
        );
        assert!(classify_source("file:///tmp/preview.json", true).is_err());
        assert!(classify_source("relative/preview.json", true).is_err());
        assert!(
            classify_source("https://user:pass@updates.example.invalid/a.json", true).is_err()
        );
    }

    #[test]
    fn validates_manifest_channel_digest_and_version_comparison() {
        let json = sample_manifest("preview", "0.2.0-preview", Some("sig-data"));
        let result = parse_and_validate_manifest(
            json.as_bytes(),
            &ReleaseChannel::Preview,
            "0.1.0-alpha",
            "/tmp/preview.json",
        )
        .unwrap();
        assert!(result.update_available);
        assert!(result.signature_present);
        assert_eq!(result.manifest.version, "0.2.0-preview");

        let same = sample_manifest("stable", "0.1.0-alpha", None);
        let up_to_date = parse_and_validate_manifest(
            same.as_bytes(),
            &ReleaseChannel::Stable,
            "0.1.0-alpha",
            "/tmp/stable.json",
        )
        .unwrap();
        assert!(!up_to_date.update_available);
        assert!(!up_to_date.signature_present);

        assert!(parse_and_validate_manifest(
            same.as_bytes(),
            &ReleaseChannel::Preview,
            "0.1.0-alpha",
            "/tmp/stable.json",
        )
        .is_err());
    }

    #[test]
    fn reads_real_local_manifest_file() {
        let dir =
            std::env::temp_dir().join(format!("ide-self-upgrade-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("preview.json");
        fs::write(&file, sample_manifest("preview", "0.2.0-alpha", None)).unwrap();
        let bytes = read_local_manifest(file.to_str().unwrap()).unwrap();
        let res = parse_and_validate_manifest(
            &bytes,
            &ReleaseChannel::Preview,
            "0.1.0-alpha",
            file.to_str().unwrap(),
        )
        .unwrap();
        assert!(res.update_available);
        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn resolves_relative_artifact_url_and_verifies_digest_and_size() {
        let resolved = resolve_artifact_source(
            "http://192.168.5.161/channels/preview.json",
            "../releases/0.2.0/IDE.AppImage",
            true,
        )
        .unwrap();
        match resolved {
            ManifestSource::HttpUrl(url) => {
                assert_eq!(url.as_str(), "http://192.168.5.161/releases/0.2.0/IDE.AppImage");
            }
            _ => panic!("expected HttpUrl"),
        }
        assert!(resolve_artifact_source(
            "http://192.168.5.161/channels/preview.json",
            "http://8.8.8.8/evil.AppImage",
            true,
        )
        .is_err());

        let dir =
            std::env::temp_dir().join(format!("ide-self-upgrade-copy-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let src = dir.join("src.bin");
        let dst = dir.join("dst.bin");
        let payload = b"paranoid-ide-update-payload";
        fs::write(&src, payload).unwrap();
        let digest = hex_lower(&Sha256::digest(payload));

        assert!(copy_local_and_verify(
            src.to_str().unwrap(),
            &dst,
            payload.len() as u64,
            &digest
        )
        .is_ok());
        assert!(copy_local_and_verify(
            src.to_str().unwrap(),
            &dst,
            payload.len() as u64,
            &"0".repeat(64)
        )
        .is_err());
        assert!(copy_local_and_verify(
            src.to_str().unwrap(),
            &dst,
            (payload.len() + 1) as u64,
            &digest
        )
        .is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn resolve_restart_executable_accepts_registered_appimage_and_rejects_arbitrary_or_symlink_paths()
    {
        use std::os::unix::fs::PermissionsExt;

        let dir = std::env::temp_dir().join(format!(
            "ide-self-upgrade-restart-test-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let appimage = dir.join("Paranoid IDE.AppImage");
        let other = dir.join("other.bin");
        let link = dir.join("link.AppImage");
        fs::write(&appimage, b"#!/bin/sh\n").unwrap();
        fs::set_permissions(&appimage, fs::Permissions::from_mode(0o700)).unwrap();
        fs::write(&other, b"#!/bin/sh\n").unwrap();
        fs::set_permissions(&other, fs::Permissions::from_mode(0o700)).unwrap();
        std::os::unix::fs::symlink(&appimage, &link).unwrap();

        assert_eq!(
            resolve_restart_executable(Some(appimage.to_str().unwrap()), Some(&appimage)).unwrap(),
            appimage
        );
        assert_eq!(
            resolve_restart_executable(None, Some(&appimage)).unwrap(),
            appimage
        );
        assert!(resolve_restart_executable(Some(other.to_str().unwrap()), Some(&appimage)).is_err());
        assert!(resolve_restart_executable(Some("relative.AppImage"), Some(&appimage)).is_err());
        assert!(resolve_restart_executable(Some(link.to_str().unwrap()), Some(&link)).is_err());

        fs::set_permissions(&appimage, fs::Permissions::from_mode(0o600)).unwrap();
        assert!(resolve_restart_executable(None, Some(&appimage)).is_err());

        let _ = fs::remove_dir_all(dir);
    }
}
