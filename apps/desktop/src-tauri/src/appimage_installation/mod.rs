use std::env;
use std::fs::{self, File, Metadata, OpenOptions};
use std::io::{self, Read, Seek};
use std::os::unix::fs::{MetadataExt, OpenOptionsExt, PermissionsExt};
use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

mod desktop_entry;
mod staging;

use staging::Staging;

const ID: &str = "com.ide.desktop.desktop";
const IMAGE: &str = "Paranoid IDE.AppImage";
const ICON: &str = "icon.png";
const ICON_BYTES: &[u8] = include_bytes!("../../icons/128x128.png");

#[derive(Clone, Copy, PartialEq, Eq)]
enum Operation {
    Install,
    Replace,
}

pub(crate) fn from_command_line() -> Option<io::Result<PathBuf>> {
    let mut args = env::args_os().skip(1);
    let operation = match args.next()?.to_str()? {
        "--install-appimage" => Operation::Install,
        "--replace-appimage" => Operation::Replace,
        _ => return None,
    };
    Some(if args.next().is_some() {
        Err(refusal(
            "Usage: Paranoid IDE.AppImage --install-appimage or --replace-appimage",
        ))
    } else {
        run(operation)
    })
}

fn run(operation: Operation) -> io::Result<PathBuf> {
    let appdir = absolute_environment("APPDIR")
        .ok_or_else(|| refusal("Run this command from the Paranoid IDE AppImage."))?;
    if env::current_exe()?.canonicalize()? != appdir.join("usr/bin/ide-desktop").canonicalize()? {
        return Err(refusal("Run this command from the Paranoid IDE AppImage."));
    }
    let source = absolute_environment("APPIMAGE")
        .ok_or_else(|| refusal("The AppImage runtime did not provide its executable path."))?;
    let data = absolute_environment("XDG_DATA_HOME")
        .or_else(|| absolute_environment("HOME").map(|home| home.join(".local/share")))
        .ok_or_else(|| refusal("An absolute XDG data directory or home directory is required."))?;
    install(&source, &data, operation)
}

fn absolute_environment(name: &str) -> Option<PathBuf> {
    env::var_os(name)
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
}

fn refusal(message: &str) -> io::Error {
    io::Error::other(message)
}

struct Installation {
    directory: PathBuf,
    registration: PathBuf,
    entry: Vec<u8>,
}

impl Installation {
    fn new(base: &Path) -> io::Result<Self> {
        let directory = base.join("paranoid-ide-appimage");
        Ok(Self {
            entry: desktop_entry::render(&directory.join(IMAGE), &directory.join(ICON))?
                .into_bytes(),
            directory,
            registration: base.join("applications").join(ID),
        })
    }

    fn image(&self) -> PathBuf {
        self.directory.join(IMAGE)
    }

    fn applications_directory(&self) -> &Path {
        self.registration.parent().expect("applications directory")
    }

    fn existing_image(&self) -> io::Result<File> {
        let metadata = fs::symlink_metadata(&self.directory)?;
        if !metadata.is_dir()
            || metadata.permissions().mode() & 0o077 != 0
            || !file_matches(&self.directory.join(ID), &self.entry)?
        {
            return Err(refusal(
                "The destination is not an installation created by Paranoid IDE.",
            ));
        }
        open_regular(&self.directory.join(ICON))?;
        let file = open_image(&self.image())?;
        if file.metadata()?.permissions().mode() & 0o100 == 0 {
            return Err(refusal("The installed AppImage is not executable."));
        }
        Ok(file)
    }

    fn install_new(&self, source: &mut File) -> io::Result<()> {
        let stage = Staging::new(self.directory.parent().expect("installation parent"))?;
        staging::copy_image(source, &stage.path().join(IMAGE))?;
        staging::write_file(&stage.path().join(ICON), ICON_BYTES)?;
        staging::write_file(&stage.path().join(ID), &self.entry)?;
        stage.sync()?;
        stage.publish_directory(&self.directory)
    }

    fn register(&self) -> io::Result<()> {
        let applications = self.applications_directory();
        let stage = Staging::new(applications)?;
        let entry = stage.path().join(ID);
        staging::write_file(&entry, &self.entry)?;
        fs::hard_link(entry, &self.registration)?;
        File::open(applications)?.sync_all()
    }

    fn replace(&self, source: &mut File, expected: &Metadata) -> io::Result<()> {
        let stage = Staging::new(&self.directory)?;
        let image = stage.path().join(IMAGE);
        staging::copy_image(source, &image)?;
        if !file_matches(&self.registration, &self.entry)? {
            return Err(refusal(
                "The desktop registration changed during replacement.",
            ));
        }
        let current = self.existing_image()?.metadata()?;
        if current.dev() != expected.dev()
            || current.ino() != expected.ino()
            || !staging::same_contents(&current, expected)?
        {
            return Err(refusal(
                "The installed AppImage changed during replacement.",
            ));
        }
        fs::rename(&image, self.image())?;
        File::open(&self.directory)?.sync_all()
    }
}

fn install(source: &Path, base: &Path, operation: Operation) -> io::Result<PathBuf> {
    let mut source = open_image(source)?;
    fs::create_dir_all(base)?;
    let base = base.canonicalize()?;
    let paths = Installation::new(&base)?;
    let _lock = installation_lock(&base)?;
    let applications = paths.applications_directory();
    if path_present(applications)? && !fs::symlink_metadata(applications)?.is_dir() {
        return Err(refusal(
            "The desktop registration directory must be a directory.",
        ));
    }
    let registered = path_present(&paths.registration)?;
    let installed = path_present(&paths.directory)?;
    if registered && (!installed || !file_matches(&paths.registration, &paths.entry)?) {
        return Err(refusal(
            "An existing desktop registration belongs to another installation.",
        ));
    }

    match (operation, installed) {
        (Operation::Install, false) => paths.install_new(&mut source)?,
        (Operation::Install, true) => {
            if image_digest(&mut paths.existing_image()?)? != image_digest(&mut source)? {
                return Err(refusal(
                    "A different AppImage is installed. Close the IDE and use --replace-appimage.",
                ));
            }
        }
        (Operation::Replace, true) if registered => {
            let mut existing = paths.existing_image()?;
            let expected = existing.metadata()?;
            if image_digest(&mut existing)? != image_digest(&mut source)? {
                paths.replace(&mut source, &expected)?;
            }
        }
        (Operation::Replace, _) => {
            return Err(refusal(
                "Complete the installation with --install-appimage before replacing it.",
            ));
        }
    }
    if !registered {
        fs::create_dir_all(applications)?;
        if !fs::symlink_metadata(applications)?.is_dir() {
            return Err(refusal(
                "The desktop registration directory must be a directory.",
            ));
        }
        paths.register()?;
    }
    Ok(paths.image())
}

fn installation_lock(base: &Path) -> io::Result<File> {
    let lock = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(base.join(".paranoid-ide-appimage.lock"))?;
    if !lock.metadata()?.is_file() {
        return Err(refusal(
            "The AppImage installation lock is not a regular file.",
        ));
    }
    lock.try_lock()
        .map_err(|error| refusal(&format!("Cannot lock the AppImage installation: {error}")))?;
    Ok(lock)
}

fn path_present(path: &Path) -> io::Result<bool> {
    match fs::symlink_metadata(path) {
        Ok(_) => Ok(true),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error),
    }
}

fn open_regular(path: &Path) -> io::Result<File> {
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)?;
    if !file.metadata()?.is_file() {
        return Err(refusal(
            "An AppImage installation file is not a regular file.",
        ));
    }
    Ok(file)
}

fn open_image(path: &Path) -> io::Result<File> {
    let mut file = open_regular(path)?;
    let mut header = [0; 11];
    file.read_exact(&mut header)?;
    if &header[..4] != b"\x7fELF" || &header[8..] != b"AI\x02" {
        return Err(refusal("Expected a Type 2 AppImage."));
    }
    file.rewind()?;
    Ok(file)
}

fn file_matches(path: &Path, expected: &[u8]) -> io::Result<bool> {
    let mut content = Vec::new();
    open_regular(path)?
        .take(expected.len() as u64 + 1)
        .read_to_end(&mut content)?;
    Ok(content == expected)
}

fn image_digest(file: &mut File) -> io::Result<[u8; 32]> {
    file.rewind()?;
    let mut digest = Sha256::new();
    io::copy(file, &mut digest)?;
    Ok(digest.finalize().into())
}

#[cfg(test)]
mod tests;
