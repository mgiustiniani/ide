use super::*;

const INVALID: &str = "The JDBC session returned invalid or uncorrelated constraint metadata.";
const MAX_IDENTIFIER: usize = 512;
const MAX_PRIMARY_KEYS: usize = 256;
const MAX_FOREIGN_KEYS: usize = 512;
const MAX_KEY_COLUMNS: usize = 32;

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TableIdentity {
    pub catalog: Option<String>,
    pub schema: Option<String>,
    pub name: String,
}

impl TableIdentity {
    fn valid(&self) -> bool {
        identifier(&self.name)
            && self.catalog.as_deref().is_none_or(identifier)
            && self.schema.as_deref().is_none_or(identifier)
    }
}

fn identifier(text: &str) -> bool {
    !text.is_empty()
        && text.encode_utf16().count() < MAX_IDENTIFIER
        && !text.chars().any(char::is_control)
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub enum ReferentialRule {
    #[serde(rename = "cascade")]
    Cascade,
    #[serde(rename = "restrict")]
    Restrict,
    #[serde(rename = "set-null")]
    SetNull,
    #[serde(rename = "set-default")]
    SetDefault,
    #[serde(rename = "no-action")]
    NoAction,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PrimaryKey {
    pub table: TableIdentity,
    pub constraint_name: Option<String>,
    pub columns: Vec<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ForeignKey {
    pub name: Option<String>,
    pub fk_table: TableIdentity,
    pub fk_columns: Vec<String>,
    pub pk_table: TableIdentity,
    pub pk_columns: Vec<String>,
    pub update_rule: Option<ReferentialRule>,
    pub delete_rule: Option<ReferentialRule>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ConstraintsCatalog {
    pub primary_keys: Vec<PrimaryKey>,
    pub foreign_keys: Vec<ForeignKey>,
    pub truncated: bool,
}

impl ConstraintsCatalog {
    pub fn read(value: Value) -> Result<Self, String> {
        let catalog: Self = serde_json::from_value(value).map_err(|_| INVALID)?;
        if catalog.primary_keys.len() > MAX_PRIMARY_KEYS
            || catalog.foreign_keys.len() > MAX_FOREIGN_KEYS
        {
            return Err(INVALID.into());
        }
        let pks_valid = catalog.primary_keys.iter().all(|pk| {
            pk.table.valid()
                && pk.constraint_name.as_deref().is_none_or(identifier)
                && !pk.columns.is_empty()
                && pk.columns.len() <= MAX_KEY_COLUMNS
                && pk.columns.iter().all(|col| identifier(col))
        });
        let fks_valid = catalog.foreign_keys.iter().all(|fk| {
            fk.name.as_deref().is_none_or(identifier)
                && fk.fk_table.valid()
                && fk.pk_table.valid()
                && !fk.fk_columns.is_empty()
                && fk.fk_columns.len() <= MAX_KEY_COLUMNS
                && fk.fk_columns.len() == fk.pk_columns.len()
                && fk.fk_columns.iter().all(|col| identifier(col))
                && fk.pk_columns.iter().all(|col| identifier(col))
        });
        if !pks_valid || !fks_valid {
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
    catalog: ConstraintsCatalog,
    session: Info,
}

#[tauri::command]
pub async fn inspect_java_database_constraints(
    window: WebviewWindow,
    state: State<'_, JavaDatabaseSessionState>,
    request: Scope,
) -> Result<ResultView, String> {
    validate_scope(&window, &request)?;
    let state = state.inner().clone();
    super::super::super::blocking::run(move || {
        let handle = state.reserve(&request, "constraints")?;
        let (value, session) = handle.request("constraints", vec![])?;
        super::super::super::workspace_registry::with_root_activation(|| {
            state.handle(&request).map(|_| ())
        })?;
        Ok(ResultView {
            scope: request,
            catalog: ConstraintsCatalog::read(value)?,
            session,
        })
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn validates_primary_and_foreign_key_constraint_catalogs_and_rejects_malformed_payloads() {
        let valid = json!({
            "primaryKeys": [
                {
                    "table": { "catalog": null, "schema": "PUBLIC", "name": "USERS" },
                    "constraintName": "PK_USERS",
                    "columns": ["ID"]
                }
            ],
            "foreignKeys": [
                {
                    "name": "FK_ORDERS_USER",
                    "fkTable": { "catalog": null, "schema": "PUBLIC", "name": "ORDERS" },
                    "fkColumns": ["USER_ID"],
                    "pkTable": { "catalog": null, "schema": "PUBLIC", "name": "USERS" },
                    "pkColumns": ["ID"],
                    "updateRule": "no-action",
                    "deleteRule": "cascade"
                }
            ],
            "truncated": false
        });
        let parsed = ConstraintsCatalog::read(valid).unwrap();
        assert_eq!(parsed.primary_keys.len(), 1);
        assert_eq!(parsed.foreign_keys.len(), 1);
        assert_eq!(
            parsed.foreign_keys[0].delete_rule,
            Some(ReferentialRule::Cascade)
        );

        // Reject mismatched fkColumns / pkColumns lengths
        let mismatched = json!({
            "primaryKeys": [],
            "foreignKeys": [
                {
                    "name": "FK_BAD",
                    "fkTable": { "catalog": null, "schema": "PUBLIC", "name": "ORDERS" },
                    "fkColumns": ["USER_ID", "ORG_ID"],
                    "pkTable": { "catalog": null, "schema": "PUBLIC", "name": "USERS" },
                    "pkColumns": ["ID"],
                    "updateRule": null,
                    "deleteRule": null
                }
            ],
            "truncated": false
        });
        assert!(ConstraintsCatalog::read(mismatched).is_err());

        // Reject control characters in table names
        let control_char = json!({
            "primaryKeys": [
                {
                    "table": { "catalog": null, "schema": "PUBLIC", "name": "BAD\nNAME" },
                    "constraintName": null,
                    "columns": ["ID"]
                }
            ],
            "foreignKeys": [],
            "truncated": false
        });
        assert!(ConstraintsCatalog::read(control_char).is_err());
    }
}
