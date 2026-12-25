use super::super::tests::temp_dir;
use super::super::WorkspaceMarker;
use super::*;

#[test]
fn folder_choices_are_single_use_and_match_the_original_workspace_revision() {
    let state = WorkspaceFolderSelectionState::default();
    let picker = state.begin().unwrap();
    assert!(state.begin().is_err());
    let root = temp_dir("ide-folder-choice");
    let first = picker.retain(root.clone(), 42).unwrap();
    assert!(state.take("unrelated", 42).is_err());
    assert_eq!(state.take(&first, 42).unwrap(), root);
    assert!(state.take(&first, 42).is_err());

    let second = state.begin().unwrap().retain(root.clone(), 42).unwrap();
    state.discard(&first).unwrap();
    assert!(state.take(&second, 43).is_err());
    assert!(state.take(&second, 42).is_err());
    fs::remove_dir(root).unwrap();
}

#[test]
fn cancellation_and_document_retirement_do_not_leave_a_folder_choice() {
    let state = WorkspaceFolderSelectionState::default();
    let root = temp_dir("ide-folder-retirement");
    let first = state.begin().unwrap().retain(root.clone(), 1).unwrap();
    drop(state.begin().unwrap());
    assert!(state.take(&first, 1).is_err());

    let picker = state.begin().unwrap();
    state.retire_document();
    assert!(picker.retain(root.clone(), 1).is_err());
    let next = state.begin().unwrap().retain(root.clone(), 1).unwrap();
    state.discard(&next).unwrap();
    assert!(state.take(&next, 1).is_err());
    fs::remove_dir(root).unwrap();
}

#[test]
fn folder_registration_adds_a_new_root_and_preserves_a_registered_origin() {
    let fixture = temp_dir("ide-folder-registration");
    let origin = fixture.join("origin");
    let chosen = fixture.join("chosen");
    let registry_path = fixture.join("workspaces.json");
    fs::create_dir(&origin).unwrap();
    fs::create_dir(&chosen).unwrap();
    let origin_info = ensure_workspace_at(&origin, &registry_path).unwrap();
    fs::write(chosen.join("Main.java"), "class Main {}").unwrap();

    verify_folder_registration(&chosen, &registry_path).unwrap();
    assert!(!chosen.join(WORKSPACE_MARKER_FOLDER).exists());
    let opened = register_selected_folder(&chosen, &registry_path, |root| {
        assert_eq!(root, chosen);
        Ok(())
    })
    .unwrap();
    let registry = read_registry_at(&registry_path).unwrap();
    assert_eq!(
        registry.current_workspace_id.as_deref(),
        Some(opened.id.as_str())
    );
    assert!(registry.workspaces.contains(&origin_info));
    assert_eq!(
        fs::read_to_string(chosen.join("Main.java")).unwrap(),
        "class Main {}"
    );

    let reopened = register_selected_folder(&chosen, &registry_path, |_| Ok(())).unwrap();
    assert_eq!(reopened.id, opened.id);
    assert_eq!(
        read_registry_at(&registry_path).unwrap().workspaces.len(),
        2
    );
    fs::remove_dir_all(fixture).unwrap();
}

#[test]
fn copied_and_malformed_markers_preserve_both_folders_and_the_registry() {
    let fixture = temp_dir("ide-folder-copied-marker");
    let origin = fixture.join("origin");
    let chosen = fixture.join("chosen");
    let registry_path = fixture.join("workspaces.json");
    fs::create_dir(&origin).unwrap();
    fs::create_dir_all(chosen.join(WORKSPACE_MARKER_FOLDER)).unwrap();
    ensure_workspace_at(&origin, &registry_path).unwrap();
    let marker = Path::new(WORKSPACE_MARKER_FOLDER).join(WORKSPACE_MARKER_FILE);
    let original = fs::read(origin.join(&marker)).unwrap();
    let registry = fs::read(&registry_path).unwrap();

    for rejected_marker in [original.as_slice(), b"{ malformed"] {
        fs::write(chosen.join(&marker), rejected_marker).unwrap();
        let result = register_selected_folder(&chosen, &registry_path, |_| {
            panic!("a conflicting or invalid marker granted workspace authority")
        });
        assert!(result.is_err());
        assert_eq!(fs::read(chosen.join(&marker)).unwrap(), rejected_marker);
        assert_eq!(fs::read(origin.join(&marker)).unwrap(), original);
        assert_eq!(fs::read(&registry_path).unwrap(), registry);
    }
    fs::remove_dir_all(fixture).unwrap();
}

#[test]
fn writing_a_marker_replaces_the_link_without_mutating_other_files() {
    let fixture = temp_dir("ide-folder-marker-link");
    let chosen = fixture.join("chosen");
    let registry_path = fixture.join("workspaces.json");
    fs::create_dir_all(chosen.join(WORKSPACE_MARKER_FOLDER)).unwrap();
    let original = fixture.join("other-workspace.json");
    let marker = WorkspaceMarker {
        id: "folder".into(),
        path: "old-location".into(),
        name: "Original marker".into(),
        created_at: "2026-01-01T00:00:00Z".into(),
        updated_at: "2026-01-01T00:00:00Z".into(),
    };
    let bytes = serde_json::to_vec(&marker).unwrap();
    fs::write(&original, &bytes).unwrap();
    let marker_path = chosen
        .join(WORKSPACE_MARKER_FOLDER)
        .join(WORKSPACE_MARKER_FILE);
    fs::hard_link(&original, &marker_path).unwrap();

    register_selected_folder(&chosen, &registry_path, |_| Ok(())).unwrap();
    assert_eq!(fs::read(original).unwrap(), bytes);
    assert_eq!(read_marker_at(&marker_path).unwrap().name, "chosen");
    fs::remove_dir_all(fixture).unwrap();
}
