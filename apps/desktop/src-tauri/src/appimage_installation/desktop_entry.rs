use std::io;
use std::path::Path;

use super::refusal;

fn path_text(path: &Path) -> io::Result<&str> {
    path.to_str()
        .filter(|text| !text.chars().any(char::is_control))
        .ok_or_else(|| refusal("The installation path cannot be represented in a desktop entry."))
}

fn executable_argument(executable: &Path) -> io::Result<String> {
    let text = path_text(executable)?;
    if text.contains('=') {
        return Err(refusal(
            "A desktop executable path cannot contain an equal sign.",
        ));
    }
    let mut quoted = String::from("\"");
    for character in text.chars() {
        match character {
            '%' => quoted.push_str("%%"),
            '\\' => quoted.push_str("\\\\\\\\"),
            '"' | '`' | '$' => {
                quoted.push_str("\\\\");
                quoted.push(character);
            }
            _ => quoted.push(character),
        }
    }
    quoted.push('"');
    Ok(quoted)
}

pub(super) fn render(executable: &Path, icon: &Path) -> io::Result<String> {
    let exec = executable_argument(executable)?;
    let icon = path_text(icon)?.replace('\\', "\\\\");
    // GIO resolves the executable before expanding field codes in its arguments.
    Ok(format!(
        "[Desktop Entry]\nType=Application\nName=Paranoid IDE\nExec=/usr/bin/env -- {exec}\nIcon={icon}\nTerminal=false\nCategories=Development;IDE;\n"
    ))
}
