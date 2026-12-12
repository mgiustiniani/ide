use serde::Deserialize;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Request {
    action: Action,
    pub port: u16,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
enum Action {
    ListDatabases,
}

pub(super) fn parse(input: &[u8]) -> Result<Request, ()> {
    if input.len() > 4096 {
        return Err(());
    }
    let request: Request = serde_json::from_slice(input).map_err(|_| ())?;
    if request.port == 0 {
        return Err(());
    }
    match request.action {
        Action::ListDatabases => Ok(request),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn admits_only_the_read_only_loopback_request_shape() {
        assert_eq!(
            parse(br#"{"action":"listDatabases","port":27017}"#)
                .unwrap()
                .port,
            27017
        );
        for value in [
            br#"{"action":"listDatabases","port":0}"#.as_slice(),
            br#"{"action":"dropDatabase","port":27017}"#,
            br#"{"action":"listDatabases","port":27017,"host":"remote"}"#,
            br#"{"action":"listDatabases","port":27017,"password":"secret"}"#,
            br#"{"action":"listDatabases","port":65536}"#,
        ] {
            assert!(parse(value).is_err());
        }
        assert!(parse(&vec![b' '; 4097]).is_err());
    }
}
