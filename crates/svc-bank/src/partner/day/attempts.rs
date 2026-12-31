//! A durable claim spans the counter request, not a database session.
//! The journal consumes it, or the worker closes it to late writes before
//! returning the allowance. The counter makes a repeated return harmless.
use super::retry::Pending;
use super::{Silent, TestPartner, Went, format_amount, parse_amount};
use service_kit::pg::Pool;

impl TestPartner {
    fn attempts<T>(
        &self,
        memory: T,
        f: impl FnOnce(&Pool) -> Result<T, Silent>,
    ) -> Result<T, Silent> {
        let state = self.lock();
        match state.book.journal.as_ref().and_then(|j| j.day_store()) {
            Some(pool) => f(pool),
            None => Ok(memory),
        }
    }

    pub(super) fn start_attempt(&self, user: &str, w: &Went, tries: u32) -> Result<(), Silent> {
        self.attempts((),|pool|{
            let mut c=pool.get().map_err(|_|Silent)?;
            let n=c.client().map_err(|_|Silent)?.execute(
                "INSERT INTO bank.daily_attempts (key,user_id,tries,amount)
                 SELECT $1,$2,$3,$4::text::numeric WHERE NOT EXISTS (SELECT 1 FROM bank.partner_moves WHERE key=$1)
                 ON CONFLICT DO NOTHING",
                &[&w.key,&user,&i64::from(tries),&format_amount(w.amount)]).map_err(|_|Silent)?;
            if n==1{Ok(())}else{Err(Silent)}
        })
    }

    pub(super) fn end_attempt(&self, key: &str, tries: u32) -> Result<(), Silent> {
        self.attempts((), |pool| {
            let mut c = pool.get().map_err(|_| Silent)?;
            c.client()
                .map_err(|_| Silent)?
                .execute(
                    "DELETE FROM bank.daily_attempts WHERE key=$1 AND tries=$2",
                    &[&key, &i64::from(tries)],
                )
                .map_err(|_| Silent)?;
            Ok(())
        })
    }

    // Never give back a claim consumed by a concurrent or uncertain commit.
    pub(super) fn close_attempt(&self, key: &str, tries: u32) -> Result<bool, Silent> {
        self.attempts(true,|pool|{
            let mut c=pool.get().map_err(|_|Silent)?;
            let n=c.client().map_err(|_|Silent)?.execute(
                "UPDATE bank.daily_attempts SET returning_amount=true,retry_at=now()+interval '10 seconds'
                 WHERE key=$1 AND tries=$2 AND NOT EXISTS (SELECT 1 FROM bank.partner_moves WHERE key=$1)",
                &[&key,&i64::from(tries)]).map_err(|_|Silent)?;
            Ok(n==1)
        })
    }

    pub(super) fn due_attempts(&self) -> Result<Vec<Pending>, Silent> {
        self.attempts(Vec::new(),|pool|{
            let mut c=pool.get().map_err(|_|Silent)?;
            let rows=c.client().map_err(|_|Silent)?.query(
                "SELECT user_id,key,tries,amount::text FROM bank.daily_attempts WHERE retry_at<=now() ORDER BY retry_at LIMIT 16",&[]).map_err(|_|Silent)?;
            rows.into_iter().map(|r|Ok(Pending{
                user:r.get(0),key:r.get(1),tries:u32::try_from(r.get::<_,i64>(2)).map_err(|_|Silent)?,
                amount:parse_amount(r.get(3)).map_err(|_|Silent)?,
            })).collect()
        })
    }
}
