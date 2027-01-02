//! The same till in dollars. Its cashiers, its drawer and its days are the ones of every shop here. Only what guests pay with a code is different: it goes
//! straight into the owner's own wallet, and svc-get-paid, which watches the network, says what came and what went back. Nothing of it lies with us.
use super::{
    Bank, DAY, Deps, Json, Refusal, book,
    days::Gap,
    field, invalid, may_pay, orders, pg, rail, refuse,
    staff::{self, At},
    text,
    till::{self, Now},
    with,
};
use crate::{cards::network::SalesLine, door::Ctx, spaces::space::in_tx};
use service_kit::{edge::Principal, money::parse_amount};
use std::collections::{BTreeMap, HashSet};

const OWN: &str = "usd:";
/// So many sales are asked about in one call.
const MANY: usize = 200;

pub(super) fn is(shop: &str) -> bool {
    shop.starts_with(OWN)
}
pub(super) fn shop_of(user: &str) -> String {
    format!("{OWN}{user}")
}
/// The person who owns it.
pub(super) fn owner_of(shop: &str) -> &str {
    shop.strip_prefix(OWN).unwrap_or(shop)
}
/// A sum of this shop in its own money, for a sentence.
pub(super) fn says(shop: &str, minor: i64) -> String {
    if !is(shop) {
        return rail::rupiah(minor);
    }
    let whole = rail::rupiah(minor / 100).replacen("Rp ", "$", 1);
    format!("{whole}.{:02}", minor % 100)
}
fn unavailable() -> Refusal {
    refuse(
        "bank.partner_unavailable",
        "We can’t see right now what guests have paid. Nothing was changed.",
    )
}
/// Exactly so many cents, or nothing.
fn cents(amount: &str) -> Option<i64> {
    let scaled = parse_amount(amount).ok()?.scaled();
    (scaled % orders::CENT == 0)
        .then(|| i64::try_from(scaled / orders::CENT).ok())
        .flatten()
}

struct Back {
    id: String,
    /// None: finer than a cent, which no day of a till can hold.
    minor: Option<i64>,
    at: i64,
    is_final: bool,
}
/// How one sale stands, as svc-get-paid says it.
struct Stands {
    id: String,
    code: String,
    /// None: finer than a cent. The seller's own links can ask for that, and this till never does.
    minor: Option<i64>,
    state: String,
    payment: Option<String>,
    at: Option<i64>,
    /// Somebody refused a payment of it, and until then nobody can pay its code.
    refused_until: Option<i64>,
    backs: Vec<Back>,
    /// Cents that are signed to go back and that no block has yet.
    back_open: i64,
}
fn instant(text: &str) -> Result<i64, Refusal> {
    service_kit::time::zod_datetime(text, false)
        .map(|t| t.0)
        .ok_or_else(unavailable)
}
fn stands(said: &Json) -> Result<Stands, Refusal> {
    let maybe = |name| match said.get(name) {
        Some(Json::String(one)) => Some(one.clone()),
        _ => None,
    };
    let Some(Json::Array(backs)) = said.get("backs") else {
        return Err(unavailable());
    };
    Ok(Stands {
        id: field(said, "id")?.to_owned(),
        code: field(said, "code")?.to_owned(),
        minor: cents(field(said, "amount")?),
        state: field(said, "state")?.to_owned(),
        payment: maybe("payment"),
        at: maybe("at").as_deref().map(instant).transpose()?,
        refused_until: maybe("refusedUntil").as_deref().map(instant).transpose()?,
        backs: backs
            .iter()
            .map(|one| {
                Ok(Back {
                    id: field(one, "id")?.to_owned(),
                    minor: cents(field(one, "amount")?),
                    at: instant(field(one, "at")?)?,
                    is_final: one.get("final") == Some(&Json::Bool(true)),
                })
            })
            .collect::<Result<_, Refusal>>()?,
        back_open: maybe("backOpen").as_deref().and_then(cents).unwrap_or(0),
    })
}
/// The till's own line to svc-get-paid. Every call of it can be made again.
struct Counter<'a>(&'a SalesLine);
impl Counter<'_> {
    fn ask(&self, call: &str, body: &Json) -> Result<Json, Refusal> {
        self.0
            .call(&format!("/s2s/v1/counter/{call}"), body)
            .filter(|(status, _)| *status == 200)
            .map(|(_, said)| said)
            .ok_or_else(unavailable)
    }
    fn of(owner: &str, id: &str) -> [(&'static str, Json); 2] {
        [("owner", Json::str(owner)), ("id", Json::str(id))]
    }
    fn sell(
        &self,
        owner: &str,
        id: &str,
        (minor, what, name): (i64, &str, &str),
    ) -> Result<String, Refusal> {
        let amount = format!("{}.{:02}", minor / 100, minor % 100);
        let [who, number] = Self::of(owner, id);
        let body = Json::obj([
            who,
            number,
            (
                "title",
                Json::str(if what.is_empty() { name } else { what }),
            ),
            ("amount", Json::str(amount)),
            ("shop", Json::str(name)),
        ]);
        let (status, said) = self
            .0
            .call("/s2s/v1/counter/sell", &body)
            .ok_or_else(unavailable)?;
        if status != 200 {
            return Err(match text_of(&said, "code") {
                "get_paid.no_wallet" => refuse(
                    "bank.till_wallet",
                    "The shop needs its wallet first. Its owner opens Take a payment once.",
                ),
                "get_paid.name_ours" => refuse(
                    "bank.till_name_ours",
                    "The shop needs its own name. This one reads as ours.",
                ),
                _ => unavailable(),
            });
        }
        let sale = stands(&said)?;
        if sale.id != id || sale.minor != Some(minor) {
            return Err(unavailable());
        }
        Ok(sale.code)
    }
    fn end(&self, owner: &str, id: &str) -> Result<Stands, Refusal> {
        stands(&self.ask("end", &Json::obj(Self::of(owner, id)))?)
    }
    /// Once its minutes are over that is so for good, unless somebody is paying it.
    fn settled(&self, owner: &str, one: Stands) -> Result<Stands, Refusal> {
        if one.state == "over" {
            self.end(owner, &one.id)
        } else {
            Ok(one)
        }
    }
    /// These, and every one of this seller of which something went back since then.
    fn read(
        &self,
        owner: &str,
        ids: &[String],
        since: Option<i64>,
    ) -> Result<Vec<Stands>, Refusal> {
        let mut body = vec![
            ("owner".to_owned(), Json::str(owner)),
            (
                "ids".to_owned(),
                Json::Array(ids.iter().map(Json::str).collect()),
            ),
        ];
        if let Some(ms) = since {
            body.push((
                "backSince".to_owned(),
                Json::str(service_kit::time::Instant(ms.max(0)).iso()),
            ));
        }
        match self.ask("read", &Json::Object(body))?.get("sales") {
            Some(Json::Array(all)) => all.iter().map(stands).collect(),
            _ => Err(unavailable()),
        }
    }
}
fn text_of<'a>(said: &'a Json, name: &str) -> &'a str {
    field(said, name).unwrap_or("")
}

/// What one look at the network found beside what was written down.
struct Look {
    /// Sales that somebody is paying at this moment: `busy` until it is in a block, and `received` until it can't be taken back.
    on_way: BTreeMap<String, String>,
    refused_until: BTreeMap<String, i64>,
    /// Cents of a sale that are signed to go back and that no block has yet.
    back_agreed: BTreeMap<String, i64>,
    gaps: Vec<Gap>,
    /// Cents on their way back that could still come to nothing. They are in no day yet.
    going: i64,
}
impl Look {
    fn now(&self, id: &str) -> Now<'_> {
        Now {
            on_way: self.on_way.get(id).map(String::as_str),
            refused_until: self.refused_until.get(id).copied(),
            back_agreed: self.back_agreed.get(id).copied(),
            ..Now::default()
        }
    }
}
/// Writes down what has come and gone for good, and says what it couldn't. What is written stays, and whatever the network says otherwise afterwards is a gap.
fn look(d: &Deps<'_>, shop: &str) -> Result<Look, Refusal> {
    let counter = Counter(d.counter.ok_or_else(unavailable)?);
    let owner = owner_of(shop);
    let (rows, since) = with(d.store(), |c| {
        let rows = c
            .query(
                "(SELECT id::text,minor,arrived_ms IS NOT NULL,receipt FROM bank.till_sales WHERE user_id=$1 AND code IS NOT NULL AND arrived_ms IS NULL
                   AND closed_ms IS NULL ORDER BY made_ms DESC LIMIT 200)
                 UNION ALL SELECT id::text,minor,true,receipt FROM bank.till_sales WHERE user_id=$1 AND arrived_ms IS NOT NULL AND day IS NULL",
                &[&shop],
            )
            .map_err(|e| pg(&e))?;
        let since = c
            .query_one(
                "SELECT max(closed_ms) FROM bank.till_days WHERE user_id=$1",
                &[&shop],
            )
            .map_err(|e| pg(&e))?
            .get::<_, Option<i64>>(0);
        Ok((rows, since))
    })?;
    let ids: Vec<String> = rows.iter().map(|r| r.get(0)).collect();
    // A day back from the last close, for what was seen then and wasn't final yet.
    let mut all = Vec::new();
    let since = since.map_or(0, |ms| ms - DAY);
    for (n, some) in ids.chunks(MANY).enumerate() {
        all.extend(counter.read(owner, some, (n == 0).then_some(since))?);
    }
    if ids.is_empty() && since > 0 {
        all.extend(counter.read(owner, &[], Some(since))?);
    }
    let now = d.now().0;
    let (mut seen, mut paid) = (HashSet::new(), HashSet::new());
    let mut found = Look {
        on_way: BTreeMap::new(),
        refused_until: BTreeMap::new(),
        back_agreed: BTreeMap::new(),
        gaps: Vec::new(),
        going: 0,
    };
    for mut one in all {
        if !seen.insert(one.id.clone()) {
            continue;
        }
        one = counter.settled(owner, one)?;
        let Some(gaps) = write(d, shop, &one, now)? else {
            continue;
        };
        found.gaps.extend(gaps);
        let unsure = one.backs.iter().filter(|b| !b.is_final);
        if one.back_open > 0 {
            found.back_agreed.insert(one.id.clone(), one.back_open);
        }
        found.going += one.back_open + unsure.filter_map(|b| b.minor).sum::<i64>();
        if matches!(one.state.as_str(), "busy" | "received") {
            found.on_way.insert(one.id, one.state);
        } else if one.state == "paid" {
            paid.extend(one.minor.map(|minor| (one.id, minor)));
        } else if let Some(until) = one.refused_until {
            found.refused_until.insert(one.id, until);
        }
    }
    // One that we wrote down as paid, and that isn't there, or not with this sum.
    for r in rows.iter().filter(|r| r.get::<_, bool>(2)) {
        let id: String = r.get(0);
        if !paid.contains(&(id.clone(), r.get(1))) {
            found.gaps.push(Gap {
                receipt: r.get::<_, Option<String>>(3).unwrap_or(id),
                ours: Some(r.get(1)),
                theirs: None,
                reversed: false,
            });
        }
    }
    Ok(found)
}
/// Looks at these sales once more and writes down what is so. Those whose money is there, final or not, with the cents of each that are signed to go back
/// and haven't left.
pub(super) fn there(
    d: &Deps<'_>,
    shop: &str,
    ids: &[String],
) -> Result<BTreeMap<String, i64>, Refusal> {
    let counter = Counter(d.counter.ok_or_else(unavailable)?);
    let owner = owner_of(shop);
    let mut all = BTreeMap::new();
    for one in counter.read(owner, ids, None)? {
        let one = counter.settled(owner, one)?;
        if write(d, shop, &one, d.now().0)?.is_some()
            && matches!(one.state.as_str(), "received" | "paid")
        {
            all.insert(one.id, one.back_open);
        }
    }
    Ok(all)
}
/// None: the seller's own, and not sold at this till.
fn write(d: &Deps<'_>, shop: &str, one: &Stands, now: i64) -> Result<Option<Vec<Gap>>, Refusal> {
    in_tx(d.store(), |tx| {
        if tx
            .query_opt(
                "SELECT 1 FROM bank.till_sales WHERE user_id=$1 AND id=$2::text::uuid AND code=$3 FOR UPDATE",
                &[&shop, &one.id, &one.code],
            )
            .map_err(|e| pg(&e))?
            .is_none()
        {
            return Ok(None);
        }
        match (one.state.as_str(), one.at, &one.payment) {
            ("paid", Some(at), Some(payment)) => tx.execute(
                "UPDATE bank.till_sales SET arrived_ms=$4,receipt=$5,closed_ms=NULL WHERE user_id=$1 AND id=$2::text::uuid AND minor=$3 AND arrived_ms IS NULL",
                &[&shop, &one.id, &one.minor, &at, payment],
            ),
            ("over", ..) => tx.execute(
                "UPDATE bank.till_sales SET closed_ms=$3 WHERE user_id=$1 AND id=$2::text::uuid AND closed_ms IS NULL AND arrived_ms IS NULL",
                &[&shop, &one.id, &now],
            ),
            _ => Ok(0),
        }
        .map_err(|e| pg(&e))?;
        // What a cashier asked about it: answered while a refund waits for the sale to be final, and open again when the owner cancels that.
        tx.execute(
            "UPDATE bank.till_refund_asks SET agreed_ms=CASE WHEN $3 THEN $4::int8 END WHERE user_id=$1 AND sale=$2::text::uuid AND (agreed_ms IS NOT NULL)<>$3",
            &[&shop, &one.id, &(one.back_open > 0), &now],
        )
        .map_err(|e| pg(&e))?;
        // The network took the payment back, so there is nothing to give back either.
        if !matches!(one.state.as_str(), "received" | "paid") {
            tx.execute(
                "DELETE FROM bank.till_refund_asks a USING bank.till_sales t WHERE a.user_id=$1 AND a.sale=$2::text::uuid AND t.user_id=a.user_id AND t.id=a.sale
                 AND t.arrived_ms IS NULL",
                &[&shop, &one.id],
            )
            .map_err(|e| pg(&e))?;
        }
        // One that was seen and is gone again never went back.
        let there: Vec<&str> = one.backs.iter().map(|b| b.id.as_str()).collect();
        tx.execute(
            "DELETE FROM bank.till_backs WHERE user_id=$1 AND sale=$2::text::uuid AND gave_ms IS NULL AND NOT id=ANY($3::text[]::uuid[])",
            &[&shop, &one.id, &there],
        )
        .map_err(|e| pg(&e))?;
        let mut left_out = Vec::new();
        for back in &one.backs {
            let Some(minor) = back.minor else {
                left_out.push(Gap {
                    receipt: back.id.clone(),
                    ours: None,
                    theirs: None,
                    reversed: false,
                });
                continue;
            };
            let gave = back.is_final.then_some(back.at);
            tx.execute(
                "INSERT INTO bank.till_backs(user_id,id,sale,minor,made_ms,gave_ms) VALUES($1,$2::text::uuid,$3::text::uuid,$4,$5,$6)
                 ON CONFLICT(user_id,id) DO UPDATE SET gave_ms=COALESCE(till_backs.gave_ms,excluded.gave_ms)",
                &[&shop, &back.id, &one.id, &minor, &back.at, &gave],
            )
            .map_err(|e| pg(&e))?;
        }
        Ok(Some(left_out))
    })
}

/// Names the shop. It has no national number, and its guests read its name on the page they pay on.
fn name(d: &Deps<'_>, shop: &str, ctx: &Ctx<'_>) -> Result<Json, Refusal> {
    let name = text(&ctx.input, "name").trim();
    if !(1..=64).contains(&name.chars().count()) || name.chars().any(char::is_control) {
        return Err(invalid());
    }
    let owner = service_kit::approvals::random_uuid().map_err(|_| unavailable())?;
    with(d.store(), |c| {
        c.execute(
            "INSERT INTO bank.till_shops(user_id,owner,name,city) VALUES($1,$2::text::uuid,$3,'') ON CONFLICT(user_id) DO UPDATE SET name=excluded.name",
            &[&shop, &owner, &name],
        )
        .map_err(|e| pg(&e))
    })?;
    till::shop(d, shop)?.ok_or_else(unavailable)
}
fn sell(d: &Deps<'_>, at: &At, ctx: &Ctx<'_>) -> Result<Json, Refusal> {
    let counter = Counter(d.counter.ok_or_else(unavailable)?);
    let id = text(&ctx.input, "id").to_ascii_lowercase();
    till::sell(d, at, ctx, |of| {
        counter
            .sell(owner_of(&at.shop), &id, (of.minor, of.what, of.name))
            .map(|is| till::Code {
                is,
                cash_back: false,
            })
    })
}
/// Calls off a code that nobody has paid. Whoever is paying at this moment was first, and then the sale comes back open or paid.
fn void(d: &Deps<'_>, at: &At, ctx: &Ctx<'_>) -> Result<Json, Refusal> {
    let counter = Counter(d.counter.ok_or_else(unavailable)?);
    let id = text(&ctx.input, "id").to_ascii_lowercase();
    // Theirs to call off.
    till::one(d, at, &id, Now::default())?.ok_or_else(invalid)?;
    let now = counter.end(owner_of(&at.shop), &id)?;
    write(d, &at.shop, &now, d.now().0)?;
    let on_way = matches!(now.state.as_str(), "busy" | "received").then_some(now.state.as_str());
    let now = Now {
        on_way,
        refused_until: now.refused_until,
        ..Now::default()
    };
    till::one(d, at, &id, now)?.ok_or_else(unavailable)
}

fn days(d: &Deps<'_>, at: &At) -> Result<Json, Refusal> {
    let found = look(d, &at.shop).ok();
    let going = found.as_ref().map_or(0, |f| f.going);
    book::days(d, at, found.map(|f| f.gaps), going)
}

pub(super) fn answer(d: &Deps<'_>, p: &Principal, ctx: &Ctx<'_>) -> Result<Json, Refusal> {
    let user = p.user_id.as_str();
    let at = staff::at(d, p, ctx.call.path, true)?;
    match ctx.call.path {
        "bankPay.till" => {
            may_pay(d, user)?;
            if at.staff.is_some() {
                may_pay(d, owner_of(&at.shop))?;
            }
            sell(d, &at, ctx)
        }
        "bankPay.tillDrawer" => Bank::till_drawer(d, &at, ctx),
        "bankPay.tillCash" => Bank::till_cash(d, &at, ctx),
        "bankPay.tillCount" => Bank::till_count(d, &at, ctx),
        "bankPay.tillVoid" => void(d, &at, ctx),
        "bankPay.tillAsk" => Bank::till_ask(d, &at, ctx),
        "bankPay.tillAskNo" => Bank::till_ask_no(d, &at, ctx),
        "bankPay.tillSales" => {
            let found = look(d, &at.shop);
            till::listed(d, &at, found.is_ok(), |id| {
                found
                    .as_ref()
                    .map_or_else(|_| Now::default(), |f| f.now(id))
            })
        }
        "bankPay.tillHire" => {
            may_pay(d, user)?;
            Bank::till_hire(d, &at.shop, ctx)
        }
        "bankPay.tillRole" => Bank::till_role(d, &at.shop, ctx),
        "bankPay.tillLimits" => Bank::till_limits(d, &at, ctx),
        "bankPay.tillFire" => Bank::till_fire(d, &at, ctx),
        "bankPay.tillShop" => {
            may_pay(d, user)?;
            name(d, &at.shop, ctx)
        }
        // Dollars go back from the owner's own wallet, which only the owner signs. So here is only what was paid in cash.
        "bankPay.tillRefund" => Bank::cash_back(d, &at, ctx)?.ok_or_else(invalid),
        "bankPay.tillDays" => days(d, &at),
        "bankPay.tillClose" => {
            let shop = at.shop.as_str();
            // Closed now, the day would hold the sale and not what goes back of it.
            let collect = || match look(d, shop)?.going {
                0 => Ok(()),
                _ => Err(refuse(
                    "bank.till_refund_open",
                    "A refund isn’t finished yet, so this day stays open.",
                )),
            };
            let explained = || look(d, shop).map(|f| f.gaps.is_empty());
            book::close(d, &at, ctx, collect, explained)?;
            days(d, &at)
        }
        "bankPay.tillBook" => Bank::till_book(d, &at, ctx),
        _ => Err(invalid()),
    }
}

#[cfg(test)]
mod tests {
    use super::{cents, says};

    #[test]
    fn a_sum_is_read_to_the_cent_or_not_at_all() {
        for (said, is) in [
            ("4.5", Some(450)),
            ("0.01", Some(1)),
            ("1234567.89", Some(123_456_789)),
            ("4.505", None),
            ("x", None),
        ] {
            assert_eq!(cents(said), is, "{said}");
        }
        assert_eq!(says("usd:a", 123_456_705), "$1,234,567.05");
        assert_eq!(says("usd:a", 5), "$0.05");
        assert_eq!(says("a", 45_000), "Rp 45,000");
    }
}
