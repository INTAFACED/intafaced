use std::collections::HashMap;
use std::sync::{Arc, Condvar, Mutex, MutexGuard, Weak};
use std::thread::ThreadId;
use std::time::{Duration, Instant};

use postgres::Client;

use crate::pg_line::connect;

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
    sessions: HashMap<ThreadId, Arc<Mutex<Client>>>,
}

pub struct Conn<'a> {
    pool: &'a Pool,
    holder: ThreadId,
    client: Option<Client>,
    discard: bool,
    parked: bool,
}

/// A connection set aside for this caller, in nobody's hand. It counts
/// towards `max`, and taking it up never waits.
pub struct Parked<'a>(Conn<'a>);

impl<'a> Parked<'a> {
    pub fn take(mut self) -> Conn<'a> {
        let me = std::thread::current().id();
        *self.0.pool.lock().held.entry(me).or_insert(0) += 1;
        self.0.holder = me;
        self.0.parked = false;
        self.0
    }
}

fn put_down(state: &mut State, holder: ThreadId) {
    if let Some(n) = state.held.get_mut(&holder) {
        *n -= 1;
        if *n == 0 {
            state.held.remove(&holder);
        }
    }
}

impl<'a> Conn<'a> {
    /// Keep the place and let go of the connection, to ask somebody outside
    /// before using it. Give back every lock and transaction first.
    pub fn park(mut self) -> Parked<'a> {
        put_down(&mut self.pool.lock(), self.holder);
        self.parked = true;
        Parked(self)
    }
}

impl Conn<'_> {
    /// Run a synchronous sequence on this session. Only calls to
    /// Pool::with_session_client on this pool and thread see the loan.
    pub fn lend<T>(&mut self, f: impl FnOnce() -> T) -> Result<T, DbError> {
        let mut state = self.pool.lock();
        if self.holder != std::thread::current().id() || state.sessions.contains_key(&self.holder) {
            return Err(DbError("session already in use".to_owned()));
        }
        let client = self
            .client
            .take()
            .ok_or_else(|| DbError("connection ended".to_owned()))?;
        state
            .sessions
            .insert(self.holder, Arc::new(Mutex::new(client)));
        drop(state);
        let guard = Session(self);
        let out = f();
        drop(guard);
        Ok(out)
    }

    /// A session-level lock could still belong to this connection.
    pub fn discard(&mut self) {
        self.discard = true;
    }

    pub fn client(&mut self) -> Result<&mut Client, DbError> {
        self.client
            .as_mut()
            .ok_or_else(|| DbError("connection ended".to_owned()))
    }
}

struct Session<'a, 'p>(&'a mut Conn<'p>);
impl Drop for Session<'_, '_> {
    fn drop(&mut self) {
        let conn = &mut self.0;
        // The only extra reference is local to a synchronous callback on
        // this thread. It has dropped even when that callback unwound.
        let loan = conn.pool.lock().sessions.remove(&conn.holder);
        conn.client = loan.and_then(Arc::into_inner).map(|client| {
            client
                .into_inner()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
        });
        if std::thread::panicking() {
            conn.discard();
        }
    }
}

impl Drop for Conn<'_> {
    fn drop(&mut self) {
        if let Some(client) = self.client.take() {
            let mut spawn_reaper = false;
            let mut to_close = None;
            {
                let mut state = self.pool.lock();
                if !self.parked {
                    put_down(&mut state, self.holder);
                }
                if self.discard || client.is_closed() || state.closed || state.open > self.pool.max
                {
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
                    sessions: HashMap::new(),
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

    /// Ordinary callers get an ordinary checkout. A lock holder can lend
    /// its checked-out connection to successive queries. A query already
    /// borrowing the session cannot start a second one inside itself.
    pub fn with_session_client<T>(&self, f: impl FnOnce(&mut Client) -> T) -> Result<T, DbError> {
        let local = self
            .lock()
            .sessions
            .get(&std::thread::current().id())
            .cloned();
        if let Some(local) = local {
            let mut c = local
                .try_lock()
                .map_err(|_| DbError("session busy".to_owned()))?;
            if c.is_closed() {
                return Err(DbError("connection ended".to_owned()));
            }
            return Ok(f(&mut c));
        }
        Ok(f(self.get()?.client()?))
    }

    /// A connection for this thread. The first one waits until fewer than `max` are out. A second one beside it never waits.
    pub fn get(&self) -> Result<Conn<'_>, DbError> {
        self.get_noting_wait(&mut false)
    }

    /// Set the caller's flag if checkout had to queue. A pre-checkout
    /// observation may need to be repeated after returning the connection.
    pub fn get_noting_wait(&self, waited: &mut bool) -> Result<Conn<'_>, DbError> {
        let me = std::thread::current().id();
        let out = |client: Client, mut state: MutexGuard<'_, State>| {
            *state.held.entry(me).or_insert(0) += 1;
            Conn {
                pool: self,
                holder: me,
                client: Some(client),
                discard: false,
                parked: false,
            }
        };
        let mut state = self.lock();
        if state.sessions.contains_key(&me) {
            return Err(DbError("use the current session".to_owned()));
        }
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
                // A synchronous client can miss a disconnect while idle. Check
                // it outside the pool mutex and before any caller's statement.
                // Only the checkout is repeated, never the caller's work.
                let mut conn = out(client, state);
                if conn.client()?.is_valid(Duration::from_secs(2)).is_ok() {
                    return Ok(conn);
                }
                conn.discard();
                drop(conn);
                state = self.lock();
                if state.closed {
                    return Err(DbError("pool closed".to_owned()));
                }
            }
            if state.open < self.max || state.held.contains_key(&me) {
                state.open += 1;
                drop(state);
                return match connect(&self.url) {
                    Ok(client) => Ok(out(client, self.lock())),
                    Err(e) => {
                        self.lock().open -= 1;
                        self.inner.freed.notify_all();
                        Err(DbError(e.to_string()))
                    }
                };
            }
            *waited = true;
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
