use crate::mongodb_index_catalog::{MongoIndex, MongoIndexCatalog, MongoIndexKey, MongoIndexKeyKind, MAX_INDEXES};
use mongodb::{
    bson::{doc, Bson, Document, RawDocumentBuf},
    Database,
};

pub(super) async fn list(database: &Database, collection: &str) -> Result<MongoIndexCatalog, ()> {
    const BATCH_SIZE: u32 = 4;
    let mut cursor = database.run_cursor_command(doc! {
        "listIndexes": collection,
        "cursor": { "batchSize": BATCH_SIZE as i32 },
    })
        .batch_size(BATCH_SIZE)
        .await
        .map_err(|_| ())?
        .with_type::<RawDocumentBuf>();
    let mut indexes = Vec::new();
    while cursor.advance().await.map_err(|_| ())? {
        if indexes.len() == MAX_INDEXES {
            return Err(());
        }
        let raw = cursor.deserialize_current().map_err(|_| ())?;
        indexes.push(describe(super::documents::decode(&raw)?)?);
    }
    Ok(MongoIndexCatalog { indexes })
}

fn describe(mut definition: Document) -> Result<MongoIndex, ()> {
    let Some(Bson::String(name)) = definition.remove("name") else { return Err(()) };
    let Some(Bson::Document(pattern)) = definition.remove("key") else { return Err(()) };
    let keys = pattern.into_iter().map(|(field, value)| {
        let kind = match value {
            Bson::Int32(direction @ (1 | -1)) => MongoIndexKeyKind::Direction(direction),
            Bson::Int64(direction @ (1 | -1)) => MongoIndexKeyKind::Direction(direction as i32),
            Bson::Double(1.0) => MongoIndexKeyKind::Direction(1),
            Bson::Double(-1.0) => MongoIndexKeyKind::Direction(-1),
            Bson::String(kind) => MongoIndexKeyKind::Identifier(kind),
            _ => return Err(()),
        };
        Ok(MongoIndexKey { field, kind })
    }).collect::<Result<Vec<_>, _>>()?;
    let options = super::documents::extended_json(definition)?;
    Ok(MongoIndex { name, keys, options })
}
