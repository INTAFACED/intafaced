//! A take can have reached the counter even when its reply was lost. Keep
//! the exact attempt until either its move or its give-back is confirmed.
use super::{
    Amount, Day, Instant, PoisonError, Refusal, TestPartner, Told, Went, name, unavailable,
};
use std::collections::{HashSet, VecDeque};

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct Pending {
    pub user: String,
    pub key: String,
    pub tries: u32,
    pub attempt: i64,
    pub amount: Amount,
}
#[derive(Default)]
pub(super) struct Work {
    active: HashSet<String>,
    uncertain: VecDeque<Pending>,
    returns: VecDeque<String>,
    started: bool,
}
pub(super) struct Claim<'a>(&'a Day, Vec<String>);
impl Drop for Claim<'_> {
    fn drop(&mut self) {
        let mut work = self.0.work.lock().unwrap_or_else(PoisonError::into_inner);
        for key in &self.1 {
            work.active.remove(key);
        }
        self.0.released.notify_all();
    }
}

impl Day {
    pub(super) fn claim(&self, keys: Vec<String>) -> Result<Claim<'_>, Refusal> {
        let mut work = self.work.lock().unwrap_or_else(PoisonError::into_inner);
        if keys.iter().any(|k| work.active.contains(k)) {
            return Err(unavailable());
        }
        work.active.extend(keys.iter().cloned());
        Ok(Claim(self, keys))
    }
    pub(super) fn wait_for(&self, asks: &[Went]) -> Result<(), Refusal> {
        let work = self.work.lock().unwrap_or_else(PoisonError::into_inner);
        let (work, _) = self
            .released
            .wait_timeout_while(work, std::time::Duration::from_millis(super::ASK_MS), |w| {
                asks.iter().any(|a| w.active.contains(&a.key))
            })
            .unwrap_or_else(PoisonError::into_inner);
        if asks.iter().any(|a| work.active.contains(&a.key)) {
            return Err(unavailable());
        }
        Ok(())
    }
    pub(super) fn remember(&self, user: &str, w: &Went, tries: u32, attempt: i64) {
        self.later(Pending {
            user: user.to_owned(),
            key: w.key.clone(),
            amount: w.amount,
            attempt,
            tries,
        });
    }
    fn later(&self, p: Pending) {
        let mut work = self.work.lock().unwrap_or_else(PoisonError::into_inner);
        if !work.uncertain.contains(&p) {
            work.uncertain.push_back(p);
        }
    }
    pub(super) fn returns(&self, user: &str) {
        let mut work = self.work.lock().unwrap_or_else(PoisonError::into_inner);
        if !work.returns.iter().any(|u| u == user) {
            work.returns.push_back(user.to_owned());
        }
    }
    pub(super) fn give_back(
        &self,
        partner: &TestPartner,
        user: &str,
        key: &str,
        (tries, attempt): (u32, i64),
        amount: Amount,
        now: Instant,
    ) -> bool {
        match partner.close_attempt(key, attempt) {
            Err(_) => return false,
            Ok(false) => return true,
            Ok(true) => (),
        }
        if self.there.back(user, &name(key, tries), amount).is_err() {
            return false;
        }
        if partner.end_attempt(key, attempt).is_err() {
            return false;
        }
        if self.told(key).is_none_or(|old| old.tries <= tries) {
            self.keep(
                key,
                Told {
                    tries: tries.saturating_add(1),
                    attempt: 0,
                    counted: false,
                    back: Amount::ZERO,
                    at: now,
                },
            );
        }
        true
    }
}

impl TestPartner {
    // A restart can also interrupt a release after it was written locally.
    // Rebuild that part of the queue once from the actual journal.
    pub fn retry_shared_day(&self, now: Instant) -> Result<(), Refusal> {
        let Some(day) = &self.day else { return Ok(()) };
        for pending in self.due_attempts().map_err(|_| unavailable())? {
            day.later(pending);
        }
        let (pending, returns) = {
            let state = self.lock();
            state.sure()?;
            let mut work = day.work.lock().unwrap_or_else(PoisonError::into_inner);
            if !work.started {
                work.started = true;
                let from = now.0.saturating_sub(86_400_000);
                let users = state
                    .book
                    .with_prefix("")
                    .filter(|m| {
                        m.moved_at.0 >= from
                            && (super::super::door::came_back(m).is_some()
                                || super::super::door::way(&m.from, &m.to) == super::Way::Back)
                    })
                    .map(|m| m.to.user_id.clone())
                    .collect::<HashSet<_>>();
                work.returns.extend(users);
            }
            let n = work.uncertain.len().min(16);
            let m = work.returns.len().min(16);
            (
                work.uncertain.drain(..n).collect::<Vec<_>>(),
                work.returns.drain(..m).collect::<Vec<_>>(),
            )
        };
        for p in pending {
            let Ok(_claim) = day.claim(vec![p.key.clone()]) else {
                day.later(p);
                continue;
            };
            let made = {
                let state = self.lock();
                state.sure().map(|()| state.book.by_key(&p.key).is_some())
            };
            match made {
                Ok(true) => day.returns(&p.user),
                Ok(false)
                    if day.give_back(
                        self,
                        &p.user,
                        &p.key,
                        (p.tries, p.attempt),
                        p.amount,
                        now,
                    ) => {}
                _ => day.later(p),
            }
        }
        for user in returns {
            self.report_returns(&user, now);
        }
        Ok(())
    }
}
