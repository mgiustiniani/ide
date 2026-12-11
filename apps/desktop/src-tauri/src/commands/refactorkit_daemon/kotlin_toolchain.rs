use std::ffi::OsStr;
use std::fs::{self, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::app_config::{ensure_parent_dir, ide_home_dir, user_home_dir};

mod repository;

const MAX_SETTINGS_BYTES: u64 = 512 * 1024;
static NEXT_TEMP_FILE: AtomicU64 = AtomicU64::new(0);

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct KotlinCompilerSettings {
    compiler_jar: PathBuf,
    compiler_classpath: Vec<PathBuf>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    formatter_jar: Option<PathBuf>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    verified_repository: Option<PathBuf>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    verified_shared_gradle_cache: Option<PathBuf>,
}

fn usable_jar(path: &Path) -> bool {
    path.is_absolute()
        && path.extension() == Some(OsStr::new("jar"))
        && path
            .to_str()
            .is_some_and(|path| path.len() <= 4096 && !path.chars().any(char::is_control))
        && path.is_file()
}

impl KotlinCompilerSettings {
    fn validate(&self) -> Result<(), String> {
        if let Some(repository) = &self.verified_repository {
            let discovery = match &self.verified_shared_gradle_cache {
                Some(shared) => repository::discover_split_gradle(repository, shared),
                None => repository::discover(repository),
            };
            let verified = discovery.map_err(|message| {
                format!("{message} Restore the repository files or load the Kotlin compiler again in Settings → Languages.")
            })?;
            if self.compiler_jar != verified.compiler_jar
                || self.compiler_classpath != verified.compiler_classpath
            {
                return Err("Kotlin compiler paths differ from the verified repository. Load the artifacts again in Settings → Languages.".into());
            }
            return Ok(());
        }
        if self.verified_shared_gradle_cache.is_some() {
            return Err(
                "Load a verified local Gradle cache before saving a shared cache configuration."
                    .into(),
            );
        }
        if !usable_jar(&self.compiler_jar)
            || !(1..=64).contains(&self.compiler_classpath.len())
            || !self.compiler_classpath.iter().all(|path| usable_jar(path))
        {
            return Err("Choose an existing absolute Kotlin compiler JAR and up to 64 existing absolute dependency JARs.".into());
        }
        Ok(())
    }

    pub(super) fn toolchain(&self, sdk: &Path) -> Result<Value, String> {
        self.validate()?;
        Ok(
            json!({"jdkHome": sdk, "compilerJar": self.compiler_jar, "compilerClasspath": self.compiler_classpath}),
        )
    }

    pub(super) fn from_environment(compiler: &OsStr, classpath: &OsStr) -> Self {
        Self {
            compiler_jar: PathBuf::from(compiler),
            compiler_classpath: std::env::split_paths(classpath).take(65).collect(),
            formatter_jar: None,
            verified_repository: None,
            verified_shared_gradle_cache: None,
        }
    }
}

pub(super) fn formatter_jar() -> Result<PathBuf, String> {
    load()?
        .and_then(|settings| settings.formatter_jar)
        .filter(|path| usable_jar(path))
        .ok_or_else(|| {
            "Choose the standalone KtLint 1.5.0 JAR in Settings → Languages to format Kotlin."
                .into()
        })
}

fn settings_path() -> Result<PathBuf, String> {
    Ok(ide_home_dir()?.join("kotlin-compiler.json"))
}

pub(super) fn load() -> Result<Option<KotlinCompilerSettings>, String> {
    let file = match fs::File::open(settings_path()?) {
        Ok(file) => file,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err("Kotlin compiler settings could not be read.".into()),
    };
    let mut bytes = Vec::new();
    file.take(MAX_SETTINGS_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "Kotlin compiler settings could not be read.")?;
    if bytes.len() as u64 > MAX_SETTINGS_BYTES {
        return Err("Kotlin compiler settings exceed the size limit.".into());
    }
    serde_json::from_slice(&bytes).map_err(|_| "Kotlin compiler settings are invalid.".into())
}

fn save(settings: Option<KotlinCompilerSettings>) -> Result<(), String> {
    save_to_path(&settings_path()?, settings)
}

fn save_to_path(path: &Path, settings: Option<KotlinCompilerSettings>) -> Result<(), String> {
    if let Some(settings) = &settings {
        settings.validate()?;
        if settings
            .formatter_jar
            .as_ref()
            .is_some_and(|path| !usable_jar(path))
        {
            return Err("Choose an existing absolute path to the standalone KtLint JAR.".into());
        }
    }
    ensure_parent_dir(path)?;
    let bytes = serde_json::to_vec_pretty(&settings)
        .map_err(|_| "Kotlin compiler settings are invalid.")?;
    if bytes.len() as u64 > MAX_SETTINGS_BYTES {
        return Err("Kotlin compiler settings exceed the size limit.".into());
    }
    let temporary = path.with_file_name(format!(
        ".kotlin-compiler-{}-{}.tmp",
        std::process::id(),
        NEXT_TEMP_FILE.fetch_add(1, Ordering::Relaxed)
    ));
    let mut file = OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(&temporary)
        .map_err(|_| "Kotlin compiler settings could not be saved.")?;
    let written = file.write_all(&bytes).and_then(|_| file.sync_all());
    drop(file);
    if written.and_then(|_| fs::rename(&temporary, path)).is_err() {
        let _ = fs::remove_file(&temporary);
        return Err("Kotlin compiler settings could not be saved.".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn discover_kotlin_compiler(
    window: tauri::WebviewWindow,
    repository: Option<PathBuf>,
) -> Result<KotlinCompilerSettings, String> {
    if window.label() != "main" {
        return Err("Kotlin compiler settings require the main workspace window.".into());
    }
    crate::commands::blocking::run(move || {
        let gradle_shared_cache = std::env::var_os("GRADLE_RO_DEP_CACHE").map(PathBuf::from);
        if let Some(repository) = repository {
            return repository::discover_selected(&repository, gradle_shared_cache.as_deref());
        }
        let home = user_home_dir();
        let gradle_home = std::env::var_os("GRADLE_USER_HOME").map(PathBuf::from);
        repository::discover_local(
            home.as_deref(),
            gradle_home.as_deref(),
            gradle_shared_cache.as_deref(),
        )
    })
    .await
}

#[tauri::command]
pub async fn read_kotlin_compiler_settings(
    window: tauri::WebviewWindow,
) -> Result<Option<KotlinCompilerSettings>, String> {
    if window.label() != "main" {
        return Err("Kotlin compiler settings require the main workspace window.".into());
    }
    crate::commands::blocking::run(load).await
}

#[tauri::command]
pub async fn save_kotlin_compiler_settings(
    window: tauri::WebviewWindow,
    settings: Option<KotlinCompilerSettings>,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Kotlin compiler settings require the main workspace window.".into());
    }
    crate::commands::blocking::run(move || save(settings)).await
}
