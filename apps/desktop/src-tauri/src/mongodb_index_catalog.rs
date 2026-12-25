use crate::mongodb_metadata_names::valid_name;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

pub(crate) const MAX_INDEXES: usize = 64;

#[derive(Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct MongoIndexCatalog {
    pub indexes: Vec<MongoIndex>,
}

#[derive(Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct MongoIndex {
    pub name: String,
    pub keys: Vec<MongoIndexKey>,
    pub options: String,
}

#[derive(Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct MongoIndexKey {
    pub field: String,
    pub kind: MongoIndexKeyKind,
}

#[derive(Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(untagged)]
pub enum MongoIndexKeyKind {
    Direction(i32),
    Identifier(String),
}

impl MongoIndexCatalog {
    pub(crate) fn validate(&self) -> Result<(), ()> {
        if self.indexes.len() > MAX_INDEXES {
            return Err(());
        }
        let mut names = HashSet::new();
        let mut bytes = 0;
        for index in &self.indexes {
            if !names.insert(&index.name) {
                return Err(());
            }
            bytes += index.validated_bytes()?;
            if bytes > 48 * 1024 {
                return Err(());
            }
        }
        Ok(())
    }
}

impl MongoIndex {
    fn validated_bytes(&self) -> Result<usize, ()> {
        if !valid_name(&self.name) || self.keys.is_empty() || self.keys.len() > 32 {
            return Err(());
        }
        let mut fields = HashSet::new();
        let mut bytes = self.name.len() + self.options.len();
        for key in &self.keys {
            if !valid_name(&key.field) || !fields.insert(&key.field) {
                return Err(());
            }
            bytes += key.field.len() + key.kind.validated_bytes()?;
        }
        if bytes > 8 * 1024 {
            return Err(());
        }
        let options: serde_json::Map<String, serde_json::Value> =
            serde_json::from_str(&self.options).map_err(|_| ())?;
        if options.contains_key("name") || options.contains_key("key") {
            return Err(());
        }
        Ok(bytes)
    }
}

impl MongoIndexKeyKind {
    fn validated_bytes(&self) -> Result<usize, ()> {
        match self {
            Self::Direction(1) => Ok(1),
            Self::Direction(-1) => Ok(2),
            Self::Identifier(value) if valid_name(value) => Ok(value.len()),
            _ => Err(()),
        }
    }
}
