use service_kit::trpc::TrpcError;

use crate::door::Send;
use crate::door::errors_table::ERRORS;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AcademyError {
    pub message: String,
    pub code: String,
}

impl AcademyError {
    pub fn new(message: impl Into<String>, code: &str) -> AcademyError {
        AcademyError {
            message: message.into(),
            code: code.to_owned(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Refusal {
    Academy(AcademyError),
    OwnerDecision(String),
    DualControl(String),
    Approval {
        message: String,
        code: String,
    },
    Precondition {
        message: String,
        code: String,
    },
    Trpc(TrpcError),
    Internal {
        message: String,
        code: Option<String>,
    },
}

impl From<AcademyError> for Refusal {
    fn from(e: AcademyError) -> Refusal {
        Refusal::Academy(e)
    }
}

pub fn user_copy(code: &str) -> Option<&'static str> {
    ERRORS
        .iter()
        .find(|(c, ..)| *c == code)
        .map(|(_, _, _, copy)| *copy)
}

fn trpc_code(code: &str) -> Option<(&'static str, Send, &'static str)> {
    ERRORS
        .iter()
        .find(|(c, ..)| *c == code)
        .map(|(_, trpc, send, copy)| (*trpc, *send, *copy))
}

fn static_code(code: &str) -> &'static str {
    match code {
        "BAD_REQUEST" => "BAD_REQUEST",
        "UNAUTHORIZED" => "UNAUTHORIZED",
        "FORBIDDEN" => "FORBIDDEN",
        "NOT_FOUND" => "NOT_FOUND",
        "CONFLICT" => "CONFLICT",
        "PRECONDITION_FAILED" => "PRECONDITION_FAILED",
        "TOO_MANY_REQUESTS" => "TOO_MANY_REQUESTS",
        _ => "INTERNAL_SERVER_ERROR",
    }
}

impl Refusal {
    pub fn db(message: impl Into<String>, sqlstate: Option<String>) -> Refusal {
        Refusal::Internal {
            message: message.into(),
            code: sqlstate,
        }
    }

    pub fn guarded(&self) -> TrpcError {
        match self {
            Refusal::Trpc(e) => e.clone(),
            Refusal::OwnerDecision(m) => {
                TrpcError::caused("PRECONDITION_FAILED", m.clone(), "owner.decision")
            }
            Refusal::DualControl(m) => {
                TrpcError::caused("PRECONDITION_FAILED", m.clone(), "missing_operator")
            }
            Refusal::Approval { message, code } => TrpcError::caused(
                "PRECONDITION_FAILED",
                format!("{message} [{code}]"),
                code.clone(),
            ),
            Refusal::Precondition { message, code } => {
                TrpcError::caused("PRECONDITION_FAILED", message.clone(), code.clone())
            }
            Refusal::Internal { code, .. } => TrpcError {
                code: "INTERNAL_SERVER_ERROR",
                message: "Request failed".to_owned(),
                intafaced_code: None,
                cause: code.clone(),
                preview: None,
                spend: None,
            },
            Refusal::Academy(e) => match trpc_code(&e.code) {
                Some((trpc, send, copy)) => {
                    let message = match send {
                        Send::UserCopy => copy.to_owned(),
                        Send::Message => e.message.clone(),
                    };
                    TrpcError::caused(static_code(trpc), message, e.code.clone())
                }
                None => {
                    TrpcError::caused("INTERNAL_SERVER_ERROR", e.message.clone(), e.code.clone())
                }
            },
        }
    }

    pub fn unguarded(&self) -> TrpcError {
        let (message, code) = match self {
            Refusal::Trpc(e) => return e.clone(),
            Refusal::Academy(e) => (e.message.clone(), Some(e.code.clone())),
            Refusal::OwnerDecision(m) => (m.clone(), Some("owner.decision".to_owned())),
            Refusal::DualControl(m) => (m.clone(), Some("missing_operator".to_owned())),
            Refusal::Approval { message, code } | Refusal::Precondition { message, code } => {
                (message.clone(), Some(code.clone()))
            }
            Refusal::Internal { message, code } => (message.clone(), code.clone()),
        };
        TrpcError {
            code: "INTERNAL_SERVER_ERROR",
            message,
            intafaced_code: None,
            cause: code,
            preview: None,
            spend: None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_code_has_one_row() {
        for (i, (code, ..)) in ERRORS.iter().enumerate() {
            assert!(
                !ERRORS.iter().skip(i + 1).any(|(c, ..)| c == code),
                "{code} twice"
            );
        }
        assert_eq!(
            user_copy("academy.room_not_found"),
            Some("We could not find that.")
        );
    }

    #[test]
    fn a_guarded_failure_hides_its_text_and_an_unguarded_one_shows_it() {
        let down = Refusal::db("the database is down", None);
        assert_eq!(down.guarded().message, "Request failed");
        assert_eq!(down.unguarded().message, "the database is down");
        let e = Refusal::from(AcademyError::new(
            "replay: refused",
            "academy.room_not_found",
        ));
        assert_eq!(e.guarded().code, "NOT_FOUND");
        assert_eq!(e.unguarded().code, "INTERNAL_SERVER_ERROR");
        assert_eq!(
            e.unguarded().cause.as_deref(),
            Some("academy.room_not_found")
        );
    }
}
