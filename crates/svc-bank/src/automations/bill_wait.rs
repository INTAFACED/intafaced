//! Explain a bill without reserving, releasing or submitting it. Only a partner
//! acknowledgement means sent. A local handoff may still be awaiting lookup.
use super::{
    Deps,
    dated::{self, Decision},
    new_payee,
};
use crate::{
    errors::Refusal,
    partner::{AccountRef, DAILY_BILLS, DAILY_SEND, NEW_PAYEE_WAIT_MS, day::DayRoom, door::Way},
    transfers::ports::Pauses,
};
use service_kit::{
    json::Json,
    money::{Amount, format_amount},
    time::Instant,
};
use std::cell::OnceCell;

#[derive(Default)]
pub(super) struct Room(OnceCell<Result<Option<DayRoom>, Refusal>>);

pub(super) struct Bill<'a> {
    pub id: &'a str,
    pub user: &'a str,
    pub stage: &'a str,
    pub amount: Amount,
    pub setup: i64,
    pub due: i64,
    pub reviewed: Option<i64>,
    pub sent: bool,
    pub transfer: bool,
    pub monthly: bool,
    pub turn: Option<i64>,
}

struct Wait(&'static str, Option<i64>, Option<&'static str>);
const BANK: Wait = Wait("bank", None, None);
const CHECK: Wait = Wait("checking", None, None);
impl Wait {
    fn add(self, view: &mut Json) {
        let mut fields = vec![("reason".to_owned(), Json::str(self.0))];
        if let Some(at) = self.1 {
            fields.push(("fromMs".to_owned(), Json::str(at.to_string())));
        }
        if let Some(limit) = self.2 {
            fields.push(("limit".to_owned(), Json::str(limit)));
        }
        if let Json::Object(v) = view {
            v.push(("wait".to_owned(), Json::Object(fields)));
        }
    }
}

impl Bill<'_> {
    /// Same explanations before confirmation. This path has no write and
    /// never looks up a reservation by a client-supplied id.
    pub(super) fn preview(&self, d: &Deps<'_>, name: &str) -> Result<Json, Refusal> {
        let now = Instant(self.setup);
        let (later, early) =
            new_payee::planned(d, self.user, name, self.amount, Instant(self.due), now)?;
        let mut view = Json::obj([
            ("id", Json::str(self.id)),
            ("name", Json::str(name)),
            ("amount", Json::str(format_amount(self.amount))),
            ("dueAt", Json::str(Instant(self.due).iso())),
            ("stage", Json::str("waiting")),
            ("receipt", Json::Null),
        ]);
        if let Some(at) = later
            && let Json::Object(fields) = &mut view
        {
            fields.push(("leavesAt".to_owned(), Json::str(at.iso())));
        }
        if let Some(w) = self.reason(
            d,
            now,
            &Room::default(),
            later,
            early.then_some(now.0.saturating_add(NEW_PAYEE_WAIT_MS)),
        )? && w.0 != "checking"
        {
            w.add(&mut view);
        }
        Ok(view)
    }
    pub(super) fn explain(
        &self,
        d: &Deps<'_>,
        history: Option<&Pauses>,
        room: &Room,
        view: &mut Json,
    ) -> Result<(), Refusal> {
        match self.stage {
            "accepted" | "on_way" => Wait("sent", None, None).add(view),
            "review" | "submitting" => BANK.add(view),
            "waiting" | "reserved" | "checking" | "cancelling" if self.sent => BANK.add(view),
            "waiting" | "reserved" | "checking" => {
                let now = d.now();
                let decision = dated::decide(history, self.setup, self.due, self.reviewed, now.0);
                dated::explain(view, decision);
                if self.monthly && !d.monthly_bills {
                    BANK.add(view);
                    return Ok(());
                }
                let Some(h) = history else {
                    CHECK.add(view);
                    return Ok(());
                };
                let end = dated::first_day(self.setup, h);
                let (later, early) =
                    new_payee::later(d.store(), self.id, end, h, Instant(self.due), now)?;
                if let Some(at) = later
                    && let Json::Object(fields) = view
                {
                    fields.push(if fields.iter().any(|(k, _)| k == "dueAt") {
                        ("leavesAt".to_owned(), Json::str(at.iso()))
                    } else {
                        ("leavesMs".to_owned(), Json::str(at.0.to_string()))
                    });
                }
                let wait = match decision {
                    Decision::Missed(_) | Decision::Wait => Some(Wait("frozen", None, None)),
                    Decision::Expired | Decision::Unknown => Some(CHECK),
                    Decision::Ready
                        if self.stage == "waiting" && self.turn.is_some_and(|at| at > now.0) =>
                    {
                        Some(Wait("turn", self.turn, None))
                    }
                    Decision::Ready if self.stage == "checking" => Some(BANK),
                    Decision::Ready => self
                        .reason(d, now, room, later, early.then_some(end))
                        .unwrap_or(Some(BANK)),
                };
                if let Some(w) = wait {
                    if self.stage == "waiting"
                        && w.0 == "day"
                        && let Json::Object(fields) = view
                    {
                        fields.push(("why".to_owned(), Json::str("day")));
                    }
                    w.add(view);
                }
            }
            _ => {}
        }
        Ok(())
    }
    fn reason(
        &self,
        d: &Deps<'_>,
        now: Instant,
        room: &Room,
        later: Option<Instant>,
        early: Option<i64>,
    ) -> Result<Option<Wait>, Refusal> {
        let Some(bank) = d.t.custody.bank_for(self.user) else {
            return Ok(Some(BANK));
        };
        let waiting = matches!(self.stage, "waiting" | "preview");
        let mut wait = later.map(|at| Wait("firstDay", Some(at.0), None));
        if waiting {
            let main = AccountRef::main(self.user, "USDC");
            if self.stage != "preview"
                && bank
                    .move_by_key(&format!("dated-bill:{}:reserve", self.id))
                    .is_some()
            {
                return Ok(Some(CHECK));
            }
            if bank.free_now(&main, now)? < self.amount {
                return Ok(Some(Wait("spending", None, None)));
            }
            if !self.transfer {
                let opens = bank.room_from(self.user, Way::SetAside, self.amount, now)?;
                if opens > later.unwrap_or(now) {
                    wait = Some(Wait("day", Some(opens.0), Some(DAILY_BILLS)));
                }
            }
        }
        // A transfer reservation already used the shared day. A bill pot did
        // not, so a first-day payment still needs room when it goes out.
        let at = now.0.max(self.due);
        let reserved = self.transfer
            && !waiting
            && bank
                .move_by_key(&format!("dated-bill:{}:reserve", self.id))
                .is_some_and(|m| m.moved_at.0 > at.saturating_sub(NEW_PAYEE_WAIT_MS));
        if !reserved && (self.transfer && waiting || early.is_some()) {
            let local = bank.room_from(self.user, Way::Away, self.amount, now)?;
            let shared = match room.0.get_or_init(|| bank.shared_room(self.user, now)) {
                Ok(Some(day)) => day.opens(self.amount, now),
                Ok(None) => Some(now),
                Err(_) => return Ok(Some(BANK)),
            };
            // The two counters overlap. Both must fit, so take the later opening,
            // never add their releases together. An ordinary bill stops needing
            // this allowance at the end of its recipient's first day.
            let opens = shared.map(|t| t.max(local).0);
            let transfer = self.transfer && waiting;
            let from = if transfer {
                opens
            } else {
                early.map(|end| opens.map_or(end, |t| t.min(end)))
            };
            // A bill needs room to leave only when due. A transfer needs it to reserve now.
            let floor = if transfer { now.0 } else { at };
            let before = wait
                .as_ref()
                .and_then(|w| w.1)
                .map_or(floor, |t| t.max(floor));
            if from.is_none_or(|t| t > before) {
                wait = Some(Wait("day", from, Some(DAILY_SEND)));
            }
        }
        Ok(wait.or_else(|| (waiting || self.due <= now.0).then_some(CHECK)))
    }
}
