use std::collections::HashMap;
use std::sync::{Condvar, Mutex, OnceLock};

use crate::db::Store;
use crate::errors::Refusal;
use crate::spaces::space::pg;

// A timer or another payment that just gave up a slot must join the end
// of the line. Repeatedly overtaking a waiting owner can age every reading.
#[derive(Default)]
struct Queue {
    active: usize,
    next: u64,
    serving: u64,
}

impl Queue {
    fn ticket(&mut self) -> u64 {
        let ticket = self.next;
        self.next = self.next.wrapping_add(1);
        ticket
    }
    fn admit(&mut self, ticket: u64, cap: usize) -> bool {
        if self.active >= cap || ticket != self.serving {
            return false;
        }
        self.active += 1;
        self.serving = self.serving.wrapping_add(1);
        true
    }
}

#[derive(Clone, Eq, Hash, PartialEq)]
enum Gate {
    Pool(usize),
    Approval(usize, String, String),
    Key(usize, String, String),
}

struct Gates {
    active: Mutex<HashMap<Gate, Queue>>,
    freed: Condvar,
}

fn gates() -> &'static Gates {
    static G: OnceLock<Gates> = OnceLock::new();
    G.get_or_init(|| Gates {
        active: Mutex::new(HashMap::new()),
        freed: Condvar::new(),
    })
}

pub fn capacity(pool_max: usize) -> usize {
    pool_max.max(1)
}

struct Slot(Gate);

impl Drop for Slot {
    fn drop(&mut self) {
        let g = gates();
        let mut active = g
            .active
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if let Some(q) = active.get_mut(&self.0) {
            q.active = q.active.saturating_sub(1);
            if q.active == 0 && q.next == q.serving {
                active.remove(&self.0);
            }
        }
        drop(active);
        g.freed.notify_all();
    }
}

fn enter(pool_key: Gate, cap: usize, waited: &mut bool) -> Slot {
    let g = gates();
    let mut active = g
        .active
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let ticket = active.entry(pool_key.clone()).or_default().ticket();
    loop {
        if active
            .get_mut(&pool_key)
            .is_some_and(|q| q.admit(ticket, cap))
        {
            // There may be another free slot beside ours.
            g.freed.notify_all();
            return Slot(pool_key);
        }
        *waited = true;
        active = g
            .freed
            .wait(active)
            .unwrap_or_else(std::sync::PoisonError::into_inner);
    }
}

pub fn with_locks<T>(
    store: &Store,
    namespaces: &[&str],
    key: &str,
    body: impl FnOnce() -> Result<T, Refusal>,
) -> Result<T, Refusal> {
    locked(store, namespaces, key, |_| body())
}

/// Observe outside the database. If anything queued, release everything
/// before asking again. Only the final attempt can call the mutation.
pub fn with_fresh_lock<R, T>(
    store: &Store,
    namespace: &str,
    key: &str,
    observe: impl Fn() -> R,
    body: impl FnOnce(R) -> Result<T, Refusal>,
) -> Result<T, Refusal> {
    let pool = store
        .pool()
        .map_err(|e| Refusal::Other(e.message.clone()))?;
    if pool.held_here() {
        return Err(Refusal::Other(
            "A card check needs a free session".to_owned(),
        ));
    }
    // Two increases must not take turns invalidating each other's readings
    // forever. Only increases and openings queue here, before observing.
    // A freeze, a reduction and an unrelated card can still go straight in.
    let _turn = enter(
        Gate::Approval(
            std::ptr::from_ref(pool) as usize,
            namespace.to_owned(),
            key.to_owned(),
        ),
        1,
        &mut false,
    );
    let start = std::time::Instant::now();
    let mut once = Some(body);
    loop {
        let observed = observe();
        let result = locked(store, &[namespace], key, |waited| {
            if waited {
                return Ok(None);
            }
            let apply = once.take().ok_or_else(crate::partner::partner_down)?;
            apply(observed).map(Some)
        })?;
        if let Some(value) = result {
            return Ok(value);
        }
        if start.elapsed() >= std::time::Duration::from_secs(8) {
            return Err(crate::partner::partner_down());
        }
    }
}

fn locked<T>(
    store: &Store,
    namespaces: &[&str],
    key: &str,
    body: impl FnOnce(bool) -> Result<T, Refusal>,
) -> Result<T, Refusal> {
    let mut ordered: Vec<&str> = namespaces.to_vec();
    ordered.sort_unstable();
    ordered.dedup();
    if ordered.is_empty() {
        return Err(Refusal::Other(
            "A session advisory lock needs a namespace".to_owned(),
        ));
    }
    let pool = store
        .pool()
        .map_err(|e| Refusal::Other(e.message.clone()))?;
    let max = pool.max();
    if max < 2 {
        return Err(Refusal::Other(format!(
            "A session advisory lock needs DATABASE_POOL_MAX >= 2 (got {max})"
        )));
    }
    // Acquire all namespaces together. Never wait for another slot or a
    // second session when the caller is already inside a transaction.
    if pool.held_here() {
        return Err(Refusal::Other(
            "A bank lock needs its own session".to_owned(),
        ));
    }
    let pool_id = std::ptr::from_ref(pool) as usize;
    let mut waited = false;
    // Join the queue for each key in the same order, before taking a
    // pool slot. Another person's card can use the other connection.
    let _keys: Vec<_> = ordered
        .iter()
        .map(|ns| {
            enter(
                Gate::Key(pool_id, (*ns).to_owned(), key.to_owned()),
                1,
                &mut waited,
            )
        })
        .collect();
    let mut delay = 5;
    loop {
        let slot = enter(Gate::Pool(pool_id), capacity(max), &mut waited);
        let mut conn = pool
            .get_noting_wait(&mut waited)
            .map_err(|e| Refusal::Other(e.0))?;
        let client = conn.client().map_err(|e| Refusal::Other(e.0))?;
        let mut held = Vec::new();
        for ns in &ordered {
            match client.query_one(
                "SELECT pg_try_advisory_lock(hashtext($1), hashtext($2))",
                &[ns, &key],
            ) {
                Ok(row) if row.get::<_, bool>(0) => held.push(*ns),
                Ok(_) => break,
                Err(e) => {
                    conn.discard();
                    return Err(pg(&e));
                }
            }
        }
        if held.len() == ordered.len() {
            let result = conn.lend(|| body(waited)).map_err(|e| Refusal::Other(e.0));
            // A failure observed by the operation itself still counts, even
            // if its last query's error was ignored.
            let ended = conn.client().is_ok_and(|client| client.is_closed());
            if let Err(error) = release(&mut conn, &held, key) {
                // release discarded the session. A failure first encountered
                // during cleanup cannot change the outcome of a finished write.
                if ended {
                    return result?.and(Err(error));
                }
                eprintln!("bank discarded a session during lock cleanup");
            }
            return result?;
        }
        // A different service process has this key. Never sleep while
        // holding a database connection or a partial set of SQL locks.
        release(&mut conn, &held, key)?;
        drop(conn);
        drop(slot);
        waited = true;
        std::thread::sleep(std::time::Duration::from_millis(delay));
        delay = (delay * 2).min(80);
    }
}

fn release(conn: &mut service_kit::pg::Conn<'_>, held: &[&str], key: &str) -> Result<(), Refusal> {
    for ns in held.iter().rev() {
        let released = conn
            .client()
            .ok()
            .and_then(|c| {
                c.query_one(
                    "SELECT pg_advisory_unlock(hashtext($1), hashtext($2))",
                    &[ns, &key],
                )
                .ok()
            })
            .is_some_and(|row| row.get::<_, bool>(0));
        if !released {
            conn.discard();
            return Err(Refusal::Other("Bank lock session ended".to_owned()));
        }
    }
    Ok(())
}

pub fn with_lock<T>(
    store: &Store,
    namespace: &str,
    key: &str,
    body: impl FnOnce() -> Result<T, Refusal>,
) -> Result<T, Refusal> {
    with_locks(store, &[namespace], key, body)
}

#[cfg(test)]
mod tests {
    use super::Queue;
    #[test]
    fn returning_requests_wait_behind_the_owner_already_in_line() {
        let mut q = Queue::default();
        let first = q.ticket();
        let next = q.ticket();
        assert!(q.admit(first, 1));
        assert!(!q.admit(next, 1));
        q.active -= 1;
        let timer = q.ticket();
        assert!(!q.admit(timer, 1));
        assert!(q.admit(next, 1));
        assert!(q.admit(timer, 2));
    }
}
