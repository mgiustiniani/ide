//! Explicit self-upgrade release manifest check (ADR 0045).
//! Read-only: validates schema, channel, and digest format without executing
//! downloads or replacing the running AppImage in place.
use reqwest::redirect::Policy;
use reqwest::Url;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
use std::time::Duration;

const MAX_MANIFEST_BYTES: usize = 262_144;
const HTTP_TIMEOUT: Duration = Duration::from_secs(10);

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
        let url = Url::parse(trimmed)
            .map_err(|_| "Manifest URL is malformed.".to_owned())?;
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
            _ => Err("Unsupported manifest URL scheme; use HTTPS, loopback HTTP, private LAN HTTP (opt-in), or an absolute file path.".into()),
        }
    } else if Path::new(trimmed).is_absolute() {
        Ok(ManifestSource::LocalPath(trimmed.to_owned()))
    } else {
        Err("Local manifest path must be absolute.".into())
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
    let metadata = fs::metadata(path)
        .map_err(|_| "Manifest file could not be read.".to_owned())?;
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
    parse_and_validate_manifest(&bytes, &request.channel, env!("CARGO_PKG_VERSION"), &source_text)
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
        assert!(classify_source("https://updates.example.invalid/channels/stable.json", false).is_ok());
        assert!(classify_source("http://127.0.0.1:8080/channels/preview.json", false).is_ok());
        assert!(classify_source("http://192.168.5.161:8080/channels/preview.json", false).is_err());
        assert!(classify_source("http://192.168.5.161:8080/channels/preview.json", true).is_ok());
        assert!(classify_source("http://10.0.0.5/channels/preview.json", true).is_ok());
        assert!(classify_source("http://8.8.8.8/channels/stable.json", true).is_err());
        assert!(classify_source("http://updates.example.invalid/channels/stable.json", true).is_err());
        assert!(classify_source("file:///tmp/preview.json", true).is_err());
        assert!(classify_source("relative/preview.json", true).is_err());
        assert!(classify_source("https://user:pass@updates.example.invalid/a.json", true).is_err());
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
        let dir = std::env::temp_dir().join(format!("ide-self-upgrade-test-{}", std::process::id()));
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
}
