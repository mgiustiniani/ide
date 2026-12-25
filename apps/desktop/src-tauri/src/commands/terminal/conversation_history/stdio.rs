//! Bounded NDJSON framing over a conversation adapter's stdio process.
use serde::{de::DeserializeOwned, Serialize};
use serde_json::{json, Map, Value};
use std::{
    io::{self, BufRead, BufReader, Write},
    process::{ChildStdin, ChildStdout},
    thread,
    time::{Duration, Instant},
};

mod process;
pub(super) use process::exchange;

const PROCESS: &str = "The agent conversation service could not be started or contacted.";
const PROTOCOL: &str = "The agent returned an invalid conversation response.";
const LIMIT: usize = 2 * 1024 * 1024;

pub(super) struct Client<'a> {
    input: ChildStdin,
    output: BufReader<ChildStdout>,
    deadline: Instant,
    cancelled: &'a dyn Fn() -> bool,
    remaining: usize,
    next_id: u32,
    buffered: Vec<u8>,
}

impl Client<'_> {
    pub(super) fn request<T: DeserializeOwned>(
        &mut self,
        method: &str,
        params: impl Serialize,
    ) -> Result<T, String> {
        self.request_events(method, params, |_| Ok(()))
    }

    pub(super) fn request_events<T: DeserializeOwned>(
        &mut self,
        method: &str,
        params: impl Serialize,
        mut observe: impl FnMut(Notification) -> Result<(), String>,
    ) -> Result<T, String> {
        let id = self.begin_request(method, params)?;
        loop {
            match self.poll()? {
                Some(Packet::Notification(event)) => observe(event)?,
                Some(Packet::Response(response)) => return response.decode(id),
                None => thread::sleep(Duration::from_millis(5)),
            }
        }
    }

    pub(super) fn begin_request(
        &mut self,
        method: &str,
        params: impl Serialize,
    ) -> Result<u32, String> {
        self.next_id += 1;
        self.send(json!({ "method": method, "params": params, "id": self.next_id }))?;
        Ok(self.next_id)
    }

    pub(super) fn set_deadline(&mut self, budget: Duration) {
        self.deadline = Instant::now() + budget;
    }

    pub(super) fn notify(&mut self, method: &str) -> Result<(), String> {
        self.send(json!({ "method": method }))
    }

    fn send(&mut self, frame: Value) -> Result<(), String> {
        let mut bytes = serde_json::to_vec(&frame).map_err(|_| PROTOCOL)?;
        bytes.push(b'\n');
        let mut rest = bytes.as_slice();
        while !rest.is_empty() {
            self.check_deadline()?;
            match self.input.write(rest) {
                Ok(n) if n > 0 => rest = &rest[n..],
                Err(error) if retry_io(&error) => thread::sleep(Duration::from_millis(5)),
                _ => return Err(PROCESS.into()),
            }
        }
        Ok(())
    }

    pub(super) fn poll(&mut self) -> Result<Option<Packet>, String> {
        let Some(frame) = self.frame()? else {
            return Ok(None);
        };
        let mut object =
            serde_json::from_slice::<Map<String, Value>>(&frame).map_err(|_| PROTOCOL)?;
        match (object.remove("id"), object.remove("method")) {
            (None, Some(Value::String(method))) => Ok(Some(Packet::Notification(Notification {
                method,
                params: object.remove("params").unwrap_or(Value::Null),
            }))),
            (Some(id), None) => {
                let id = id
                    .as_u64()
                    .and_then(|id| u32::try_from(id).ok())
                    .ok_or(PROTOCOL)?;
                Ok(Some(Packet::Response(Response { id, fields: object })))
            }
            _ => Err(PROTOCOL.into()),
        }
    }

    fn frame(&mut self) -> Result<Option<Vec<u8>>, String> {
        loop {
            self.check_deadline()?;
            let bytes = match self.output.fill_buf() {
                Ok([]) => return Err(PROCESS.into()),
                Ok(bytes) => bytes,
                Err(error) if retry_io(&error) => return Ok(None),
                Err(_) => return Err(PROCESS.into()),
            };
            let newline = bytes.iter().position(|byte| *byte == b'\n');
            let count = newline.map_or(bytes.len(), |index| index + 1);
            self.remaining = self
                .remaining
                .checked_sub(count)
                .ok_or("Conversation history exceeds the response limit.")?;
            self.buffered.extend_from_slice(&bytes[..count]);
            self.output.consume(count);
            if newline.is_some() {
                return Ok(Some(std::mem::take(&mut self.buffered)));
            }
        }
    }

    fn check_deadline(&self) -> Result<(), String> {
        if (self.cancelled)() {
            return Err(super::STALE.into());
        }
        if Instant::now() >= self.deadline {
            return Err("The agent conversation request timed out.".into());
        }
        Ok(())
    }
}

pub(super) enum Packet {
    Notification(Notification),
    Response(Response),
}

pub(super) struct Notification {
    pub(super) method: String,
    pub(super) params: Value,
}

pub(super) struct Response {
    id: u32,
    fields: Map<String, Value>,
}

impl Response {
    pub(super) fn decode<T: DeserializeOwned>(mut self, id: u32) -> Result<T, String> {
        if self.id != id {
            return Err(PROTOCOL.into());
        }
        if self.fields.contains_key("error") {
            return Err("The agent refused the conversation request.".into());
        }
        let result = self.fields.remove("result").ok_or(PROTOCOL)?;
        serde_json::from_value(result).map_err(|_| PROTOCOL.into())
    }
}

fn retry_io(error: &io::Error) -> bool {
    matches!(
        error.kind(),
        io::ErrorKind::WouldBlock | io::ErrorKind::Interrupted
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, os::unix::fs::PermissionsExt, process::Command};

    fn replay(script: &str) -> (Result<Value, String>, bool) {
        let directory = super::super::super::session_directory::PrivateSessionDirectory::create(
            &std::env::current_dir().unwrap(),
        )
        .unwrap();
        let executable = directory.path().join("agent");
        fs::write(
            &executable,
            format!("#!/bin/sh\nread -r request\n{script}\n"),
        )
        .unwrap();
        fs::set_permissions(&executable, fs::Permissions::from_mode(0o700)).unwrap();
        let mut pending = None;
        let result = exchange(
            &mut pending,
            Command::new(executable),
            || false,
            |client| client.request("initialize", json!({})),
        );
        (result, pending.is_none())
    }

    #[test]
    fn ignores_notifications_and_checks_response_identity() {
        let (ready, reaped) = replay(
            "printf '%s\\n' '{\"method\":\"status\"}' '{\"id\":1,\"result\":{\"ready\":true}}'",
        );
        assert_eq!(ready.unwrap(), json!({"ready": true}));
        assert!(reaped);
        let (stale, reaped) = replay("printf '%s\\n' '{\"id\":2,\"result\":{}}'");
        assert_eq!(stale.unwrap_err(), PROTOCOL);
        assert!(reaped);
    }

    #[test]
    fn refuses_oversized_unterminated_frames_and_reaps_the_service() {
        let (invalid, reaped) = replay("head -c 2097153 /dev/zero; sleep 5");
        assert_eq!(
            invalid.unwrap_err(),
            "Conversation history exceeds the response limit."
        );
        assert!(reaped);
    }
}
