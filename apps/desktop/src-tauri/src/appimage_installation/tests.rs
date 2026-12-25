use super::*;
use std::os::unix::fs::symlink;

struct Fixture {
    scratch: Staging,
    previous: PathBuf,
    replacement: PathBuf,
    data: PathBuf,
}

impl Fixture {
    fn new() -> io::Result<Self> {
        let scratch = Staging::new(&env::temp_dir())?;
        let previous = scratch.path().join("previous.AppImage");
        let replacement = scratch.path().join("replacement.AppImage");
        let data = scratch.path().join("User Data");
        fs::write(&previous, b"\x7fELF\0\0\0\0AI\x02previous")?;
        fs::write(&replacement, b"\x7fELF\0\0\0\0AI\x02replacement")?;
        Ok(Self {
            scratch,
            previous,
            replacement,
            data,
        })
    }

    fn paths(&self) -> Installation {
        Installation::new(&self.data).unwrap()
    }
}

#[test]
fn registers_an_executable_and_replaces_it_only_on_request() -> io::Result<()> {
    let fixture = Fixture::new()?;
    let settings = fixture.data.join("com.ide.desktop/settings.json");
    fs::create_dir_all(settings.parent().unwrap())?;
    fs::write(&settings, b"existing settings")?;
    let paths = fixture.paths();
    let installed = install(&fixture.previous, &fixture.data, Operation::Install)?;
    assert_eq!(installed, paths.image());
    assert_eq!(fs::read(&installed)?, fs::read(&fixture.previous)?);
    assert_eq!(
        fs::metadata(&installed)?.permissions().mode() & 0o777,
        0o700
    );
    assert_eq!(fs::read(&paths.registration)?, paths.entry);
    assert_eq!(fs::read(paths.directory.join(ICON))?, ICON_BYTES);
    assert!(install(&fixture.replacement, &fixture.data, Operation::Install).is_err());
    let old_inode = fs::metadata(&installed)?.ino();
    install(&fixture.previous, &fixture.data, Operation::Install)?;
    assert_eq!(fs::metadata(&installed)?.ino(), old_inode);
    install(&fixture.replacement, &fixture.data, Operation::Replace)?;
    assert_ne!(fs::metadata(&installed)?.ino(), old_inode);
    assert_eq!(fs::read(&installed)?, fs::read(&fixture.replacement)?);
    assert_eq!(fs::read(&paths.registration)?, paths.entry);
    assert_eq!(fs::read(paths.directory.join(ICON))?, ICON_BYTES);
    assert_eq!(fs::read(settings)?, b"existing settings");
    Ok(())
}

#[test]
fn retries_registration_with_the_original_image() -> io::Result<()> {
    let fixture = Fixture::new()?;
    let paths = fixture.paths();
    let installed = install(&fixture.previous, &fixture.data, Operation::Install)?;
    fs::remove_file(&paths.registration)?;
    assert!(install(&fixture.replacement, &fixture.data, Operation::Replace).is_err());
    assert!(install(&fixture.replacement, &fixture.data, Operation::Install).is_err());
    assert!(!paths.registration.exists());
    let inode = fs::metadata(&installed)?.ino();
    install(&fixture.previous, &fixture.data, Operation::Install)?;
    assert_eq!(fs::metadata(&installed)?.ino(), inode);
    assert_eq!(fs::read(&paths.registration)?, paths.entry);
    Ok(())
}

#[test]
fn preserves_foreign_registration_and_existing_image() -> io::Result<()> {
    let fixture = Fixture::new()?;
    let paths = fixture.paths();
    let installed = install(&fixture.previous, &fixture.data, Operation::Install)?;
    fs::write(&paths.registration, b"custom entry")?;
    assert!(install(&fixture.replacement, &fixture.data, Operation::Replace).is_err());
    assert!(install(&fixture.previous, &fixture.data, Operation::Install).is_err());
    assert_eq!(fs::read(&paths.registration)?, b"custom entry");
    assert_eq!(fs::read(installed)?, fs::read(&fixture.previous)?);
    Ok(())
}

#[test]
fn refuses_a_linked_registration_directory_before_publishing_the_image() -> io::Result<()> {
    let fixture = Fixture::new()?;
    let selected = fixture.scratch.path().join("Shared Registrations");
    fs::create_dir(&selected)?;
    fs::create_dir(&fixture.data)?;
    symlink(&selected, fixture.data.join("applications"))?;
    assert!(install(&fixture.previous, &fixture.data, Operation::Install).is_err());
    assert!(!fixture.paths().directory.exists());
    assert_eq!(fs::read_dir(selected)?.count(), 0);
    Ok(())
}

#[test]
fn refuses_invalid_input_and_reports_a_busy_installer() -> io::Result<()> {
    let fixture = Fixture::new()?;
    let invalid = fixture.scratch.path().join("invalid");
    fs::write(&invalid, b"This file is not an AppImage")?;
    assert!(install(&invalid, &fixture.data, Operation::Install).is_err());
    assert!(!fixture.data.exists());
    fs::create_dir(&fixture.data)?;
    let lock = installation_lock(&fixture.data)?;
    assert!(install(&fixture.previous, &fixture.data, Operation::Install).is_err());
    assert!(!fixture.paths().directory.exists());
    drop(lock);
    install(&fixture.previous, &fixture.data, Operation::Install)?;
    Ok(())
}

#[test]
fn quotes_paths_using_desktop_entry_escaping() -> io::Result<()> {
    let entry = desktop_entry::render(
        Path::new(r#"/tmp/Name 50%$\`"/IDE.AppImage"#),
        Path::new(r"/tmp/Name 50%$\/icon.png"),
    )?;
    assert!(entry.contains(r#"Exec=/usr/bin/env -- "/tmp/Name 50%%\\$\\\\\\`\\"/IDE.AppImage""#));
    assert!(entry.contains(r"Icon=/tmp/Name 50%$\\/icon.png"));
    assert!(desktop_entry::render(Path::new("/tmp/a=b"), Path::new("/tmp/icon")).is_err());
    assert!(desktop_entry::render(Path::new("/tmp/a\nb"), Path::new("/tmp/icon")).is_err());
    Ok(())
}
