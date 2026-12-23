// Recorded from the TypeScript service this one replaced. The recorder is gone: edit this file by hand.
//! Every call the door serves, sorted by path as `procedureCallers` sorts it, and the slices that own them.

use super::{Access, Call, Kind, Kyc, Region, Scoped};

/// Which slice of the port owns a call's handler (`PORT.md`, `## Slices`). `Door` is answered by the door (`health`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Slice {
    Door,
    Partner,
    Spaces,
    PartnerAccount,
    Transfers,
    OpsDesk,
    Activity,
    Automations,
    Ramps,
    Global,
    Bills,
    Earn,
    Cards,
    CardOps,
    Business,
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
            Slice::Activity => "activity",
            Slice::Automations => "automations",
            Slice::Ramps => "ramps",
            Slice::Global => "global",
            Slice::Bills => "bills",
            Slice::Earn => "earn",
            Slice::Cards => "cards",
            Slice::CardOps => "card-ops",
            Slice::Business => "business",
        }
    }
}

/// The 577 calls.
pub static CALLS: [Call; 222] = [
    Call {
        path: "accountDetails.list",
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
            own_session: None,
        }),
        slice: Slice::PartnerAccount,
        has_input: true,
    },
    Call {
        path: "activity.list",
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
            own_session: None,
        }),
        slice: Slice::Activity,
        has_input: true,
    },
    Call {
        path: "activity.note.set",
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
            own_session: None,
        }),
        slice: Slice::Activity,
        has_input: true,
    },
    Call {
        path: "activity.notes",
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
            own_session: None,
        }),
        slice: Slice::Activity,
        has_input: true,
    },
    Call {
        path: "activity.taxEffects",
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
            own_session: None,
        }),
        slice: Slice::Activity,
        has_input: true,
    },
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
        path: "bills.billers.search",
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
            own_session: None,
        }),
        slice: Slice::Bills,
        has_input: true,
    },
    Call {
        path: "bills.get",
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
            own_session: None,
        }),
        slice: Slice::Bills,
        has_input: true,
    },
    Call {
        path: "bills.list",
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
            own_session: None,
        }),
        slice: Slice::Bills,
        has_input: true,
    },
    Call {
        path: "bills.lookup",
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
            own_session: None,
        }),
        slice: Slice::Bills,
        has_input: true,
    },
    Call {
        path: "bills.ops.failed",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
            own_session: None,
        }),
        slice: Slice::Bills,
        has_input: true,
    },
    Call {
        path: "bills.ops.get",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
            own_session: None,
        }),
        slice: Slice::Bills,
        has_input: true,
    },
    Call {
        path: "bills.ops.summary",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
            own_session: None,
        }),
        slice: Slice::Bills,
        has_input: false,
    },
    Call {
        path: "bills.pay",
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
            own_session: None,
        }),
        slice: Slice::Bills,
        has_input: true,
    },
    Call {
        path: "bills.recurring.cancel",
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
            own_session: None,
        }),
        slice: Slice::Bills,
        has_input: true,
    },
    Call {
        path: "bills.recurring.create",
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
            own_session: None,
        }),
        slice: Slice::Bills,
        has_input: true,
    },
    Call {
        path: "bills.recurring.list",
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
            own_session: None,
        }),
        slice: Slice::Bills,
        has_input: true,
    },
    Call {
        path: "bills.recurring.pause",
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
            own_session: None,
        }),
        slice: Slice::Bills,
        has_input: true,
    },
    Call {
        path: "bills.runDue",
        kind: Kind::Mutation,
        access: Access::Job,
        slice: Slice::Bills,
        has_input: true,
    },
    Call {
        path: "billSplit.create",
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
            own_session: None,
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "billSplit.get",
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
            own_session: None,
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "billSplit.list",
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
            own_session: None,
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "business.approverEligibility",
        kind: Kind::Mutation,
        access: Access::Service(&["svc-pay"]),
        slice: Slice::Business,
        has_input: true,
    },
    Call {
        path: "business.create",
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
            own_session: None,
        }),
        slice: Slice::Business,
        has_input: true,
    },
    Call {
        path: "business.list",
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
            own_session: None,
        }),
        slice: Slice::Business,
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
            own_session: None,
        }),
        slice: Slice::Cards,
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
            own_session: None,
        }),
        slice: Slice::Cards,
        has_input: false,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
        }),
        slice: Slice::Spaces,
        has_input: true,
    },
    Call {
        path: "deposits.address",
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
            own_session: None,
        }),
        slice: Slice::PartnerAccount,
        has_input: true,
    },
    Call {
        path: "deposits.addresses.create",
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
            own_session: None,
        }),
        slice: Slice::PartnerAccount,
        has_input: true,
    },
    Call {
        path: "deposits.addresses.label",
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
            own_session: None,
        }),
        slice: Slice::PartnerAccount,
        has_input: true,
    },
    Call {
        path: "deposits.addresses.list",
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
            own_session: None,
        }),
        slice: Slice::PartnerAccount,
        has_input: true,
    },
    Call {
        path: "deposits.assets",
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
            own_session: None,
        }),
        slice: Slice::PartnerAccount,
        has_input: false,
    },
    Call {
        path: "deposits.list",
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
            own_session: None,
        }),
        slice: Slice::PartnerAccount,
        has_input: true,
    },
    Call {
        path: "deposits.pending",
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
            own_session: None,
        }),
        slice: Slice::PartnerAccount,
        has_input: false,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
        }),
        slice: Slice::Earn,
        has_input: true,
    },
    Call {
        path: "eligibility.get",
        kind: Kind::Query,
        access: Access::Public,
        slice: Slice::PartnerAccount,
        has_input: true,
    },
    Call {
        path: "global.autoCancelRule",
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
            own_session: None,
        }),
        slice: Slice::Global,
        has_input: false,
    },
    Call {
        path: "global.cancel",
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
            own_session: None,
        }),
        slice: Slice::Global,
        has_input: true,
    },
    Call {
        path: "global.corridors.list",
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
            own_session: None,
        }),
        slice: Slice::Global,
        has_input: false,
    },
    Call {
        path: "global.get",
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
            own_session: None,
        }),
        slice: Slice::Global,
        has_input: true,
    },
    Call {
        path: "global.hold.get",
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
            own_session: None,
        }),
        slice: Slice::Global,
        has_input: true,
    },
    Call {
        path: "global.hold.uploadProof",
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
            own_session: None,
        }),
        slice: Slice::Global,
        has_input: true,
    },
    Call {
        path: "global.list",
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
            own_session: None,
        }),
        slice: Slice::Global,
        has_input: true,
    },
    Call {
        path: "global.ops.controls",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
            own_session: None,
        }),
        slice: Slice::Global,
        has_input: false,
    },
    Call {
        path: "global.ops.failed",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
            own_session: None,
        }),
        slice: Slice::Global,
        has_input: true,
    },
    Call {
        path: "global.ops.get",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
            own_session: None,
        }),
        slice: Slice::Global,
        has_input: true,
    },
    Call {
        path: "global.ops.hold",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "admin:compliance",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
            own_session: None,
        }),
        slice: Slice::Global,
        has_input: true,
    },
    Call {
        path: "global.ops.holds",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
            own_session: None,
        }),
        slice: Slice::Global,
        has_input: true,
    },
    Call {
        path: "global.ops.linkReference",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "admin:compliance",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
            own_session: None,
        }),
        slice: Slice::Global,
        has_input: true,
    },
    Call {
        path: "global.ops.proof",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:compliance",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
            own_session: None,
        }),
        slice: Slice::Global,
        has_input: true,
    },
    Call {
        path: "global.ops.recalls",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
            own_session: None,
        }),
        slice: Slice::Global,
        has_input: true,
    },
    Call {
        path: "global.ops.recordReturn",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "admin:compliance",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
            own_session: None,
        }),
        slice: Slice::Global,
        has_input: true,
    },
    Call {
        path: "global.ops.refundReturn",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "admin:compliance",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
            own_session: None,
        }),
        slice: Slice::Global,
        has_input: true,
    },
    Call {
        path: "global.ops.release",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "admin:compliance",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
            own_session: None,
        }),
        slice: Slice::Global,
        has_input: true,
    },
    Call {
        path: "global.ops.requestInfo",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "admin:compliance",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
            own_session: None,
        }),
        slice: Slice::Global,
        has_input: true,
    },
    Call {
        path: "global.ops.standInPayout",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
            own_session: None,
        }),
        slice: Slice::Global,
        has_input: true,
    },
    Call {
        path: "global.ops.summary",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:read",
            tier: None,
            person: false,
            region: Some(Region {
                kyc: Some(Kyc {
                    module: "bank",
                    min_tier: "full",
                }),
            }),
            own_session: None,
        }),
        slice: Slice::Global,
        has_input: false,
    },
    Call {
        path: "global.partner",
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
            own_session: None,
        }),
        slice: Slice::Global,
        has_input: false,
    },
    Call {
        path: "global.quote",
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
            own_session: None,
        }),
        slice: Slice::Global,
        has_input: true,
    },
    Call {
        path: "global.recall",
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
            own_session: None,
        }),
        slice: Slice::Global,
        has_input: true,
    },
    Call {
        path: "global.receipt",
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
            own_session: None,
        }),
        slice: Slice::Global,
        has_input: true,
    },
    Call {
        path: "global.recipients.add",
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
            own_session: None,
        }),
        slice: Slice::Global,
        has_input: true,
    },
    Call {
        path: "global.recipients.list",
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
            own_session: None,
        }),
        slice: Slice::Global,
        has_input: true,
    },
    Call {
        path: "global.recipients.remove",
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
            own_session: None,
        }),
        slice: Slice::Global,
        has_input: true,
    },
    Call {
        path: "global.recipients.validate",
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
            own_session: None,
        }),
        slice: Slice::Global,
        has_input: true,
    },
    Call {
        path: "global.send",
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
            own_session: None,
        }),
        slice: Slice::Global,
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
        path: "holds.accept",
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
            own_session: None,
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "holds.deny",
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
            own_session: None,
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "holds.rule",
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
            own_session: None,
        }),
        slice: Slice::Transfers,
        has_input: false,
    },
    Call {
        path: "holds.setRule",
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
            own_session: None,
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "holds.waiting",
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
            own_session: None,
        }),
        slice: Slice::Transfers,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
        }),
        slice: Slice::OpsDesk,
        has_input: true,
    },
    Call {
        path: "ops.transferDetail",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:compliance",
            tier: None,
            person: false,
            region: None,
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
        }),
        slice: Slice::Spaces,
        has_input: false,
    },
    Call {
        path: "payLinks.create",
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
            own_session: None,
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "payLinks.list",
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
            own_session: None,
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "payLinks.pay",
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
            own_session: None,
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "payLinks.resolve",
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
            own_session: None,
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "payLinks.revoke",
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
            own_session: None,
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "paymentGroup.addMembers",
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
            own_session: None,
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "paymentGroup.balances",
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
            own_session: None,
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "paymentGroup.create",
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
            own_session: None,
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "paymentGroup.expense.add",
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
            own_session: None,
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "paymentGroup.expense.list",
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
            own_session: None,
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "paymentGroup.get",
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
            own_session: None,
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "paymentGroup.leave",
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
            own_session: None,
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "paymentGroup.list",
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
            own_session: None,
        }),
        slice: Slice::Transfers,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
        }),
        slice: Slice::Automations,
        has_input: false,
    },
    Call {
        path: "personalRefund.ask",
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
            own_session: None,
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "personalRefund.cancel",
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
            own_session: None,
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "personalRefund.decline",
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
            own_session: None,
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "personalRefund.forTransfer",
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
            own_session: None,
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "personalRefund.issue",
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
            own_session: None,
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "personalRefund.list",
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
            own_session: None,
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "personalRequest.cancel",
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
            own_session: None,
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "personalRequest.create",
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
            own_session: None,
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "personalRequest.decline",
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
            own_session: None,
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "personalRequest.get",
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
            own_session: None,
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "personalRequest.list",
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
            own_session: None,
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "personalRequest.remind",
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
            own_session: None,
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "personalRequest.reminders",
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
            own_session: None,
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "personalRequest.report",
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
            own_session: None,
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "personalRequest.safety",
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
            own_session: None,
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "portfolio.allocation",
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
            own_session: None,
        }),
        slice: Slice::Activity,
        has_input: false,
    },
    Call {
        path: "portfolio.balanceBreakdown",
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
            own_session: None,
        }),
        slice: Slice::Activity,
        has_input: true,
    },
    Call {
        path: "portfolio.balanceEntries",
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
            own_session: None,
        }),
        slice: Slice::Activity,
        has_input: true,
    },
    Call {
        path: "portfolio.holdingsChange",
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
            own_session: None,
        }),
        slice: Slice::Activity,
        has_input: true,
    },
    Call {
        path: "portfolio.summary",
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
            own_session: None,
        }),
        slice: Slice::Activity,
        has_input: true,
    },
    Call {
        path: "portfolio.valueOverTime",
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
            own_session: None,
        }),
        slice: Slice::Activity,
        has_input: true,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
        }),
        slice: Slice::Ramps,
        has_input: true,
    },
    Call {
        path: "ramps.destinations.sendable",
        kind: Kind::Mutation,
        access: Access::Service(&["svc-pay"]),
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
        }),
        slice: Slice::Spaces,
        has_input: true,
    },
    Call {
        path: "sorter.cancel",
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
            own_session: None,
        }),
        slice: Slice::Automations,
        has_input: true,
    },
    Call {
        path: "sorter.create",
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
            own_session: None,
        }),
        slice: Slice::Automations,
        has_input: true,
    },
    Call {
        path: "sorter.list",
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
            own_session: None,
        }),
        slice: Slice::Automations,
        has_input: false,
    },
    Call {
        path: "sorter.runs",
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
            own_session: None,
        }),
        slice: Slice::Automations,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
        }),
        slice: Slice::Spaces,
        has_input: true,
    },
    Call {
        path: "spaces.ownedAccounts",
        kind: Kind::Mutation,
        access: Access::Service(&["svc-tax"]),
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
        }),
        slice: Slice::Spaces,
        has_input: false,
    },
    Call {
        path: "statements.export",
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
            own_session: None,
        }),
        slice: Slice::Activity,
        has_input: true,
    },
    Call {
        path: "statements.totals",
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
            own_session: None,
        }),
        slice: Slice::Activity,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "transfers.list",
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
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
            own_session: None,
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "transfers.settleWithdrawal",
        kind: Kind::Mutation,
        access: Access::Service(&["svc-pay"]),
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
            own_session: None,
        }),
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "workItems.list",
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
            own_session: None,
        }),
        slice: Slice::Activity,
        has_input: false,
    },
];
