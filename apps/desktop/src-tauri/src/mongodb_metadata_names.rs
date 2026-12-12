use std::collections::HashSet;

pub(crate) fn validate(names: Vec<String>) -> Result<Vec<String>, ()> {
    if names.len() > 256 {
        return Err(());
    }
    let mut total = 0usize;
    let mut seen = HashSet::new();
    for name in &names {
        if name.is_empty()
            || name.len() > 255
            || name.chars().any(char::is_control)
            || !seen.insert(name)
        {
            return Err(());
        }
        total += name.len();
        if total > 32 * 1024 {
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
