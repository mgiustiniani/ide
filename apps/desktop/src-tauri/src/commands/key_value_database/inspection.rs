//! Read individual observations without promising a database snapshot.
use super::{connection::DeadlineConnection, protocol};
use std::io::{BufReader, Write};

pub(super) struct Observation {
    pub key_type: String,
    pub ttl: i64,
    pub value: Option<Vec<u8>>,
    pub value_status: &'static str,
}

pub(super) fn read(
    input: &mut BufReader<DeadlineConnection>,
    key: &[u8],
    current: impl Fn() -> bool,
) -> Result<Observation, String> {
    input.get_mut().renew();
    check(&current)?;
    command(input, "TYPE", key)?;
    let key_type = protocol::key_type(input)?;
    no_extra(input)?;
    check(&current)?;
    command(input, "PTTL", key)?;
    let ttl = protocol::ttl(input)?;
    no_extra(input)?;
    let (value, value_status) = if key_type == "string" {
        check(&current)?;
        command(input, "GET", key)?;
        let value = protocol::value(input)?;
        no_extra(input)?;
        let status = if value.is_some() {
            "available"
        } else {
            "missing"
        };
        (value, status)
    } else if key_type == "none" {
        (None, "missing")
    } else {
        (None, "unsupported")
    };
    Ok(Observation {
        key_type,
        ttl,
        value,
        value_status,
    })
}

fn check(current: &impl Fn() -> bool) -> Result<(), String> {
    if current() {
        Ok(())
    } else {
        Err("The database session is no longer current.".into())
    }
}

fn command(
    input: &mut BufReader<DeadlineConnection>,
    name: &str,
    key: &[u8],
) -> Result<(), String> {
    let header = format!("*2\r\n${}\r\n{}\r\n${}\r\n", name.len(), name, key.len());
    let mut frame = Vec::with_capacity(header.len() + key.len() + 2);
    frame.extend_from_slice(header.as_bytes());
    frame.extend_from_slice(key);
    frame.extend_from_slice(b"\r\n");
    input
        .get_mut()
        .write_all(&frame)
        .map_err(|_| "The local database did not respond.".into())
}

fn no_extra(input: &BufReader<DeadlineConnection>) -> Result<(), String> {
    if input.buffer().is_empty() {
        Ok(())
    } else {
        Err("The local server returned an unexpected response.".into())
    }
}
