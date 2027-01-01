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
    Reserved(usize),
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

/// How many wait for one of `store`'s connections now. Whoever counts here has
/// already been told that it waits.
pub fn in_line(store: &Store) -> u64 {
    let Ok(pool) = store.pool() else { return 0 };
    gates()
        .active
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .get(&Gate::Pool(std::ptr::from_ref(pool) as usize))
        .map_or(0, |q| q.next.wrapping_sub(q.serving))
}

/// Only if nobody has it and nobody is in line for it.
fn enter_now(key: Gate) -> Option<Slot> {
    let mut active = gates()
        .active
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    if active.contains_key(&key) {
        return None;
    }
    let q = active.entry(key.clone()).or_default();
    let ticket = q.ticket();
    q.admit(ticket, 1).then(|| Slot(key))
}

pub fn with_locks<T>(
    store: &Store,
    namespaces: &[&str],
    key: &str,
    body: impl FnOnce() -> Result<T, Refusal>,
) -> Result<T, Refusal> {
    locked(store, namespaces, key, |_| body())
}

/// Observe outside the database. If anything queued, the reading may have
/// missed a freeze: release everything and ask again with a connection
/// already reserved, so that waiting for one cannot age the next reading.
/// Only the final attempt can call the mutation.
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
    let observed = observe();
    let first = locked(store, &[namespace], key, |waited| {
        if waited {
            return Ok(None);
        }
        let apply = once.take().ok_or_else(crate::partner::partner_down)?;
        apply(observed).map(Some)
    })?;
    if let Some(value) = first {
        return Ok(value);
    }
    let apply = once.take().ok_or_else(crate::partner::partner_down)?;
    reserved(pool, namespace, key, start, observe, apply)
}

/// Wait first, then observe. The reserved connection holds no lock and no
/// transaction meanwhile. At most half of them are ever reserved, so a slow
/// answer from outside leaves the rest to payments and freezes.
fn reserved<R, T>(
    pool: &service_kit::pg::Pool,
    namespace: &str,
    key: &str,
    start: std::time::Instant,
    observe: impl Fn() -> R,
    body: impl FnOnce(R) -> Result<T, Refusal>,
) -> Result<T, Refusal> {
    let pool_id = std::ptr::from_ref(pool) as usize;
    let max = pool.max();
    let gate = || Gate::Key(pool_id, namespace.to_owned(), key.to_owned());
    let _place = enter(Gate::Reserved(pool_id), (max / 2).max(1), &mut false);
    let mut delay = 5;
    while start.elapsed() < std::time::Duration::from_secs(8) {
        let slot = enter(Gate::Pool(pool_id), capacity(max), &mut false);
        let place = pool.get().map_err(|e| Refusal::Other(e.0))?.park();
        let observed = observe();
        // Nothing from here to the mutation waits. If the key is taken, the
        // reading is dropped with the connection, and the wait holds neither.
        let Some(_key) = enter_now(gate()) else {
            drop(place);
            drop(slot);
            drop(enter(gate(), 1, &mut false));
            continue;
        };
        let mut conn = place.take();
        if take_keys(&mut conn, &[namespace], key)? {
            return run(conn, &[namespace], key, || body(observed));
        }
        drop(conn);
        drop(slot);
        std::thread::sleep(std::time::Duration::from_millis(delay));
        delay = (delay * 2).min(80);
    }
    Err(crate::partner::partner_down())
}

/// All the SQL locks at once, or none.
fn take_keys(
    conn: &mut service_kit::pg::Conn<'_>,
    namespaces: &[&str],
    key: &str,
) -> Result<bool, Refusal> {
    let client = conn.client().map_err(|e| Refusal::Other(e.0))?;
    let mut held = Vec::new();
    for ns in namespaces {
        match client.query_one(
            "SELECT pg_try_advisory_lock(hashtext($1), hashtext($2))",
            &[ns, &key],
        ) {
            Ok(row) if row.get::<_, bool>(0) => held.push(*ns),
            Ok(_) => {
                release(conn, &held, key)?;
                return Ok(false);
            }
            Err(e) => {
                conn.discard();
                return Err(pg(&e));
            }
        }
    }
    Ok(true)
}

fn run<T>(
    mut conn: service_kit::pg::Conn<'_>,
    held: &[&str],
    key: &str,
    body: impl FnOnce() -> Result<T, Refusal>,
) -> Result<T, Refusal> {
    let result = conn.lend(body).map_err(|e| Refusal::Other(e.0));
    if release(&mut conn, held, key).is_err() {
        // release discarded the session. A failure first encountered
        // during cleanup cannot change the outcome of a finished write.
        eprintln!("bank discarded a session during lock cleanup");
    }
    result?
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
        if take_keys(&mut conn, &ordered, key)? {
            return run(conn, &ordered, key, || body(waited));
        }
        // A different service process has this key. Never sleep while
        // holding a database connection or a partial set of SQL locks.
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
