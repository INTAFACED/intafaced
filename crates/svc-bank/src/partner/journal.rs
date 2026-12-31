//! Where the TEST partner's book lasts. Every move is written down before the balance changes, so a process that starts reads the
//! same book again. The rows have no gap in their numbers: a process that hasn't read the newest one can't add another.
use postgres::error::SqlState;
use postgres::types::ToSql;

use service_kit::json::{self, Json};
use service_kit::money::{format_amount, parse_amount};
use service_kit::pg::Pool;
use service_kit::time::Instant;

use super::{AccountRef, Move, Payee, SentTo, label};
use crate::db::StoreError;

/// What a row did to the book besides moving money.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    /// Between two accounts.
    Move,
    /// The same, for a bank payment that is still under way.
    Payment,
    /// Came in from the chain.
    PayIn,
    Fund,
    Purchase,
    /// A purchase that was sent back.
    Return,
    /// An account that holds nothing yet.
    Open,
}

const KINDS: [(Kind, &str); 7] = [
    (Kind::Move, "move"),
    (Kind::Payment, "payment"),
    (Kind::PayIn, "pay_in"),
    (Kind::Fund, "fund"),
    (Kind::Purchase, "purchase"),
    (Kind::Return, "return"),
    (Kind::Open, "open"),
];

impl Kind {
    fn name(self) -> &'static str {
        KINDS
            .iter()
            .find(|(k, _)| *k == self)
            .map_or("move", |(_, name)| name)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Entry {
    pub kind: Kind,
    pub made: Move,
    /// What its kind needs to be found again: words in a fixed order.
    pub detail: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Unwritten {
    /// Surely not written.
    No,
    /// Somebody else has written since this book was read. Not written.
    Behind,
    /// The answer never came: it may be there.
    Unsure,
}

pub trait Journal: Send + std::fmt::Debug {
    /// All of them or none. The first gets the number `next`.
    fn write(&mut self, next: i64, entries: &[Entry]) -> Result<(), Unwritten>;
    fn day_store(&self) -> Option<&Pool> {
        None
    }
    fn write_claimed(
        &mut self,
        next: i64,
        entries: &[Entry],
        _claims: &std::collections::HashMap<String, u32>,
    ) -> Result<(), Unwritten> {
        self.write(next, entries)
    }
    /// Every row from this number on, in order.
    fn from(&mut self, next: i64) -> Result<Vec<Entry>, String>;
}

pub struct Postgres(pub Pool);

impl std::fmt::Debug for Postgres {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Postgres")
    }
}

fn detail_of(e: &Entry) -> Option<String> {
    let mut fields: Vec<(String, Json)> = Vec::new();
    if !e.detail.is_empty() {
        fields.push((
            "words".to_owned(),
            Json::Array(e.detail.iter().map(Json::str).collect()),
        ));
    }
    if let Some(to) = &e.made.sent_to {
        fields.push((
            "sentTo".to_owned(),
            Json::Array(vec![Json::str(&to.network_id), Json::str(&to.address)]),
        ));
    }
    if let Some(payees) = &e.made.payees {
        fields.push((
            "payees".to_owned(),
            Json::Array(
                payees
                    .iter()
                    .map(|p| {
                        Json::Array(vec![
                            Json::str(&p.name),
                            Json::str(&p.iban),
                            Json::str(format_amount(p.amount)),
                            p.reference.as_deref().map_or(Json::Null, Json::str),
                        ])
                    })
                    .collect(),
            ),
        ));
    }
    (!fields.is_empty()).then(|| Json::Object(fields).compact())
}

fn words(list: &Json) -> Option<Vec<String>> {
    match list {
        Json::Array(all) => all
            .iter()
            .map(|w| match w {
                Json::String(s) => Some(s.clone()),
                _ => None,
            })
            .collect(),
        _ => None,
    }
}

fn payees_of(list: &Json) -> Option<Vec<Payee>> {
    let Json::Array(all) = list else {
        return None;
    };
    all.iter()
        .map(|p| match p {
            Json::Array(four) => match four.as_slice() {
                [
                    Json::String(name),
                    Json::String(iban),
                    Json::String(amount),
                    reference,
                ] => Some(Payee {
                    name: name.clone(),
                    iban: iban.clone(),
                    amount: parse_amount(amount).ok()?,
                    reference: match reference {
                        Json::String(s) => Some(s.clone()),
                        _ => None,
                    },
                }),
                _ => None,
            },
            _ => None,
        })
        .collect()
}

fn entry(row: &postgres::Row) -> Result<Entry, String> {
    let at = |e: postgres::Error| e.to_string();
    let key: String = row.try_get("key").map_err(at)?;
    let unreadable = |what: &str| format!("bank.partner_moves {key}: {what} can't be read");
    let asset: String = row.try_get("asset").map_err(at)?;
    let account = |user: &str, space: &str| -> Result<AccountRef, String> {
        Ok(AccountRef {
            user_id: row.try_get(user).map_err(at)?,
            asset_id: asset.clone(),
            space_id: row.try_get(space).map_err(at)?,
        })
    };
    let kind: String = row.try_get("kind").map_err(at)?;
    let amount: String = row.try_get("amount").map_err(at)?;
    let detail = match row.try_get::<_, Option<String>>("detail").map_err(at)? {
        None => Json::Null,
        Some(text) => json::parse(&text).map_err(|_| unreadable("its detail"))?,
    };
    let sent_to = match detail.get("sentTo").map(words) {
        None => None,
        Some(Some(two)) => match two.as_slice() {
            [network_id, address] => Some(SentTo {
                network_id: network_id.clone(),
                address: address.clone(),
            }),
            _ => return Err(unreadable("where it went")),
        },
        Some(None) => return Err(unreadable("where it went")),
    };
    Ok(Entry {
        kind: KINDS
            .iter()
            .find(|(_, name)| *name == kind)
            .map(|(k, _)| *k)
            .ok_or_else(|| unreadable("its kind"))?,
        made: Move {
            id: row.try_get("id").map_err(at)?,
            from: account("from_user", "from_space")?,
            to: account("to_user", "to_space")?,
            amount: parse_amount(&amount).map_err(|_| unreadable("its amount"))?,
            moved_at: Instant(row.try_get("moved_at_ms").map_err(at)?),
            label: label(),
            payees: detail
                .get("payees")
                .map(|p| payees_of(p).ok_or_else(|| unreadable("its payees")))
                .transpose()?,
            sent_to,
            key: key.clone(),
        },
        detail: detail
            .get("words")
            .map(|w| words(w).ok_or_else(|| unreadable("its detail")))
            .transpose()?
            .unwrap_or_default(),
    })
}

const COLUMNS: usize = 12;

impl Journal for Postgres {
    fn write(&mut self, next: i64, entries: &[Entry]) -> Result<(), Unwritten> {
        self.write_claimed(next, entries, &std::collections::HashMap::new())
    }
    fn day_store(&self) -> Option<&Pool> {
        Some(&self.0)
    }
    fn write_claimed(
        &mut self,
        next: i64,
        entries: &[Entry],
        claims: &std::collections::HashMap<String, u32>,
    ) -> Result<(), Unwritten> {
        let mut values: Vec<Box<dyn ToSql + Sync>> = Vec::new();
        let mut rows: Vec<String> = Vec::new();
        for (seq, e) in (next..).zip(entries) {
            let at = values.len();
            let place = |n: usize| at.saturating_add(n);
            rows.push(format!(
                "(${}, ${}, ${}, ${}, ${}, ${}, ${}, ${}, ${}, ${}::text::numeric, ${}, ${})",
                place(1),
                place(2),
                place(3),
                place(4),
                place(5),
                place(6),
                place(7),
                place(8),
                place(9),
                place(10),
                place(11),
                place(COLUMNS)
            ));
            let m = &e.made;
            values.push(Box::new(seq));
            values.push(Box::new(m.key.clone()));
            values.push(Box::new(m.id.clone()));
            values.push(Box::new(e.kind.name()));
            values.push(Box::new(m.from.user_id.clone()));
            values.push(Box::new(m.from.space_id.clone()));
            values.push(Box::new(m.to.user_id.clone()));
            values.push(Box::new(m.to.space_id.clone()));
            values.push(Box::new(m.to.asset_id.clone()));
            values.push(Box::new(format_amount(m.amount)));
            values.push(Box::new(m.moved_at.0));
            values.push(Box::new(detail_of(e)));
        }
        let sql = format!(
            "INSERT INTO bank.partner_moves \
             (seq, key, id, kind, from_user, from_space, to_user, to_space, asset, amount, moved_at_ms, detail) VALUES {}",
            rows.join(", ")
        );
        let given: Vec<&(dyn ToSql + Sync)> = values.iter().map(AsRef::as_ref).collect();
        let mut conn = self.0.get().map_err(|_| Unwritten::No)?;
        let client = conn.client().map_err(|_| Unwritten::No)?;
        // The payment worker and this journal use separate sessions. The
        // order must still be open when the reserve commits. A shared row
        // lock also permits the owner's retry transaction to hold its own
        // reading of the order. Both exclude cancellation until commit.
        let guarded = entries.iter().filter_map(|e| {
            e.made
                .key
                .strip_prefix("dated-bill:")?
                .strip_suffix(":reserve")
        });
        let mut tx = client.transaction().map_err(|_| Unwritten::No)?;
        for id in guarded {
            if let Some(row) = tx
                .query_opt(
                    "SELECT stage FROM bank.bank_orders WHERE id::text=$1 FOR SHARE NOWAIT",
                    &[&id],
                )
                .map_err(|_| Unwritten::No)?
                && !matches!(row.get::<_, &str>(0), "waiting" | "reserved")
            {
                return Err(Unwritten::No);
            }
        }
        for e in entries {
            if let Some(tries) = claims.get(&e.made.key) {
                let n=tx.execute("DELETE FROM bank.daily_attempts WHERE key=$1 AND tries=$2 AND NOT returning_amount",
                &[&e.made.key,&i64::from(*tries)]).map_err(|_|Unwritten::No)?;
                if n != 1 {
                    return Err(Unwritten::No);
                }
            }
        }
        tx.execute(&sql, &given).map_err(|e| {
            if e.code() == Some(&SqlState::UNIQUE_VIOLATION) {
                Unwritten::Behind
            } else if e.as_db_error().is_some() {
                Unwritten::No
            } else {
                Unwritten::Unsure
            }
        })?;
        tx.commit().map_err(|_| Unwritten::Unsure)
    }

    fn from(&mut self, next: i64) -> Result<Vec<Entry>, String> {
        let mut conn = self.0.get().map_err(|e| e.0)?;
        let client = conn.client().map_err(|e| e.0)?;
        client
            .query(
                "SELECT seq, key, id, kind, from_user, from_space, to_user, to_space, asset, amount::text AS amount, moved_at_ms, detail \
                 FROM bank.partner_moves WHERE seq >= $1 ORDER BY seq",
                &[&next],
            )
            .map_err(|e| StoreError::from(&e).message)?
            .iter()
            .zip(next..)
            .map(|(row, seq)| {
                let is: i64 = row.try_get("seq").map_err(|e| e.to_string())?;
                if is == seq {
                    entry(row)
                } else {
                    Err(format!("bank.partner_moves has no row {seq}"))
                }
            })
            .collect()
    }
}

/// From which block on this bank looks at a chain, kept beside the book. A TEST chain that was put back from an older copy can be shorter than that
/// block: then the bank looks from where it stands now, and doesn't wait for the chain to grow back.
pub struct SinceBlock(pub Pool);

impl super::pay_in::Since for SinceBlock {
    fn first(&self, chain_id: u64, genesis: &str, now: u64) -> Result<u64, String> {
        let whole = |n: u64| i64::try_from(n).map_err(|e| e.to_string());
        let mut conn = self.0.get().map_err(|e| e.0)?;
        let client = conn.client().map_err(|e| e.0)?;
        let failed = |e: postgres::Error| StoreError::from(&e).message;
        client
            .execute(
                "INSERT INTO bank.pay_in_since (chain_id, genesis, first_block) \
                 SELECT $1::bigint, $2, CASE WHEN EXISTS (SELECT 1 FROM bank.pay_in_since WHERE chain_id = $1::bigint) THEN 0 ELSE $3::bigint END \
                 ON CONFLICT (chain_id, genesis) DO UPDATE SET first_block = $3::bigint WHERE bank.pay_in_since.first_block > $3::bigint",
                &[&whole(chain_id)?, &genesis, &whole(now)?],
            )
            .map_err(failed)?;
        let first: i64 = client
            .query_one(
                "SELECT first_block FROM bank.pay_in_since WHERE chain_id = $1 AND genesis = $2",
                &[&whole(chain_id)?, &genesis],
            )
            .and_then(|row| row.try_get(0))
            .map_err(failed)?;
        u64::try_from(first).map_err(|e| e.to_string())
    }
}

/// The same rows in memory, for tests that begin the bank anew over one book.
#[cfg(test)]
#[derive(Debug, Clone, Default)]
pub struct Paper(pub std::sync::Arc<std::sync::Mutex<Vec<Entry>>>);

#[cfg(test)]
#[allow(clippy::unwrap_used, reason = "a test")]
impl Journal for Paper {
    fn write(&mut self, next: i64, entries: &[Entry]) -> Result<(), Unwritten> {
        let mut rows = self.0.lock().unwrap();
        if i64::try_from(rows.len()).unwrap().saturating_add(1) != next {
            return Err(Unwritten::Behind);
        }
        rows.extend(entries.iter().cloned());
        Ok(())
    }

    fn from(&mut self, next: i64) -> Result<Vec<Entry>, String> {
        let at = usize::try_from(next).unwrap().saturating_sub(1);
        Ok(self.0.lock().unwrap().iter().skip(at).cloned().collect())
    }
}
