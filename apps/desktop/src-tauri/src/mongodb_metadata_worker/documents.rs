use crate::mongodb_read_result::{
    MongoDocumentSample, MAX_DOCUMENTS, MAX_DOCUMENT_BYTES, MAX_SAMPLE_BYTES,
};
use mongodb::{
    bson::{
        doc,
        raw::{RawBsonRef, RawDocument},
        Bson, Document, RawDocumentBuf,
    },
    Database,
};
use std::{collections::HashSet, time::Duration};

const MAX_BSON_NESTING: usize = 24;

pub(super) async fn sample(
    database: &Database,
    collection: &str,
) -> Result<MongoDocumentSample, ()> {
    let mut cursor = database
        .collection::<RawDocumentBuf>(collection)
        .find(doc! {})
        .limit((MAX_DOCUMENTS + 1) as i64)
        .batch_size(4)
        .max_time(Duration::from_secs(3))
        .await
        .map_err(|_| ())?;
    let mut documents = Vec::new();
    let mut bytes = 0;
    while cursor.advance().await.map_err(|_| ())? {
        if documents.len() == MAX_DOCUMENTS {
            return Ok(MongoDocumentSample {
                documents,
                has_more: true,
            });
        }
        let raw = cursor.deserialize_current().map_err(|_| ())?;
        let text = extended_json(decode(&raw)?)?;
        bytes += text.len();
        if bytes > MAX_SAMPLE_BYTES {
            return Err(());
        }
        documents.push(text);
    }
    Ok(MongoDocumentSample {
        documents,
        has_more: false,
    })
}

pub(super) fn decode(raw: &RawDocumentBuf) -> Result<Document, ()> {
    if raw.as_bytes().len() > MAX_DOCUMENT_BYTES {
        return Err(());
    }
    check_document(raw, MAX_BSON_NESTING)?;
    raw.to_document().map_err(|_| ())
}

pub(super) fn extended_json(document: Document) -> Result<String, ()> {
    let text = serde_json::to_string_pretty(&Bson::Document(document).into_canonical_extjson())
        .map_err(|_| ())?;
    if text.len() > MAX_DOCUMENT_BYTES {
        return Err(());
    }
    Ok(text)
}

fn check_document(document: &RawDocument, remaining: usize) -> Result<(), ()> {
    let remaining = remaining.checked_sub(1).ok_or(())?;
    let mut keys = HashSet::new();
    for field in document.iter() {
        let (key, value) = field.map_err(|_| ())?;
        if !keys.insert(key) {
            return Err(());
        }
        check_nesting(value, remaining)?;
    }
    Ok(())
}

fn check_nesting(value: RawBsonRef<'_>, remaining: usize) -> Result<(), ()> {
    match value {
        RawBsonRef::Document(document) => check_document(document, remaining),
        RawBsonRef::JavaScriptCodeWithScope(code) => check_document(code.scope, remaining),
        RawBsonRef::Array(array) => {
            let remaining = remaining.checked_sub(1).ok_or(())?;
            for element in array {
                check_nesting(element.map_err(|_| ())?, remaining)?;
            }
            Ok(())
        }
        _ => Ok(()),
    }
}
