use super::*;
use std::collections::BTreeSet;

const INVALID: &str = "The JDBC session returned invalid or uncorrelated index metadata.";
const MAX_IDENTIFIER: usize = 512;
const MAX_INDEXES: usize = 128;
const MAX_COLUMNS: usize = 64;

#[derive(Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Table {
    catalog: Option<String>,
    schema: Option<String>,
    name: String,
}

impl Table {
    fn valid(&self) -> bool {
        identifier(&self.name)
            && self.catalog.as_deref().is_none_or(identifier)
            && self.schema.as_deref().is_none_or(identifier)
    }

    fn fields(&self) -> Vec<u8> {
        [
            self.catalog.as_deref().unwrap_or_default(),
            self.schema.as_deref().unwrap_or_default(),
            &self.name,
        ]
        .iter()
        .flat_map(|field| BASE64.encode(field).into_bytes().into_iter().chain([b'\n']))
        .collect()
    }
}

fn identifier(text: &str) -> bool {
    !text.is_empty()
        && text.encode_utf16().count() < MAX_IDENTIFIER
        && !text.chars().any(char::is_control)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request {
    #[serde(flatten)]
    scope: Scope,
    table: Table,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Catalog {
    table: Table,
    indexes: Vec<Index>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Index {
    qualifier: Option<String>,
    name: String,
    unique: Option<bool>,
    filter: Option<String>,
    columns: Vec<Column>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Column {
    name: Option<String>,
    direction: Option<Direction>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum Direction {
    Ascending,
    Descending,
}

impl Catalog {
    fn read(value: Value, table: &Table) -> Result<Self, String> {
        let catalog: Self = serde_json::from_value(value).map_err(|_| INVALID)?;
        let mut identities = BTreeSet::new();
        let indexes_valid = catalog.indexes.iter().all(|index| {
            identifier(&index.name)
                && index.qualifier.as_deref().is_none_or(identifier)
                && identities.insert((&index.qualifier, &index.name))
                && index
                    .filter
                    .as_ref()
                    .is_none_or(|filter| filter.encode_utf16().count() <= 1024)
                && !index.columns.is_empty()
                && index.columns.len() <= MAX_COLUMNS
                && index.columns.iter().all(|column| {
                    column.name.as_ref().is_none_or(|name| {
                        !name.is_empty() && name.encode_utf16().count() < MAX_IDENTIFIER
                    })
                })
        });
        if catalog.table != *table
            || catalog.indexes.len() > MAX_INDEXES
            || catalog
                .indexes
                .iter()
                .map(|index| index.columns.len())
                .sum::<usize>()
                > 512
            || !indexes_valid
        {
            return Err(INVALID.into());
        }
        Ok(catalog)
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResultView {
    #[serde(flatten)]
    scope: Scope,
    #[serde(flatten)]
    catalog: Catalog,
    session: Info,
}

#[tauri::command]
pub async fn inspect_java_database_indexes(
    window: WebviewWindow,
    state: State<'_, JavaDatabaseSessionState>,
    request: Request,
) -> Result<ResultView, String> {
    validate_scope(&window, &request.scope)?;
    if !request.table.valid() {
        return Err("Select a table with an exact name from the current schema.".into());
    }
    let state = state.inner().clone();
    super::super::super::blocking::run(move || {
        let handle = state.reserve(&request.scope, "indexes")?;
        let (value, session) = handle.request("indexes", request.table.fields())?;
        super::super::super::workspace_registry::with_root_activation(|| {
            state.handle(&request.scope).map(|_| ())
        })?;
        Ok(ResultView {
            scope: request.scope,
            catalog: Catalog::read(value, &request.table)?,
            session,
        })
    })
    .await
}
