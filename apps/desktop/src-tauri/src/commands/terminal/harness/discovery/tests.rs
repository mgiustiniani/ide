use super::*;
use std::fs;
use std::os::unix::fs::{symlink, PermissionsExt};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};

struct Scratch {
    root: PathBuf,
    workspace: PathBuf,
    installed: PathBuf,
}

impl Scratch {
    fn new() -> Self {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let root = std::env::temp_dir().join(format!(
            "ide-harness-discovery-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&root).unwrap();
        let root = root.canonicalize().unwrap();
        let workspace = root.join("workspace");
        let installed = root.join("installed");
        fs::create_dir(&workspace).unwrap();
        fs::create_dir(&installed).unwrap();
        Self {
            root,
            workspace,
            installed,
        }
    }

    fn search_path(&self) -> &OsStr {
        self.installed.as_os_str()
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

fn executable(path: &Path) {
    fs::write(path, b"fixture").unwrap();
    fs::set_permissions(path, fs::Permissions::from_mode(0o700)).unwrap();
}

#[test]
fn excludes_workspace_executables_and_aliases_to_them() {
    let fixture = Scratch::new();
    let inside = fixture.workspace.join("codex");
    let alias = fixture.installed.join("codex");
    executable(&inside);
    symlink(&inside, &alias).unwrap();
    let discover = |directory: &Path| {
        Executable::find(TerminalHarness::Codex, &fixture.workspace, directory.as_os_str())
    };
    assert!(discover(&fixture.workspace).is_none());
    assert!(discover(&fixture.installed).is_none());
    assert!(discover(Path::new(".")).is_none());
    fs::rename(&inside, &alias).unwrap();
    let accepted = discover(&fixture.installed).unwrap();
    assert_eq!(Path::new(&accepted.path), alias);
}

#[test]
fn advertises_the_registered_conversation_operations_only() {
    let fixture = Scratch::new();
    for binary in ["pi", "codex", "agy"] {
        executable(&fixture.installed.join(binary));
    }
    let entries = HarnessCatalog::default()
        .refresh(&fixture.workspace, fixture.search_path())
        .unwrap();
    let entries = serde_json::to_value(entries).unwrap();
    assert_eq!(
        entries,
        serde_json::json!([
            {"id":"pi", "label":"Pi", "discoveryId":"1"},
            {"id":"codex", "label":"Codex", "discoveryId":"2",
             "conversationHistory":true, "conversationFollowUp":true, "conversationStart":true},
            {"id":"antigravity", "label":"Antigravity", "discoveryId":"3"},
            {"id":"pi-local-model", "label":"Pi with a local model", "discoveryId":"4",
             "configuration":"local-model"}
        ])
    );
}

#[test]
fn keeps_unchanged_identities_and_retires_them_when_the_owner_changes() {
    let fixture = Scratch::new();
    let mut catalog = HarnessCatalog::default();
    executable(&fixture.installed.join("pi"));
    let first = catalog
        .refresh(&fixture.workspace, fixture.search_path())
        .unwrap();
    let later = catalog
        .refresh(&fixture.workspace, fixture.search_path())
        .unwrap();
    assert_eq!(first.len(), 2);
    assert_eq!(first[0].discovery_id, later[0].discovery_id);
    assert_eq!(first[1].discovery_id, later[1].discovery_id);
    assert_ne!(first[0].discovery_id, first[1].discovery_id);
    assert!(catalog
        .resolve(
            TerminalHarness::PiLocalModel,
            &first[0].discovery_id,
            &fixture.workspace,
            fixture.search_path()
        )
        .is_err());
    catalog.clear();
    let after_clear = catalog
        .refresh(&fixture.workspace, fixture.search_path())
        .unwrap();
    assert_ne!(first[0].discovery_id, after_clear[0].discovery_id);
    assert!(catalog
        .resolve(
            TerminalHarness::Pi,
            &first[0].discovery_id,
            &fixture.workspace,
            fixture.search_path()
        )
        .is_err());
}

#[test]
fn refuses_replaced_and_modified_executables_until_refreshed() {
    let fixture = Scratch::new();
    let mut catalog = HarnessCatalog::default();
    let codex = fixture.installed.join("codex");
    let replacement = fixture.installed.join("codex-next");
    executable(&codex);
    executable(&replacement);
    let initial = catalog
        .refresh(&fixture.workspace, fixture.search_path())
        .unwrap();
    fs::rename(replacement, &codex).unwrap();
    let resolve = |catalog: &HarnessCatalog, id: &str| {
        catalog.resolve(
            TerminalHarness::Codex,
            id,
            &fixture.workspace,
            fixture.search_path(),
        )
    };
    assert_eq!(
        resolve(&catalog, &initial[0].discovery_id).unwrap_err(),
        STALE_DISCOVERY
    );
    let refreshed = catalog
        .refresh(&fixture.workspace, fixture.search_path())
        .unwrap();
    assert_ne!(refreshed[0].discovery_id, initial[0].discovery_id);
    assert!(resolve(&catalog, &initial[0].discovery_id).is_err());
    assert_eq!(
        Path::new(&resolve(&catalog, &refreshed[0].discovery_id).unwrap()),
        codex
    );
    fs::write(&codex, b"updated fixture").unwrap();
    assert!(resolve(&catalog, &refreshed[0].discovery_id).is_err());
    fs::remove_file(&codex).unwrap();
    assert!(catalog
        .refresh(&fixture.workspace, fixture.search_path())
        .unwrap()
        .is_empty());
}
