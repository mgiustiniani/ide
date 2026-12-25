//! Private configuration of an explicitly launched Pi terminal.
use portable_pty::CommandBuilder;
use serde_json::{json, Value};
use std::path::Path;

use super::{local_models::LocalModelProfile, session_directory::PrivateSessionDirectory};

const PROVIDER: &str = "ide-local-model";

pub(super) fn configure(
    command: &mut CommandBuilder,
    profile: &LocalModelProfile,
    workspace: &Path,
) -> Result<PrivateSessionDirectory, String> {
    profile.validate()?;
    let directory = PrivateSessionDirectory::create(workspace)?;
    write(&directory, "models.json", models(profile))?;
    write(&directory, "settings.json", settings(profile))?;
    configure_command(command, directory.path(), profile);
    Ok(directory)
}

fn write(directory: &PrivateSessionDirectory, name: &str, data: Value) -> Result<(), String> {
    let file = directory
        .create_file(name)
        .map_err(|_| "Cannot create Pi's private profile file.")?;
    serde_json::to_writer(file, &data).map_err(|_| "Cannot write Pi's private profile.".into())
}

fn configure_command(command: &mut CommandBuilder, directory: &Path, profile: &LocalModelProfile) {
    command.args([
        "--provider",
        PROVIDER,
        "--model",
        &profile.model_id,
        "--thinking",
        "off",
    ]);
    command.env("PI_CODING_AGENT_DIR", directory);
    command.env("PI_CODING_AGENT_SESSION_DIR", directory.join("sessions"));
    command.env("PI_OFFLINE", "1");
    command.env("PI_SKIP_VERSION_CHECK", "1");
    command.env("PI_TELEMETRY", "0");
}

fn settings(profile: &LocalModelProfile) -> Value {
    json!({
        "defaultProvider": PROVIDER, "defaultModel": profile.model_id,
        "enabledModels": [format!("{PROVIDER}/{}", profile.model_id)], "packages": [],
    })
}

fn models(profile: &LocalModelProfile) -> Value {
    json!({ "providers": { (PROVIDER): {
        "baseUrl": profile.endpoint(),
        "api": "openai-completions",
        "apiKey": "local-loopback-not-a-secret",
        "models": [{
            "id": profile.model_id, "name": profile.model_id, "reasoning": false, "input": ["text"],
            "contextWindow": profile.context_window, "maxTokens": profile.max_tokens,
            "cost": { "input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0 },
            "compat": { "maxTokensField": "max_tokens", "supportsReasoningEffort": false, "supportsStrictMode": false },
        }],
    } } })
}
