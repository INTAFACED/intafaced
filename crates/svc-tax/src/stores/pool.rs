pub use service_kit::pg::{DbError, Pool};

use crate::tax::Failure;

pub fn db_failure(e: &postgres::Error) -> Failure {
    Failure::Internal(service_kit::pg::db_message(e))
}

impl From<DbError> for Failure {
    fn from(e: DbError) -> Failure {
        Failure::Internal(e.0)
    }
}
