use super::{source, staging, DEADLINE};
use crate::commands::git_diff_review::process::capture_output_cancelable;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Instant;

struct Fixture(PathBuf);
impl Fixture {
    fn new() -> Self {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        let path = std::env::temp_dir().join(format!("ide-real-clone-{}-{id}", std::process::id()));
        fs::create_dir(&path).unwrap();
        Self(path.canonicalize().unwrap())
    }

    fn source(&self) -> PathBuf {
        let source = self.0.join("source");
        fs::create_dir(&source).unwrap();
        git(&source, &["init", "--quiet"]);
        fs::write(source.join("README.md"), "# Clone fixture\n").unwrap();
        git(&source, &["add", "README.md"]);
        git(
            &source,
            &[
                "-c",
                "user.name=Clone Test",
                "-c",
                "user.email=clone@example.invalid",
                "commit",
                "--quiet",
                "-m",
                "Exact source",
            ],
        );
        source
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn git(path: &Path, args: &[&str]) {
    assert!(Command::new("git")
        .env_clear()
        .env("PATH", std::env::var_os("PATH").unwrap())
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .current_dir(path)
        .args(args)
        .status()
        .unwrap()
        .success());
}

#[test]
fn clone_publishes_real_checkout_without_replacing_a_late_destination() {
    let fixture = Fixture::new();
    let root = &fixture.0;
    let source = source::RepositorySource::parse(fixture.source().to_str().unwrap()).unwrap();
    let identity = staging::directory_identity(root).unwrap();
    for (name, conflict) in [("clone-conflict", true), ("clone-ready", false)] {
        let stage = staging::CloneStage::create(root, identity, name).unwrap();
        let output = capture_output_cancelable(
            &mut source.command(&stage.directory()),
            Instant::now() + DEADLINE,
            || false,
        )
        .unwrap();
        assert!(output.status.success());
        assert!(!root.join(name).exists());
        if conflict {
            fs::create_dir(root.join(name)).unwrap();
            fs::write(root.join(name).join("other.txt"), "preserve this").unwrap();
            assert!(stage
                .publish(root, identity, name)
                .unwrap_err()
                .contains("already exists"));
            assert_eq!(
                fs::read_to_string(root.join(name).join("other.txt")).unwrap(),
                "preserve this"
            );
        } else {
            stage.publish(root, identity, name).unwrap();
            assert_eq!(
                fs::read_to_string(root.join(name).join("README.md")).unwrap(),
                "# Clone fixture\n"
            );
            assert!(root.join(name).join(".git").is_dir());
        }
        drop(stage);
        assert!(fs::read_dir(root).unwrap().all(|entry| !entry
            .unwrap()
            .file_name()
            .to_string_lossy()
            .starts_with(".ide-clone-")));
    }
}

#[test]
fn rejects_external_helpers_credentials_and_path_traversal() {
    for source in [
        "ext::sh -c whoami",
        "https://u:pw@example.com/repo",
        "https://example.com/repo?token=abc",
        "http://example.com/repo",
        "ssh://-oProxyCommand@example.com/repo",
        "relative/path",
    ] {
        assert!(source::RepositorySource::parse(source).is_err(), "{source}");
    }
    for directory in ["", "..", "/absolute", "a/b", "a\\b", "a\nb"] {
        assert!(
            source::validate_directory_name(directory).is_err(),
            "{directory}"
        );
    }
    assert!(source::validate_directory_name("Progetto è").is_ok());
    for source in [
        "https://example.com/repo.git",
        "git@example.com:org/repo.git",
        "http://127.0.0.1:8000/archive.git",
    ] {
        assert!(source::RepositorySource::parse(source).is_ok(), "{source}");
    }
}

#[test]
fn cancelled_or_retired_selection_cannot_publish() {
    use super::super::{workspace_authority_revision, WorkspaceFolderSelectionState};
    let state = WorkspaceFolderSelectionState::default();
    let fixture = Fixture::new();
    let root = fixture.0.clone();
    let identity = staging::directory_identity(&root).unwrap();
    let revision = workspace_authority_revision();
    let ticket = state
        .begin()
        .unwrap()
        .retain_clone_parent(root, revision, identity)
        .unwrap();
    let job = state.begin_clone(&ticket, revision).unwrap();
    assert!(state.begin().is_err());
    state.retire_document();
    assert!(job.cancelled());
    assert!(job
        .publish(|| panic!("retired clone attempted publication"))
        .is_err());
    drop(job);
    assert!(state.take(&ticket, revision).is_err());
    assert!(state.begin().is_ok());
}
