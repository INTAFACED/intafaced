pub mod codec;
pub mod gaps;
pub mod io;
pub mod lock;
pub mod record;
pub mod replay;

use std::fmt;
use std::path::PathBuf;

pub use codec::{EncodeError, encode};
pub use io::{EngineJournal, FileJournal, MemoryJournal, decode_all};
pub use record::{JournalCommand, JournalRecord};

pub const JOURNAL_LOCKED: &str = "journal_locked";

#[derive(Debug)]
pub enum JournalError {
    Locked {
        path: PathBuf,
    },
    Closed,
    IoUnknown,
    ShortWrite {
        wrote: usize,
        expected: usize,
        path: PathBuf,
    },
    ShortRewrite {
        wrote: usize,
        expected: usize,
        path: PathBuf,
    },
    Corrupt {
        line: usize,
        message: String,
    },
    Snapshot(String),
    Encode(EncodeError),
    Io(std::io::Error),
}

impl JournalError {
    pub fn code(&self) -> Option<&'static str> {
        match self {
            JournalError::Locked { .. } => Some(JOURNAL_LOCKED),
            _ => None,
        }
    }
}

impl fmt::Display for JournalError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            JournalError::Locked { path } => {
                write!(
                    f,
                    "journal already has an exclusive writer: {}",
                    path.display()
                )
            }
            JournalError::Closed => f.write_str("journal_closed"),
            JournalError::IoUnknown => {
                f.write_str("journal_io_unknown: close and recover before admitting another input")
            }
            JournalError::ShortWrite {
                wrote,
                expected,
                path,
            } => write!(
                f,
                "short journal write: wrote {wrote} of {expected} bytes at {}",
                path.display()
            ),
            JournalError::ShortRewrite {
                wrote,
                expected,
                path,
            } => write!(
                f,
                "short journal rewrite: wrote {wrote} of {expected} bytes at {}",
                path.display()
            ),
            JournalError::Corrupt { line, message } => {
                write!(f, "journal line {line} is not JSON: {message}")
            }
            JournalError::Snapshot(why) => write!(f, "journal snapshot: {why}"),
            JournalError::Encode(e) => e.fmt(f),
            JournalError::Io(e) => e.fmt(f),
        }
    }
}

impl std::error::Error for JournalError {}

impl From<std::io::Error> for JournalError {
    fn from(e: std::io::Error) -> Self {
        JournalError::Io(e)
    }
}

impl From<EncodeError> for JournalError {
    fn from(e: EncodeError) -> Self {
        JournalError::Encode(e)
    }
}
