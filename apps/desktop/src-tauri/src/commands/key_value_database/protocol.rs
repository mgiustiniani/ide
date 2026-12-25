//! Bounded RESP2 responses for the read-only local key browser.
use std::io::{self, BufRead};

const MAX_REPLY: usize = 256 * 1024;
const MAX_KEY: usize = 8 * 1024;
const MAX_KEYS: usize = 256;
const MAX_HEADER: usize = 64;
const MAX_SAMPLE_REPLY: usize = 64 * 1024;

pub(super) struct ScanPage {
    pub cursor: u64,
    pub keys: Vec<Vec<u8>>,
}

pub(super) fn key_type<R: BufRead>(input: &mut R) -> Result<String, String> {
    let mut reader = Reader {
        input,
        remaining: MAX_REPLY,
    };
    let value = reader.line(b'+')?;
    if value.is_empty()
        || !value
            .iter()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(b))
    {
        return Err("The server returned an invalid key type.".into());
    }
    String::from_utf8(value).map_err(|_| "The server returned an invalid key type.".into())
}

pub(super) fn ttl<R: BufRead>(input: &mut R) -> Result<i64, String> {
    let mut reader = Reader {
        input,
        remaining: MAX_REPLY,
    };
    let line = reader.line(b':')?;
    let number = std::str::from_utf8(&line)
        .ok()
        .and_then(|value| value.parse::<i64>().ok())
        .filter(|value| *value >= -2)
        .ok_or("The server returned an invalid expiry.")?;
    Ok(number)
}

pub(super) fn value<R: BufRead>(input: &mut R) -> Result<Option<Vec<u8>>, String> {
    let mut reader = Reader {
        input,
        remaining: MAX_REPLY,
    };
    let line = reader.line(b'$')?;
    if line == b"-1" {
        return Ok(None);
    }
    if line.is_empty() || !line.iter().all(u8::is_ascii_digit) {
        return Err("The server returned an invalid value.".into());
    }
    let length = std::str::from_utf8(&line)
        .ok()
        .and_then(|v| v.parse::<usize>().ok())
        .filter(|length| *length <= 64 * 1024)
        .ok_or("The value exceeds the local limit.")?;
    let bytes = reader.bytes(length)?;
    if reader.bytes(2)? != b"\r\n" {
        return Err("The server returned an invalid value.".into());
    }
    Ok(Some(bytes))
}

pub(super) fn collection<R: BufRead>(
    input: &mut R,
    width: usize,
    maximum_entries: usize,
) -> Result<Option<Vec<Vec<u8>>>, String> {
    let prefix = input.fill_buf().map_err(read_failure)?.first().copied();
    let mut reader = Reader {
        input,
        remaining: MAX_SAMPLE_REPLY,
    };
    if prefix == Some(b'-') {
        let error = reader.line_with_limit(b'-', MAX_SAMPLE_REPLY)?;
        if error.starts_with(b"ERR unknown command ") || error.starts_with(b"NOPERM ") {
            return Ok(None);
        }
        return Err("The local server refused collection inspection.".into());
    }
    let count = usize::try_from(reader.number(b'*')?)
        .ok()
        .filter(|count| *count <= maximum_entries * width && *count % width == 0)
        .ok_or("The collection response exceeds the local limit or contains incomplete entries.")?;
    (0..count)
        .map(|_| reader.bulk(MAX_KEY))
        .collect::<Result<Vec<_>, _>>()
        .map(Some)
}

struct Reader<'a, R> {
    input: &'a mut R,
    remaining: usize,
}

fn read_failure(error: io::Error) -> String {
    match error.kind() {
        io::ErrorKind::TimedOut | io::ErrorKind::WouldBlock => {
            "The local database did not respond.".into()
        }
        _ => "The key response was incomplete.".into(),
    }
}

impl<R: BufRead> Reader<'_, R> {
    fn byte(&mut self) -> Result<u8, String> {
        if self.remaining == 0 {
            return Err("The key response exceeds the local limit.".into());
        }
        self.remaining -= 1;
        let mut byte = [0];
        self.input.read_exact(&mut byte).map_err(read_failure)?;
        Ok(byte[0])
    }
    fn bytes(&mut self, count: usize) -> Result<Vec<u8>, String> {
        if count > self.remaining {
            return Err("The key response exceeds the local limit.".into());
        }
        self.remaining -= count;
        let mut bytes = vec![0; count];
        self.input.read_exact(&mut bytes).map_err(read_failure)?;
        Ok(bytes)
    }

    fn line(&mut self, prefix: u8) -> Result<Vec<u8>, String> {
        self.line_with_limit(prefix, MAX_HEADER)
    }

    fn line_with_limit(&mut self, prefix: u8, maximum: usize) -> Result<Vec<u8>, String> {
        if self.byte()? != prefix {
            return Err("The server returned an unexpected response.".into());
        }
        let mut line = Vec::new();
        loop {
            let byte = self.byte()?;
            if byte == b'\r' {
                if self.byte()? != b'\n' {
                    return Err("The server returned an invalid response.".into());
                }
                return Ok(line);
            }
            if line.len() >= maximum || byte == b'\n' {
                return Err("The server returned an invalid response.".into());
            }
            line.push(byte);
        }
    }

    fn number(&mut self, prefix: u8) -> Result<u64, String> {
        let line = self.line(prefix)?;
        if line.is_empty() || !line.iter().all(u8::is_ascii_digit) {
            return Err("The server returned an invalid count.".into());
        }
        std::str::from_utf8(&line)
            .ok()
            .and_then(|value| value.parse().ok())
            .ok_or_else(|| "The server returned an invalid count.".into())
    }

    fn bulk(&mut self, maximum: usize) -> Result<Vec<u8>, String> {
        let length = usize::try_from(self.number(b'$')?)
            .map_err(|_| "The key response exceeds the local limit.")?;
        if length > maximum {
            return Err("The key response exceeds the local limit.".into());
        }
        let bytes = self.bytes(length)?;
        if self.bytes(2)? != b"\r\n" {
            return Err("The server returned an invalid response.".into());
        }
        Ok(bytes)
    }
}

pub(super) fn pong<R: BufRead>(input: &mut R) -> Result<(), String> {
    let mut reader = Reader {
        input,
        remaining: MAX_REPLY,
    };
    if reader.line(b'+')? != b"PONG" {
        return Err("The local server did not respond to PING.".into());
    }
    Ok(())
}

pub(super) fn scan<R: BufRead>(input: &mut R) -> Result<ScanPage, String> {
    let mut reader = Reader {
        input,
        remaining: MAX_REPLY,
    };
    if reader.number(b'*')? != 2 {
        return Err("The server returned an invalid scan response.".into());
    }
    let cursor = reader.bulk(20)?;
    let cursor = std::str::from_utf8(&cursor)
        .ok()
        .filter(|value| !value.is_empty() && value.bytes().all(|b| b.is_ascii_digit()))
        .and_then(|value| value.parse().ok())
        .ok_or("The server returned an invalid scan cursor.")?;
    let count = usize::try_from(reader.number(b'*')?)
        .map_err(|_| "The key response exceeds the local limit.")?;
    if count > MAX_KEYS {
        return Err("The key response exceeds the local limit.".into());
    }
    let mut keys = Vec::with_capacity(count);
    for _ in 0..count {
        keys.push(reader.bulk(MAX_KEY)?);
    }
    Ok(ScanPage { cursor, keys })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn scan_preserves_binary_keys_and_cursor() {
        let page = scan(&mut Cursor::new(
            b"*2\r\n$2\r\n17\r\n*2\r\n$3\r\na\0b\r\n$0\r\n\r\n",
        ))
        .unwrap();
        assert_eq!(page.cursor, 17);
        assert_eq!(page.keys, vec![b"a\0b".to_vec(), vec![]]);
    }

    #[test]
    fn refuses_oversized_and_malformed_replies() {
        for reply in [
            "*2\r\n$1\r\n0\r\n*257\r\n",
            "*2\r\n$1\r\n0\r\n*1\r\n$8193\r\n",
            "*2\r\n$1\r\nx\r\n*0\r\n",
            "*2\r\n$1\r\n0\r\n*1\r\n$2\r\na",
        ] {
            assert!(scan(&mut Cursor::new(reply.as_bytes())).is_err());
        }
    }

    #[test]
    fn refuses_a_page_exceeding_the_total_response_limit() {
        let mut reply = b"*2\r\n$1\r\n0\r\n*33\r\n".to_vec();
        for _ in 0..33 {
            reply.extend_from_slice(b"$8192\r\n");
            reply.extend(std::iter::repeat_n(b'x', 8192));
            reply.extend_from_slice(b"\r\n");
        }
        assert!(scan(&mut Cursor::new(reply)).is_err());
    }

    #[test]
    fn inspection_preserves_binary_values_and_expiry_sentinels() {
        assert_eq!(
            key_type(&mut Cursor::new(b"+string\r\n")).unwrap(),
            "string"
        );
        assert_eq!(ttl(&mut Cursor::new(b":-2\r\n")).unwrap(), -2);
        assert_eq!(ttl(&mut Cursor::new(b":-1\r\n")).unwrap(), -1);
        assert_eq!(
            ttl(&mut Cursor::new(b":9223372036854775807\r\n")).unwrap(),
            i64::MAX
        );
        assert_eq!(
            value(&mut Cursor::new(b"$3\r\n\0\xffx\r\n")).unwrap(),
            Some(vec![0, 255, 120])
        );
        assert_eq!(value(&mut Cursor::new(b"$-1\r\n")).unwrap(), None);
        for reply in ["$65537\r\n", "$-2\r\n", "$2\r\na", "-WRONGTYPE error\r\n"] {
            assert!(value(&mut Cursor::new(reply.as_bytes())).is_err());
        }
        assert!(ttl(&mut Cursor::new(b":-3\r\n")).is_err());
        assert!(key_type(&mut Cursor::new(b"+bad type\r\n")).is_err());
    }

    #[test]
    fn collection_applies_both_the_item_and_complete_response_limits() {
        assert!(collection(&mut Cursor::new(b"*1\r\n$8193\r\n"), 1, 17).is_err());
        let mut reply = b"*9\r\n".to_vec();
        for _ in 0..9 {
            reply.extend_from_slice(b"$8192\r\n");
            reply.extend(std::iter::repeat_n(b'v', 8192));
            reply.extend_from_slice(b"\r\n");
        }
        assert!(collection(&mut Cursor::new(reply), 1, 17).is_err());
    }
}
