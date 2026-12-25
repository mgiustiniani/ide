use std::path::Path;
use std::process::Command;
use url::Url;

const INVALID: &str = "Enter an absolute local path, HTTPS URL, or SSH repository address. Use your SSH agent for SSH credentials.";

pub(super) struct RepositorySource {
    address: String,
    protocol: &'static str,
}

impl RepositorySource {
    pub(super) fn parse(text: &str) -> Result<Self, String> {
        let text = text.trim();
        if text.is_empty() || text.len() > 4096 || text.chars().any(char::is_control) {
            return Err(INVALID.into());
        }
        if Path::new(text).is_absolute() {
            return local(Path::new(text));
        }
        if !text.contains("://") {
            return scp_source(text).ok_or_else(|| INVALID.into());
        }
        let url = Url::parse(text).map_err(|_| INVALID)?;
        if url.password().is_some() || url.query().is_some() || url.fragment().is_some() {
            return Err(INVALID.into());
        }
        let protocol = match url.scheme() {
            "file" if url.username().is_empty() => {
                return local(&url.to_file_path().map_err(|_| INVALID)?);
            }
            "https" if url.username().is_empty() => "https",
            "http"
                if url.username().is_empty()
                    && matches!(url.host_str(), Some("127.0.0.1" | "[::1]" | "localhost")) =>
            {
                "http"
            }
            "ssh" if ssh_user(url.username()) => "ssh",
            _ => return Err(INVALID.into()),
        };
        if url.host_str().is_none() || url.path().is_empty() || url.path() == "/" {
            return Err(INVALID.into());
        }
        Ok(Self {
            address: url.into(),
            protocol,
        })
    }

    pub(super) fn command(&self, directory: &Path) -> Command {
        let mut git = Command::new("git");
        git.env_clear().current_dir(directory);
        for key in ["PATH", "HOME", "SSH_AUTH_SOCK"] {
            if let Some(value) = std::env::var_os(key) {
                git.env(key, value);
            }
        }
        git.env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("GIT_ALLOW_PROTOCOL", self.protocol)
            .env("GIT_SSH_VARIANT", "ssh")
            .env("GIT_SSH_COMMAND", "ssh -F /dev/null -o BatchMode=yes -o StrictHostKeyChecking=yes -o ClearAllForwardings=yes")
            .args(["-c", "http.followRedirects=false", "-c", "credential.helper=", "-c", "core.hooksPath=/dev/null"])
            .args(["clone", "--quiet", "--no-local", "--no-recurse-submodules", "--template=", "--", &self.address, "checkout"]);
        git
    }
}

fn ssh_user(user: &str) -> bool {
    !user.starts_with('-')
        && user
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'.' | b'-'))
}

fn scp_source(text: &str) -> Option<RepositorySource> {
    let (authority, path) = text.split_once(':')?;
    let (user, host) = authority.split_once('@')?;
    if user.is_empty()
        || !ssh_user(user)
        || !host
            .as_bytes()
            .first()
            .is_some_and(u8::is_ascii_alphanumeric)
        || !host
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'-'))
        || path.is_empty()
        || path.starts_with('-')
        || path.contains(['?', '#'])
    {
        return None;
    }
    // Let Git interpret the repository path relative to the SSH account.
    Some(RepositorySource {
        address: text.into(),
        protocol: "ssh",
    })
}

fn local(path: &Path) -> Result<RepositorySource, String> {
    let root = path
        .canonicalize()
        .map_err(|_| "The local repository path is unavailable.")?;
    let address = root
        .to_str()
        .ok_or("The local repository path is not valid Unicode.")?
        .to_owned();
    Ok(RepositorySource {
        address,
        protocol: "file",
    })
}

pub(super) fn validate_directory_name(name: &str) -> Result<(), String> {
    if name.is_empty()
        || name.len() > 255
        || name == "."
        || name == ".."
        || name.contains(['/', '\\'])
        || name.chars().any(char::is_control)
    {
        return Err(
            "Enter a single new folder name without a path separator or control character.".into(),
        );
    }
    Ok(())
}
