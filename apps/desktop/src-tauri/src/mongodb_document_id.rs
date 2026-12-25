use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(
    tag = "kind",
    content = "value",
    rename_all = "camelCase",
    deny_unknown_fields
)]
pub enum MongoDocumentId {
    ObjectId(String),
    String(String),
    Integer(String),
}

impl MongoDocumentId {
    pub(crate) fn is_valid(&self) -> bool {
        match self {
            Self::ObjectId(value) => {
                value.len() == 24 && value.bytes().all(|byte| byte.is_ascii_hexdigit())
            }
            Self::String(value) => value.len() <= 512 && !value.chars().any(char::is_control),
            Self::Integer(value) => value
                .parse::<i64>()
                .is_ok_and(|number| number.to_string() == *value),
        }
    }

    pub(crate) fn matches_extended_json(&self, id: &Value) -> bool {
        if let Self::String(value) = self {
            return id.as_str() == Some(value);
        }
        let Some(fields) = id.as_object().filter(|fields| fields.len() == 1) else {
            return false;
        };
        let field = |key| fields.get(key).and_then(Value::as_str);
        match self {
            Self::ObjectId(value) => field("$oid") == Some(value.to_ascii_lowercase().as_str()),
            Self::Integer(value) => {
                field("$numberLong") == Some(value)
                    || (field("$numberInt") == Some(value) && value.parse::<i32>().is_ok())
            }
            Self::String(_) => false,
        }
    }
}
