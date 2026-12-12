//! Routes bounded daemon replies to the request that owns their JSON-RPC ID.

use serde_json::Value;
use std::collections::BTreeMap;
use std::io::{BufRead, BufReader, Read};
use std::sync::mpsc::{self, Receiver, SyncSender};
use std::sync::{Arc, Mutex};
use std::thread;

const MAX_RESPONSE_BYTES: usize = 2 * 1024 * 1024;
const MAX_PENDING_REPLIES: usize = 2;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) enum ResponseFailure {
    StreamClosed,
    ResponseTooLarge,
    InvalidJson,
    InvalidEnvelope,
    UnexpectedId,
}

impl ResponseFailure {
    pub(super) fn is_protocol_error(self) -> bool {
        matches!(
            self,
            Self::InvalidJson | Self::InvalidEnvelope | Self::UnexpectedId
        )
    }

    pub(super) fn trace_reason(self) -> &'static str {
        match self {
            Self::StreamClosed => "response_stream_closed",
            Self::ResponseTooLarge => "response_too_large",
            Self::InvalidJson => "invalid_json_response",
            Self::InvalidEnvelope => "invalid_response_envelope",
            Self::UnexpectedId => "response_id_mismatch",
        }
    }
}

type Reply = Result<Value, ResponseFailure>;

#[derive(Default)]
struct ResponseState {
    pending: BTreeMap<u64, SyncSender<Reply>>,
    failure: Option<ResponseFailure>,
}

#[derive(Clone, Default)]
pub(super) struct RpcResponses(Arc<Mutex<ResponseState>>);

pub(super) struct PendingReply {
    pub(super) inbox: Receiver<Reply>,
    responses: RpcResponses,
    id: u64,
}

impl Drop for PendingReply {
    fn drop(&mut self) {
        if let Ok(mut state) = self.responses.0.lock() {
            state.pending.remove(&self.id);
        }
    }
}

impl RpcResponses {
    pub(super) fn read_from(stream: impl Read + Send + 'static) -> Self {
        let responses = Self::default();
        let receiver = responses.clone();
        thread::spawn(move || {
            let failure = receiver.read_replies(BufReader::new(stream));
            receiver.fail(failure);
        });
        responses
    }

    pub(super) fn expect(&self, id: u64) -> Result<PendingReply, ResponseFailure> {
        let mut state = self.0.lock().map_err(|_| ResponseFailure::StreamClosed)?;
        if let Some(failure) = state.failure {
            return Err(failure);
        }
        if state.pending.len() >= MAX_PENDING_REPLIES || state.pending.contains_key(&id) {
            return Err(ResponseFailure::UnexpectedId);
        }
        let (sender, inbox) = mpsc::sync_channel(1);
        state.pending.insert(id, sender);
        Ok(PendingReply {
            inbox,
            id,
            responses: self.clone(),
        })
    }

    fn fail(&self, failure: ResponseFailure) {
        if let Ok(mut state) = self.0.lock() {
            state.failure = Some(failure);
            for (_, waiting) in std::mem::take(&mut state.pending) {
                let _ = waiting.try_send(Err(failure));
            }
        }
    }

    fn read_replies(&self, mut stream: impl BufRead) -> ResponseFailure {
        loop {
            let reply = read_frame(&mut stream).and_then(|frame| self.route(&frame));
            if let Err(failure) = reply {
                return failure;
            }
        }
    }

    fn route(&self, frame: &[u8]) -> Result<(), ResponseFailure> {
        let reply: Value =
            serde_json::from_slice(frame).map_err(|_| ResponseFailure::InvalidJson)?;
        let id = reply["id"]
            .as_u64()
            .ok_or(ResponseFailure::InvalidEnvelope)?;
        if reply["jsonrpc"] != "2.0" {
            return Err(ResponseFailure::InvalidEnvelope);
        }
        let mut state = self.0.lock().map_err(|_| ResponseFailure::StreamClosed)?;
        let waiting = state
            .pending
            .remove(&id)
            .ok_or(ResponseFailure::UnexpectedId)?;
        waiting
            .try_send(Ok(reply))
            .map_err(|_| ResponseFailure::UnexpectedId)
    }
}

/// A missing newline leaves an incomplete frame, including at the response limit.
fn read_frame(stream: &mut impl BufRead) -> Result<Vec<u8>, ResponseFailure> {
    let mut frame = Vec::new();
    loop {
        let chunk = stream
            .fill_buf()
            .map_err(|_| ResponseFailure::StreamClosed)?;
        if chunk.is_empty() {
            return Err(ResponseFailure::StreamClosed);
        }
        let newline = chunk.iter().position(|byte| *byte == b'\n');
        let end = newline.unwrap_or(chunk.len());
        if end > MAX_RESPONSE_BYTES - frame.len() {
            return Err(ResponseFailure::ResponseTooLarge);
        }
        frame.extend_from_slice(&chunk[..end]);
        stream.consume(end + usize::from(newline.is_some()));
        if newline.is_some() {
            return Ok(frame);
        }
    }
}

#[cfg(test)]
#[path = "rpc_responses_tests.rs"]
mod tests;
