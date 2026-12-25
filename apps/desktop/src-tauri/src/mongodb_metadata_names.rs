use std::collections::HashSet;

pub(crate) const MAX_NAMES: usize = 256;
pub(crate) const MAX_NAME_BYTES: usize = 255;
pub(crate) const MAX_TOTAL_NAME_BYTES: usize = 32 * 1024;

pub(crate) fn valid_name(name: &str) -> bool {
    !name.is_empty() && name.len() <= MAX_NAME_BYTES && !name.chars().any(char::is_control)
}

pub(crate) fn validate(names: Vec<String>) -> Result<Vec<String>, ()> {
    if names.len() > MAX_NAMES {
        return Err(());
    }
    let mut total = 0usize;
    let mut seen = HashSet::new();
    for name in &names {
        if !valid_name(name) || !seen.insert(name) {
            return Err(());
        }
        total += name.len();
        if total > MAX_TOTAL_NAME_BYTES {
            return Err(());
        }
    }
    Ok(names)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_invalid_or_oversized_names_without_truncating() {
        assert_eq!(
            validate(vec!["admin".into(), "dati".into()]).unwrap(),
            ["admin", "dati"]
        );
        for names in [
            vec![String::new()],
            vec!["x".repeat(256)],
            vec!["a\nb".into()],
            vec!["same".into(), "same".into()],
            vec!["x".into(); 257],
            (0..256)
                .map(|i| format!("{i:03}{}", "x".repeat(127)))
                .collect(),
        ] {
            assert!(validate(names).is_err());
        }
    }
}
