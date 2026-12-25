use crate::mongodb_document_id::MongoDocumentId;
use crate::mongodb_metadata_names::valid_name;
use crate::mongodb_read_result::MongoReadScope;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum WorkerRequest {
    ListDatabases {
        port: u16,
    },
    ListCollections {
        port: u16,
        database: String,
    },
    SampleDocuments {
        port: u16,
        database: String,
        collection: String,
    },
    FindDocument {
        port: u16,
        database: String,
        collection: String,
        lookup: MongoDocumentId,
    },
    ListIndexes {
        port: u16,
        database: String,
        collection: String,
    },
}

impl WorkerRequest {
    pub(crate) fn port(&self) -> u16 {
        match self {
            Self::ListDatabases { port }
            | Self::ListCollections { port, .. }
            | Self::SampleDocuments { port, .. }
            | Self::FindDocument { port, .. }
            | Self::ListIndexes { port, .. } => *port,
        }
    }

    pub(crate) fn scope(&self) -> MongoReadScope<'_> {
        match self {
            Self::SampleDocuments { .. } => MongoReadScope::Sample,
            Self::FindDocument { lookup, .. } => MongoReadScope::Document(lookup),
            Self::ListIndexes { .. } => MongoReadScope::Indexes,
            _ => MongoReadScope::Names,
        }
    }

    pub(crate) fn is_valid(&self) -> bool {
        self.port() != 0
            && match self {
                Self::ListDatabases { .. } => true,
                Self::ListCollections { database, .. } => valid_name(database),
                Self::SampleDocuments {
                    database,
                    collection,
                    ..
                } | Self::ListIndexes { database, collection, .. } => valid_name(database) && valid_name(collection),
                Self::FindDocument {
                    database,
                    collection,
                    lookup,
                    ..
                } => valid_name(database) && valid_name(collection) && lookup.is_valid(),
            }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(input: &[u8]) -> Result<WorkerRequest, ()> {
        let request: WorkerRequest = serde_json::from_slice(input).map_err(|_| ())?;
        request.is_valid().then_some(request).ok_or(())
    }

    #[test]
    fn admits_only_the_read_only_loopback_request_shape() {
        assert_eq!(
            parse(br#"{"action":"listDatabases","port":27017}"#)
                .unwrap()
                .port(),
            27017
        );
        assert!(matches!(
            parse(br#"{"action":"listCollections","port":27017,"database":"local"}"#),
            Ok(WorkerRequest::ListCollections { database, .. }) if database == "local"
        ));
        assert!(matches!(
            parse(br#"{"action":"listIndexes","port":27017,"database":"local","collection":"records"}"#),
            Ok(WorkerRequest::ListIndexes { database, collection, .. }) if database == "local" && collection == "records"
        ));
        for value in [
            br#"{"action":"listDatabases","port":0}"#.as_slice(),
            br#"{"action":"dropDatabase","port":27017}"#,
            br#"{"action":"listDatabases","port":27017,"host":"remote"}"#,
            br#"{"action":"listDatabases","port":27017,"password":"secret"}"#,
            br#"{"action":"listDatabases","port":27017,"database":"local"}"#,
            br#"{"action":"listCollections","port":27017}"#,
            br#"{"action":"listCollections","port":27017,"database":""}"#,
            br#"{"action":"listCollections","port":27017,"database":"x\u0000y"}"#,
            br#"{"action":"listCollections","port":27017,"database":"local","filter":{}}"#,
            br#"{"action":"sampleDocuments","port":27017,"collection":"records"}"#,
            br#"{"action":"sampleDocuments","port":27017,"database":"local","collection":""}"#,
            br#"{"action":"sampleDocuments","port":27017,"database":"local","collection":"records","filter":{}}"#,
            br#"{"action":"listIndexes","port":27017,"database":"local"}"#,
            br#"{"action":"listIndexes","port":27017,"database":"local","collection":"records","command":{}}"#,
            br#"{"action":"findDocument","port":27017,"database":"local","collection":"records","lookup":{"kind":"string","value":{"$ne":null}}}"#,
            br#"{"action":"findDocument","port":27017,"database":"local","collection":"records","lookup":{"kind":"string","value":"one","extra":true}}"#,
            br#"{"action":"findDocument","port":27017,"database":"local","collection":"records","lookup":{"kind":"integer","value":"9223372036854775808"}}"#,
            br#"{"action":"listDatabases","port":65536}"#,
        ] {
            assert!(parse(value).is_err());
        }
    }
}
