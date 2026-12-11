use std::fs::{self, File};
use std::io::{self, Read};
use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

use super::{usable_jar, KotlinCompilerSettings};

const MAX_ARTIFACT_BYTES: u64 = 256 * 1024 * 1024;
const GRADLE_ARTIFACTS: &str = "caches/modules-2/files-2.1";
const GRADLE_SHARED_ARTIFACTS: &str = "modules-2/files-2.1";

struct Artifact {
    group: &'static str,
    name: &'static str,
    version: &'static str,
    gradle_hash: &'static str,
    sha256: &'static str,
}

// Exact compiler and dependencies qualified by RefactorKit for Kotlin 2.0.21.
#[rustfmt::skip]
const ARTIFACTS: &[Artifact] = &[
    Artifact { group: "org.jetbrains.kotlin", name: "kotlin-compiler-embeddable", version: "2.0.21",
        gradle_hash: "79346ed53db48b18312a472602eb5c057070c54d", sha256: "9fa8cdd1de0dccffe154c997d423ec6b5f53cd6d9177e3a77a9b0de03fb1bc81" },
    Artifact { group: "org.jetbrains.kotlin", name: "kotlin-stdlib", version: "2.0.21",
        gradle_hash: "618b539767b4899b4660a83006e052b63f1db551", sha256: "f31cc53f105a7e48c093683bbd5437561d1233920513774b470805641bedbc09" },
    Artifact { group: "org.jetbrains.kotlin", name: "kotlin-script-runtime", version: "2.0.21",
        gradle_hash: "c9b044380ad41f89aa89aa896c2d32a8c0b2129d", sha256: "9c111f8d08ade455566272d561921adc2b2cb6b7a4ccee38d9829c5e3a1ca6a3" },
    Artifact { group: "org.jetbrains.kotlin", name: "kotlin-reflect", version: "1.6.10",
        gradle_hash: "1cbe9c92c12a94eea200d23c2bbaedaf3daf5132", sha256: "3277ac102ae17aad10a55abec75ff5696c8d109790396434b496e75087854203" },
    Artifact { group: "org.jetbrains.kotlin", name: "kotlin-daemon-embeddable", version: "2.0.21",
        gradle_hash: "c9e933b23287de9b5a17e2116b4657bb91aea72c", sha256: "b1a0a73c5022f8dd05a638c6b76b2bd7361818a1f3860ff2644133b1dd2bdb03" },
    Artifact { group: "org.jetbrains.intellij.deps", name: "trove4j", version: "1.0.20200330",
        gradle_hash: "3afb14d5f9ceb459d724e907a21145e8ff394f02", sha256: "c5fd725bffab51846bf3c77db1383c60aaaebfe1b7fe2f00d23fe1b7df0a439d" },
    Artifact { group: "org.jetbrains.kotlinx", name: "kotlinx-coroutines-core-jvm", version: "1.6.4",
        gradle_hash: "2c997cd1c0ef33f3e751d3831929aeff1390cb30", sha256: "c24c8bb27bb320c4a93871501a7e5e0c61607638907b197aef675513d4c820be" },
    Artifact { group: "org.jetbrains", name: "annotations", version: "13.0",
        gradle_hash: "919f0dfe192fb4e063e7dacadee7f8bb9a2672a9", sha256: "ace2a10dc8e2d5fd34925ecac03e4988b2c0f851650c94b8cef49ba1bd111478" },
];

fn artifact_path(root: &Path, gradle: bool, artifact: &Artifact, filename: &str) -> PathBuf {
    if gradle {
        root.join(artifact.group)
            .join(artifact.name)
            .join(artifact.version)
            .join(artifact.gradle_hash)
            .join(filename)
    } else {
        root.join(artifact.group.replace('.', "/"))
            .join(artifact.name)
            .join(artifact.version)
            .join(filename)
    }
}

fn resolve_artifact(
    root: &Path,
    gradle: bool,
    shared_cache: Option<&Path>,
    artifact: &Artifact,
) -> Result<PathBuf, String> {
    let filename = format!("{}-{}.jar", artifact.name, artifact.version);
    let locate = |base: &Path| fs::canonicalize(artifact_path(base, gradle, artifact, &filename));
    let (located, selected_root) = match (locate(root), shared_cache) {
        (Err(error), Some(shared)) if error.kind() == io::ErrorKind::NotFound => {
            (locate(shared), shared)
        }
        (value, _) => (value, root),
    };
    let path = located.map_err(|error| {
        if error.kind() == io::ErrorKind::NotFound {
            format!("Compiler artifact {filename} is missing.")
        } else {
            format!("Compiler artifact {filename} cannot be read.")
        }
    })?;
    if !path.starts_with(selected_root) || !usable_jar(&path) {
        return Err(format!(
            "Compiler artifact {filename} must be a JAR inside the selected repository."
        ));
    }
    let file =
        File::open(&path).map_err(|_| format!("Compiler artifact {filename} cannot be read."))?;
    let mut sha256 = Sha256::new();
    let bytes = io::copy(&mut file.take(MAX_ARTIFACT_BYTES + 1), &mut sha256)
        .map_err(|_| format!("Compiler artifact {filename} cannot be read."))?;
    if bytes > MAX_ARTIFACT_BYTES || format!("{:x}", sha256.finalize()) != artifact.sha256 {
        return Err(format!(
            "Compiler artifact {filename} does not match the supported Kotlin toolchain."
        ));
    }
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::{
        artifact_path, discover, discover_local, ARTIFACTS, GRADLE_ARTIFACTS,
        GRADLE_SHARED_ARTIFACTS,
    };
    use crate::commands::refactorkit_daemon::kotlin_toolchain::{
        save_to_path, KotlinCompilerSettings,
    };
    use std::{fs, path::PathBuf, time::SystemTime};

    #[test]
    #[ignore = "requires a local Maven repository or Gradle cache with the verified Kotlin 2.0.21 compiler"]
    fn repository_settings_refuse_replaced_jars_before_save_and_use() {
        let official = discover(&PathBuf::from(
            std::env::var_os("IDE_KOTLIN_TEST_ARTIFACT_REPOSITORY").unwrap(),
        ))
        .unwrap();
        let official_paths =
            std::iter::once(&official.compiler_jar).chain(&official.compiler_classpath);
        let nonce = SystemTime::now()
            .duration_since(SystemTime::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let scratch = std::env::temp_dir().join(format!(
            "ide-kotlin-settings-{}-{nonce}",
            std::process::id()
        ));
        for (name, cache_path) in [
            ("maven", None),
            ("gradle", Some(GRADLE_ARTIFACTS)),
            ("shared-gradle", Some(GRADLE_SHARED_ARTIFACTS)),
        ] {
            let repository = scratch.join(name);
            let artifacts_root = repository.join(cache_path.unwrap_or(""));
            for (artifact, original) in ARTIFACTS.iter().zip(official_paths.clone()) {
                let path = artifact_path(
                    &artifacts_root,
                    cache_path.is_some(),
                    artifact,
                    original.file_name().unwrap().to_str().unwrap(),
                );
                fs::create_dir_all(path.parent().unwrap()).unwrap();
                fs::copy(original, path).unwrap();
            }
            let loaded = discover(&repository).unwrap();
            if cache_path == Some(GRADLE_SHARED_ARTIFACTS) {
                let fallback = discover_local(Some(&scratch), None, Some(&repository)).unwrap();
                assert_eq!(fallback.compiler_jar, loaded.compiler_jar);
                assert_eq!(fallback.compiler_classpath, loaded.compiler_classpath);
            }
            assert_eq!(
                loaded.verified_repository.as_deref(),
                Some(repository.canonicalize().unwrap().as_path())
            );
            let dependency = loaded.compiler_classpath.last().unwrap();
            let original = fs::read(dependency).unwrap();
            let settings_path = scratch.join(format!("{name}-compiler.json"));
            fs::write(dependency, b"replacement after discovery").unwrap();
            let error = save_to_path(&settings_path, Some(loaded.clone())).unwrap_err();
            assert!(
                error.contains("annotations-13.0.jar does not match"),
                "{error}"
            );
            assert!(!settings_path.exists());

            fs::write(dependency, &original).unwrap();
            save_to_path(&settings_path, Some(loaded.clone())).unwrap();
            let saved_bytes = fs::read(&settings_path).unwrap();
            let saved: KotlinCompilerSettings = serde_json::from_slice(&saved_bytes).unwrap();
            assert_eq!(saved.verified_repository, loaded.verified_repository);
            let toolchain = saved.toolchain(&repository).unwrap();
            assert!(toolchain.get("verifiedRepository").is_none());
            assert_eq!(
                toolchain["compilerClasspath"].as_array().unwrap().len(),
                ARTIFACTS.len() - 1
            );

            fs::write(dependency, b"replacement after saving").unwrap();
            let error = saved.toolchain(&repository).unwrap_err();
            assert!(
                error.contains("annotations-13.0.jar does not match"),
                "{error}"
            );
            assert!(save_to_path(&settings_path, Some(saved)).is_err());
            assert_eq!(fs::read(settings_path).unwrap(), saved_bytes);
            fs::remove_dir_all(repository).unwrap();
        }
        fs::remove_dir_all(scratch).unwrap();
    }
}

fn repository_directory(repository: &Path) -> Result<PathBuf, String> {
    if !repository.is_absolute() {
        return Err(
            "Enter an absolute Maven repository, Gradle user home, or shared Gradle cache path."
                .into(),
        );
    }
    fs::canonicalize(repository)
        .ok()
        .filter(|path| path.is_dir())
        .ok_or_else(|| "The selected Kotlin artifact repository is unavailable.".into())
}

fn artifact_directory(repository: &Path, location: &str) -> Result<PathBuf, String> {
    fs::canonicalize(repository.join(location))
        .ok()
        .filter(|path| path.is_dir() && path.starts_with(repository))
        .ok_or_else(|| "The Gradle artifact cache must be inside the selected directory.".into())
}

pub(super) fn discover(repository: &Path) -> Result<KotlinCompilerSettings, String> {
    let repository = repository_directory(repository)?;
    let gradle_cache = [GRADLE_ARTIFACTS, GRADLE_SHARED_ARTIFACTS]
        .into_iter()
        .find(|location| repository.join(location).is_dir());
    let root = match gradle_cache {
        Some(location) => artifact_directory(&repository, location)?,
        None => repository.clone(),
    };
    verified_compiler(repository, &root, gradle_cache.is_some(), None)
}

pub(super) fn discover_split_gradle(
    local: &Path,
    shared: &Path,
) -> Result<KotlinCompilerSettings, String> {
    let repository = repository_directory(local)?;
    let shared_repository = repository_directory(shared)?;
    let root = artifact_directory(&repository, GRADLE_ARTIFACTS)?;
    let shared_cache = artifact_directory(&shared_repository, GRADLE_SHARED_ARTIFACTS)?;
    let mut settings = verified_compiler(repository, &root, true, Some(&shared_cache))?;
    settings.verified_shared_gradle_cache = Some(shared_repository);
    Ok(settings)
}

pub(super) fn discover_selected(
    repository: &Path,
    shared: Option<&Path>,
) -> Result<KotlinCompilerSettings, String> {
    // A complete selected repository is sufficient even when the shared cache is unavailable.
    match (discover(repository), shared) {
        (Err(_), Some(shared)) if repository.join(GRADLE_ARTIFACTS).is_dir() => {
            discover_split_gradle(repository, shared)
        }
        (result, _) => result,
    }
}

fn verified_compiler(
    repository: PathBuf,
    root: &Path,
    gradle: bool,
    shared_cache: Option<&Path>,
) -> Result<KotlinCompilerSettings, String> {
    let mut paths = ARTIFACTS
        .iter()
        .map(|artifact| resolve_artifact(root, gradle, shared_cache, artifact));
    let compiler_jar = paths.next().expect("compiler artifact is listed first")?;
    let compiler_classpath = paths.collect::<Result<_, _>>()?;
    Ok(KotlinCompilerSettings {
        compiler_jar,
        compiler_classpath,
        formatter_jar: None,
        verified_repository: Some(repository),
        verified_shared_gradle_cache: None,
    })
}

pub(super) fn discover_local(
    home: Option<&Path>,
    gradle_home: Option<&Path>,
    gradle_shared_cache: Option<&Path>,
) -> Result<KotlinCompilerSettings, String> {
    let maven = home.map(|path| path.join(".m2").join("repository"));
    let gradle = gradle_home
        .filter(|path| path.is_absolute())
        .map(Path::to_path_buf)
        .or_else(|| home.map(|path| path.join(".gradle")));
    let mut failures = Vec::new();
    for (name, location, shared) in [
        ("Maven", maven.as_deref(), None),
        ("Gradle", gradle.as_deref(), gradle_shared_cache),
        ("Shared Gradle cache", gradle_shared_cache, None),
    ] {
        let Some(location) = location.filter(|path| path.is_absolute() && path.is_dir()) else {
            continue;
        };
        match discover_selected(location, shared) {
            Ok(compiler) => return Ok(compiler),
            Err(error) => failures.push(format!("{name} at {}. {error}", location.display())),
        }
    }
    let message = "No verified Kotlin 2.0.21 compiler was found in the local Maven or Gradle cache. Choose a populated repository or enter trusted compiler paths.";
    if failures.is_empty() {
        Err(message.into())
    } else {
        Err(format!("{message} {}", failures.join(" ")))
    }
}
