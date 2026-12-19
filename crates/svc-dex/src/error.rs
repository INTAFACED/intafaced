use service_kit::trpc::TrpcError;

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

    pub fn internal(message: impl Into<String>) -> Refusal {
        Refusal {
            trpc: "INTERNAL_SERVER_ERROR",
            code: String::new(),
            message: message.into(),
        }
    }

    pub fn into_trpc(self) -> TrpcError {
        if self.code.is_empty() {
            return internal(self.message);
        }
        let mut e = TrpcError::plain(self.trpc, format!("{} — {}", self.code, self.message));
        e.cause = Some(self.code);
        e
    }
}

pub fn internal(message: impl Into<String>) -> TrpcError {
    TrpcError::plain("INTERNAL_SERVER_ERROR", message.into())
}
