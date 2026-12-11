use service_kit::money::Amount;

use super::{EngineError, MatchingEngine, refused};
use crate::book::types::{CancelReason, CancelledRef, Reject, Side};
use crate::journal::replay::js_sort_cmp;

pub const STARTUP_PUBLISH_ATTEMPTS: u32 = 4;
pub const STARTUP_PUBLISH_BACKOFF_MS: [u64; 3] = [200, 400, 800];

pub fn is_publish_timeout(message: &str) -> bool {
    let lower = message.to_ascii_lowercase();
    message.contains("TIMEOUT")
        || lower.contains("timeout")
        || lower.contains("timed out")
        || lower.contains("temporarily unavailable")
        || lower.contains("would block")
}

pub fn publish_with_startup_retry(
    publish: &mut dyn FnMut() -> Result<(), String>,
    sleep: &mut Box<dyn FnMut(u64) + Send>,
) -> Result<(), EngineError> {
    for attempt in 1..=STARTUP_PUBLISH_ATTEMPTS {
        match publish() {
            Ok(()) => return Ok(()),
            Err(e) if !is_publish_timeout(&e) => return Err(EngineError::Publish(e)),
            Err(e) if attempt == STARTUP_PUBLISH_ATTEMPTS => {
                return Err(EngineError::StartupPublish(startup_publish_message(
                    attempt, &e,
                )));
            }
            Err(_) => {
                let at = usize::try_from(attempt - 1).unwrap_or(usize::MAX);
                let wait = STARTUP_PUBLISH_BACKOFF_MS
                    .get(at)
                    .or(STARTUP_PUBLISH_BACKOFF_MS.last())
                    .copied()
                    .unwrap_or(0);
                sleep(wait);
            }
        }
    }
    Err(EngineError::StartupPublish(startup_publish_message(
        STARTUP_PUBLISH_ATTEMPTS,
        "no attempt ran",
    )))
}

pub fn startup_publish_message(attempts: u32, detail: &str) -> String {
    format!(
        "svc-matching startup NATS publish timed out after {attempts} attempts ({detail}); engine replayed but was not announced. Exiting before listen."
    )
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RestingHoldSubject {
    pub market_id: String,
    pub order_id: String,
    pub account_id: String,
    pub side: Side,
    pub remaining: Amount,
    pub funding_price: Option<Amount>,
    pub sequence: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExpiryMiss {
    pub market_id: String,
    pub code: &'static str,
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExpirySweep {
    pub accepted: bool,
    pub cancelled: Vec<CancelledRef>,
    pub misses: Vec<ExpiryMiss>,
    pub rejected: Option<Reject>,
}

impl MatchingEngine {
    pub(super) fn admission_refusal(&self, market_id: &str, order_id: &str) -> Option<Reject> {
        if let Some(reason) = &self.admission_closed {
            return Some(refused(
                "hold_check_unreachable",
                format!(
                    "hold check did not answer ({reason}); market stays closed — order {order_id} not processed"
                ),
            ));
        }
        self.hold_halted.get(market_id).map(|reason| {
            refused(
                "hold_unconfirmed",
                format!(
                    "market {market_id} stays halted ({reason}) — order {order_id} not processed"
                ),
            )
        })
    }

    pub fn admission_open(&self) -> bool {
        self.admission_closed.is_none()
    }

    pub fn admission_reason(&self) -> Option<&str> {
        self.admission_closed.as_deref()
    }

    pub fn close_admission(&mut self, reason: &str) {
        self.admission_closed = Some(reason.to_owned());
    }

    /// `holdHalt`: one market stays halted because a resting hold could not be pulled. Not an operator halt.
    pub fn hold_halt(&mut self, market_id: &str, reason: &str) {
        self.hold_halted
            .insert(market_id.to_owned(), reason.to_owned());
    }

    pub fn hold_halted_markets(&self) -> Vec<String> {
        let mut ids: Vec<String> = self.hold_halted.keys().cloned().collect();
        ids.sort_by(|a, b| js_sort_cmp(a, b));
        ids
    }

    pub fn hold_halt_reason(&self, market_id: &str) -> Option<&str> {
        self.hold_halted.get(market_id).map(String::as_str)
    }

    pub fn finish_startup_announce(&mut self) {
        self.announcing = false;
    }

    pub fn is_venue_halted(&self) -> bool {
        self.modes.venue_halted
    }

    pub fn resting_hold_subjects(&self) -> Vec<RestingHoldSubject> {
        let mut subjects: Vec<RestingHoldSubject> = self
            .books
            .values()
            .flat_map(|book| {
                let market = book.market_id().to_owned();
                book.live_orders()
                    .into_iter()
                    .map(move |o| RestingHoldSubject {
                        market_id: market.clone(),
                        funding_price: o.funding_price,
                        order_id: o.order_id,
                        account_id: o.account_id,
                        side: o.side,
                        remaining: o.remaining,
                        sequence: o.sequence,
                    })
            })
            .collect();
        subjects.sort_by(|a, b| {
            js_sort_cmp(&a.market_id, &b.market_id).then(a.sequence.cmp(&b.sequence))
        });
        subjects
    }

    pub fn sweep_expiry(&mut self) -> Result<ExpirySweep, EngineError> {
        let Some(now) = self.expiry_now() else {
            return Ok(ExpirySweep {
                accepted: false,
                cancelled: Vec::new(),
                misses: Vec::new(),
                rejected: Some(refused(
                    "engine_clock_missing",
                    "GTD/GTT expires on the engine clock; refuse when that clock is missing"
                        .to_owned(),
                )),
            });
        };
        let mut markets: Vec<String> = self.books.keys().cloned().collect();
        markets.sort_by(|a, b| js_sort_cmp(a, b));
        let mut cancelled = Vec::new();
        for market_id in markets {
            let due = self
                .books
                .get(&market_id)
                .map(|b| b.due_expiry(now))
                .unwrap_or_default();
            for order_id in due {
                let result = self.cancel(&market_id, &order_id, CancelReason::Expired)?;
                if let Some(c) = result.cancellation {
                    cancelled.push(c);
                }
            }
        }
        Ok(ExpirySweep {
            accepted: true,
            cancelled,
            misses: Vec::new(),
            rejected: None,
        })
    }
}

pub const EXPIRY_SWEEP_EVERY_MS: u64 = 1000;

impl MatchingEngine {
    pub fn expiry_tick(&mut self) -> Result<Option<ExpirySweep>, EngineError> {
        if !self.enabled {
            return Ok(None);
        }
        self.sweep_expiry().map(Some)
    }
}
