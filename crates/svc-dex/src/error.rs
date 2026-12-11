//! One refusal type for every call: a tRPC code and a message, with the refusal's own code as `cause.code` when it names
//! one (`dexRefusal`), as `new TRPCError({ code, message: `${code} — ${message}`, cause })` writes it.

use service_kit::trpc::TrpcError;

/// A call's refusal, before the kit formats it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Refusal {
    pub trpc: &'static str,
    pub code: String,
    pub message: String,
}

impl Refusal {
    pub fn new(trpc: &'static str, code: &str, message: impl Into<String>) -> Refusal {
        Refusal {
            trpc,
            code: code.to_owned(),
            message: message.into(),
        }
    }

    /// A thrown error that is not a refusal: `INTERNAL_SERVER_ERROR` with its own message and no code.
    pub fn internal(message: impl Into<String>) -> Refusal {
        Refusal {
            trpc: "INTERNAL_SERVER_ERROR",
            code: String::new(),
            message: message.into(),
        }
    }

    /// The wire error: the code leads the message, and `cause.code` names it.
    pub fn into_trpc(self) -> TrpcError {
        if self.code.is_empty() {
            return internal(self.message);
        }
        let mut e = TrpcError::plain(self.trpc, format!("{} — {}", self.code, self.message));
        e.cause = Some(self.code);
        e
    }
}

/// An error that is not a refusal: tRPC's `INTERNAL_SERVER_ERROR` with the thrown message.
pub fn internal(message: impl Into<String>) -> TrpcError {
    TrpcError::plain("INTERNAL_SERVER_ERROR", message.into())
}
