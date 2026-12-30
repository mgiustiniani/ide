# C4 Database Components

Implemented providers in the desktop application. See [ARC42 chapter 5](../arc42/arc42-template.adoc) for domain ownership and extension points.

```mermaid
flowchart LR
    subgraph Desktop[Desktop frontend]
        Tools[Bottom tool-window host] -->|Keeps the database view mounted across tab changes| Workbench
        Catalog[Database provider catalog]
        Workbench[Database Workbench] --> Catalog
        Workbench --> JDBCView[JDBC relational workbench: SQL console, ER modeler, table designer, visual query, data grid, schema sync & import]
        Workbench --> KeyView[Local key browser and adapter]
        Workbench --> MongoView[Local document browser, index catalog & visual aggregation builder]
        JDBCView -->|Pending operations and transactions| Guard[Workspace transition guard]
    end
    subgraph Native[Rust backend]
        JDBCService[JDBC connection service]
        KeyService[Key-value session service]
        Activation[Workspace activation] -->|Retires previous connections| KeyService
        Broker[MongoDB read authorization broker] --> Supervisor[MongoDB worker supervisor]
    end
    JDBCView -->|SQL and transaction requests| JDBCService
    JDBCService -->|Owned process over private stdio| JDBCBridge[Private JDBC bridge]
    JDBCBridge --> JDBC[User-selected JDBC database]
    KeyView -->|Scoped scan and inspection| KeyService
    KeyService -->|RESP over loopback| KeyStore[Local Redis or Valkey server]
    MongoView -->|One-shot read authorization| Broker
    Supervisor -->|Owned process over private stdio| Worker[Optional MongoDB read worker]
    Worker -->|Name lists, document samples and exact ID lookup| MongoDB[Local MongoDB server]
```

Editable views in [workspace.dsl](workspace.dsl) use the keys `DatabaseWorkbenchComponents` and `DatabaseServicesComponents`.
