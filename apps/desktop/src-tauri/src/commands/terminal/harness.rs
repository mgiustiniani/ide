use portable_pty::CommandBuilder;
use std::path::Path;

use super::{
    conversation_history::{ConversationProvider, CODEX_CONVERSATIONS},
    local_models::LocalModelProfile,
    pi_profile,
    session_directory::PrivateSessionDirectory,
    HarnessCapability, HarnessConfiguration, TerminalHarness,
};

mod discovery;
pub(super) use discovery::HarnessCatalog;

struct HarnessDefinition {
    executable: &'static str,
    label: &'static str,
    arguments: &'static [&'static str],
    configure_model: Option<ConfigureModel>,
    conversations: Option<&'static ConversationProvider>,
}

type ConfigureModel =
    fn(&mut CommandBuilder, &LocalModelProfile, &Path) -> Result<PrivateSessionDirectory, String>;

impl HarnessDefinition {
    fn configuration(&self) -> Option<HarnessConfiguration> {
        self.configure_model
            .map(|_| HarnessConfiguration::LocalModel)
    }
}

impl TerminalHarness {
    fn definition(self) -> HarnessDefinition {
        match self {
            Self::Antigravity => HarnessDefinition {
                executable: "agy",
                label: "Antigravity",
                arguments: &["--no-server"],
                configure_model: None,
                conversations: None,
            },
            Self::Codex => HarnessDefinition {
                executable: "codex",
                label: "Codex",
                arguments: &["--no-daemon"],
                configure_model: None,
                conversations: Some(&CODEX_CONVERSATIONS),
            },
            Self::Pi => HarnessDefinition {
                executable: "pi",
                label: "Pi",
                arguments: &[],
                configure_model: None,
                conversations: None,
            },
            Self::PiLocalModel => HarnessDefinition {
                executable: "pi",
                label: "Pi with a local model",
                arguments: &[],
                configure_model: Some(pi_profile::configure),
                conversations: None,
            },
        }
    }

    pub(super) fn configuration(self) -> Option<HarnessConfiguration> {
        self.definition().configuration()
    }

    pub(super) fn conversations(self) -> Option<&'static ConversationProvider> {
        self.definition().conversations
    }
    pub(super) fn configure(
        self,
        command: &mut CommandBuilder,
        profile: Option<&LocalModelProfile>,
        workspace: &Path,
    ) -> Result<Option<PrivateSessionDirectory>, String> {
        let definition = self.definition();
        command.args(definition.arguments);
        match (definition.configure_model, profile) {
            (None, None) => Ok(None),
            (Some(configure), Some(profile)) => configure(command, profile, workspace).map(Some),
            _ => Err("The terminal program and local model selection do not match.".into()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::os::unix::fs::PermissionsExt;
    use std::path::PathBuf;

    #[test]
    fn keeps_default_pi_and_codex_separate_from_configured_pi() {
        let model = LocalModelProfile {
            port: 11434,
            model_id: "fixture".into(),
            context_window: 8192,
            max_tokens: 512,
        };
        for (id, program, arguments) in [
            (TerminalHarness::Pi, "pi", vec!["pi"]),
            (
                TerminalHarness::Codex,
                "codex",
                vec!["codex", "--no-daemon"],
            ),
            (
                TerminalHarness::Antigravity,
                "agy",
                vec!["agy", "--no-server"],
            ),
        ] {
            let mut command = CommandBuilder::new(program);
            assert!(id
                .configure(&mut command, None, Path::new("/"))
                .unwrap()
                .is_none());
            assert_eq!(command.get_argv(), &arguments);
            assert!(id
                .configure(&mut command, Some(&model), Path::new("/"))
                .is_err());
        }
        assert!(TerminalHarness::PiLocalModel
            .configure(&mut CommandBuilder::new("pi"), None, Path::new("/"))
            .is_err());
        assert_eq!(serde_json::to_value(TerminalHarness::Pi).unwrap(), "pi");
        assert_eq!(
            serde_json::to_value(TerminalHarness::Antigravity).unwrap(),
            "antigravity"
        );
        assert_eq!(
            serde_json::to_value(TerminalHarness::PiLocalModel.configuration()).unwrap(),
            "local-model"
        );
    }

    #[test]
    fn configured_pi_owns_only_its_private_profile() {
        let configuration = LocalModelProfile {
            port: 11434,
            model_id: "fixture".into(),
            context_window: 8192,
            max_tokens: 512,
        };
        let configured = || {
            let mut command = CommandBuilder::new("pi");
            let directory = TerminalHarness::PiLocalModel
                .configure(
                    &mut command,
                    Some(&configuration),
                    Path::new("/unrelated-workspace"),
                )
                .unwrap()
                .unwrap();
            (command, directory)
        };
        let (command, resource) = configured();
        let directory = PathBuf::from(command.get_env("PI_CODING_AGENT_DIR").unwrap());
        assert_eq!(resource.path(), directory);
        let models = fs::read(directory.join("models.json")).unwrap();
        let models: serde_json::Value = serde_json::from_slice(&models).unwrap();
        let provider = &models["providers"]["ide-local-model"];
        assert_eq!(provider["baseUrl"], "http://127.0.0.1:11434/v1");
        assert_eq!(provider["models"][0]["id"], "fixture");
        assert_eq!(command.get_env("PI_OFFLINE").unwrap(), "1");
        assert_eq!(
            fs::metadata(&directory).unwrap().permissions().mode() & 0o777,
            0o700
        );
        for name in ["models.json", "settings.json"] {
            assert_eq!(
                fs::metadata(directory.join(name))
                    .unwrap()
                    .permissions()
                    .mode()
                    & 0o777,
                0o600
            );
        }
        let (_, other) = configured();
        assert_ne!(resource.path(), other.path());
        drop(resource);
        assert!(!directory.exists());
        assert!(other.path().join("models.json").is_file());
    }
}
