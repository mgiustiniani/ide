use crate::{mongodb_document_id::MongoDocumentId, mongodb_index_catalog::MongoIndexCatalog, mongodb_metadata_names};
use serde::{Deserialize, Serialize};

pub(crate) const MAX_DOCUMENTS: usize = 20;
pub(crate) const MAX_DOCUMENT_BYTES: usize = 8 * 1024;
pub(crate) const MAX_SAMPLE_BYTES: usize = 48 * 1024;
pub(crate) const MAX_SAMPLE_OUTPUT_BYTES: usize = 100 * 1024;
pub(crate) const MAX_LOOKUP_OUTPUT_BYTES: usize = 20 * 1024;

pub(crate) enum MongoReadScope<'a> {
    Names,
    Sample,
    Document(&'a MongoDocumentId),
    Indexes,
}

#[derive(Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(untagged)]
pub enum MongoReadResult {
    Names(Vec<String>),
    Sample(MongoDocumentSample),
    Indexes(MongoIndexCatalog),
}

#[derive(Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MongoDocumentSample {
    pub documents: Vec<String>,
    pub has_more: bool,
}

impl MongoReadResult {
    pub(crate) fn validate(self, scope: MongoReadScope<'_>) -> Result<Self, ()> {
        match (self, scope) {
            (Self::Names(names), MongoReadScope::Names) => {
                mongodb_metadata_names::validate(names).map(Self::Names)
            }
            (Self::Sample(sample), MongoReadScope::Sample) => {
                sample.validate(None)?;
                Ok(Self::Sample(sample))
            }
            (Self::Sample(sample), MongoReadScope::Document(id)) => {
                if sample.has_more || sample.documents.len() > 1 {
                    return Err(());
                }
                sample.validate(Some(id))?;
                Ok(Self::Sample(sample))
            }
            (Self::Indexes(indexes), MongoReadScope::Indexes) => {
                indexes.validate()?;
                Ok(Self::Indexes(indexes))
            }
            _ => Err(()),
        }
    }
}

impl MongoDocumentSample {
    fn validate(&self, lookup: Option<&MongoDocumentId>) -> Result<(), ()> {
        if self.documents.len() > MAX_DOCUMENTS
            || (self.has_more && self.documents.len() != MAX_DOCUMENTS)
        {
            return Err(());
        }
        let mut bytes = 0;
        for document in &self.documents {
            bytes += document.len();
            if document.len() > MAX_DOCUMENT_BYTES || bytes > MAX_SAMPLE_BYTES {
                return Err(());
            }
            let value: serde_json::Value = serde_json::from_str(document).map_err(|_| ())?;
            if !value.is_object()
                || lookup.is_some_and(|id| !id.matches_extended_json(&value["_id"]))
            {
                return Err(());
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn index_catalog_requires_the_exact_scope_and_distinct_index_names() {
        let index = serde_json::json!({
            "name": "compound", "keys": [{"field": "zeta", "kind": 1}, {"field": "alpha", "kind": -1}],
            "options": r#"{"hidden":true}"#
        });
        let decode = |rows| serde_json::from_value::<MongoReadResult>(serde_json::json!({ "indexes": rows })).unwrap();
        assert!(decode(vec![index.clone()]).validate(MongoReadScope::Indexes).is_ok());
        assert!(decode(vec![index.clone()]).validate(MongoReadScope::Sample).is_err());
        assert!(decode(vec![index.clone(), index]).validate(MongoReadScope::Indexes).is_err());
    }

    #[test]
    fn lookup_rejects_mismatched_ids_and_more_than_one_document() {
        let id = MongoDocumentId::Integer("9007199254740993".into());
        let validate = |documents: Vec<&str>, has_more| {
            MongoReadResult::Sample(MongoDocumentSample {
                documents: documents.into_iter().map(str::to_owned).collect(),
                has_more,
            })
            .validate(MongoReadScope::Document(&id))
        };
        let exact = r#"{"_id":{"$numberLong":"9007199254740993"}}"#;
        assert!(validate(vec![], false).is_ok());
        assert!(validate(vec![exact], false).is_ok());
        assert!(validate(vec![exact, exact], false).is_err());
        assert!(validate(vec![exact], true).is_err());
        assert!(validate(vec![r#"{"_id":"9007199254740993"}"#], false).is_err());
        assert!(validate(vec![r#"{"_id":{"$numberInt":"9007199254740993"}}"#], false).is_err());
        assert!(validate(vec!["{}"], false).is_err());
    }
}
