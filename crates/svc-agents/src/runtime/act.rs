use service_kit::json::Json;

pub use super::{ActInput, ActResult};
use super::{Rt, RunError};
use crate::db::StoreError;

#[derive(Debug, Clone, PartialEq)]
pub enum ActError<E> {
    Run(RunError),
    Tool(E),
}

impl<E> From<RunError> for ActError<E> {
    fn from(e: RunError) -> Self {
        ActError::Run(e)
    }
}
impl<E> From<StoreError> for ActError<E> {
    fn from(e: StoreError) -> Self {
        ActError::Run(RunError::Store(e))
    }
}
impl<E> From<postgres::Error> for ActError<E> {
    fn from(e: postgres::Error) -> Self {
        ActError::Run(RunError::from(e))
    }
}

pub fn act<E>(
    x: &Rt<'_>,
    input: &ActInput<'_>,
    execute: impl FnOnce() -> Result<Json, E>,
) -> Result<ActResult, ActError<E>> {
    let mut tool_err = None;
    let ran = super::act(x, input, || {
        execute().map_err(|e| {
            tool_err = Some(e);
            RunError::Other("the tool failed".to_owned())
        })
    });
    match ran {
        Ok(r) => Ok(r),
        Err(RunError::Store(s)) => Err(ActError::Run(RunError::Store(s))),
        Err(e) => Err(match tool_err {
            Some(t) => ActError::Tool(t),
            None => ActError::Run(e),
        }),
    }
}
