use std::collections::HashMap;
use std::sync::{Arc, Condvar, Mutex, MutexGuard, Weak};
use std::thread::ThreadId;
use std::time::{Duration, Instant};

use postgres::{Client, NoTls};

const IDLE_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DbError(pub String);

impl std::fmt::Display for DbError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

pub fn db_message(e: &postgres::Error) -> String {
    e.as_db_error()
        .map_or_else(|| e.to_string(), |d| d.message().to_owned())
}

pub struct Pool {
    url: String,
    max: usize,
    inner: Arc<Inner>,
}

struct Inner {
    state: Mutex<State>,
    freed: Condvar,
    idle_timeout: Duration,
}

struct State {
    idle: Vec<(Client, Instant)>,
    open: usize,
    closed: bool,
    reaper_started: bool,
    /// How many each thread has in its hand. Whoever has one is given another at once, above `max` if need be: if they waited, everybody
    /// could be waiting for somebody who waits too, and nobody would ever go on.
    held: HashMap<ThreadId, usize>,
}

pub struct Conn<'a> {
    pool: &'a Pool,
    holder: ThreadId,
    client: Option<Client>,
}

impl Conn<'_> {
    pub fn client(&mut self) -> Result<&mut Client, DbError> {
        self.client
            .as_mut()
            .ok_or_else(|| DbError("connection ended".to_owned()))
    }
}

impl Drop for Conn<'_> {
    fn drop(&mut self) {
        if let Some(client) = self.client.take() {
            let mut spawn_reaper = false;
            let mut to_close = None;
            {
                let mut state = self.pool.lock();
                if let Some(n) = state.held.get_mut(&self.holder) {
                    *n -= 1;
                    if *n == 0 {
                        state.held.remove(&self.holder);
                    }
                }
                if client.is_closed() || state.closed || state.open > self.pool.max {
                    state.open = state.open.saturating_sub(1);
                    to_close = Some(client);
                } else {
                    state.idle.push((client, Instant::now()));
                    if !state.reaper_started {
                        state.reaper_started = true;
                        spawn_reaper = true;
                    }
                }
            }
            if let Some(c) = to_close {
                let _ = c.close();
            }
            if spawn_reaper {
                spawn_idle_reaper(Arc::downgrade(&self.pool.inner));
            }
            self.pool.inner.freed.notify_all();
        }
    }
}

fn spawn_idle_reaper(weak: Weak<Inner>) {
    let _ = std::thread::Builder::new()
        .name("pg-idle-reaper".to_owned())
        .spawn(move || {
            while let Some(inner) = weak.upgrade() {
                let expired = {
                    let mut state = inner
                        .state
                        .lock()
                        .unwrap_or_else(std::sync::PoisonError::into_inner);
                    loop {
                        if state.closed {
                            return;
                        }
                        let now = Instant::now();
                        let mut expired = Vec::new();
                        let mut kept = Vec::with_capacity(state.idle.len());
                        for (client, returned_at) in state.idle.drain(..) {
                            if client.is_closed()
                                || now.saturating_duration_since(returned_at) >= inner.idle_timeout
                            {
                                expired.push(client);
                            } else {
                                kept.push((client, returned_at));
                            }
                        }
                        state.idle = kept;
                        if !expired.is_empty() {
                            state.open = state.open.saturating_sub(expired.len());
                            break expired;
                        }
                        if let Some((_, oldest)) = state.idle.first() {
                            let wait = inner
                                .idle_timeout
                                .saturating_sub(now.saturating_duration_since(*oldest));
                            let (guard, _) = inner
                                .freed
                                .wait_timeout(state, wait)
                                .unwrap_or_else(std::sync::PoisonError::into_inner);
                            state = guard;
                        } else {
                            state = inner
                                .freed
                                .wait(state)
                                .unwrap_or_else(std::sync::PoisonError::into_inner);
                        }
                    }
                };
                for client in expired {
                    let _ = client.close();
                }
                inner.freed.notify_all();
            }
        });
}

impl Pool {
    pub fn new(url: &str, max: usize) -> Pool {
        Pool {
            url: url.to_owned(),
            max: max.max(1),
            inner: Arc::new(Inner {
                state: Mutex::new(State {
                    idle: Vec::new(),
                    open: 0,
                    closed: false,
                    reaper_started: false,
                    held: HashMap::new(),
                }),
                freed: Condvar::new(),
                idle_timeout: IDLE_TIMEOUT,
            }),
        }
    }

    pub fn max(&self) -> usize {
        self.max
    }

    /// Whether this thread has one of its connections in its hand.
    pub fn held_here(&self) -> bool {
        self.lock().held.contains_key(&std::thread::current().id())
    }

    pub fn url(&self) -> &str {
        &self.url
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.inner
            .state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// A connection for this thread. The first one waits until fewer than `max` are out. A second one beside it never waits.
    pub fn get(&self) -> Result<Conn<'_>, DbError> {
        let me = std::thread::current().id();
        let out = |client: Client, mut state: MutexGuard<'_, State>| {
            *state.held.entry(me).or_insert(0) += 1;
            Conn {
                pool: self,
                holder: me,
                client: Some(client),
            }
        };
        let mut state = self.lock();
        loop {
            if state.closed {
                return Err(DbError("pool closed".to_owned()));
            }
            while let Some((client, returned_at)) = state.idle.pop() {
                if client.is_closed() || returned_at.elapsed() >= self.inner.idle_timeout {
                    state.open = state.open.saturating_sub(1);
                    drop(state);
                    let _ = client.close();
                    self.inner.freed.notify_one();
                    state = self.lock();
                    if state.closed {
                        return Err(DbError("pool closed".to_owned()));
                    }
                    continue;
                }
                return Ok(out(client, state));
            }
            if state.open < self.max || state.held.contains_key(&me) {
                state.open += 1;
                drop(state);
                return match Client::connect(&self.url, NoTls) {
                    Ok(client) => Ok(out(client, self.lock())),
                    Err(e) => {
                        self.lock().open -= 1;
                        self.inner.freed.notify_all();
                        Err(DbError(db_message(&e)))
                    }
                };
            }
            state = self
                .inner
                .freed
                .wait(state)
                .unwrap_or_else(std::sync::PoisonError::into_inner);
        }
    }

    pub fn end(&self) {
        let mut state = self.lock();
        state.closed = true;
        let idle = std::mem::take(&mut state.idle);
        state.open = state.open.saturating_sub(idle.len());
        drop(state);
        for (client, _) in idle {
            let _ = client.close();
        }
        self.inner.freed.notify_all();
    }
}

impl Drop for Pool {
    fn drop(&mut self) {
        self.end();
    }
}
