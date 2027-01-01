//! A shop paid at its till, from the code it shows. Who is paid and how much is read from that code by the partner that pays, once when
//! the customer scans it and again when they pay. What the phone says about it decides nothing.
use super::{Bank, Deps, Json, Refusal, field, invalid, pg, positive, refuse, text, with};
use crate::door::Ctx;

/// A payment that went nowhere leaves its bill open, so it can be paid again.
const PAID: &str =
    "SELECT p.id::text FROM bank.shop_payments s JOIN bank.bank_plans p ON p.id=s.plan
    JOIN bank.bank_orders o ON o.plan=p.id WHERE s.user_id=$1 AND s.code=$2 AND s.once
    AND o.stage NOT IN ('cancelled','returned','stopped') LIMIT 1";

struct Shop {
    token: String,
    name: String,
    city: String,
    tail: String,
    /// Whole rupiah. Nothing: the customer types it.
    minor: Option<String>,
    /// The code is one bill.
    once: bool,
    taken: bool,
    /// The shop called this code off.
    closed: bool,
}

/// A payment at a till. `once`: its code is one bill. `known`: it is written down already, and this is the same press again.
pub(super) struct AtShop {
    pub once: bool,
    pub known: bool,
}

impl Bank {
    /// Nothing: the partner doesn't know this shop, or something in the code was changed.
    fn read_shop(&self, code: &str) -> Result<Option<Shop>, Refusal> {
        let said = self.ask(Json::obj([
            ("op", Json::str("shop")),
            ("code", Json::str(code)),
        ]))?;
        if field(&said, "match")? != "exact" {
            return Ok(None);
        }
        if field(&said, "country")? != "ID" || field(&said, "currency")? != "IDR" {
            return Err(invalid());
        }
        let minor = match said.get("minor") {
            Some(Json::Null) => None,
            _ => Some(field(&said, "minor")?.to_owned()),
        };
        if let Some(minor) = &minor {
            positive(minor)?;
        }
        let yes = |name: &str| said.get(name) == Some(&Json::Bool(true));
        Ok(Some(Shop {
            token: field(&said, "token")?.to_owned(),
            name: field(&said, "name")?.to_owned(),
            city: field(&said, "city")?.to_owned(),
            tail: field(&said, "tail")?.to_owned(),
            minor,
            once: yes("once"),
            taken: yes("taken"),
            closed: yes("closed"),
        }))
    }

    /// Reading a code pays nothing. `paid` is this person's own payment of it, so a second scan shows that one and never offers another.
    pub(super) fn scan(&self, d: &Deps<'_>, user: &str, code: &str) -> Result<Json, Refusal> {
        let Some(shop) = self.read_shop(code)? else {
            return Ok(Json::obj([("shop", Json::Null)]));
        };
        let id = service_kit::approvals::random_uuid().map_err(|_| super::unavailable())?;
        let (payee, paid) = with(d.store(), |c| {
            let row = c
                .query_opt(
                    "INSERT INTO bank.test_payees(id,user_id,token,name,country,tail,currency,shop)
                     VALUES($1::text::uuid,$2,$3,$4,'ID',$5,'IDR',true)
                     ON CONFLICT(user_id,token) DO UPDATE SET name=excluded.name,tail=excluded.tail
                     WHERE test_payees.shop RETURNING id::text",
                    &[&id, &user, &shop.token, &shop.name, &shop.tail],
                )
                .map_err(|e| pg(&e))?
                .ok_or_else(invalid)?;
            let paid = c
                .query_opt(PAID, &[&user, &code])
                .map_err(|e| pg(&e))?
                .map(|r| r.get::<_, String>(0));
            Ok((row.get::<_, String>(0), paid))
        })?;
        let or_null = |text: Option<String>| text.map_or(Json::Null, Json::str);
        Ok(Json::obj([(
            "shop",
            Json::obj([
                ("payee", Json::str(payee)),
                ("name", Json::str(shop.name)),
                ("city", Json::str(shop.city)),
                ("tail", Json::str(shop.tail)),
                ("minor", or_null(shop.minor)),
                ("once", Json::Bool(shop.once)),
                ("taken", Json::Bool(shop.taken)),
                ("closed", Json::Bool(shop.closed)),
                ("paid", or_null(paid)),
            ]),
        )]))
    }

    /// Codes to try it with. Only a stand-in has any.
    pub(super) fn samples(&self) -> Result<Json, Refusal> {
        match self
            .ask(Json::obj([("op", Json::str("shops"))]))?
            .get("codes")
        {
            Some(codes @ Json::Array(_)) => Ok(codes.clone()),
            _ => Err(super::unavailable()),
        }
    }

    /// Whether this is a payment at a till. Everything about it is asked again here.
    pub(super) fn at_shop(
        &self,
        d: &Deps<'_>,
        user: &str,
        ctx: &Ctx<'_>,
        price: &Json,
    ) -> Result<Option<AtShop>, Refusal> {
        let v = |k| text(&ctx.input, k);
        let code = v("shopCode");
        let (token, is_shop, known) = with(d.store(), |c| {
            let row = c
                .query_opt(
                    "SELECT token,shop,EXISTS(SELECT 1 FROM bank.bank_plans WHERE id=$3::text::uuid AND user_id=$2)
                     FROM bank.test_payees WHERE id=$1::text::uuid AND user_id=$2",
                    &[&v("payee"), &user, &v("id")],
                )
                .map_err(|e| pg(&e))?
                .ok_or_else(invalid)?;
            Ok((
                row.get::<_, String>(0),
                row.get::<_, bool>(1),
                row.get::<_, bool>(2),
            ))
        })?;
        if code.is_empty() && !is_shop {
            return Ok(None);
        }
        let plain = ["reference", "previousInvoice", "billLabel", "timeZone"]
            .iter()
            .all(|k| v(k).is_empty());
        if code.is_empty()
            || !is_shop
            || v("firstMs") != "now"
            || v("source") != "new"
            || v("times") != "1"
            || !plain
        {
            return Err(invalid());
        }
        let shop = self.read_shop(code)?.ok_or_else(invalid)?;
        if shop.token != token || shop.minor.as_deref().is_some_and(|m| m != v("minor")) {
            return Err(invalid());
        }
        // Asked again for a payment that is written down already, it gets the answer to that one.
        if !known {
            if shop.closed {
                return Err(refuse(
                    "bank.partner_move_conflict",
                    "The shop cancelled this code. Nothing was sent. Ask for a new one.",
                ));
            }
            if shop.taken {
                return Err(refuse(
                    "bank.partner_move_conflict",
                    "This bill has already been paid. Nothing was sent.",
                ));
            }
            // A shop is paid while the customer stands there, or not at all.
            if price
                .get("preview")
                .and_then(|p| p.get("leavesMs"))
                .is_some()
            {
                return Err(refuse(
                    "bank.personal_transfer_daily_limit_exceeded",
                    "That’s more than can go to a new shop today. Nothing was sent.",
                ));
            }
        }
        Ok(Some(AtShop {
            once: shop.once,
            known,
        }))
    }
}

/// Written with the payment itself. Two phones that scan one bill at once wait for each other here, and the second one is told of the first.
pub(super) fn record(
    tx: &mut postgres::Transaction<'_>,
    plan: &str,
    user: &str,
    code: &str,
    once: bool,
) -> Result<(), Refusal> {
    if once {
        tx.execute(
            "SELECT pg_advisory_xact_lock(hashtext($1))",
            &[&format!("shop-code:{user}:{code}")],
        )
        .map_err(|e| pg(&e))?;
        if tx
            .query_opt(PAID, &[&user, &code])
            .map_err(|e| pg(&e))?
            .is_some()
        {
            return Err(refuse(
                "bank.partner_move_conflict",
                "You have already paid this bill. Nothing more was sent.",
            ));
        }
    }
    tx.execute(
        "INSERT INTO bank.shop_payments(plan,user_id,code,once) VALUES($1::text::uuid,$2,$3,$4)",
        &[&plan, &user, &code, &once],
    )
    .map(|_| ())
    .map_err(|e| pg(&e))
}
