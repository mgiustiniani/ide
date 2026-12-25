use super::documents::{decode, extended_json};
use crate::{mongodb_document_id::MongoDocumentId, mongodb_read_result::MongoDocumentSample};
use mongodb::{
    bson::{doc, oid::ObjectId, Bson, Document, RawDocumentBuf},
    options::Collation,
    Database,
};
use std::time::Duration;

pub(super) async fn find(
    database: &Database,
    collection: &str,
    id: &MongoDocumentId,
) -> Result<MongoDocumentSample, ()> {
    let value = literal(id)?;
    let mut cursor = database
        .collection::<RawDocumentBuf>(collection)
        .find(predicate(&value))
        .limit(2)
        .batch_size(2)
        .collation(Collation::builder().locale("simple".to_owned()).build())
        .max_time(Duration::from_secs(3))
        .await
        .map_err(|_| ())?;
    let mut documents = Vec::new();
    if cursor.advance().await.map_err(|_| ())? {
        let raw = cursor.deserialize_current().map_err(|_| ())?;
        let document = decode(&raw)?;
        if !matches_id(document.get("_id"), &value) {
            return Err(());
        }
        documents.push(extended_json(document)?);
        if cursor.advance().await.map_err(|_| ())? {
            return Err(());
        }
    }
    Ok(MongoDocumentSample {
        documents,
        has_more: false,
    })
}

fn literal(id: &MongoDocumentId) -> Result<Bson, ()> {
    match id {
        MongoDocumentId::ObjectId(value) => ObjectId::parse_str(value)
            .map(Bson::ObjectId)
            .map_err(|_| ()),
        MongoDocumentId::String(value) => Ok(Bson::String(value.clone())),
        MongoDocumentId::Integer(value) => value.parse::<i64>().map(Bson::Int64).map_err(|_| ()),
    }
}

fn predicate(value: &Bson) -> Document {
    let mut equality = doc! { "$eq": value.clone() };
    if matches!(value, Bson::Int64(_)) {
        equality.insert("$type", vec!["int", "long"]);
    }
    doc! { "_id": equality }
}

fn matches_id(actual: Option<&Bson>, selected: &Bson) -> bool {
    match (actual, selected) {
        (Some(Bson::Int32(actual)), Bson::Int64(selected)) => i64::from(*actual) == *selected,
        _ => actual == Some(selected),
    }
}
