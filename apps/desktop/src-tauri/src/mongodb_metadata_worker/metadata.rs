use crate::mongodb_metadata_names::{valid_name, MAX_NAMES, MAX_TOTAL_NAME_BYTES};
use crate::mongodb_read_result::MongoReadResult;
use crate::request::WorkerRequest;
use mongodb::{
    bson::doc,
    options::{ClientOptions, ServerAddress},
    Client,
};
use std::{
    net::{Ipv4Addr, SocketAddr, SocketAddrV4},
    time::Duration,
};

pub(super) async fn read(request: WorkerRequest) -> Result<MongoReadResult, ()> {
    let address = SocketAddrV4::new(Ipv4Addr::LOCALHOST, request.port());
    let options = ClientOptions::builder()
        .hosts(vec![ServerAddress::from(SocketAddr::V4(address))])
        .direct_connection(true)
        .retry_reads(false)
        .max_pool_size(1)
        .connect_timeout(Duration::from_secs(3))
        .server_selection_timeout(Duration::from_secs(3))
        .build();
    let client = Client::with_options(options).map_err(|_| ())?;
    let result = match &request {
        WorkerRequest::ListDatabases { .. } => client
            .list_database_names()
            .await
            .map(MongoReadResult::Names)
            .map_err(|_| ()),
        WorkerRequest::ListCollections { database, .. } => collection_names(&client, database)
            .await
            .map(MongoReadResult::Names),
        WorkerRequest::SampleDocuments {
            database,
            collection,
            ..
        } => super::documents::sample(&client.database(database), collection)
            .await
            .map(MongoReadResult::Sample),
        WorkerRequest::FindDocument {
            database,
            collection,
            lookup,
            ..
        } => super::lookup::find(&client.database(database), collection, lookup)
            .await
            .map(MongoReadResult::Sample),
        WorkerRequest::ListIndexes { database, collection, .. } =>
            super::indexes::list(&client.database(database), collection)
                .await
                .map(MongoReadResult::Indexes),
    };
    client.shutdown().await;
    result.and_then(|output| output.validate(request.scope()))
}

async fn collection_names(client: &Client, database: &str) -> Result<Vec<String>, ()> {
    const BATCH_SIZE: u32 = 32;
    let mut cursor = client
        .database(database)
        .run_cursor_command(doc! {
            "listCollections": 1,
            "nameOnly": true,
            "cursor": { "batchSize": BATCH_SIZE as i32 },
        })
        .batch_size(BATCH_SIZE)
        .await
        .map_err(|_| ())?;
    let mut names = Vec::new();
    let mut total = 0;
    while cursor.advance().await.map_err(|_| ())? {
        let document = cursor.deserialize_current().map_err(|_| ())?;
        let name = document.get_str("name").map_err(|_| ())?;
        if names.len() == MAX_NAMES || !valid_name(name) {
            return Err(());
        }
        total += name.len();
        if total > MAX_TOTAL_NAME_BYTES {
            return Err(());
        }
        names.push(name.to_owned());
    }
    Ok(names)
}
