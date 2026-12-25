//! Type-specific read commands and bounded, binary-preserving samples.
use std::io::BufReader;

use base64::Engine;
use serde::Serialize;

use super::{connection::DeadlineConnection, inspection::command, protocol, BASE64};

const SAMPLE_ENTRIES: usize = 16;

pub(super) enum CollectionKind {
    List,
    Set,
    Hash,
    SortedSet,
}

#[derive(Serialize)]
pub(super) struct CollectionSample {
    #[serde(flatten)]
    entries: Entries,
    limited: bool,
}

#[derive(Serialize)]
#[serde(tag = "kind", content = "entries", rename_all = "camelCase")]
enum Entries {
    List(Vec<String>),
    Set(Vec<String>),
    Hash(Vec<[String; 2]>),
    SortedSet(Vec<[String; 2]>),
}

impl CollectionKind {
    pub(super) fn from_key_type(key_type: &str) -> Option<Self> {
        match key_type {
            "list" => Some(Self::List),
            "set" => Some(Self::Set),
            "hash" => Some(Self::Hash),
            "zset" => Some(Self::SortedSet),
            _ => None,
        }
    }

    pub(super) fn read(
        self,
        input: &mut BufReader<DeadlineConnection>,
        key: &[u8],
    ) -> Result<Option<CollectionSample>, String> {
        // The extra entry establishes whether the sample omits entries.
        let stop = SAMPLE_ENTRIES.to_string();
        let count = (SAMPLE_ENTRIES + 1).to_string();
        let width = match self {
            Self::List => {
                command(input, "LRANGE", key, &["0", &stop])?;
                1
            }
            Self::Set => {
                command(input, "SRANDMEMBER", key, &[&count])?;
                1
            }
            Self::Hash => {
                command(input, "HRANDFIELD", key, &[&count, "WITHVALUES"])?;
                2
            }
            Self::SortedSet => {
                command(input, "ZRANGE", key, &["0", &stop, "WITHSCORES"])?;
                2
            }
        };
        protocol::collection(input, width, SAMPLE_ENTRIES + 1)?
            .map(|values| self.sample(values, width))
            .transpose()
    }

    fn sample(self, mut values: Vec<Vec<u8>>, width: usize) -> Result<CollectionSample, String> {
        let limited = values.len() > SAMPLE_ENTRIES * width;
        if limited && matches!(self, Self::SortedSet) {
            // Validate the lookahead score before omitting its entry.
            score(&values[values.len() - 1])?;
        }
        values.truncate(SAMPLE_ENTRIES * width);
        let entries = match self {
            Self::List => Entries::List(values.iter().map(|value| BASE64.encode(value)).collect()),
            Self::Set => Entries::Set(values.iter().map(|value| BASE64.encode(value)).collect()),
            Self::Hash => Entries::Hash(
                values
                    .chunks_exact(2)
                    .map(|pair| [BASE64.encode(&pair[0]), BASE64.encode(&pair[1])])
                    .collect(),
            ),
            Self::SortedSet => Entries::SortedSet(
                values
                    .chunks_exact(2)
                    .map(|pair| Ok([BASE64.encode(&pair[0]), score(&pair[1])?.to_owned()]))
                    .collect::<Result<Vec<_>, String>>()?,
            ),
        };
        Ok(CollectionSample { entries, limited })
    }
}

fn score(value: &[u8]) -> Result<&str, String> {
    let score = std::str::from_utf8(value).map_err(|_| "The server returned an invalid score.")?;
    if score.len() <= 64
        && (matches!(score, "inf" | "+inf" | "-inf")
            || score.parse::<f64>().is_ok_and(f64::is_finite))
    {
        Ok(score)
    } else {
        Err("The server returned an invalid score.".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn retains_the_score_spelling_and_refuses_invalid_scores_even_in_lookahead() {
        let pair = |score: &[u8]| Vec::from([vec![0xff], score.to_vec()]);
        let sample = CollectionKind::SortedSet
            .sample(pair(b"-1.25e-3"), 2)
            .unwrap();
        assert_eq!(
            serde_json::to_value(sample).unwrap(),
            serde_json::json!({
                "kind": "sortedSet", "limited": false, "entries": [["/w==", "-1.25e-3"]]
            })
        );
        let mut values: Vec<_> = (0..SAMPLE_ENTRIES).flat_map(|_| pair(b"0")).collect();
        values.extend(pair(b"nan"));
        assert!(CollectionKind::SortedSet.sample(values, 2).is_err());
    }
}
