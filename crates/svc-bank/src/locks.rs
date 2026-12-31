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

struct Gates {
    active: Mutex<HashMap<usize, Queue>>,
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

struct Slot(usize);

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

fn enter(pool_key: usize, cap: usize) -> Slot {
    let g = gates();
    let mut active = g
        .active
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let ticket = active.entry(pool_key).or_default().ticket();
    loop {
        if active.entry(pool_key).or_default().admit(ticket, cap) {
            // There may be another free slot beside ours.
            g.freed.notify_all();
            return Slot(pool_key);
        }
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
    let _slot = enter(std::ptr::from_ref(pool) as usize, capacity(max));
    let mut conn = pool.get().map_err(|e| Refusal::Other(e.0))?;
    let client = conn.client().map_err(|e| Refusal::Other(e.0))?;
    let mut held: Vec<&str> = Vec::new();
    let mut taken = Ok(());
    for ns in &ordered {
        match client.execute(
            "SELECT pg_advisory_lock(hashtext($1), hashtext($2))",
            &[ns, &key],
        ) {
            Ok(_) => held.push(ns),
            Err(e) => {
                taken = Err(pg(&e));
                break;
            }
        }
    }
    let out = taken.and_then(|()| conn.lend(body).map_err(|e| Refusal::Other(e.0))?);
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
    out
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
