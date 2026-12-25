use super::LocalModelProfile;
use serde::Deserialize;
use std::{
    collections::HashSet,
    fs::{self, File, OpenOptions},
    io::{ErrorKind, Read, Write},
    os::unix::fs::OpenOptionsExt,
    path::{Path, PathBuf},
    sync::LazyLock,
};

const LIMIT: usize = 16 * 1024;
const INVALID: &str = "Saved local model profiles are invalid. Existing data was preserved.";
static HIDDEN: LazyLock<regex::Regex> =
    LazyLock::new(|| regex::Regex::new(r"[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]").expect("fixed name pattern"));

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Document {
    version: u8,
    presets: Vec<Preset>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Preset {
    name: String,
    profile: LocalModelProfile,
}

fn validate(content: &str) -> Result<(), String> {
    if content.len() > LIMIT {
        return Err(INVALID.into());
    }
    let document: Document = serde_json::from_str(content).map_err(|_| INVALID)?;
    if document.version != 1 || document.presets.len() > 12 {
        return Err(INVALID.into());
    }
    let mut names = HashSet::new();
    for preset in document.presets {
        if preset.name.is_empty()
            || preset.name.trim() != preset.name
            || preset.name.encode_utf16().count() > 64
            || HIDDEN.is_match(&preset.name)
            || !names.insert(preset.name.to_lowercase())
            || preset.profile.validate().is_err()
        {
            return Err(INVALID.into());
        }
    }
    Ok(())
}

pub(super) fn read(path: &Path) -> Result<Option<String>, String> {
    let file = match OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
    {
        Ok(file) => file,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err("Cannot read saved local model profiles.".into()),
    };
    if !file.metadata().map_err(|_| INVALID)?.is_file() {
        return Err(INVALID.into());
    }
    let mut content = String::new();
    file.take((LIMIT + 1) as u64)
        .read_to_string(&mut content)
        .map_err(|_| INVALID)?;
    validate(&content)?;
    Ok(Some(content))
}

pub(super) fn write(path: &Path, expected: Option<&str>, content: &str) -> Result<(), String> {
    validate(content)?;
    let parent = path
        .parent()
        .ok_or("Cannot resolve the local model profile directory.")?;
    fs::create_dir_all(parent).map_err(|_| "Cannot create the local model profile directory.")?;
    let lock = OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(false)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path.with_extension("lock"))
        .map_err(|_| "Cannot open the local model profile lock.")?;
    if !lock
        .metadata()
        .map_err(|_| "Cannot inspect the local model profile lock.")?
        .is_file()
    {
        return Err("The local model profile lock is invalid.".into());
    }
    lock.try_lock()
        .map_err(|_| "Another operation is saving local model profiles. Try again.")?;
    if read(path)?.as_deref() != expected {
        return Err(
            "Saved profiles changed. Reopen this configuration to see the latest profiles.".into(),
        );
    }
    let temporary = TemporaryFile::create(path)?;
    temporary.publish(path, content)?;
    File::open(parent)
        .and_then(|directory| directory.sync_all())
        .map_err(|_| "Profiles were written, but their durable save could not be confirmed.".into())
}

struct TemporaryFile(PathBuf, File);

impl TemporaryFile {
    fn create(destination: &Path) -> Result<Self, String> {
        let mut nonce = [0; 16];
        getrandom::fill(&mut nonce)
            .map_err(|_| "Cannot create a local model profile save identity.")?;
        let path = destination.with_extension(format!("{:032x}.tmp", u128::from_le_bytes(nonce)));
        let file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&path)
            .map_err(|_| "Cannot start saving local model profiles.")?;
        Ok(Self(path, file))
    }

    fn publish(mut self, destination: &Path, content: &str) -> Result<(), String> {
        self.1
            .write_all(content.as_bytes())
            .and_then(|()| self.1.sync_all())
            .map_err(|_| "Cannot write local model profiles.")?;
        fs::rename(&self.0, destination).map_err(|_| "Cannot save local model profiles.".into())
    }
}

impl Drop for TemporaryFile {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const EMPTY: &str = r#"{"version":1,"presets":[]}"#;
    const PROFILE: &str = r#"{"version":1,"presets":[{"name":"Qwen","profile":{"port":9400,"modelId":"local/qwen","contextWindow":8192,"maxTokens":480}}]}"#;

    #[test]
    fn saves_bound_profiles_and_preserves_a_newer_or_invalid_document() {
        let mut nonce = [0; 16];
        getrandom::fill(&mut nonce).unwrap();
        let directory = std::env::temp_dir().join(format!(
            "ide-model-presets-{:032x}",
            u128::from_le_bytes(nonce)
        ));
        let file = directory.join("profiles.json");
        assert_eq!(read(&file).unwrap(), None);
        write(&file, None, PROFILE).unwrap();
        assert_eq!(read(&file).unwrap().as_deref(), Some(PROFILE));
        assert!(write(&file, None, EMPTY).is_err());
        assert!(write(
            &file,
            Some(PROFILE),
            r#"{"version":1,"presets":[],"trusted":true}"#
        )
        .is_err());
        assert_eq!(fs::read_to_string(&file).unwrap(), PROFILE);
        write(&file, Some(PROFILE), EMPTY).unwrap();
        assert_eq!(read(&file).unwrap().as_deref(), Some(EMPTY));
        let held = OpenOptions::new()
            .write(true)
            .open(file.with_extension("lock"))
            .unwrap();
        held.try_lock().unwrap();
        assert!(write(&file, Some(EMPTY), PROFILE).is_err());
        drop(held);
        assert_eq!(read(&file).unwrap().as_deref(), Some(EMPTY));
        fs::write(&file, "{").unwrap();
        assert!(write(&file, Some(EMPTY), PROFILE).is_err());
        assert_eq!(fs::read_to_string(&file).unwrap(), "{");
        assert!(fs::read_dir(&directory).unwrap().all(|entry| entry
            .unwrap()
            .path()
            .extension()
            .unwrap()
            != "tmp"));
        fs::remove_dir_all(directory).unwrap();
    }
}
