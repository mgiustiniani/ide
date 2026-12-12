use mongodb::{
    options::{ClientOptions, ServerAddress},
    Client,
};
use std::{
    collections::HashSet,
    net::{Ipv4Addr, SocketAddr, SocketAddrV4},
    time::Duration,
};

pub(super) async fn read(port: u16) -> Result<Vec<String>, ()> {
    let address = SocketAddrV4::new(Ipv4Addr::LOCALHOST, port);
    let options = ClientOptions::builder()
        .hosts(vec![ServerAddress::from(SocketAddr::V4(address))])
        .direct_connection(true)
        .retry_reads(false)
        .max_pool_size(1)
        .connect_timeout(Duration::from_secs(3))
        .server_selection_timeout(Duration::from_secs(3))
        .build();
    let client = Client::with_options(options).map_err(|_| ())?;
    let result = client
        .list_database_names()
        .await
        .map_err(|_| ())
        .and_then(validate);
    client.shutdown().await;
    result
}

fn validate(names: Vec<String>) -> Result<Vec<String>, ()> {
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
    fn rejects_oversized_invalid_or_duplicate_names_without_truncating() {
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
