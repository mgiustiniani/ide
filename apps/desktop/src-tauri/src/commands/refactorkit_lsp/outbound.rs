use std::io::{self, Write};
use std::path::Path;

use serde_json::{json, Value};

use super::{file_uri, RefactorKitLspDocument};

// The packaged RefactorKit launcher bounds the UTF-8 JSON body, excluding the LSP header.
const MAX_BODY_BYTES: usize = 1024 * 1024;
const REQUEST_TOO_LARGE: &str = "The RefactorKit LSP request exceeds its 1 MiB JSON limit.";

pub(super) fn encode(message: &Value) -> Result<Vec<u8>, String> {
    let body = serde_json::to_vec(message)
        .map_err(|_| "Cannot encode the RefactorKit LSP request.".to_string())?;
    if body.len() > MAX_BODY_BYTES {
        return Err(REQUEST_TOO_LARGE.to_string());
    }
    Ok(body)
}

pub(super) fn document_opens(
    project_root: &Path,
    documents: &[RefactorKitLspDocument],
) -> Result<Vec<Value>, String> {
    documents
        .iter()
        .map(|document| {
            let uri = file_uri(&project_root.join(&document.path))?;
            let message = json!({
                "jsonrpc": "2.0",
                "method": "textDocument/didOpen",
                "params": {"textDocument": {
                    "uri": uri,
                    "languageId": "java",
                    "version": document.version,
                    "text": document.text,
                }},
            });
            // Count the exact JSON serialization without retaining every encoded body.
            serde_json::to_writer(BodyBudget(MAX_BODY_BYTES), &message).map_err(|_| {
                format!(
                    "The open Java file {} exceeds the 1 MiB RefactorKit LSP limit after JSON encoding.",
                    document.path
                )
            })?;
            Ok(message)
        })
        .collect()
}

struct BodyBudget(usize);

impl Write for BodyBudget {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        self.0 = self
            .0
            .checked_sub(buf.len())
            .ok_or_else(|| io::Error::other(REQUEST_TOO_LARGE))?;
        Ok(buf.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn admits_an_exact_limit_document_and_refuses_an_oversized_peer() {
        let project_root = std::env::temp_dir().join("Maven reactor");
        let mut peer = RefactorKitLspDocument {
            path: "src/Équipe.java".into(),
            text: "/* \"\\ 😀\n".into(),
            version: 7,
        };
        let empty_body_bytes = encode(&document_opens(&project_root, &[peer.clone()]).unwrap()[0])
            .unwrap()
            .len();
        let remaining = MAX_BODY_BYTES - empty_body_bytes;
        // A quotation mark takes two bytes in JSON, even in a Java comment.
        peer.text.push_str(&"\"".repeat(remaining / 2));
        peer.text.push_str(&" ".repeat(remaining % 2));
        assert!(peer.text.len() < MAX_BODY_BYTES);
        let frame = document_opens(&project_root, &[peer.clone()])
            .unwrap()
            .remove(0);
        assert_eq!(encode(&frame).unwrap().len(), MAX_BODY_BYTES);
        assert_eq!(frame["params"]["textDocument"]["text"], peer.text);
        assert_eq!(frame["params"]["textDocument"]["version"], 7);

        peer.text.push(' ');
        let target = RefactorKitLspDocument {
            path: "src/App.java".into(),
            text: "class App {}".into(),
            version: 4,
        };
        let error = document_opens(&project_root, &[target, peer]).unwrap_err();
        assert!(error.contains("src/Équipe.java") && error.contains("after JSON encoding"));
        let mut oversized = frame;
        oversized["params"]["textDocument"]["text"] = json!(format!(
            "{} ",
            oversized["params"]["textDocument"]["text"]
                .as_str()
                .unwrap()
        ));
        assert_eq!(encode(&oversized).unwrap_err(), REQUEST_TOO_LARGE);
    }
}
