use mongodb::{
    options::{ClientOptions, ServerAddress},
    Client,
};
use std::{
    net::{Ipv4Addr, SocketAddr, SocketAddrV4},
    time::Duration,
};

pub(super) async fn read(port: u16) -> Result<Vec<String>, ()> {
    let address = SocketAddrV4::new(Ipv4Addr::LOCALHOST, port);
    let options = ClientOptions::builder()
        .hosts(vec![ServerAddress::from(SocketAddr::V4(address))])
        .direct_connection(true)
        .retry_reads(false)
        .max_pool_size(1)
        .connect_timeout(Duration::from_secs(3))
        .server_selection_timeout(Duration::from_secs(3))
        .build();
    let client = Client::with_options(options).map_err(|_| ())?;
    let result = client
        .list_database_names()
        .await
        .map_err(|_| ())
        .and_then(super::names::validate);
    client.shutdown().await;
    result
}
