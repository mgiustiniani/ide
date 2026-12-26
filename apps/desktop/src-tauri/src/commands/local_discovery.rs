//! Local LAN mDNS/DNS-SD discovery backed by `libsynapse-mdns` (API/ABI major 1).
//!
//! Only the C ABI signatures are declared here; no implementation is copied from
//! `libsynapse-mdns`. Unavailable platforms, missing libraries, or unsupported API
//! majors are reported explicitly without silent fallback.

use serde::{Deserialize, Serialize};

pub const SYNAPSE_MDNS_API_MAJOR_EXPECTED: u32 = 1;
pub const MAX_WINDOW_MS: u32 = 60_000;
pub const DEFAULT_WINDOW_MS: u32 = 2_000;
pub const MAX_COLLECTED_RECORDS: usize = 128;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalDiscoveryBrowseRequest {
    pub service_type: String,
    #[serde(default)]
    pub domain: Option<String>,
    #[serde(default)]
    pub window_ms: Option<u32>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum LocalDiscoveryAddressFamily {
    Unspec,
    Ipv4,
    Ipv6,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LocalDiscoveryTxtEntry {
    pub key: String,
    pub value: Option<String>,
    pub is_flag: bool,
    pub is_binary: bool,
    pub value_hex: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredServiceRecord {
    pub instance: String,
    pub service_type: String,
    pub domain: String,
    pub host: String,
    pub address: String,
    pub port: u16,
    pub interface_index: i32,
    pub family: LocalDiscoveryAddressFamily,
    pub txt: Vec<LocalDiscoveryTxtEntry>,
    pub txt_truncated: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LocalDiscoveryBrowseReport {
    pub provider: &'static str,
    pub platform: &'static str,
    pub api_major: Option<u32>,
    pub available: bool,
    pub limited: bool,
    pub observations: usize,
    pub resolver_failures: usize,
    pub reason: String,
    pub records: Vec<DiscoveredServiceRecord>,
}

impl LocalDiscoveryBrowseReport {
    fn unavailable(reason: impl Into<String>, api_major: Option<u32>) -> Self {
        Self {
            provider: "synapse-mdns",
            platform: std::env::consts::OS,
            api_major,
            available: false,
            limited: false,
            observations: 0,
            resolver_failures: 0,
            reason: sanitize_reason(&reason.into()),
            records: Vec::new(),
        }
    }
}

fn sanitize_reason(raw: &str) -> String {
    let sanitized: String = raw
        .chars()
        .take(63)
        .filter(|ch| ch.is_ascii() && !ch.is_ascii_control())
        .collect();
    if sanitized.is_empty() {
        "unknown".to_string()
    } else {
        sanitized
    }
}

pub fn validate_service_type(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 255 {
        return Err("Service type must be between 1 and 255 bytes.".to_string());
    }
    let normalized = trimmed.to_ascii_lowercase();
    let parts: Vec<&str> = normalized.split('.').collect();
    if parts.len() != 2 {
        return Err("Service type must have the form '_service._tcp' or '_service._udp'.".to_string());
    }
    let (service, proto) = (parts[0], parts[1]);
    if proto != "_tcp" && proto != "_udp" {
        return Err("Service protocol must be '_tcp' or '_udp'.".to_string());
    }
    let Some(name) = service.strip_prefix('_') else {
        return Err("Service label must start with '_'.".to_string());
    };
    if name.is_empty() || name.len() > 62 {
        return Err("Service label must be 1..62 characters after '_'.".to_string());
    }
    if name.starts_with('-')
        || name.ends_with('-')
        || !name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
    {
        return Err("Service label may contain only ASCII letters, digits, and internal hyphens.".to_string());
    }
    Ok(normalized)
}

pub fn validate_domain(raw: Option<&str>) -> Result<Option<String>, String> {
    let Some(domain) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    if domain.len() > 253 {
        return Err("Domain must be at most 253 bytes.".to_string());
    }
    for label in domain.trim_end_matches('.').split('.') {
        if label.is_empty()
            || label.len() > 63
            || label.starts_with('-')
            || label.ends_with('-')
            || !label.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        {
            return Err("Domain contains an invalid DNS label.".to_string());
        }
    }
    Ok(Some(domain.to_string()))
}

pub fn validate_window_ms(raw: Option<u32>) -> Result<u32, String> {
    let value = raw.unwrap_or(DEFAULT_WINDOW_MS);
    if value == 0 || value > MAX_WINDOW_MS {
        return Err(format!("Browse window must be between 1 and {MAX_WINDOW_MS} ms."));
    }
    Ok(value)
}

fn to_hex(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        use std::fmt::Write;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

/// Decodes raw DNS-SD TXT RDATA (sequence of length-prefixed entries).
/// Preserves key-only flags, empty values, and binary/NUL bytes distinctly.
pub fn decode_txt_rdata(raw: &[u8]) -> (Vec<LocalDiscoveryTxtEntry>, bool) {
    let mut entries = Vec::new();
    let mut offset = 0usize;
    let mut truncated = false;

    while offset < raw.len() {
        let len = raw[offset] as usize;
        offset += 1;
        let Some(end) = offset.checked_add(len) else {
            truncated = true;
            break;
        };
        if end > raw.len() {
            truncated = true;
            break;
        }
        let item = &raw[offset..end];
        offset = end;

        if item.is_empty() {
            continue;
        }

        if let Some(eq_pos) = item.iter().position(|&b| b == b'=') {
            let key_bytes = &item[..eq_pos];
            let val_bytes = &item[eq_pos + 1..];
            let key = String::from_utf8_lossy(key_bytes).into_owned();
            if val_bytes.contains(&0) {
                entries.push(LocalDiscoveryTxtEntry {
                    key,
                    value: None,
                    is_flag: false,
                    is_binary: true,
                    value_hex: Some(to_hex(val_bytes)),
                });
            } else {
                match std::str::from_utf8(val_bytes) {
                    Ok(s) => entries.push(LocalDiscoveryTxtEntry {
                        key,
                        value: Some(s.to_string()),
                        is_flag: false,
                        is_binary: false,
                        value_hex: None,
                    }),
                    Err(_) => entries.push(LocalDiscoveryTxtEntry {
                        key,
                        value: None,
                        is_flag: false,
                        is_binary: true,
                        value_hex: Some(to_hex(val_bytes)),
                    }),
                }
            }
        } else {
            let key = String::from_utf8_lossy(item).into_owned();
            entries.push(LocalDiscoveryTxtEntry {
                key,
                value: None,
                is_flag: true,
                is_binary: false,
                value_hex: None,
            });
        }
    }

    (entries, truncated)
}

#[cfg(target_os = "linux")]
mod linux_ffi {
    use super::*;
    use std::ffi::{CStr, CString};
    use std::os::raw::{c_char, c_int, c_uint, c_void};

    pub const SYNAPSE_MDNS_NAME_CAP: usize = 256;
    pub const SYNAPSE_MDNS_ADDR_CAP: usize = 48;
    pub const SYNAPSE_MDNS_TXT_WIRE_MAX: usize = 65_535;
    pub const SYNAPSE_MDNS_REASON_CAP: usize = 64;

    pub const SYNAPSE_MDNS_IPV4: u32 = 4;
    pub const SYNAPSE_MDNS_IPV6: u32 = 6;

    pub const DEFAULT_SONAME: &str = "libsynapse-mdns.so.1";
    pub const LIBRARY_PATH_ENV: &str = "PARANOID_IDE_SYNAPSE_MDNS_LIB";

    #[repr(C)]
    pub struct SynapseMdnsRecord {
        pub instance: [c_char; SYNAPSE_MDNS_NAME_CAP],
        pub service_type: [c_char; SYNAPSE_MDNS_NAME_CAP],
        pub domain: [c_char; SYNAPSE_MDNS_NAME_CAP],
        pub host: [c_char; SYNAPSE_MDNS_NAME_CAP],
        pub address: [c_char; SYNAPSE_MDNS_ADDR_CAP],
        pub port: u16,
        pub interface_index: c_int,
        pub family: u32,
        pub txt_count: usize,
        pub txt_bytes: usize,
        pub txt: [u8; SYNAPSE_MDNS_TXT_WIRE_MAX],
        pub txt_truncated: bool,
    }

    #[repr(C)]
    pub struct SynapseMdnsBrowseReport {
        pub available: bool,
        pub limited: bool,
        pub observations: usize,
        pub resolver_failures: usize,
        pub reason: [c_char; SYNAPSE_MDNS_REASON_CAP],
    }

    impl Default for SynapseMdnsBrowseReport {
        fn default() -> Self {
            Self {
                available: false,
                limited: false,
                observations: 0,
                resolver_failures: 0,
                reason: [0; SYNAPSE_MDNS_REASON_CAP],
            }
        }
    }

    const _: () = assert!(std::mem::size_of::<SynapseMdnsRecord>() == 66_640);
    const _: () = assert!(std::mem::align_of::<SynapseMdnsRecord>() == 8);
    const _: () = assert!(std::mem::size_of::<SynapseMdnsBrowseReport>() == 88);
    const _: () = assert!(std::mem::align_of::<SynapseMdnsBrowseReport>() == 8);

    type ApiMajorFn = unsafe extern "C" fn() -> u32;
    type ObserverFn = unsafe extern "C" fn(*const SynapseMdnsRecord, *mut c_void) -> bool;
    type BrowseFn = unsafe extern "C" fn(
        *const c_char,
        *const c_char,
        c_uint,
        Option<ObserverFn>,
        *mut c_void,
        *mut SynapseMdnsBrowseReport,
    ) -> c_int;

    struct LoadedLibrary {
        handle: *mut c_void,
        api_major: u32,
        browse: BrowseFn,
    }

    impl Drop for LoadedLibrary {
        fn drop(&mut self) {
            if !self.handle.is_null() {
                unsafe {
                    libc::dlclose(self.handle);
                }
            }
        }
    }

    fn load_library(candidate: &str) -> Result<LoadedLibrary, (String, Option<u32>)> {
        let c_path = CString::new(candidate)
            .map_err(|_| ("invalid-library-path".to_string(), None))?;
        let handle = unsafe { libc::dlopen(c_path.as_ptr(), libc::RTLD_NOW | libc::RTLD_LOCAL) };
        if handle.is_null() {
            return Err(("library-unavailable".to_string(), None));
        }

        let major_sym = unsafe { libc::dlsym(handle, c"synapse_mdns_api_major".as_ptr()) };
        if major_sym.is_null() {
            unsafe { libc::dlclose(handle) };
            return Err(("missing-api-major-symbol".to_string(), None));
        }
        let api_major_fn: ApiMajorFn = unsafe { std::mem::transmute(major_sym) };
        let major = unsafe { api_major_fn() };
        if major != SYNAPSE_MDNS_API_MAJOR_EXPECTED {
            unsafe { libc::dlclose(handle) };
            return Err(("wrong-api-major".to_string(), Some(major)));
        }

        let browse_sym = unsafe { libc::dlsym(handle, c"synapse_mdns_browse".as_ptr()) };
        if browse_sym.is_null() {
            unsafe { libc::dlclose(handle) };
            return Err(("missing-browse-symbol".to_string(), Some(major)));
        }
        let browse: BrowseFn = unsafe { std::mem::transmute(browse_sym) };

        Ok(LoadedLibrary {
            handle,
            api_major: major,
            browse,
        })
    }

    #[cfg(test)]
    pub fn probe_api_major(candidate: &str) -> Result<u32, (String, Option<u32>)> {
        load_library(candidate).map(|lib| lib.api_major)
    }

    fn c_buf_to_string(buf: &[c_char]) -> String {
        let bytes: &[u8] =
            unsafe { std::slice::from_raw_parts(buf.as_ptr().cast::<u8>(), buf.len()) };
        let len = bytes.iter().position(|&b| b == 0).unwrap_or(bytes.len());
        String::from_utf8_lossy(&bytes[..len]).into_owned()
    }

    struct Collector {
        records: Vec<DiscoveredServiceRecord>,
        capped: bool,
    }

    unsafe extern "C" fn on_record(record: *const SynapseMdnsRecord, userdata: *mut c_void) -> bool {
        if record.is_null() || userdata.is_null() {
            return false;
        }
        let rec = &*record;
        let collector = &mut *userdata.cast::<Collector>();

        if collector.records.len() >= MAX_COLLECTED_RECORDS {
            collector.capped = true;
            return false;
        }

        let txt_len = rec.txt_bytes.min(SYNAPSE_MDNS_TXT_WIRE_MAX);
        let (txt, decode_truncated) = decode_txt_rdata(&rec.txt[..txt_len]);
        let family = match rec.family {
            SYNAPSE_MDNS_IPV4 => LocalDiscoveryAddressFamily::Ipv4,
            SYNAPSE_MDNS_IPV6 => LocalDiscoveryAddressFamily::Ipv6,
            _ => LocalDiscoveryAddressFamily::Unspec,
        };

        collector.records.push(DiscoveredServiceRecord {
            instance: c_buf_to_string(&rec.instance),
            service_type: c_buf_to_string(&rec.service_type),
            domain: c_buf_to_string(&rec.domain),
            host: c_buf_to_string(&rec.host),
            address: c_buf_to_string(&rec.address),
            port: rec.port,
            interface_index: rec.interface_index,
            family,
            txt,
            txt_truncated: rec.txt_truncated || decode_truncated,
        });

        collector.records.len() < MAX_COLLECTED_RECORDS
    }

    pub fn browse_with_library(
        service_type: &str,
        domain: Option<&str>,
        window_ms: u32,
        library_override: Option<&str>,
    ) -> LocalDiscoveryBrowseReport {
        let candidate = match library_override {
            Some(path) if !path.trim().is_empty() => path.trim().to_string(),
            _ => match std::env::var(LIBRARY_PATH_ENV) {
                Ok(val) if !val.trim().is_empty() => val.trim().to_string(),
                _ => DEFAULT_SONAME.to_string(),
            },
        };

        let lib = match load_library(&candidate) {
            Ok(loaded) => loaded,
            Err((reason, api_major)) => {
                return LocalDiscoveryBrowseReport::unavailable(reason, api_major);
            }
        };

        let c_type = match CString::new(service_type) {
            Ok(s) => s,
            Err(_) => {
                return LocalDiscoveryBrowseReport::unavailable("invalid-request", Some(lib.api_major));
            }
        };
        let c_domain = match domain {
            Some(d) => match CString::new(d) {
                Ok(s) => Some(s),
                Err(_) => {
                    return LocalDiscoveryBrowseReport::unavailable(
                        "invalid-request",
                        Some(lib.api_major),
                    );
                }
            },
            None => None,
        };

        let mut collector = Box::new(Collector {
            records: Vec::new(),
            capped: false,
        });
        let mut raw_report = SynapseMdnsBrowseReport::default();

        let rc = unsafe {
            (lib.browse)(
                c_type.as_ptr(),
                c_domain.as_ref().map_or(std::ptr::null(), |s| s.as_ptr()),
                window_ms,
                Some(on_record),
                collector.as_mut() as *mut Collector as *mut c_void,
                &mut raw_report,
            )
        };

        let raw_reason = unsafe {
            let bytes = raw_report.reason.as_ptr().cast::<u8>();
            let slice = std::slice::from_raw_parts(bytes, SYNAPSE_MDNS_REASON_CAP);
            let len = slice.iter().position(|&b| b == 0).unwrap_or(slice.len());
            CStr::from_bytes_with_nul(&slice[..=len.min(SYNAPSE_MDNS_REASON_CAP - 1)])
                .map(|s| s.to_string_lossy().into_owned())
                .unwrap_or_else(|_| String::from_utf8_lossy(&slice[..len]).into_owned())
        };

        LocalDiscoveryBrowseReport {
            provider: "synapse-mdns",
            platform: std::env::consts::OS,
            api_major: Some(lib.api_major),
            available: rc == 0 && raw_report.available,
            limited: raw_report.limited || collector.capped,
            observations: raw_report.observations,
            resolver_failures: raw_report.resolver_failures,
            reason: sanitize_reason(&raw_reason),
            records: collector.records,
        }
    }
}

#[tauri::command]
pub async fn browse_local_services(
    request: LocalDiscoveryBrowseRequest,
) -> Result<LocalDiscoveryBrowseReport, String> {
    let service_type = validate_service_type(&request.service_type)?;
    let domain = validate_domain(request.domain.as_deref())?;
    let window_ms = validate_window_ms(request.window_ms)?;

    #[cfg(target_os = "linux")]
    {
        tauri::async_runtime::spawn_blocking(move || {
            linux_ffi::browse_with_library(&service_type, domain.as_deref(), window_ms, None)
        })
        .await
        .map_err(|err| format!("Local discovery worker failed: {err}"))
    }

    #[cfg(not(target_os = "linux"))]
    {
        let _ = (service_type, domain, window_ms);
        Ok(LocalDiscoveryBrowseReport::unavailable("platform-unsupported", None))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_service_types_and_domains() {
        assert_eq!(
            validate_service_type("_synapse-lie._tcp").unwrap(),
            "_synapse-lie._tcp"
        );
        assert_eq!(
            validate_service_type(" _PARANOID-IDE._TCP ").unwrap(),
            "_paranoid-ide._tcp"
        );
        assert!(validate_service_type("synapse-lie._tcp").is_err());
        assert!(validate_service_type("_synapse._sctp").is_err());
        assert!(validate_service_type("_bad_name._tcp").is_err());
        assert!(validate_service_type("").is_err());

        assert_eq!(validate_domain(None).unwrap(), None);
        assert_eq!(validate_domain(Some("   ")).unwrap(), None);
        assert_eq!(
            validate_domain(Some("local")).unwrap(),
            Some("local".to_string())
        );
        assert!(validate_domain(Some("-bad.local")).is_err());
        assert_eq!(validate_window_ms(None).unwrap(), DEFAULT_WINDOW_MS);
        assert!(validate_window_ms(Some(0)).is_err());
        assert!(validate_window_ms(Some(60_001)).is_err());
    }

    #[test]
    fn decodes_txt_rdata_preserving_flags_empty_and_binary() {
        // "api=1", "flag", "empty=", "bin=\x00\xff"
        let mut raw = Vec::new();
        for item in [
            b"api=1".as_slice(),
            b"flag".as_slice(),
            b"empty=".as_slice(),
            b"bin=\x00\xff".as_slice(),
        ] {
            raw.push(item.len() as u8);
            raw.extend_from_slice(item);
        }
        let (entries, truncated) = decode_txt_rdata(&raw);
        assert!(!truncated);
        assert_eq!(entries.len(), 4);
        assert_eq!(entries[0].key, "api");
        assert_eq!(entries[0].value.as_deref(), Some("1"));
        assert!(!entries[0].is_flag);
        assert!(!entries[0].is_binary);

        assert_eq!(entries[1].key, "flag");
        assert_eq!(entries[1].value, None);
        assert!(entries[1].is_flag);

        assert_eq!(entries[2].key, "empty");
        assert_eq!(entries[2].value.as_deref(), Some(""));
        assert!(!entries[2].is_flag);

        assert_eq!(entries[3].key, "bin");
        assert_eq!(entries[3].value, None);
        assert!(entries[3].is_binary);
        assert_eq!(entries[3].value_hex.as_deref(), Some("00ff"));
    }

    #[test]
    fn detects_truncated_txt_rdata() {
        let raw = [5u8, b'a', b'=', b'1'];
        let (entries, truncated) = decode_txt_rdata(&raw);
        assert!(entries.is_empty());
        assert!(truncated);
    }

    #[test]
    fn sanitizes_control_characters_in_reason() {
        assert_eq!(sanitize_reason("ok\n\x1b[31m!"), "ok[31m!");
        assert_eq!(sanitize_reason("\n\t"), "unknown");
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn abi_offsets_match_libsynapse_mdns_header() {
        use std::mem::offset_of;
        assert_eq!(offset_of!(linux_ffi::SynapseMdnsRecord, instance), 0);
        assert_eq!(offset_of!(linux_ffi::SynapseMdnsRecord, service_type), 256);
        assert_eq!(offset_of!(linux_ffi::SynapseMdnsRecord, domain), 512);
        assert_eq!(offset_of!(linux_ffi::SynapseMdnsRecord, host), 768);
        assert_eq!(offset_of!(linux_ffi::SynapseMdnsRecord, address), 1024);
        assert_eq!(offset_of!(linux_ffi::SynapseMdnsRecord, port), 1072);
        assert_eq!(offset_of!(linux_ffi::SynapseMdnsRecord, interface_index), 1076);
        assert_eq!(offset_of!(linux_ffi::SynapseMdnsRecord, family), 1080);
        assert_eq!(offset_of!(linux_ffi::SynapseMdnsRecord, txt_count), 1088);
        assert_eq!(offset_of!(linux_ffi::SynapseMdnsRecord, txt_bytes), 1096);
        assert_eq!(offset_of!(linux_ffi::SynapseMdnsRecord, txt), 1104);
        assert_eq!(offset_of!(linux_ffi::SynapseMdnsRecord, txt_truncated), 66_639);

        assert_eq!(offset_of!(linux_ffi::SynapseMdnsBrowseReport, available), 0);
        assert_eq!(offset_of!(linux_ffi::SynapseMdnsBrowseReport, limited), 1);
        assert_eq!(offset_of!(linux_ffi::SynapseMdnsBrowseReport, observations), 8);
        assert_eq!(offset_of!(linux_ffi::SynapseMdnsBrowseReport, resolver_failures), 16);
        assert_eq!(offset_of!(linux_ffi::SynapseMdnsBrowseReport, reason), 24);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn reports_missing_library_explicitly() {
        let report = linux_ffi::browse_with_library(
            "_synapse-lie._tcp",
            None,
            500,
            Some("/nonexistent/libsynapse-mdns.so.1"),
        );
        assert!(!report.available);
        assert_eq!(report.api_major, None);
        assert_eq!(report.reason, "library-unavailable");
        assert!(report.records.is_empty());
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn probes_real_api_major_and_refuses_wrong_major_without_avahi() {
        if let Ok(valid_so) = std::env::var("PARANOID_IDE_TEST_SYNAPSE_MDNS_LIB") {
            if !valid_so.trim().is_empty() {
                assert_eq!(linux_ffi::probe_api_major(valid_so.trim()), Ok(1));
            }
        }
        if let Ok(wrong_so) = std::env::var("PARANOID_IDE_TEST_SYNAPSE_MDNS_WRONG_LIB") {
            if !wrong_so.trim().is_empty() {
                let report = linux_ffi::browse_with_library(
                    "_synapse-lie._tcp",
                    None,
                    500,
                    Some(wrong_so.trim()),
                );
                assert!(!report.available);
                assert_eq!(report.reason, "wrong-api-major");
                assert_ne!(report.api_major, Some(1));
            }
        }
    }
}
