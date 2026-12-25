//! Nonblocking PTY reads and bounded replay for the Linux terminal service.
use base64::{engine::general_purpose::STANDARD, Engine};
use std::{
    collections::VecDeque,
    io,
    os::fd::{AsRawFd, OwnedFd},
};

const OUTPUT_LIMIT: usize = 1024 * 1024;
pub(super) const READ_LIMIT: usize = 64 * 1024;
pub(super) const BUFFER_SIZE: usize = 8192;

pub(super) struct PtyOutput {
    reader: Option<OwnedFd>,
    bytes: VecDeque<u8>,
    cursor: u64,
}

pub(super) struct OutputChunk {
    pub(super) data_base64: String,
    pub(super) first_cursor: u64,
    pub(super) next_cursor: u64,
    pub(super) end_cursor: u64,
    pub(super) reset: bool,
}

impl PtyOutput {
    pub(super) fn new(reader: OwnedFd) -> Self {
        Self {
            reader: Some(reader),
            bytes: VecDeque::new(),
            cursor: 0,
        }
    }

    pub(super) fn chunk_at(&self, cursor: u64) -> Result<OutputChunk, String> {
        if cursor > self.cursor {
            return Err("Terminal output cursor is stale or invalid.".into());
        }
        let first = self.cursor - self.bytes.len() as u64;
        let start = cursor.max(first);
        let bytes: Vec<_> = self
            .bytes
            .iter()
            .skip((start - first) as usize)
            .take(READ_LIMIT)
            .copied()
            .collect();
        Ok(OutputChunk {
            data_base64: STANDARD.encode(&bytes),
            first_cursor: start,
            next_cursor: start + bytes.len() as u64,
            end_cursor: self.cursor,
            reset: cursor < first,
        })
    }

    pub(super) fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        let Some(reader) = self.reader.as_ref() else {
            return Ok(0);
        };
        let count =
            unsafe { libc::read(reader.as_raw_fd(), buffer.as_mut_ptr().cast(), buffer.len()) };
        if count < 0 {
            let error = io::Error::last_os_error();
            return if error.kind() == io::ErrorKind::WouldBlock
                || error.raw_os_error() == Some(libc::EIO)
            {
                Ok(0)
            } else {
                Err(error)
            };
        }
        let count = count as usize;
        self.cursor += count as u64;
        self.bytes.extend(&buffer[..count]);
        let overflow = self.bytes.len().saturating_sub(OUTPUT_LIMIT);
        self.bytes.drain(..overflow);
        Ok(count)
    }

    pub(super) fn drain(&mut self, buffer: &mut [u8; BUFFER_SIZE]) -> io::Result<()> {
        for _ in 0..READ_LIMIT / BUFFER_SIZE {
            match self.read(buffer) {
                Ok(0) => break,
                Ok(_) => {}
                Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
                Err(error) => return Err(error),
            }
        }
        Ok(())
    }

    pub(super) fn close(&mut self, buffer: &mut [u8; BUFFER_SIZE]) -> io::Result<()> {
        let result = self.drain(buffer);
        self.reader.take();
        result
    }
}
