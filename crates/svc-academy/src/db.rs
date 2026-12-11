use postgres::{Client, IsolationLevel, Transaction};

use service_kit::pg::{DbError, Pool, db_message};

use crate::errors::Refusal;

pub const UNIQUE_VIOLATION: &str = "23505";
pub const SERIALIZATION_FAILURE: &str = "40001";

pub enum Store {
    Pool(Pool),
    Down(String),
    Refuses(Refusal),
}

impl Store {
    pub fn pool(&self) -> Result<&Pool, Refusal> {
        match self {
            Store::Pool(p) => Ok(p),
            Store::Down(message) => Err(Refusal::db(message.clone(), None)),
            Store::Refuses(r) => Err(r.clone()),
        }
    }

    pub fn end(&self) {
        if let Store::Pool(p) = self {
            p.end();
        }
    }
}

pub fn sqlstate(e: &postgres::Error) -> Option<String> {
    e.code().map(|c| c.code().to_owned())
}

pub fn refusal(e: &postgres::Error) -> Refusal {
    Refusal::db(db_message(e), sqlstate(e))
}

pub fn pool_refusal(e: DbError) -> Refusal {
    Refusal::db(e.0, None)
}

pub fn transaction<T>(
    pool: &Pool,
    isolation: IsolationLevel,
    f: impl FnOnce(&mut Transaction<'_>) -> Result<T, Refusal>,
) -> Result<T, Refusal> {
    let mut conn = pool.get().map_err(pool_refusal)?;
    let client: &mut Client = conn.client().map_err(pool_refusal)?;
    let mut tx = client
        .build_transaction()
        .isolation_level(isolation)
        .start()
        .map_err(|e| refusal(&e))?;
    let out = f(&mut tx)?;
    tx.commit().map_err(|e| refusal(&e))?;
    Ok(out)
}

pub fn with_client<T>(
    pool: &Pool,
    f: impl FnOnce(&mut Client) -> Result<T, Refusal>,
) -> Result<T, Refusal> {
    let mut conn = pool.get().map_err(pool_refusal)?;
    let client = conn.client().map_err(pool_refusal)?;
    f(client)
}

pub fn is_serialization_failure(r: &Refusal) -> bool {
    matches!(r, Refusal::Internal { code: Some(c), .. } if c == SERIALIZATION_FAILURE || c == "40P01")
}

pub fn transaction_retrying<T>(
    pool: &Pool,
    isolation: IsolationLevel,
    mut f: impl FnMut(&mut Transaction<'_>) -> Result<T, Refusal>,
) -> Result<T, Refusal> {
    const MAX_ATTEMPTS: u32 = 5;
    let mut attempt = 1;
    loop {
        match transaction(pool, isolation, &mut f) {
            Err(e) if is_serialization_failure(&e) && attempt < MAX_ATTEMPTS => {
                let ceiling = (1u64 << attempt) * 5;
                let mut b = [0u8; 8];
                let jitter =
                    getrandom::fill(&mut b).map_or(0, |()| u64::from_le_bytes(b) % ceiling);
                std::thread::sleep(std::time::Duration::from_millis(jitter));
                attempt += 1;
            }
            out => return out,
        }
    }
}
