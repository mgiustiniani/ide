use std::ffi::OsStr;
use std::path::{Path, PathBuf};

use super::executable_name;

pub(super) fn resolve_jdk_home(requested: &str) -> Result<PathBuf, String> {
    let ide = std::env::var_os("IDE_JAVA_HOME");
    let java = std::env::var_os("JAVA_HOME");
    let path = std::env::var_os("PATH");
    resolve_from(requested, ide.as_deref(), java.as_deref(), path.as_deref())
}

fn resolve_from(
    requested: &str,
    ide: Option<&OsStr>,
    java: Option<&OsStr>,
    path: Option<&OsStr>,
) -> Result<PathBuf, String> {
    let mut candidates = Vec::new();
    if !requested.trim().is_empty() {
        candidates.push(PathBuf::from(requested));
    } else {
        candidates.extend([ide, java].into_iter().flatten().map(PathBuf::from));
        if let Some(path) = path {
            candidates.extend(std::env::split_paths(path).filter_map(path_jdk_home));
        }
    }
    candidates
        .into_iter()
        .filter_map(|candidate| candidate.canonicalize().ok())
        .find(|home| is_jdk(home))
        .ok_or_else(|| "A full JDK with java and javac is required for JDBC database tools.".into())
}

fn path_jdk_home(directory: PathBuf) -> Option<PathBuf> {
    let java = directory
        .join(executable_name("java"))
        .canonicalize()
        .ok()?;
    if !java.is_file() {
        return None;
    }
    Some(java.parent()?.parent()?.to_path_buf())
}

fn is_jdk(home: &Path) -> bool {
    home.join("bin").join(executable_name("java")).is_file()
        && home.join("bin").join(executable_name("javac")).is_file()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::sync::atomic::{AtomicU64, Ordering};

    static NEXT: AtomicU64 = AtomicU64::new(0);

    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            let id = NEXT.fetch_add(1, Ordering::Relaxed);
            let root =
                std::env::temp_dir().join(format!("ide-jdbc-jdk-{}-{id}", std::process::id()));
            fs::create_dir(&root).unwrap();
            Self(root)
        }
        fn runtime(&self, name: &str, compiler: bool) -> PathBuf {
            let home = self.0.join(name);
            let bin = home.join("bin");
            fs::create_dir_all(&bin).unwrap();
            fs::write(bin.join(executable_name("java")), b"").unwrap();
            if compiler {
                fs::write(bin.join(executable_name("javac")), b"").unwrap();
            }
            home.canonicalize().unwrap()
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn path_skips_an_incomplete_runtime_and_uses_the_next_full_jdk() {
        let fixture = Fixture::new();
        let runtime = fixture.runtime("runtime", false);
        let jdk = fixture.runtime("jdk", true);
        let path = std::env::join_paths([runtime.join("bin"), jdk.join("bin")]).unwrap();
        assert_eq!(resolve_from("", None, None, Some(&path)).unwrap(), jdk);
    }

    #[test]
    fn explicit_jdk_takes_precedence_and_invalid_explicit_selection_does_not_fall_back() {
        let fixture = Fixture::new();
        let explicit = fixture.runtime("explicit", true);
        let fallback = fixture.runtime("fallback", true);
        let path = std::env::join_paths([fallback.join("bin")]).unwrap();
        assert_eq!(
            resolve_from(explicit.to_str().unwrap(), None, None, Some(&path)).unwrap(),
            explicit
        );
        assert!(resolve_from(
            "/missing/explicit-jdk",
            None,
            Some(fallback.as_os_str()),
            Some(&path)
        )
        .is_err());
    }

    #[cfg(unix)]
    #[test]
    fn path_java_symlink_resolves_the_selected_jdk() {
        let fixture = Fixture::new();
        let jdk = fixture.runtime("jdk", true);
        let aliases = fixture.0.join("aliases");
        fs::create_dir(&aliases).unwrap();
        std::os::unix::fs::symlink(jdk.join("bin/java"), aliases.join("java")).unwrap();
        let path = std::env::join_paths([aliases]).unwrap();
        assert_eq!(resolve_from("", None, None, Some(&path)).unwrap(), jdk);
    }
}
