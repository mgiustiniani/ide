#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(target_os = "linux")]
mod appimage_installation;

fn main() {
    #[cfg(target_os = "linux")]
    if let Some(result) = appimage_installation::from_command_line() {
        match result {
            Ok(path) => println!("Paranoid IDE AppImage installed at {}", path.display()),
            Err(error) => {
                eprintln!("AppImage installation failed: {error}");
                std::process::exit(1);
            }
        }
        return;
    }

    ide_desktop::run()
}
