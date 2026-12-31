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

    pub(super) fn start_attempt(&self, user: &str, w: &Went, tries: u32) -> Result<i64, Silent> {
        self.attempts(0, |pool| {
            let mut c = pool.get().map_err(|_| Silent)?;
            let query = "INSERT INTO bank.daily_attempts (key,user_id,tries,amount)
                SELECT $1,$2,$3,$4::text::numeric WHERE NOT EXISTS (SELECT 1 FROM bank.partner_moves WHERE key=$1)
                ON CONFLICT DO NOTHING RETURNING attempt";
            let row = c.client().map_err(|_| Silent)?
                .query_opt(query, &[&w.key,&user,&i64::from(tries),&format_amount(w.amount)])
                .map_err(|_| Silent)?.ok_or(Silent)?;
            Ok(row.get(0))
        })
    }

    pub(super) fn end_attempt(&self, key: &str, attempt: i64) -> Result<(), Silent> {
        self.attempts((), |pool| {
            let mut c = pool.get().map_err(|_| Silent)?;
            let query = "DELETE FROM bank.daily_attempts WHERE key=$1 AND attempt=$2";
            c.client()
                .map_err(|_| Silent)?
                .execute(query, &[&key, &attempt])
                .map_err(|_| Silent)?;
            Ok(())
        })
    }

    // Never give back a claim consumed by a concurrent or uncertain commit.
    pub(super) fn close_attempt(&self, key: &str, attempt: i64) -> Result<bool, Silent> {
        self.attempts(true, |pool| {
            let mut c = pool.get().map_err(|_| Silent)?;
            let query = "UPDATE bank.daily_attempts SET returning_amount=true,retry_at=now()+interval '10 seconds'
                WHERE key=$1 AND attempt=$2 AND NOT EXISTS (SELECT 1 FROM bank.partner_moves WHERE key=$1)";
            let n = c.client().map_err(|_| Silent)?.execute(query, &[&key,&attempt]).map_err(|_| Silent)?;
            Ok(n==1)
        })
    }

    pub(super) fn due_attempts(&self) -> Result<Vec<Pending>, Silent> {
        self.attempts(Vec::new(), |pool| {
            let mut c = pool.get().map_err(|_| Silent)?;
            let query = "SELECT user_id,key,tries,amount::text,attempt FROM bank.daily_attempts
                WHERE retry_at<=now() ORDER BY retry_at LIMIT 16";
            let rows = c
                .client()
                .map_err(|_| Silent)?
                .query(query, &[])
                .map_err(|_| Silent)?;
            rows.into_iter()
                .map(|r| {
                    Ok(Pending {
                        user: r.get(0),
                        key: r.get(1),
                        tries: u32::try_from(r.get::<_, i64>(2)).map_err(|_| Silent)?,
                        amount: parse_amount(r.get(3)).map_err(|_| Silent)?,
                        attempt: r.get(4),
                    })
                })
                .collect()
        })
    }
}
