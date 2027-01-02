// Recorded from the TypeScript service this one replaced. The recorder is gone: edit this file by hand.
//! Every call the door serves, sorted by path as `procedureCallers` sorts it, and the slices that own them.

use super::{Access, Call, Kind, Kyc, Region, Scoped};

/// Personal bank data and instructions belong to the owner's main session.
pub const OWN_ACCOUNT_ONLY: &str =
    "Open this from your main account. A sub-account or a key can’t use personal banking.";

/// Which slice of the port owns a call's handler (`PORT.md`, `## Slices`). `Door` is answered by the door (`health`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Slice {
    Door,
    Partner,
    Spaces,
    PartnerAccount,
    Transfers,
    OpsDesk,
    Automations,
    Ramps,
    Earn,
    Cards,
    CardOps,
}

impl Slice {
    /// The slice's name in `PORT.md`.
    pub fn name(self) -> &'static str {
        match self {
            Slice::Door => "door",
            Slice::Partner => "partner",
            Slice::Spaces => "spaces",
            Slice::PartnerAccount => "partner-account",
            Slice::Transfers => "transfers",
            Slice::OpsDesk => "ops-desk",
            Slice::Automations => "automations",
            Slice::Ramps => "ramps",
            Slice::Earn => "earn",
            Slice::Cards => "cards",
            Slice::CardOps => "card-ops",
        }
    }
}

/// Every call, sorted by path.
pub static CALLS: [Call; 160] = [
    Call {
        path: "addMoney.methods",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Ramps,
        has_input: true,
    },
    Call {
        path: "addMoney.request",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Ramps,
        has_input: true,
    },
    Call {
        path: "addMoney.requests",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Ramps,
        has_input: true,
    },
    Call {
        path: "addMoney.start",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Ramps,
        has_input: true,
    },
    Call {
        path: "assets.list",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Spaces,
        has_input: false,
    },
    Call {
        path: "autoInvest.cancel",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: true,
    },
    Call {
        path: "autoInvest.createRoundUp",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: true,
    },
    Call {
        path: "autoInvest.list",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: true,
    },
    Call {
        path: "autoInvest.policy",
        kind: Kind::Query,
        access: Access::Public,
        slice: Slice::Automations,
        has_input: false,
    },
    Call {
        path: "bankPay.cancel",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: true,
    },
    Call {
        path: "bankPay.home",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: false,
    },
    Call {
        path: "bankPay.orders",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: false,
    },
    Call {
        path: "bankPay.quote",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: true,
    },
    Call {
        path: "bankPay.receive",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: false,
    },
    Call {
        path: "bankPay.save",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: true,
    },
    Call {
        path: "bankPay.schedule",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: true,
    },
    Call {
        path: "bankPay.shop",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: true,
    },
    Call {
        path: "bankPay.shopCodes",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: false,
    },
    Call {
        path: "bankPay.shopElsewhere",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: true,
    },
    Call {
        path: "bankPay.shopOffers",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: false,
    },
    Call {
        path: "bankPay.shopsOpen",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: false,
    },
    Call {
        path: "bankPay.till",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: true,
    },
    Call {
        path: "bankPay.tillAsk",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: true,
    },
    Call {
        path: "bankPay.tillAskNo",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: true,
    },
    Call {
        path: "bankPay.tillAsks",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: false,
    },
    Call {
        path: "bankPay.tillBook",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: true,
    },
    Call {
        path: "bankPay.tillCash",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: true,
    },
    Call {
        path: "bankPay.tillClose",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: true,
    },
    Call {
        path: "bankPay.tillCount",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: true,
    },
    Call {
        path: "bankPay.tillDays",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: true,
    },
    Call {
        path: "bankPay.tillDrawer",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: true,
    },
    Call {
        path: "bankPay.tillEnter",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: true,
    },
    Call {
        path: "bankPay.tillFire",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: true,
    },
    Call {
        path: "bankPay.tillGuests",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: false,
    },
    Call {
        path: "bankPay.tillHire",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: true,
    },
    Call {
        path: "bankPay.tillLeave",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: false,
    },
    Call {
        path: "bankPay.tillLimits",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: true,
    },
    Call {
        path: "bankPay.tillOffer",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: true,
    },
    Call {
        path: "bankPay.tillRefund",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: true,
    },
    Call {
        path: "bankPay.tillRole",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: true,
    },
    Call {
        path: "bankPay.tillSales",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: true,
    },
    Call {
        path: "bankPay.tillShop",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: true,
    },
    Call {
        path: "bankPay.tillVoid",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: true,
    },
    Call {
        path: "cards.cashback",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Cards,
        has_input: false,
    },
    Call {
        path: "cards.openBill",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Cards,
        has_input: true,
    },
    Call {
        path: "cards.payBill",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Cards,
        has_input: true,
    },
    Call {
        path: "cards.changeLimits",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Cards,
        has_input: true,
    },
    Call {
        path: "cards.sale",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Cards,
        has_input: true,
    },
    Call {
        path: "cards.sample",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Cards,
        has_input: true,
    },
    Call {
        path: "cards.issue",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Cards,
        has_input: true,
    },
    Call {
        path: "cards.list",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Cards,
        has_input: true,
    },
    Call {
        path: "cards.bill",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Cards,
        has_input: true,
    },
    Call {
        path: "cards.partnerHeld",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Cards,
        has_input: true,
    },
    Call {
        path: "cards.payFrom",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Cards,
        has_input: false,
    },
    Call {
        path: "cards.tillReady",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Cards,
        has_input: false,
    },
    Call {
        path: "cards.programme",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Cards,
        has_input: false,
    },
    Call {
        path: "cards.setPayFromOrder",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Cards,
        has_input: true,
    },
    Call {
        path: "cards.setStatus",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Cards,
        has_input: true,
    },
    Call {
        path: "convertCash.carry",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: Some("full"),
            person: false,
            region: Some(Region { kyc: None }),
        }),
        slice: Slice::Partner,
        has_input: true,
    },
    Call {
        path: "convertCash.leg",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Partner,
        has_input: true,
    },
    Call {
        path: "convertCash.offers",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Partner,
        has_input: true,
    },
    Call {
        path: "currencies.add",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Spaces,
        has_input: true,
    },
    Call {
        path: "currencies.list",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Spaces,
        has_input: true,
    },
    Call {
        path: "earn.deposit",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Earn,
        has_input: true,
    },
    Call {
        path: "earn.interestHistory",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Earn,
        has_input: true,
    },
    Call {
        path: "earn.pools",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Earn,
        has_input: true,
    },
    Call {
        path: "earn.positions",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Earn,
        has_input: true,
    },
    Call {
        path: "earn.withdraw",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Earn,
        has_input: true,
    },
    Call {
        path: "health",
        kind: Kind::Query,
        access: Access::Public,
        slice: Slice::Door,
        has_input: false,
    },
    Call {
        path: "ops.assetPauses",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:read",
            tier: None,
            person: false,
            region: None,
        }),
        slice: Slice::OpsDesk,
        has_input: true,
    },
    Call {
        path: "ops.cardAuthorize",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "admin:treasury",
            tier: None,
            person: false,
            region: None,
        }),
        slice: Slice::CardOps,
        has_input: true,
    },
    Call {
        path: "ops.cardCapture",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "admin:treasury",
            tier: None,
            person: false,
            region: None,
        }),
        slice: Slice::CardOps,
        has_input: true,
    },
    Call {
        path: "ops.cardResumeSettlement",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "admin:treasury",
            tier: None,
            person: false,
            region: None,
        }),
        slice: Slice::CardOps,
        has_input: true,
    },
    Call {
        path: "ops.cardReverse",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "admin:treasury",
            tier: None,
            person: false,
            region: None,
        }),
        slice: Slice::CardOps,
        has_input: true,
    },
    Call {
        path: "ops.customerBalanceEntries",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:treasury",
            tier: None,
            person: false,
            region: None,
        }),
        slice: Slice::OpsDesk,
        has_input: true,
    },
    Call {
        path: "ops.customerBalances",
        kind: Kind::Query,
        access: Access::AnyScope {
            scopes: &["admin:read", "admin:treasury"],
            person: false,
        },
        slice: Slice::OpsDesk,
        has_input: true,
    },
    Call {
        path: "ops.customerCards",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:read",
            tier: None,
            person: false,
            region: None,
        }),
        slice: Slice::CardOps,
        has_input: true,
    },
    Call {
        path: "ops.customerPartnerBalances",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:read",
            tier: None,
            person: false,
            region: None,
        }),
        slice: Slice::OpsDesk,
        has_input: true,
    },
    Call {
        path: "ops.customerTransfers",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:read",
            tier: None,
            person: false,
            region: None,
        }),
        slice: Slice::OpsDesk,
        has_input: true,
    },
    Call {
        path: "ops.destinationFraudList",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:read",
            tier: None,
            person: false,
            region: None,
        }),
        slice: Slice::Ramps,
        has_input: true,
    },
    Call {
        path: "ops.heldSends",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:treasury",
            tier: None,
            person: false,
            region: None,
        }),
        slice: Slice::OpsDesk,
        has_input: true,
    },
    Call {
        path: "ops.onrampFeesNotKnown",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:read",
            tier: None,
            person: false,
            region: None,
        }),
        slice: Slice::Ramps,
        has_input: true,
    },
    Call {
        path: "ops.onrampQuotes",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:read",
            tier: None,
            person: false,
            region: None,
        }),
        slice: Slice::Ramps,
        has_input: true,
    },
    Call {
        path: "ops.partnerPayInRecon",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:read",
            tier: None,
            person: false,
            region: None,
        }),
        slice: Slice::OpsDesk,
        has_input: true,
    },
    Call {
        path: "ops.partnerStops",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:read",
            tier: None,
            person: false,
            region: None,
        }),
        slice: Slice::OpsDesk,
        has_input: true,
    },
    Call {
        path: "ops.publishTransferTerms",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "admin:compliance",
            tier: None,
            person: false,
            region: None,
        }),
        slice: Slice::OpsDesk,
        has_input: true,
    },
    Call {
        path: "ops.rejectHeldSend",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "admin:treasury",
            tier: None,
            person: false,
            region: None,
        }),
        slice: Slice::OpsDesk,
        has_input: true,
    },
    Call {
        path: "ops.releaseHeldSend",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "admin:treasury",
            tier: None,
            person: false,
            region: None,
        }),
        slice: Slice::OpsDesk,
        has_input: true,
    },
    Call {
        path: "ops.setAssetPause",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "admin:treasury",
            tier: None,
            person: false,
            region: None,
        }),
        slice: Slice::OpsDesk,
        has_input: true,
    },
    Call {
        path: "ops.setCardStatus",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "admin:treasury",
            tier: None,
            person: false,
            region: None,
        }),
        slice: Slice::CardOps,
        has_input: true,
    },
    Call {
        path: "ops.setDestinationFraudListing",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "admin:compliance",
            tier: None,
            person: false,
            region: None,
        }),
        slice: Slice::Ramps,
        has_input: true,
    },
    Call {
        path: "ops.setPartnerStop",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "admin:treasury",
            tier: None,
            person: false,
            region: None,
        }),
        slice: Slice::OpsDesk,
        has_input: true,
    },
    Call {
        path: "ops.settleShopAlarm",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "admin:write",
            tier: None,
            person: false,
            region: None,
        }),
        slice: Slice::OpsDesk,
        has_input: true,
    },
    Call {
        path: "ops.shopAlarms",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:read",
            tier: None,
            person: false,
            region: None,
        }),
        slice: Slice::OpsDesk,
        has_input: false,
    },
    Call {
        path: "ops.shopDays",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:read",
            tier: None,
            person: false,
            region: None,
        }),
        slice: Slice::OpsDesk,
        has_input: false,
    },
    Call {
        path: "ops.shopMoney",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:read",
            tier: None,
            person: false,
            region: None,
        }),
        slice: Slice::OpsDesk,
        has_input: false,
    },
    Call {
        path: "ops.shopRail",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:read",
            tier: None,
            person: false,
            region: None,
        }),
        slice: Slice::OpsDesk,
        has_input: false,
    },
    Call {
        path: "ops.transferDetail",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:compliance",
            tier: None,
            person: false,
            region: None,
        }),
        slice: Slice::OpsDesk,
        has_input: true,
    },
    Call {
        path: "ownMoves.list",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: true,
    },
    Call {
        path: "ownMoves.message",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: true,
    },
    Call {
        path: "ownMoves.recordDeposit",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: true,
    },
    Call {
        path: "ownMoves.toWallet",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: true,
    },
    Call {
        path: "partnerHolds",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Spaces,
        has_input: false,
    },
    Call {
        path: "partnerPast",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Spaces,
        has_input: true,
    },
    Call {
        path: "payYourself.bill",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: true,
    },
    Call {
        path: "payYourself.record",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: true,
    },
    Call {
        path: "payYourself.setRule",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: true,
    },
    Call {
        path: "payYourself.summary",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: false,
    },
    Call {
        path: "ramps.destinations.approval.confirmLink",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "trade:withdraw",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Ramps,
        has_input: true,
    },
    Call {
        path: "ramps.destinations.approval.onDevice",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "trade:withdraw",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Ramps,
        has_input: true,
    },
    Call {
        path: "ramps.destinations.approval.requestMail",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Ramps,
        has_input: true,
    },
    Call {
        path: "ramps.destinations.check",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Ramps,
        has_input: true,
    },
    Call {
        path: "ramps.destinations.list",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Ramps,
        has_input: false,
    },
    Call {
        path: "ramps.destinations.networks",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Ramps,
        has_input: false,
    },
    Call {
        path: "ramps.destinations.ownership.start",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Ramps,
        has_input: true,
    },
    Call {
        path: "ramps.destinations.ownership.verify",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Ramps,
        has_input: true,
    },
    Call {
        path: "ramps.destinations.readiness",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Ramps,
        has_input: true,
    },
    Call {
        path: "ramps.destinations.remove",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "trade:withdraw",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Ramps,
        has_input: true,
    },
    Call {
        path: "ramps.destinations.rename",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Ramps,
        has_input: true,
    },
    Call {
        path: "ramps.destinations.save",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "trade:withdraw",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Ramps,
        has_input: true,
    },
    Call {
        path: "ramps.partnerSend.quote",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Ramps,
        has_input: true,
    },
    Call {
        path: "ramps.partnerSend.start",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "trade:withdraw",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Ramps,
        has_input: true,
    },
    Call {
        path: "recovery.claims.execute",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::PartnerAccount,
        has_input: true,
    },
    Call {
        path: "recovery.claims.open",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::PartnerAccount,
        has_input: true,
    },
    Call {
        path: "recovery.estates",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::PartnerAccount,
        has_input: false,
    },
    Call {
        path: "safety.transferSent",
        kind: Kind::Mutation,
        access: Access::Service(&["svc-support"]),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "sharedPots.accept",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Spaces,
        has_input: true,
    },
    Call {
        path: "sharedPots.activity",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Spaces,
        has_input: true,
    },
    Call {
        path: "sharedPots.cancelInvite",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Spaces,
        has_input: true,
    },
    Call {
        path: "sharedPots.decline",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Spaces,
        has_input: true,
    },
    Call {
        path: "sharedPots.freezeCard",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Spaces,
        has_input: true,
    },
    Call {
        path: "sharedPots.invite",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Spaces,
        has_input: true,
    },
    Call {
        path: "sharedPots.leave",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Spaces,
        has_input: true,
    },
    Call {
        path: "sharedPots.linkCard",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Spaces,
        has_input: true,
    },
    Call {
        path: "sharedPots.list",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Spaces,
        has_input: true,
    },
    Call {
        path: "sharedPots.remove",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Spaces,
        has_input: true,
    },
    Call {
        path: "sharedPots.unlinkCard",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Spaces,
        has_input: true,
    },
    Call {
        path: "spaces.archive",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Spaces,
        has_input: true,
    },
    Call {
        path: "spaces.cancelUnlock",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Spaces,
        has_input: true,
    },
    Call {
        path: "spaces.clearBillsPot",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Spaces,
        has_input: true,
    },
    Call {
        path: "spaces.create",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Spaces,
        has_input: true,
    },
    Call {
        path: "spaces.list",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Spaces,
        has_input: true,
    },
    Call {
        path: "spaces.requestUnlock",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Spaces,
        has_input: true,
    },
    Call {
        path: "spaces.setBillsPot",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Spaces,
        has_input: true,
    },
    Call {
        path: "spaces.setGoal",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Spaces,
        has_input: true,
    },
    Call {
        path: "spaces.setLock",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Spaces,
        has_input: true,
    },
    Call {
        path: "spaces.unnamed",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Spaces,
        has_input: false,
    },
    Call {
        path: "spending.list",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Automations,
        has_input: false,
    },
    Call {
        path: "spendingDay",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Spaces,
        has_input: true,
    },
    Call {
        path: "testPartner.fund",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Partner,
        has_input: true,
    },
    Call {
        path: "testPartner.set",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Partner,
        has_input: true,
    },
    Call {
        path: "testPartner.spend",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Partner,
        has_input: true,
    },
    Call {
        path: "transfers.cancel",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "transfers.create",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "transfers.held",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "transfers.listSchedules",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "transfers.quote",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "transfers.schedule",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "transfers.sent",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "bank:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "transfers.toUser",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "bank:write",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
];
