use std::ffi::OsStr;
use std::os::unix::fs::MetadataExt;
use std::path::Path;

use super::{HarnessCapability, TerminalHarness};

const HARNESSES: [TerminalHarness; 4] = [
    TerminalHarness::Pi,
    TerminalHarness::Codex,
    TerminalHarness::Antigravity,
    TerminalHarness::PiLocalModel,
];
const STALE_DISCOVERY: &str =
    "The selected agent executable changed. Refresh agents before starting it.";

#[derive(Debug, PartialEq, Eq)]
struct Executable {
    path: String,
    device: u64,
    inode: u64,
    mode: u32,
    length: u64,
    modified: (i64, i64),
    changed: (i64, i64),
}

impl Executable {
    fn find(id: TerminalHarness, workspace: &Path, search_path: &OsStr) -> Option<Self> {
        crate::commands::installed_agent::candidates(id.definition().executable, workspace, search_path)
            .find_map(|(path, metadata)| Self::from_path(&path, metadata))
    }

    fn from_path(path: &Path, metadata: std::fs::Metadata) -> Option<Self> {
        Some(Self {
            path: path.to_str()?.to_owned(),
            device: metadata.dev(),
            inode: metadata.ino(),
            mode: metadata.mode(),
            length: metadata.len(),
            modified: (metadata.mtime(), metadata.mtime_nsec()),
            changed: (metadata.ctime(), metadata.ctime_nsec()),
        })
    }
}

struct DiscoveredHarness {
    kind: TerminalHarness,
    discovery_id: String,
    executable: Executable,
}

#[derive(Default)]
pub(in crate::commands::terminal) struct HarnessCatalog {
    entries: Vec<DiscoveredHarness>,
    last_id: u64,
}

impl HarnessCatalog {
    pub(in crate::commands::terminal) fn clear(&mut self) {
        self.entries.clear();
    }

    pub(in crate::commands::terminal) fn refresh(
        &mut self,
        workspace: &Path,
        search_path: &OsStr,
    ) -> Result<Vec<HarnessCapability>, String> {
        let mut entries = Vec::new();
        let mut capabilities = Vec::new();
        let mut last_id = self.last_id;
        for kind in HARNESSES {
            let Some(executable) = Executable::find(kind, workspace, search_path) else {
                continue;
            };
            let discovery_id = if let Some(previous) = self
                .entries
                .iter()
                .find(|entry| entry.kind == kind && entry.executable == executable)
            {
                previous.discovery_id.clone()
            } else {
                last_id = last_id
                    .checked_add(1)
                    .ok_or("Terminal discovery identities are exhausted.")?;
                last_id.to_string()
            };
            let conversations = kind.conversations();
            capabilities.push(HarnessCapability {
                id: kind,
                label: kind.definition().label,
                configuration: kind.configuration(),
                discovery_id: discovery_id.clone(),
                conversation_history: conversations
                    .is_some_and(|provider| provider.has_history())
                    .then_some(true),
                conversation_follow_up: conversations
                    .is_some_and(|provider| provider.has_follow_up())
                    .then_some(true),
                conversation_start: conversations
                    .is_some_and(|provider| provider.has_start())
                    .then_some(true),
            });
            entries.push(DiscoveredHarness {
                kind,
                discovery_id,
                executable,
            });
        }
        self.entries = entries;
        self.last_id = last_id;
        Ok(capabilities)
    }

    pub(in crate::commands::terminal) fn resolve(
        &self,
        kind: TerminalHarness,
        discovery_id: &str,
        workspace: &Path,
        search_path: &OsStr,
    ) -> Result<String, String> {
        let selected = self
            .entries
            .iter()
            .find(|entry| entry.kind == kind && entry.discovery_id == discovery_id)
            .ok_or(STALE_DISCOVERY)?;
        Executable::find(kind, workspace, search_path)
            .filter(|current| *current == selected.executable)
            .map(|current| current.path)
            .ok_or_else(|| STALE_DISCOVERY.into())
    }
}

#[cfg(test)]
mod tests;
