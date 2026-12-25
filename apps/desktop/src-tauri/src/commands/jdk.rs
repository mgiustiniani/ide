use std::collections::HashSet;
use std::env;
use std::ffi::OsStr;
use std::path::{Path, PathBuf};

pub(super) fn java_tools(home: &Path) -> (PathBuf, PathBuf) {
    let bin = home.join("bin");
    let suffix = env::consts::EXE_SUFFIX;
    (
        bin.join(format!("java{suffix}")),
        bin.join(format!("javac{suffix}")),
    )
}

pub(super) fn has_java_tools(home: &Path) -> bool {
    let (java, javac) = java_tools(home);
    java.is_file() && javac.is_file()
}

pub(super) fn automatic_homes() -> impl Iterator<Item = PathBuf> {
    let ide = env::var_os("IDE_JAVA_HOME");
    let java = env::var_os("JAVA_HOME");
    let path = env::var_os("PATH");
    homes([ide.as_deref(), java.as_deref()], path.as_deref())
}

pub(super) fn homes(
    configured: [Option<&OsStr>; 2],
    path: Option<&OsStr>,
) -> impl Iterator<Item = PathBuf> {
    let configured = configured.map(|home| home.map(PathBuf::from));
    let directories: Vec<_> = path.into_iter().flat_map(env::split_paths).collect();
    let mut seen = HashSet::new();
    configured
        .into_iter()
        .flatten()
        .chain(directories.into_iter().filter_map(home_on_path))
        .filter(move |home| seen.insert(home.clone()))
}

fn home_on_path(directory: PathBuf) -> Option<PathBuf> {
    if !directory.is_absolute() {
        return None;
    }
    let launcher = directory.join(format!("java{}", env::consts::EXE_SUFFIX));
    let java = launcher.canonicalize().ok()?;
    if !java.is_file() {
        return None;
    }
    let home = java.parent()?.parent()?;
    if has_java_tools(home) {
        return Some(home.to_path_buf());
    }
    // A JDK 8 launcher may resolve to the private JRE within the JDK.
    let jdk = home.parent()?;
    (home.file_name()? == "jre" && has_java_tools(jdk)).then(|| jdk.to_path_buf())
}
