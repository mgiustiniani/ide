use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::Path;

use super::WorkspaceMarker;

/// Publish a marker without writing through an existing filesystem link.
pub(super) fn write_marker(path: &Path, marker: &WorkspaceMarker) -> Result<(), String> {
    let parent = path.parent().ok_or("Workspace marker has no directory.")?;
    let mut nonce = [0_u8; 16];
    getrandom::fill(&mut nonce).map_err(|_| "Cannot prepare the workspace marker.")?;
    let suffix: String = nonce.iter().map(|byte| format!("{byte:02x}")).collect();
    let temporary = parent.join(format!(".workspace-{suffix}.tmp"));
    let content = serde_json::to_vec_pretty(marker)
        .map_err(|error| format!("Cannot serialize the workspace marker: {error}"))?;

    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temporary)
        .map_err(|error| format!("Cannot prepare the workspace marker: {error}"))?;
    let result = (|| {
        if let Ok(metadata) = fs::symlink_metadata(path) {
            file.set_permissions(metadata.permissions())?;
        }
        file.write_all(&content)?;
        file.sync_all()?;
        drop(file);
        fs::rename(&temporary, path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(temporary);
    }
    result.map_err(|error| format!("Cannot write the workspace marker: {error}"))
}
