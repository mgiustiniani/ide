use serde_json::Value;

use super::WorkerState;

pub(super) const LIMIT: usize = 16;
const MAX_ID: u32 = i32::MAX as u32;

pub(super) fn valid_ids(ids: &[u32]) -> bool {
    ids.len() <= LIMIT
        && ids.iter().all(|id| (1..=MAX_ID).contains(id))
        && ids.windows(2).all(|pair| pair[0] < pair[1])
}

#[derive(Clone, Copy)]
pub(super) enum Action {
    Create,
    RollbackTo(u32),
    Release(u32),
}

impl Action {
    pub(super) fn parse(action: &str, target: Option<u32>) -> Result<Option<Self>, String> {
        let valid = target.filter(|id| (1..=MAX_ID).contains(id));
        match (action, target, valid) {
            ("savepoint", None, None) => Ok(Some(Self::Create)),
            ("rollback-to", _, Some(id)) => Ok(Some(Self::RollbackTo(id))),
            ("release", _, Some(id)) => Ok(Some(Self::Release(id))),
            ("begin" | "commit" | "rollback" | "auto-commit" | "status", None, None) => Ok(None),
            _ => Err("Invalid JDBC transaction action or savepoint.".into()),
        }
    }

    pub(super) fn outcome(self) -> &'static str {
        match self {
            Self::Create => "savepoint-created",
            Self::RollbackTo(_) => "savepoint-rolled-back",
            Self::Release(_) => "savepoint-released",
        }
    }

    pub(super) fn prepare(self, state: WorkerState) -> Result<Prepared, String> {
        let before = state
            .savepoints
            .filter(|_| !state.auto_commit)
            .ok_or("Savepoints require a supported manual transaction.")?;
        let retained = match self {
            Self::Create if before.len() >= LIMIT => {
                return Err(
                    "Commit, roll back, or release a savepoint before creating another.".into(),
                );
            }
            Self::Create => before.len(),
            Self::RollbackTo(id) => position(&before, id)? + 1,
            Self::Release(id) => position(&before, id)?,
        };
        Ok(Prepared {
            action: self,
            before,
            retained,
            statements: state.statements_since_boundary,
        })
    }
}

fn position(ids: &[u32], id: u32) -> Result<usize, String> {
    ids.binary_search(&id)
        .map_err(|_| "That savepoint is no longer available.".into())
}

pub(super) struct Prepared {
    action: Action,
    before: Vec<u32>,
    retained: usize,
    statements: u32,
}

impl Prepared {
    pub(super) fn fields(&self) -> Vec<u8> {
        match self.action {
            Action::Create => Vec::new(),
            Action::RollbackTo(id) | Action::Release(id) => format!("{id}\n").into_bytes(),
        }
    }

    pub(super) fn confirm(&self, result: &Value, state: &WorkerState) -> Option<u32> {
        let id = u32::try_from(result.get("savepointId")?.as_u64()?).ok()?;
        let after = state.savepoints.as_deref()?;
        if state.auto_commit || state.statements_since_boundary != self.statements {
            return None;
        }
        let retained = &self.before[..self.retained];
        let confirmed = match self.action {
            Action::Create => after.strip_prefix(retained) == Some(&[id]),
            Action::RollbackTo(target) | Action::Release(target) => {
                id == target && after == retained
            }
        };
        (confirmed && valid_ids(after)).then_some(id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn manual(ids: &[u32]) -> WorkerState {
        WorkerState {
            auto_commit: false,
            supports_transactions: true,
            ddl_causes_commit: true,
            statements_since_boundary: 4,
            savepoints: Some(ids.to_vec()),
        }
    }

    #[test]
    fn a_partial_rollback_keeps_the_target_and_pending_work() {
        let action = Action::RollbackTo(3).prepare(manual(&[1, 3, 4])).unwrap();
        let result = json!({"savepointId":3});
        assert_eq!(action.confirm(&result, &manual(&[1, 3])), Some(3));
        assert_eq!(action.confirm(&result, &manual(&[1])), None);
        assert_eq!(action.confirm(&result, &manual(&[1, 3, 4])), None);
        let mut reset = manual(&[1, 3]);
        reset.statements_since_boundary = 0;
        assert!(reset.has_pending_work());
        assert_eq!(action.confirm(&result, &reset), None);
    }

    #[test]
    fn release_withdraws_later_savepoints_and_old_targets_are_refused() {
        let action = Action::Release(3).prepare(manual(&[1, 3, 4])).unwrap();
        let result = json!({"savepointId":3});
        assert_eq!(action.confirm(&result, &manual(&[1])), Some(3));
        assert_eq!(action.confirm(&result, &manual(&[1, 4])), None);
        assert!(Action::RollbackTo(3).prepare(manual(&[1])).is_err());
        assert!(Action::parse("commit", Some(3)).is_err());
        assert!(Action::parse("release", Some(0)).is_err());
        assert!(!valid_ids(&[1, 1]));
    }
}
