//! Read individual observations without promising a database snapshot.
use super::{
    collections::{CollectionKind, CollectionSample},
    connection::DeadlineConnection,
    protocol,
};
use std::io::{BufReader, Write};

pub(super) struct Observation {
    pub key_type: String,
    pub ttl: i64,
    pub content: Content,
}

pub(super) enum Content {
    Scalar(Vec<u8>),
    Collection(CollectionSample),
    Missing,
    Unsupported,
}

pub(super) fn read(
    input: &mut BufReader<DeadlineConnection>,
    key: &[u8],
    current: impl Fn() -> bool,
) -> Result<Observation, String> {
    input.get_mut().renew();
    check(&current)?;
    command(input, "TYPE", key, &[])?;
    let key_type = protocol::key_type(input)?;
    no_extra(input)?;
    check(&current)?;
    command(input, "PTTL", key, &[])?;
    let ttl = protocol::ttl(input)?;
    no_extra(input)?;
    let content = read_content(input, key, &key_type, &current)?;
    Ok(Observation {
        key_type,
        ttl,
        content,
    })
}

fn read_content(
    input: &mut BufReader<DeadlineConnection>,
    key: &[u8],
    key_type: &str,
    current: &impl Fn() -> bool,
) -> Result<Content, String> {
    check(current)?;
    let content = match key_type {
        "string" => {
            command(input, "GET", key, &[])?;
            protocol::value(input)?.map_or(Content::Missing, Content::Scalar)
        }
        "none" => Content::Missing,
        _ => match CollectionKind::from_key_type(key_type) {
            Some(kind) => kind
                .read(input, key)?
                .map_or(Content::Unsupported, Content::Collection),
            None => Content::Unsupported,
        },
    };
    no_extra(input)?;
    Ok(content)
}

fn check(current: &impl Fn() -> bool) -> Result<(), String> {
    if current() {
        Ok(())
    } else {
        Err("The database session is no longer current.".into())
    }
}

pub(super) fn command(
    input: &mut BufReader<DeadlineConnection>,
    name: &str,
    key: &[u8],
    arguments: &[&str],
) -> Result<(), String> {
    let mut frame = format!("*{}\r\n", arguments.len() + 2).into_bytes();
    for argument in [name.as_bytes(), key]
        .into_iter()
        .chain(arguments.iter().map(|arg| arg.as_bytes()))
    {
        frame.extend_from_slice(format!("${}\r\n", argument.len()).as_bytes());
        frame.extend_from_slice(argument);
        frame.extend_from_slice(b"\r\n");
    }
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
