use service_kit::json::{self, Json};
use service_kit::money::{Amount, format_amount, parse_amount};
use service_kit::pg::Pool;
use service_kit::time::Instant;

use super::journal::{JOURNAL_UNAVAILABLE, JournalReader, journal_system_prompt};
use super::text::asks_for_advice;
use crate::db::{self, StoreError};
use crate::gateway::digest_of_text;
use crate::gateway::providers::{ChatMessage, Role};
use crate::metering::meter::{self, MeterError};
use crate::metering::settle;
use crate::runtime::guardrails::{Guardrail, parse_guardrail};
use crate::runtime::{self, Rt, RunError, ThinkInput};

pub const COACH_AGENT_ID: &str = "coach";
pub const COACH_TASK: &str = "coach.answer";
pub const COACH_RUN_LEASE_MS: i64 = 300_000;

pub fn coach_guardrail(max_spend_per_session: &str) -> Result<Guardrail, String> {
    let raw = json::parse(&format!(
        r#"{{"agentId":"{COACH_AGENT_ID}","version":1,"capacityMode":"research_only","tools":[],
            "limits":{{"maxActionsPerSession":4,"maxOutputTokensPerCall":1024,"maxSpendPerSession":"{max_spend_per_session}",
                       "allowedModules":[],"allowedTasks":["{COACH_TASK}"]}}}}"#
    ))
    .map_err(|e| e.message)?;
    parse_guardrail(&raw).map_err(|e| e.0)
}

pub fn coach_run_key(session_id: &str, request_id: &str) -> String {
    format!("agents:run:{session_id}:{request_id}")
}

#[derive(Debug, Clone, PartialEq)]
pub struct RunRow {
    pub session_id: String,
    pub run_key: String,
    pub question_digest: String,
    pub status: String,
    pub answer: Option<String>,
    pub journal: Option<Json>,
    pub engine: Option<String>,
    pub billed_amount: Option<String>,
    pub created_at: Instant,
}

pub struct Answered<'a> {
    pub answer: &'a str,
    pub journal: Option<&'a Json>,
    pub engine: &'a str,
}

pub trait RunStore {
    fn find(&self, user_id: &str, request_id: &str) -> Result<Option<RunRow>, StoreError>;
    fn claim(
        &self,
        user_id: &str,
        request_id: &str,
        session_id: &str,
        run_key: &str,
        digest: &str,
    ) -> Result<bool, StoreError>;
    fn answer(
        &self,
        user_id: &str,
        request_id: &str,
        answered: &Answered<'_>,
    ) -> Result<bool, StoreError>;
    fn charged(&self, session_id: &str) -> Result<Amount, StoreError>;
    fn settled(
        &self,
        user_id: &str,
        request_id: &str,
        billed_amount: &str,
    ) -> Result<(), StoreError>;
    fn lost(&self, user_id: &str, request_id: &str) -> Result<(), StoreError>;
    fn drop_running(&self, user_id: &str, request_id: &str) -> Result<(), StoreError>;
}

pub struct PgRunStore<'a>(pub &'a Pool);

impl RunStore for PgRunStore<'_> {
    fn find(&self, user_id: &str, request_id: &str) -> Result<Option<RunRow>, StoreError> {
        let rows = db::with_client(self.0, |c| {
            Ok(c.query(
                &format!(
                    "SELECT session_id::text, run_key, question_digest, status, answer, engine, billed_amount::text,
                            {}, journal::text
                       FROM agents.coach_runs WHERE user_id = $1::text AND request_id = $2::text",
                    runtime::ms("created_at")
                ),
                &[&user_id, &request_id],
            )?)
        })?;
        let Some(r) = rows.first() else {
            return Ok(None);
        };
        let billed: Option<String> = r.try_get(6)?;
        let journal: Option<String> = r.try_get(8)?;
        Ok(Some(RunRow {
            session_id: r.try_get(0)?,
            run_key: r.try_get(1)?,
            question_digest: r.try_get(2)?,
            status: r.try_get(3)?,
            answer: r.try_get(4)?,
            journal: journal.and_then(|j| json::parse(&j).ok()),
            engine: r.try_get(5)?,
            billed_amount: billed
                .map(|b| parse_amount(&b).map(format_amount))
                .transpose()
                .map_err(|e| StoreError::new(e, None))?,
            created_at: Instant(r.try_get(7)?),
        }))
    }

    fn claim(
        &self,
        user_id: &str,
        request_id: &str,
        session_id: &str,
        run_key: &str,
        digest: &str,
    ) -> Result<bool, StoreError> {
        db::with_client(self.0, |c| {
            Ok(c.query(
                "INSERT INTO agents.coach_runs (user_id, request_id, session_id, run_key, question_digest, status)
                 VALUES ($1::text, $2::text, $3::text::uuid, $4::text, $5::text, 'running')
                 ON CONFLICT (user_id, request_id) DO NOTHING RETURNING request_id",
                &[&user_id, &request_id, &session_id, &run_key, &digest],
            )?
            .len()
                == 1)
        })
    }

    fn answer(
        &self,
        user_id: &str,
        request_id: &str,
        a: &Answered<'_>,
    ) -> Result<bool, StoreError> {
        let journal = a.journal.map(Json::compact);
        db::with_client(self.0, |c| {
            Ok(c.execute(
                "UPDATE agents.coach_runs
                    SET status = 'answered', answer = $3::text, engine = $4::text, journal = $5::text::jsonb,
                        answered_at = now()
                  WHERE user_id = $1::text AND request_id = $2::text AND status = 'running'",
                &[
                    &user_id,
                    &request_id,
                    &a.answer,
                    &a.engine,
                    &journal,
                ],
            )? == 1)
        })
    }

    fn charged(&self, session_id: &str) -> Result<Amount, StoreError> {
        let total: String = db::with_client(self.0, |c| {
            Ok(c.query_one(
                "SELECT coalesce(sum(charged_amount), 0)::text FROM agents.usage_windows
                  WHERE session_id = $1::text::uuid AND charge_tx_id IS NOT NULL",
                &[&session_id],
            )?
            .try_get(0)?)
        })?;
        parse_amount(&total).map_err(|e| StoreError::new(e, None))
    }

    fn settled(
        &self,
        user_id: &str,
        request_id: &str,
        billed_amount: &str,
    ) -> Result<(), StoreError> {
        db::with_client(self.0, |c| {
            c.execute(
                "UPDATE agents.coach_runs SET billed_amount = $3::text::numeric
                  WHERE user_id = $1::text AND request_id = $2::text",
                &[&user_id, &request_id, &billed_amount],
            )?;
            Ok(())
        })
    }

    fn lost(&self, user_id: &str, request_id: &str) -> Result<(), StoreError> {
        db::with_client(self.0, |c| {
            c.execute(
                "UPDATE agents.coach_runs SET status = 'lost'
                  WHERE user_id = $1::text AND request_id = $2::text AND status = 'running'",
                &[&user_id, &request_id],
            )?;
            Ok(())
        })
    }

    fn drop_running(&self, user_id: &str, request_id: &str) -> Result<(), StoreError> {
        db::with_client(self.0, |c| {
            c.execute(
                "DELETE FROM agents.coach_runs WHERE user_id = $1::text AND request_id = $2::text AND status = 'running'",
                &[&user_id, &request_id],
            )?;
            Ok(())
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Charge {
    Settled(String),
    Unpaid(String),
}

#[derive(Debug, Clone, PartialEq)]
pub enum CoachResult {
    Answered {
        answer: String,
        journal: Option<Json>,
        engine: String,
        session_id: String,
        run_key: String,
        asset_id: String,
        charge: Charge,
        replayed: bool,
    },
    Refused(&'static str),
}

impl CoachResult {
    pub fn to_json(&self) -> Json {
        match self {
            CoachResult::Answered {
                answer,
                journal,
                engine,
                session_id,
                run_key,
                asset_id,
                charge,
                replayed,
            } => {
                let mut fields = vec![
                    ("status", Json::str("answered")),
                    ("answer", Json::str(answer.clone())),
                ];
                fields.push(("journal", journal.clone().unwrap_or(Json::Null)));
                fields.extend([
                    ("engine", Json::str(engine.clone())),
                    ("sessionId", Json::str(session_id.clone())),
                    ("runKey", Json::str(run_key.clone())),
                    ("assetId", Json::str(asset_id.clone())),
                    (
                        "charge",
                        match charge {
                            Charge::Settled(b) => Json::obj([
                                ("state", Json::str("settled")),
                                ("billedAmount", Json::str(b.clone())),
                            ]),
                            Charge::Unpaid(code) => Json::obj([
                                ("state", Json::str("unpaid")),
                                ("code", Json::str(code.clone())),
                            ]),
                        },
                    ),
                    ("replayed", Json::Bool(*replayed)),
                ]);
                Json::Object(fields.into_iter().map(|(k, v)| (k.to_owned(), v)).collect())
            }
            CoachResult::Refused(code) => {
                Json::obj([("status", Json::str("refused")), ("code", Json::str(*code))])
            }
        }
    }
}

fn error_code(e: &MeterError) -> String {
    let code = match e {
        MeterError::Agent(a) => Some(a.code.to_owned()),
        MeterError::Ledger(l) => l.code.clone(),
        MeterError::Store(s) => s.code.clone(),
        MeterError::PaymentUnavailable | MeterError::Pricing(_) => None,
    };
    code.unwrap_or_else(|| "agents.settlement_failed".to_owned())
}

fn refusal_of(e: &RunError) -> Option<&'static str> {
    match e {
        RunError::Refused { refusal, .. } => [
            "agents.price_unset",
            "agents.spend_limit",
            "agents.funds_insufficient",
        ]
        .into_iter()
        .find(|c| *c == refusal.code),
        RunError::Agent(d) | RunError::MeteredReplay(d) => match d.error.code {
            "agents.route_not_found"
            | "agents.provider_unavailable"
            | "agents.capability_unavailable" => Some("agents.coach_engine_unavailable"),
            "agents.request_id_replay" => Some("agents.request_id_replay"),
            _ => None,
        },
        _ => None,
    }
}

fn engine_for(x: &Rt<'_>) -> Option<String> {
    let table = x.gateway.routing_table(x.now);
    let route = table.routes.iter().find(|r| r.task == COACH_TASK)?;
    x.gateway
        .registered(&route.provider_id)
        .map(|p| p.engine().name().to_owned())
}

fn settle_run(
    x: &Rt<'_>,
    store: &dyn RunStore,
    user_id: &str,
    request_id: &str,
    session_id: &str,
) -> Result<Charge, RunError> {
    if let Err(e) = settle::settle_session(x.m, x.pool, session_id, x.now) {
        return Ok(Charge::Unpaid(error_code(&e)));
    }
    let billed = format_amount(store.charged(session_id)?);
    runtime::close_session(x, session_id)?;
    store.settled(user_id, request_id, &billed)?;
    Ok(Charge::Settled(billed))
}

fn answered_from(row: &RunRow, asset_id: &str, charge: Charge, replayed: bool) -> CoachResult {
    CoachResult::Answered {
        answer: row.answer.clone().unwrap_or_default(),
        journal: row.journal.clone(),
        engine: row.engine.clone().unwrap_or_else(|| "unknown".to_owned()),
        session_id: row.session_id.clone(),
        run_key: row.run_key.clone(),
        asset_id: asset_id.to_owned(),
        charge,
        replayed,
    }
}

struct Grounds {
    system: String,
    journal: Option<Json>,
}

struct Run<'a> {
    user_id: &'a str,
    request_id: &'a str,
    question: &'a str,
    digest: String,
}

pub struct JournalAsk<'a> {
    pub user_id: &'a str,
    pub request_id: &'a str,
    pub question: &'a str,
    pub owner: &'a str,
    /// The person's signed principal, forwarded to svc-trade so the journal is read as them.
    pub forwarded: &'a [(String, String)],
}

pub fn run_coach_journal(
    x: &Rt<'_>,
    store: &dyn RunStore,
    reader: Option<&dyn JournalReader>,
    ask: &JournalAsk<'_>,
    lease_now: Instant,
) -> Result<CoachResult, RunError> {
    let question = service_kit::schema::js_trim(ask.question);
    if asks_for_advice(question) {
        return Ok(CoachResult::Refused("agents.advice_forbidden"));
    }
    let owner = ask.owner.to_lowercase();
    let run = Run {
        user_id: ask.user_id,
        request_id: ask.request_id,
        question,
        digest: digest_of_text(&format!("journal:{owner}\n{question}")),
    };
    run_metered(x, store, &run, lease_now, || {
        let Some(reader) = reader else {
            return Err(JOURNAL_UNAVAILABLE);
        };
        let journal = reader.after_loss(ask.forwarded, &owner)?;
        Ok(Grounds {
            system: journal_system_prompt(&journal),
            journal: Some(journal),
        })
    })
}

fn run_metered(
    x: &Rt<'_>,
    store: &dyn RunStore,
    ask: &Run<'_>,
    lease_now: Instant,
    grounds: impl FnOnce() -> Result<Grounds, &'static str>,
) -> Result<CoachResult, RunError> {
    let fee = x.m.fee_asset_id.as_str();
    let digest = ask.digest.as_str();

    if let Some(stored) = store.find(ask.user_id, ask.request_id)? {
        if stored.question_digest != digest {
            return Ok(CoachResult::Refused("agents.request_id_replay"));
        }
        if stored.status == "answered" {
            let charge = match &stored.billed_amount {
                None => settle_run(x, store, ask.user_id, ask.request_id, &stored.session_id)?,
                Some(b) => Charge::Settled(b.clone()),
            };
            return Ok(answered_from(&stored, fee, charge, true));
        }
        if stored.status == "running" && lease_now.0 - stored.created_at.0 < COACH_RUN_LEASE_MS {
            return Ok(CoachResult::Refused("agents.run_in_progress"));
        }
        settle_run(x, store, ask.user_id, ask.request_id, &stored.session_id)?;
        if stored.status == "lost"
            || meter::has_request(x.pool, &stored.session_id, ask.request_id)?
        {
            store.lost(ask.user_id, ask.request_id)?;
            return Ok(CoachResult::Refused("agents.request_id_replay"));
        }
        store.drop_running(ask.user_id, ask.request_id)?;
    }

    let Some(engine) = engine_for(x) else {
        return Ok(CoachResult::Refused("agents.coach_engine_unavailable"));
    };
    let grounds = match grounds() {
        Ok(g) => g,
        Err(code) => return Ok(CoachResult::Refused(code)),
    };

    let session = runtime::open_session(x, ask.user_id, COACH_AGENT_ID)?;
    let run_key = coach_run_key(&session.id, ask.request_id);
    if !store.claim(ask.user_id, ask.request_id, &session.id, &run_key, digest)? {
        runtime::close_session(x, &session.id)?;
        return Ok(CoachResult::Refused("agents.request_id_replay"));
    }

    let messages = [ChatMessage {
        role: Role::User,
        content: ask.question.to_owned(),
    }];
    let thought = runtime::think(
        x,
        &ThinkInput {
            session_id: &session.id,
            request_id: ask.request_id,
            task: COACH_TASK,
            system: Some(&grounds.system),
            messages: &messages,
            max_output_tokens: None,
            team_run: false,
        },
    );
    let text = match thought {
        Ok(t) => t.text,
        Err(e) => {
            let code = refusal_of(&e);
            let metered = meter::has_request(x.pool, &session.id, ask.request_id).unwrap_or(true);
            if metered {
                store.lost(ask.user_id, ask.request_id)?;
            } else {
                store.drop_running(ask.user_id, ask.request_id)?;
            }
            let _ = settle_run(x, store, ask.user_id, ask.request_id, &session.id);
            return match code {
                Some(c) => Ok(CoachResult::Refused(c)),
                None => Err(e),
            };
        }
    };

    let kept = store.answer(
        ask.user_id,
        ask.request_id,
        &Answered {
            answer: &text,
            journal: grounds.journal.as_ref(),
            engine: &engine,
        },
    )?;
    let charge = settle_run(x, store, ask.user_id, ask.request_id, &session.id)?;
    if !kept {
        return Ok(CoachResult::Refused("agents.request_id_replay"));
    }
    Ok(CoachResult::Answered {
        answer: text,
        journal: grounds.journal,
        engine,
        session_id: session.id,
        run_key,
        asset_id: fee.to_owned(),
        charge,
        replayed: false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_booted_coach_guardrail_is_the_shipped_one() {
        #![allow(clippy::unwrap_used, reason = "a test")]
        let booted = crate::boot::boot_agents().unwrap();
        let row = booted
            .iter()
            .find(|a| a.agent_id == COACH_AGENT_ID)
            .unwrap();
        assert_eq!(
            row.guardrail,
            crate::runtime::guardrails::serialise_guardrail(&coach_guardrail("0").unwrap())
        );
    }
}
