# Local Database Browsers

Implemented desktop interactions. See [ARC42 section 6.10](../runtime-reference.md) for user consent, provider scope and retirement rules.

## Inspect a Redis or Valkey key

```mermaid
sequenceDiagram

  actor Developer as Developer<br />[Person]
  participant Desktop as Desktop App<br />[Container: React, Vite, Tauri WebView]
  participant Native as Rust Backend<br />[Container: Rust, Tauri]
  participant Keys as Local Redis or Valkey Server<br />[Software System]

  Developer->>Desktop: Authorizes the loopback connection and selects a key from the current page
  Desktop->>Native: Requests inspection for the current workspace and session<br />[Tauri IPC]
  Native->>Keys: Checks the authorized session and reads bounded key details<br />[RESP over loopback TCP]
  Keys-->>Native: Returns type, expiry and available contents<br />[RESP over loopback TCP]
  Native->>Desktop: Returns correlated observations or reports a refusal<br />[Tauri IPC]
```

## Retire a key browser during workspace activation

The backend closes the prior socket as part of workspace activation. The WebView separately clears its visible results and resets consent. A request queued for the retired connection cannot attach to the new workspace.

```mermaid
sequenceDiagram

  actor Developer as Developer<br />[Person]
  participant Desktop as Desktop App<br />[Container: React, Vite, Tauri WebView]
  participant Native as Rust Backend<br />[Container: Rust, Tauri]
  participant Keys as Local Redis or Valkey Server<br />[Software System]
  participant Files as OS File System<br />[Software System]

  Developer->>Desktop: Selects another registered workspace
  Desktop->>Native: Requests workspace activation<br />[Tauri IPC]
  Native->>Keys: Shuts down the prior workspace's connection<br />[RESP over loopback TCP]
  Native->>Files: Activates the selected registered workspace
  Native->>Desktop: Returns the new workspace authority after retirement<br />[Tauri IPC]
```

## Sample a MongoDB collection

```mermaid
sequenceDiagram

  actor Developer as Developer<br />[Person]
  participant Desktop as Desktop App<br />[Container: React, Vite, Tauri WebView]
  participant Native as Rust Backend<br />[Container: Rust, Tauri]
  participant Worker as Optional MongoDB Read Worker<br />[Container: Rust, MongoDB driver]
  participant Mongo as Local MongoDB Server<br />[Software System]

  Developer->>Desktop: Authorizes a sample for a returned database and collection
  Desktop->>Native: Prepares the read with the current workspace and document identity<br />[Tauri IPC]
  Native->>Desktop: Returns a one-shot authorization after checking the WebView<br />[Tauri IPC]
  Desktop->>Native: Executes the captured authorization<br />[Tauri IPC]
  Native->>Worker: Rechecks the request and owns the worker for this read<br />[Private stdio]
  Worker->>Mongo: Reads a bounded cursor sample<br />[MongoDB protocol over loopback TCP]
  Mongo-->>Worker: Returns the selected documents<br />[MongoDB protocol over loopback TCP]
  Worker-->>Native: Returns bounded canonical Extended JSON and exits<br />[Private stdio]
  Native->>Desktop: Returns the correlated result if still current<br />[Tauri IPC]
```

## Find a MongoDB document by typed ID

```mermaid
sequenceDiagram
  actor Developer as Developer<br />[Person]
  participant Desktop as Desktop App<br />[Container: React, Vite, Tauri WebView]
  participant Native as Rust Backend<br />[Container: Rust, Tauri]
  participant Worker as Optional MongoDB Read Worker<br />[Container: Rust, MongoDB driver]
  participant Mongo as Local MongoDB Server<br />[Software System]

  Developer->>Desktop: Selects the ID type and value and authorizes the lookup
  Desktop->>Native: Prepares the exact ID for the active workspace and document<br />[Tauri IPC]
  Native->>Desktop: Returns a one-shot authorization<br />[Tauri IPC]
  Desktop->>Native: Executes the captured authorization<br />[Tauri IPC]
  Native->>Worker: Starts an owned worker with the captured ID and collection<br />[Private stdio]
  Worker->>Mongo: Queries the literal ID using the exact BSON comparison<br />[MongoDB protocol over loopback TCP]
  Mongo-->>Worker: Returns the bounded match set<br />[MongoDB protocol over loopback TCP]
  Worker-->>Native: Returns zero or one verified document or refuses an ambiguous result<br />[Private stdio]
  Native->>Desktop: Publishes the result only while its scope is current<br />[Tauri IPC]
```

## Inspect a MongoDB collection's indexes

The developer selects an index catalog for the current collection and authorizes that read. The worker uses MongoDB's fixed index-listing command and preserves the order of compound index keys. The desktop discards results from a retired workspace or document.

```mermaid
sequenceDiagram

  actor Developer as Developer<br />[Person]
  participant DesktopApp as Desktop App<br />[Container: React, Vite, Tauri WebView]
  participant RustBackend as Rust Backend<br />[Container: Rust, Tauri]
  participant OptionalMongoDBReadWorker as Optional MongoDB Read Worker<br />[Container: Rust, MongoDB driver]
  participant LocalMongoDBServer as Local MongoDB Server<br />[Software System]

  Developer->>DesktopApp: Selects Inspect indexes and authorizes the collection read
  DesktopApp->>RustBackend: Prepares the catalog request with the current workspace and document identity<br />[Tauri IPC]
  RustBackend->>DesktopApp: Returns a one-shot authorization<br />[Tauri IPC]
  DesktopApp->>RustBackend: Executes the captured authorization<br />[Tauri IPC]
  RustBackend->>OptionalMongoDBReadWorker: Starts an owned worker for the selected collection<br />[Private stdio]
  OptionalMongoDBReadWorker->>LocalMongoDBServer: Requests the index catalog with listIndexes<br />[MongoDB protocol over loopback TCP]
  LocalMongoDBServer-->>OptionalMongoDBReadWorker: Returns index definitions in cursor batches<br />[MongoDB protocol over loopback TCP]
  OptionalMongoDBReadWorker-->>RustBackend: Returns bounded index metadata with ordered keys<br />[Private stdio]
  RustBackend->>DesktopApp: Publishes the catalog while the workspace and document are current<br />[Tauri IPC]
```

Editable views in [workspace.dsl](workspace.dsl) use the keys `LocalKeyInspection`, `LocalKeyWorkspaceRetirement`, `LocalMongoSampling`, `LocalMongoDocumentLookup` and `LocalMongoIndexInspection`.
