//! Internal, read-only MongoDB metadata worker. A supervisor must enforce its deadline.
#[path = "mongodb_metadata/database_names.rs"]
mod database_names;
#[path = "mongodb_metadata/request.rs"]
mod request;

use std::io::{self, Read, Write};

fn main() {
    if run().is_err() {
        eprintln!("MongoDB metadata could not be read.");
        std::process::exit(1);
    }
}

fn run() -> Result<(), ()> {
    let mut input = Vec::new();
    io::stdin()
        .take(4097)
        .read_to_end(&mut input)
        .map_err(|_| ())?;
    let request = request::parse(&input)?;
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .map_err(|_| ())?;
    let names = runtime.block_on(database_names::read(request.port))?;
    let output = serde_json::to_vec(&names).map_err(|_| ())?;
    io::stdout().write_all(&output).map_err(|_| ())
}
