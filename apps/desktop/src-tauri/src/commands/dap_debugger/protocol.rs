use std::io::{BufRead, Write};

use serde_json::{json, Value};

const MAX_DAP_FRAME_BYTES: usize = 4 * 1024 * 1024;
const MAX_HEADER_LINES: usize = 32;

pub fn read_dap_message<R: BufRead>(reader: &mut R) -> Result<Option<Value>, String> {
    let mut content_length: Option<usize> = None;
    let mut line = String::new();
    let mut header_count = 0;

    loop {
        line.clear();
        let bytes = reader
            .read_line(&mut line)
            .map_err(|e| format!("DAP read error: {e}"))?;
        if bytes == 0 {
            return Ok(None);
        }
        let trimmed = line.trim();
        if trimmed.is_empty() {
            if content_length.is_some() {
                break;
            }
            continue;
        }
        header_count += 1;
        if header_count > MAX_HEADER_LINES {
            return Err("DAP frame exceeded maximum header line count.".to_string());
        }
        if let Some((name, val)) = trimmed.split_once(':') {
            if name.trim().eq_ignore_ascii_case("Content-Length") {
                let parsed = val
                    .trim()
                    .parse::<usize>()
                    .map_err(|_| "Invalid DAP Content-Length header.".to_string())?;
                if parsed > MAX_DAP_FRAME_BYTES {
                    return Err(format!(
                        "DAP frame size {parsed} exceeds {MAX_DAP_FRAME_BYTES} byte limit."
                    ));
                }
                content_length = Some(parsed);
            }
        }
    }

    let len = content_length.ok_or_else(|| "Missing Content-Length in DAP frame.".to_string())?;
    let mut body = vec![0u8; len];
    reader
        .read_exact(&mut body)
        .map_err(|e| format!("Unexpected EOF reading DAP payload: {e}"))?;
    serde_json::from_slice::<Value>(&body)
        .map(Some)
        .map_err(|e| format!("Invalid DAP JSON payload: {e}"))
}

pub fn write_dap_request<W: Write>(
    writer: &mut W,
    seq: u64,
    command: &str,
    arguments: Value,
) -> Result<(), String> {
    let payload = json!({
        "seq": seq,
        "type": "request",
        "command": command,
        "arguments": arguments,
    });
    let encoded =
        serde_json::to_vec(&payload).map_err(|e| format!("DAP JSON encode error: {e}"))?;
    let header = format!("Content-Length: {}\r\n\r\n", encoded.len());
    writer
        .write_all(header.as_bytes())
        .and_then(|_| writer.write_all(&encoded))
        .and_then(|_| writer.flush())
        .map_err(|e| format!("Failed writing to DAP transport: {e}"))
}
