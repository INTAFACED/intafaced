pub mod analytics;
pub mod calendar;
pub mod feed;
pub mod pages;
pub mod portfolio;
pub mod statements;
pub mod work_items;

use service_kit::json::Json;
use service_kit::time::Instant;
use service_kit::trpc::TrpcError;

use crate::door::{BankDoor, Ctx};

pub struct Wiring {
    pub pages: Box<dyn pages::HistoryPages>,
    pub entry_pages: Box<dyn pages::HistoryPages>,
    pub cursor_secret: Option<String>,
    pub feed: feed::Wiring,
    pub statements: statements::Wiring,
    pub analytics: analytics::Wiring,
    pub portfolio: portfolio::Wiring,
}

impl Wiring {
    pub fn none() -> Wiring {
        Wiring {
            pages: Box::new(pages::NoPages),
            entry_pages: Box::new(pages::NoPages),
            cursor_secret: None,
            feed: feed::Wiring::none(),
            statements: statements::Wiring::none(),
            analytics: analytics::Wiring::none(),
            portfolio: portfolio::Wiring::none(),
        }
    }
}

pub struct Build<'a> {
    pub env: &'a crate::env::BankEnv,
    pub signer: &'a dyn Fn(&str) -> service_kit::s2s::CallSigner,
    pub fetch: &'a dyn Fn() -> Box<dyn service_kit::http::Fetch>,
}

impl Build<'_> {
    pub fn raw(&self, key: &str) -> Option<&str> {
        self.env.raw.get(key).map(String::as_str)
    }

    pub fn ledger(&self) -> crate::spaces::ports::LedgerHttp {
        crate::spaces::ports::LedgerHttp::new(
            self.env.str("LEDGER_URL").unwrap_or_default(),
            (self.signer)("svc-ledger"),
            (self.fetch)(),
        )
    }
}

pub fn wiring(b: &Build<'_>) -> Result<Wiring, String> {
    let fault = pages::test_fault(
        b.raw("BANK_ACTIVITY_TEST_FAULT"),
        b.raw("APP_ENV"),
        b.raw("NODE_ENV"),
    )?;
    let pages: Box<dyn pages::HistoryPages> = if fault {
        Box::new(pages::FailingPages)
    } else {
        Box::new(pages::LedgerPages(b.ledger()))
    };
    Ok(Wiring {
        pages,
        entry_pages: Box::new(pages::LedgerPages(b.ledger())),
        cursor_secret: b.env.str("INTERNAL_SERVICE_SECRET").map(str::to_owned),
        feed: feed::wiring(b)?,
        statements: statements::wiring(b)?,
        analytics: analytics::wiring(b)?,
        portfolio: portfolio::wiring(b)?,
    })
}

pub struct Deps<'a> {
    pub door: &'a BankDoor,
    pub w: &'a Wiring,
    pub now: Instant,
}

impl Deps<'_> {
    pub fn store(&self) -> &crate::db::Store {
        self.door.store()
    }
}

pub fn answer(d: &Deps<'_>, ctx: &Ctx<'_>) -> Option<Result<Option<Json>, TrpcError>> {
    let path = ctx.call.path;
    let part = path.split_once('.').map_or(path, |(p, _)| p);
    let out = match part {
        "activity" => feed::answer(d, ctx),
        "statements" => statements::answer(d, ctx),
        "analytics" => analytics::answer(d, ctx),
        "portfolio" => portfolio::answer(d, ctx),
        "calendar" => calendar::answer(d, ctx),
        "workItems" => work_items::answer(d, ctx),
        _ => None,
    };
    out.map(|r| r.map(Some))
}

pub fn user_of<'c>(ctx: &'c Ctx<'_>) -> &'c str {
    ctx.principal
        .map(|p| p.user_id.as_str())
        .unwrap_or_default()
}
