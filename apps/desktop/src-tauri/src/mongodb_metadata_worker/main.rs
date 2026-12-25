//! Internal, read-only MongoDB metadata worker. A supervisor must enforce its deadline.
#[path = "documents.rs"]
mod documents;
#[path = "limits.rs"]
mod limits;
mod lookup;
mod indexes;
#[path = "metadata.rs"]
mod metadata;
#[path = "../mongodb_document_id.rs"]
mod mongodb_document_id;
#[path = "../mongodb_index_catalog.rs"]
mod mongodb_index_catalog;
#[path = "../mongodb_metadata_names.rs"]
mod mongodb_metadata_names;
#[path = "../mongodb_read_result.rs"]
mod mongodb_read_result;
#[path = "request.rs"]
mod request;

use std::io::{self, Read, Write};

fn main() {
    if run().is_err() {
        eprintln!("MongoDB metadata could not be read.");
        std::process::exit(1);
    }
}

fn run() -> Result<(), ()> {
    limits::apply()?;
    let mut input = Vec::new();
    io::stdin()
        .take(4097)
        .read_to_end(&mut input)
        .map_err(|_| ())?;
    if input.len() > 4096 {
        return Err(());
    }
    let request: request::WorkerRequest = serde_json::from_slice(&input).map_err(|_| ())?;
    if !request.is_valid() {
        return Err(());
    }
    let output_limit = match request.scope() {
        mongodb_read_result::MongoReadScope::Document(_) => {
            mongodb_read_result::MAX_LOOKUP_OUTPUT_BYTES
        }
        _ => mongodb_read_result::MAX_SAMPLE_OUTPUT_BYTES,
    };
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .map_err(|_| ())?;
    let result = runtime.block_on(metadata::read(request))?;
    let output = serde_json::to_vec(&result).map_err(|_| ())?;
    if output.len() > output_limit {
        return Err(());
    }
    io::stdout().write_all(&output).map_err(|_| ())
}
