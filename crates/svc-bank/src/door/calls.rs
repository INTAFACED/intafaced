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
    Loans,
    CreditPreviews,
    Cards,
    CardOps,
    CardProgramme,
    Business,
    BusinessTeam,
    BusinessPayouts,
    BusinessSpend,
    BankApi,
    PaymentDisputes,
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
            Slice::Loans => "loans",
            Slice::CreditPreviews => "credit-previews",
            Slice::Cards => "cards",
            Slice::CardOps => "card-ops",
            Slice::CardProgramme => "card-programme",
            Slice::Business => "business",
            Slice::BusinessTeam => "business-team",
            Slice::BusinessPayouts => "business-payouts",
            Slice::BusinessSpend => "business-spend",
            Slice::BankApi => "bank-api",
            Slice::PaymentDisputes => "payment-disputes",
        }
    }
}

/// The 577 calls.
pub static CALLS: [Call; 577] = [
    Call {
        path: "accountDetails.get",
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
        path: "accountDetails.request",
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
        path: "accounts.features",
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
        path: "accounts.profile",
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
        path: "activity.dispute.open",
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
        path: "activity.get",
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
        path: "activity.savedFilters.list",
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
        path: "activity.savedFilters.remove",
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
        path: "activity.savedFilters.save",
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
        path: "analytics.budgetAlertShown",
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
        path: "analytics.budgets",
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
        path: "analytics.compare",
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
        path: "analytics.leftToSpend",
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
        path: "analytics.setBudget",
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
        path: "analytics.spend",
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
        path: "autoInvest.createDca",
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
        path: "autoInvest.createThresholdSweep",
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
        path: "autoInvest.pause",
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
        path: "autoInvest.policy",
        kind: Kind::Query,
        access: Access::Public,
        slice: Slice::Automations,
        has_input: false,
    },
    Call {
        path: "autoInvest.resume",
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
        path: "bankAccount.answerRequest",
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
        path: "bankAccount.answerReview",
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
        path: "bankAccount.closure",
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
        path: "bankAccount.dataRequests",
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
        path: "bankAccount.onboarding",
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
        path: "bankAccount.reopen",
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
        path: "bankAccount.requestClosure",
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
        path: "bankAccount.requestData",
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
        path: "bankAccount.requests",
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
        path: "bankAccount.reviews",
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
        path: "bankApi.accounts",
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
        slice: Slice::BankApi,
        has_input: true,
    },
    Call {
        path: "bankApi.createPayment",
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
        slice: Slice::BankApi,
        has_input: true,
    },
    Call {
        path: "bankApi.createWebhook",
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
        slice: Slice::BankApi,
        has_input: true,
    },
    Call {
        path: "bankApi.deliveries",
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
        slice: Slice::BankApi,
        has_input: true,
    },
    Call {
        path: "bankApi.move",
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
        slice: Slice::BankApi,
        has_input: true,
    },
    Call {
        path: "bankApi.payment",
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
        slice: Slice::BankApi,
        has_input: true,
    },
    Call {
        path: "bankApi.payments",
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
        slice: Slice::BankApi,
        has_input: true,
    },
    Call {
        path: "bankApi.quoteMove",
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
        slice: Slice::BankApi,
        has_input: true,
    },
    Call {
        path: "bankApi.webhooks",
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
        slice: Slice::BankApi,
        has_input: true,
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
        path: "business.addMember",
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
        path: "business.approvals",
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
        path: "business.approve",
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
        path: "business.approverEligibility",
        kind: Kind::Mutation,
        access: Access::Service(&["svc-pay"]),
        slice: Slice::Business,
        has_input: true,
    },
    Call {
        path: "business.cancel",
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
        path: "business.cancelControl",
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
        path: "business.close",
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
        path: "business.members",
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
        path: "business.myRole",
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
        path: "business.pending",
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
        path: "business.policy",
        kind: Kind::Query,
        access: Access::Public,
        slice: Slice::Business,
        has_input: false,
    },
    Call {
        path: "business.proposeTransfer",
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
        path: "business.reject",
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
        path: "business.removeMember",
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
        path: "business.resolveRecipientSpace",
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
        path: "business.runPayroll",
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
        path: "business.setMemberRole",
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
        path: "business.setThreshold",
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
        path: "businessBills.approve",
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
        slice: Slice::BusinessSpend,
        has_input: true,
    },
    Call {
        path: "businessBills.cancel",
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
        slice: Slice::BusinessSpend,
        has_input: true,
    },
    Call {
        path: "businessBills.clearDuplicate",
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
        slice: Slice::BusinessSpend,
        has_input: true,
    },
    Call {
        path: "businessBills.get",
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
        slice: Slice::BusinessSpend,
        has_input: true,
    },
    Call {
        path: "businessBills.list",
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
        slice: Slice::BusinessSpend,
        has_input: true,
    },
    Call {
        path: "businessBills.pay",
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
        slice: Slice::BusinessSpend,
        has_input: true,
    },
    Call {
        path: "businessBills.resend",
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
        slice: Slice::BusinessSpend,
        has_input: true,
    },
    Call {
        path: "businessBills.review",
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
        slice: Slice::BusinessSpend,
        has_input: true,
    },
    Call {
        path: "businessBills.setLimits",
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
        slice: Slice::BusinessSpend,
        has_input: true,
    },
    Call {
        path: "businessBills.settings",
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
        slice: Slice::BusinessSpend,
        has_input: true,
    },
    Call {
        path: "businessBills.setVendor",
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
        slice: Slice::BusinessSpend,
        has_input: true,
    },
    Call {
        path: "businessBills.submit",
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
        slice: Slice::BusinessSpend,
        has_input: true,
    },
    Call {
        path: "businessBills.upload",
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
        slice: Slice::BusinessSpend,
        has_input: true,
    },
    Call {
        path: "businessBooks.codeLines",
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
        slice: Slice::BusinessSpend,
        has_input: true,
    },
    Call {
        path: "businessBooks.connectAccounting",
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
        slice: Slice::BusinessSpend,
        has_input: true,
    },
    Call {
        path: "businessBooks.exportStatement",
        kind: Kind::Mutation,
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
        slice: Slice::BusinessSpend,
        has_input: true,
    },
    Call {
        path: "businessBooks.lines",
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
        slice: Slice::BusinessSpend,
        has_input: true,
    },
    Call {
        path: "businessBooks.overview",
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
        slice: Slice::BusinessSpend,
        has_input: true,
    },
    Call {
        path: "businessBooks.saveRule",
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
        slice: Slice::BusinessSpend,
        has_input: true,
    },
    Call {
        path: "businessBooks.testRule",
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
        slice: Slice::BusinessSpend,
        has_input: true,
    },
    Call {
        path: "businessCards.approveAndPay",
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
        slice: Slice::BusinessSpend,
        has_input: true,
    },
    Call {
        path: "businessCards.attachReceipt",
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
        slice: Slice::BusinessSpend,
        has_input: true,
    },
    Call {
        path: "businessCards.decideLimitRequest",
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
        slice: Slice::BusinessSpend,
        has_input: true,
    },
    Call {
        path: "businessCards.issueCard",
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
        slice: Slice::BusinessSpend,
        has_input: true,
    },
    Call {
        path: "businessCards.overview",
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
        slice: Slice::BusinessSpend,
        has_input: true,
    },
    Call {
        path: "businessCards.receiptsZip",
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
        slice: Slice::BusinessSpend,
        has_input: true,
    },
    Call {
        path: "businessCards.setPolicy",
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
        slice: Slice::BusinessSpend,
        has_input: true,
    },
    Call {
        path: "businessCards.submitClaim",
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
        slice: Slice::BusinessSpend,
        has_input: true,
    },
    Call {
        path: "businessCards.testPurchase",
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
        slice: Slice::BusinessSpend,
        has_input: true,
    },
    Call {
        path: "businessPayouts.addContractor",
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
        slice: Slice::BusinessPayouts,
        has_input: true,
    },
    Call {
        path: "businessPayouts.addInvoice",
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
        slice: Slice::BusinessPayouts,
        has_input: true,
    },
    Call {
        path: "businessPayouts.approveBatch",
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
        slice: Slice::BusinessPayouts,
        has_input: true,
    },
    Call {
        path: "businessPayouts.approveRun",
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
        slice: Slice::BusinessPayouts,
        has_input: true,
    },
    Call {
        path: "businessPayouts.batches",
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
        slice: Slice::BusinessPayouts,
        has_input: true,
    },
    Call {
        path: "businessPayouts.confirmRun",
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
        slice: Slice::BusinessPayouts,
        has_input: true,
    },
    Call {
        path: "businessPayouts.connectWallet",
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
        slice: Slice::BusinessPayouts,
        has_input: true,
    },
    Call {
        path: "businessPayouts.contractors",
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
        slice: Slice::BusinessPayouts,
        has_input: true,
    },
    Call {
        path: "businessPayouts.createInvite",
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
        slice: Slice::BusinessPayouts,
        has_input: true,
    },
    Call {
        path: "businessPayouts.createPayroll",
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
        slice: Slice::BusinessPayouts,
        has_input: true,
    },
    Call {
        path: "businessPayouts.importRun",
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
        slice: Slice::BusinessPayouts,
        has_input: true,
    },
    Call {
        path: "businessPayouts.inviteInfo",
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
        slice: Slice::BusinessPayouts,
        has_input: true,
    },
    Call {
        path: "businessPayouts.joinAsContractor",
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
        slice: Slice::BusinessPayouts,
        has_input: true,
    },
    Call {
        path: "businessPayouts.payBatch",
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
        slice: Slice::BusinessPayouts,
        has_input: true,
    },
    Call {
        path: "businessPayouts.payrolls",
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
        slice: Slice::BusinessPayouts,
        has_input: true,
    },
    Call {
        path: "businessPayouts.prepareRun",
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
        slice: Slice::BusinessPayouts,
        has_input: true,
    },
    Call {
        path: "businessPayouts.run",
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
        slice: Slice::BusinessPayouts,
        has_input: true,
    },
    Call {
        path: "businessPayouts.runs",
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
        slice: Slice::BusinessPayouts,
        has_input: true,
    },
    Call {
        path: "businessPayouts.signRun",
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
        slice: Slice::BusinessPayouts,
        has_input: true,
    },
    Call {
        path: "businessPayouts.wallet",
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
        slice: Slice::BusinessPayouts,
        has_input: true,
    },
    Call {
        path: "businessPayouts.walletOffer",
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
        slice: Slice::BusinessPayouts,
        has_input: true,
    },
    Call {
        path: "businessTeam.acceptInvite",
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
        slice: Slice::BusinessTeam,
        has_input: true,
    },
    Call {
        path: "businessTeam.addAdvisor",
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
        slice: Slice::BusinessTeam,
        has_input: true,
    },
    Call {
        path: "businessTeam.addDepartment",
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
        slice: Slice::BusinessTeam,
        has_input: true,
    },
    Call {
        path: "businessTeam.addRule",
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
        slice: Slice::BusinessTeam,
        has_input: true,
    },
    Call {
        path: "businessTeam.advisors",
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
        slice: Slice::BusinessTeam,
        has_input: true,
    },
    Call {
        path: "businessTeam.approve",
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
        slice: Slice::BusinessTeam,
        has_input: true,
    },
    Call {
        path: "businessTeam.approveAdvisor",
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
        slice: Slice::BusinessTeam,
        has_input: true,
    },
    Call {
        path: "businessTeam.assignRole",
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
        slice: Slice::BusinessTeam,
        has_input: true,
    },
    Call {
        path: "businessTeam.createRole",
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
        slice: Slice::BusinessTeam,
        has_input: true,
    },
    Call {
        path: "businessTeam.invite",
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
        slice: Slice::BusinessTeam,
        has_input: true,
    },
    Call {
        path: "businessTeam.invites",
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
        slice: Slice::BusinessTeam,
        has_input: true,
    },
    Call {
        path: "businessTeam.members",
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
        slice: Slice::BusinessTeam,
        has_input: true,
    },
    Call {
        path: "businessTeam.overview",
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
        slice: Slice::BusinessTeam,
        has_input: true,
    },
    Call {
        path: "businessTeam.payment",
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
        slice: Slice::BusinessTeam,
        has_input: true,
    },
    Call {
        path: "businessTeam.payments",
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
        slice: Slice::BusinessTeam,
        has_input: true,
    },
    Call {
        path: "businessTeam.propose",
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
        slice: Slice::BusinessTeam,
        has_input: true,
    },
    Call {
        path: "businessTeam.reject",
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
        slice: Slice::BusinessTeam,
        has_input: true,
    },
    Call {
        path: "businessTeam.resend",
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
        slice: Slice::BusinessTeam,
        has_input: true,
    },
    Call {
        path: "businessTeam.resendInvite",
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
        slice: Slice::BusinessTeam,
        has_input: true,
    },
    Call {
        path: "businessTeam.revokeInvite",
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
        slice: Slice::BusinessTeam,
        has_input: true,
    },
    Call {
        path: "businessTeam.roles",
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
        slice: Slice::BusinessTeam,
        has_input: true,
    },
    Call {
        path: "businessTeam.rules",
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
        slice: Slice::BusinessTeam,
        has_input: true,
    },
    Call {
        path: "businessTeam.setDepartment",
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
        slice: Slice::BusinessTeam,
        has_input: true,
    },
    Call {
        path: "businessTeam.spend",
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
        slice: Slice::BusinessTeam,
        has_input: true,
    },
    Call {
        path: "calendar.window",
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
        path: "cards.acceptTerms",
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
        path: "cards.activate",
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
        path: "cards.authorizations",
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
        path: "cards.catalogue",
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
        path: "cards.controls.block",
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
        path: "cards.controls.get",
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
        path: "cards.controls.lift",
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
        path: "cards.delivery",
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
        path: "cards.disputes.evidence",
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
        path: "cards.disputes.form",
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
        path: "cards.disputes.get",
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
        path: "cards.disputes.list",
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
        path: "cards.disputes.open",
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
        path: "cards.disputes.withdraw",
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
        path: "cards.fraud.list",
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
        path: "cards.fraud.report",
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
        path: "cards.order",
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
        path: "cards.pin.reveal",
        kind: Kind::Mutation,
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
        path: "cards.pin.set",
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
        path: "cards.recurring",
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
        path: "cards.replace",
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
        path: "cards.reveal",
        kind: Kind::Mutation,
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
        path: "cards.rewards",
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
        path: "cards.secretsOffered",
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
        path: "cards.setChannels",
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
        path: "cards.setLimits",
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
        path: "cards.threeDS.answer",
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
        path: "cards.threeDS.list",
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
        path: "cards.updateShipping",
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
        path: "cards.uses",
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
        path: "cards.walletProvision",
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
        path: "cards.walletTokens",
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
        path: "cashOut.quote",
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
        path: "cashOut.receipt",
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
        path: "cashOut.requests",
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
        path: "cashOut.start",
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
        slice: Slice::PartnerAccount,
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
        path: "creditCard.application",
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
        slice: Slice::CreditPreviews,
        has_input: true,
    },
    Call {
        path: "creditCard.dispute",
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
        slice: Slice::CreditPreviews,
        has_input: true,
    },
    Call {
        path: "creditCard.limit",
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
        slice: Slice::CreditPreviews,
        has_input: true,
    },
    Call {
        path: "creditCard.preview",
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
        slice: Slice::CreditPreviews,
        has_input: false,
    },
    Call {
        path: "creditCard.repay",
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
        slice: Slice::CreditPreviews,
        has_input: true,
    },
    Call {
        path: "creditCard.rules",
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
        slice: Slice::CreditPreviews,
        has_input: true,
    },
    Call {
        path: "creditCard.statements",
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
        slice: Slice::CreditPreviews,
        has_input: false,
    },
    Call {
        path: "creditPreviews.act",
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
        slice: Slice::CreditPreviews,
        has_input: true,
    },
    Call {
        path: "creditPreviews.overview",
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
        slice: Slice::CreditPreviews,
        has_input: false,
    },
    Call {
        path: "creditPreviews.revolving",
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
        slice: Slice::CreditPreviews,
        has_input: false,
    },
    Call {
        path: "creditPreviews.schedule",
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
        slice: Slice::CreditPreviews,
        has_input: false,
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
        path: "currencies.remove",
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
        path: "directDebits.block",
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
        path: "directDebits.list",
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
        has_input: false,
    },
    Call {
        path: "directDebits.ops.refunds",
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
        path: "directDebits.requestRefund",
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
        path: "directDebits.unblock",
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
        path: "directDeposit",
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
        path: "dormancy.notices",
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
        path: "dormancy.rules",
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
        path: "earn.pool",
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
        path: "earn.rateHistory",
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
        path: "earn.riskDisclosure",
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
        has_input: false,
    },
    Call {
        path: "earn.setAutoRenew",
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
        path: "fees.account",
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
        path: "fees.partner",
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
        path: "fees.schedule.get",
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
        path: "limits.myRequests",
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
        path: "limits.requestIncrease",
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
        path: "linkedAccounts.link",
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
        slice: Slice::PartnerAccount,
        has_input: true,
    },
    Call {
        path: "linkedAccounts.list",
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
        path: "linkedAccounts.remove",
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
        slice: Slice::PartnerAccount,
        has_input: true,
    },
    Call {
        path: "loans.addCollateral",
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
        slice: Slice::Loans,
        has_input: true,
    },
    Call {
        path: "loans.changeRepaymentDate",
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
        slice: Slice::Loans,
        has_input: true,
    },
    Call {
        path: "loans.close",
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
        slice: Slice::Loans,
        has_input: true,
    },
    Call {
        path: "loans.eligibility",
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
        slice: Slice::Loans,
        has_input: true,
    },
    Call {
        path: "loans.fees",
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
        slice: Slice::Loans,
        has_input: true,
    },
    Call {
        path: "loans.health",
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
        slice: Slice::Loans,
        has_input: false,
    },
    Call {
        path: "loans.interestRows",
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
        slice: Slice::Loans,
        has_input: true,
    },
    Call {
        path: "loans.ledgerCheck",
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
        slice: Slice::Loans,
        has_input: true,
    },
    Call {
        path: "loans.list",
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
        slice: Slice::Loans,
        has_input: true,
    },
    Call {
        path: "loans.missedPaymentPolicy",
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
        slice: Slice::Loans,
        has_input: false,
    },
    Call {
        path: "loans.open",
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
        slice: Slice::Loans,
        has_input: true,
    },
    Call {
        path: "loans.payExtra",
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
        slice: Slice::Loans,
        has_input: true,
    },
    Call {
        path: "loans.payoffQuote",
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
        slice: Slice::Loans,
        has_input: true,
    },
    Call {
        path: "loans.products",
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
        slice: Slice::Loans,
        has_input: true,
    },
    Call {
        path: "loans.projection",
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
        slice: Slice::Loans,
        has_input: true,
    },
    Call {
        path: "loans.quote",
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
        slice: Slice::Loans,
        has_input: true,
    },
    Call {
        path: "loans.releasable",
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
        slice: Slice::Loans,
        has_input: true,
    },
    Call {
        path: "loans.releaseExcess",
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
        slice: Slice::Loans,
        has_input: true,
    },
    Call {
        path: "loans.repay",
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
        slice: Slice::Loans,
        has_input: true,
    },
    Call {
        path: "loans.repayFromExternalBank",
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
        slice: Slice::Loans,
        has_input: true,
    },
    Call {
        path: "loans.statement",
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
        slice: Slice::Loans,
        has_input: true,
    },
    Call {
        path: "loans.terms",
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
        slice: Slice::Loans,
        has_input: true,
    },
    Call {
        path: "ops.abandonPendingLoan",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "admin:treasury",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::Loans,
        has_input: true,
    },
    Call {
        path: "ops.accrueInterest",
        kind: Kind::Mutation,
        access: Access::Job,
        slice: Slice::Earn,
        has_input: true,
    },
    Call {
        path: "ops.accrueLoanInterest",
        kind: Kind::Mutation,
        access: Access::Job,
        slice: Slice::Loans,
        has_input: true,
    },
    Call {
        path: "ops.adjustLoanInterest",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "admin:treasury",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::Loans,
        has_input: true,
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
        path: "ops.authorizationGet",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:compliance",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::CardOps,
        has_input: true,
    },
    Call {
        path: "ops.businessApprovals",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:read",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::Business,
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
        path: "ops.cardDispute",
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
        path: "ops.cardDisputeArbitration",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "support:ops",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::CardOps,
        has_input: true,
    },
    Call {
        path: "ops.cardDisputeCredit",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "support:ops",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::CardOps,
        has_input: true,
    },
    Call {
        path: "ops.cardDisputeDecide",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "support:ops",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::CardOps,
        has_input: true,
    },
    Call {
        path: "ops.cardDisputeEvidence",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "support:ops",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::CardOps,
        has_input: true,
    },
    Call {
        path: "ops.cardDisputeOpen",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "support:ops",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::CardOps,
        has_input: true,
    },
    Call {
        path: "ops.cardDisputeRepresentment",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "support:ops",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::CardOps,
        has_input: true,
    },
    Call {
        path: "ops.cardDisputes",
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
        path: "ops.cardPartnerTerms",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:read",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::CardOps,
        has_input: false,
    },
    Call {
        path: "ops.cardPayFromReconciliation",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:read",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::CardOps,
        has_input: false,
    },
    Call {
        path: "ops.cardProgramme",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:read",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::CardProgramme,
        has_input: true,
    },
    Call {
        path: "ops.cardProgrammeAuthorization",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:read",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::CardProgramme,
        has_input: true,
    },
    Call {
        path: "ops.cardProgrammeBulkIssue",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "support:ops",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::CardProgramme,
        has_input: true,
    },
    Call {
        path: "ops.cardProgrammeBulkValidate",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "support:ops",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::CardProgramme,
        has_input: true,
    },
    Call {
        path: "ops.cardProgrammeCardholder",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:read",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::CardProgramme,
        has_input: true,
    },
    Call {
        path: "ops.cardProgrammeCardholderCreate",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "support:ops",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::CardProgramme,
        has_input: true,
    },
    Call {
        path: "ops.cardProgrammeCardholders",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:read",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::CardProgramme,
        has_input: true,
    },
    Call {
        path: "ops.cardProgrammeClearThreeDs",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "support:ops",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::CardProgramme,
        has_input: false,
    },
    Call {
        path: "ops.cardProgrammeConfigure",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "support:ops",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::CardProgramme,
        has_input: true,
    },
    Call {
        path: "ops.cardProgrammeDesk",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:read",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::CardProgramme,
        has_input: false,
    },
    Call {
        path: "ops.cardProgrammeExport",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "admin:read",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::CardProgramme,
        has_input: false,
    },
    Call {
        path: "ops.cardProgrammeFunding",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:read",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::CardProgramme,
        has_input: false,
    },
    Call {
        path: "ops.cardProgrammeReassign",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "support:ops",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::CardProgramme,
        has_input: true,
    },
    Call {
        path: "ops.cardProgrammeRuleCreate",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "support:ops",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::CardProgramme,
        has_input: true,
    },
    Call {
        path: "ops.cardProgrammeRulePromote",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "support:ops",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::CardProgramme,
        has_input: true,
    },
    Call {
        path: "ops.cardProgrammeRuleRollback",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "support:ops",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::CardProgramme,
        has_input: true,
    },
    Call {
        path: "ops.cardProgrammeSimulate",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "support:ops",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::CardProgramme,
        has_input: true,
    },
    Call {
        path: "ops.cardProgrammeStaffAssign",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "support:ops",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::CardProgramme,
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
        path: "ops.cardThreeDSChallenge",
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
        path: "ops.createEarnPool",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "admin:treasury",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::Earn,
        has_input: true,
    },
    Call {
        path: "ops.createLoanProduct",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "admin:treasury",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::Loans,
        has_input: true,
    },
    Call {
        path: "ops.creditOnramp",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "admin:treasury",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::Ramps,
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
        path: "ops.decideLimitRequest",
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
        path: "ops.directDebitMandates",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:read",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::Bills,
        has_input: true,
    },
    Call {
        path: "ops.failedTransfers",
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
        path: "ops.fraudPreview",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:treasury",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::CreditPreviews,
        has_input: false,
    },
    Call {
        path: "ops.fraudPreviewAction",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "admin:treasury",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::CreditPreviews,
        has_input: true,
    },
    Call {
        path: "ops.fundCashbackPot",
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
        path: "ops.fundLoanReserve",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "admin:treasury",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::Loans,
        has_input: true,
    },
    Call {
        path: "ops.fundPool",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "admin:treasury",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::Earn,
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
        path: "ops.limitRequests",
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
        path: "ops.loanBook",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:read",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::Loans,
        has_input: false,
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
        path: "ops.partnerRefusals",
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
        path: "ops.paymentDisputeAsk",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "support:ops",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::PaymentDisputes,
        has_input: true,
    },
    Call {
        path: "ops.paymentDisputeCase",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:read",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::PaymentDisputes,
        has_input: true,
    },
    Call {
        path: "ops.paymentDisputeDecide",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "support:ops",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::PaymentDisputes,
        has_input: true,
    },
    Call {
        path: "ops.paymentDisputeDesk",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:read",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::PaymentDisputes,
        has_input: true,
    },
    Call {
        path: "ops.poolTotals",
        kind: Kind::Query,
        access: Access::AnyScope {
            scopes: &["admin:read", "admin:treasury"],
            person: false,
        },
        slice: Slice::Earn,
        has_input: false,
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
        path: "ops.rampHealth",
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
        path: "ops.rampMetrics",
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
        path: "ops.reconcileLoanReserve",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:treasury",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::Loans,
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
        path: "ops.releaseUnbondedEarn",
        kind: Kind::Mutation,
        access: Access::Job,
        slice: Slice::Earn,
        has_input: true,
    },
    Call {
        path: "ops.renewEarnTerms",
        kind: Kind::Mutation,
        access: Access::Job,
        slice: Slice::Earn,
        has_input: true,
    },
    Call {
        path: "ops.requestCardProgrammeFunding",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "admin:treasury",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::CardProgramme,
        has_input: true,
    },
    Call {
        path: "ops.resumePendingEarn",
        kind: Kind::Mutation,
        access: Access::Job,
        slice: Slice::Earn,
        has_input: true,
    },
    Call {
        path: "ops.resumePendingLoans",
        kind: Kind::Mutation,
        access: Access::Job,
        slice: Slice::Loans,
        has_input: true,
    },
    Call {
        path: "ops.runAutoInvest",
        kind: Kind::Mutation,
        access: Access::Job,
        slice: Slice::Automations,
        has_input: true,
    },
    Call {
        path: "ops.runDormancy",
        kind: Kind::Mutation,
        access: Access::Job,
        slice: Slice::Spaces,
        has_input: true,
    },
    Call {
        path: "ops.runDueTransfers",
        kind: Kind::Mutation,
        access: Access::Job,
        slice: Slice::Transfers,
        has_input: true,
    },
    Call {
        path: "ops.runRiskSweep",
        kind: Kind::Mutation,
        access: Access::Job,
        slice: Slice::Loans,
        has_input: true,
    },
    Call {
        path: "ops.salaryRails",
        kind: Kind::Query,
        access: Access::Scope(Scoped {
            scope: "admin:read",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::PartnerAccount,
        has_input: true,
    },
    Call {
        path: "ops.seizeLoan",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "admin:treasury",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::Loans,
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
        path: "ops.setEarnPoolRate",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "admin:treasury",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::Earn,
        has_input: true,
    },
    Call {
        path: "ops.setEarnPoolStatus",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "admin:treasury",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::Earn,
        has_input: true,
    },
    Call {
        path: "ops.setLoanProductRate",
        kind: Kind::Mutation,
        access: Access::Scope(Scoped {
            scope: "admin:treasury",
            tier: None,
            person: false,
            region: None,
            own_session: None,
        }),
        slice: Slice::Loans,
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
        path: "ops.transferHealth",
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
        path: "ownMoves.get",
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
        path: "paymentDisputes.acceptDecision",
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
        slice: Slice::PaymentDisputes,
        has_input: true,
    },
    Call {
        path: "paymentDisputes.addEvidence",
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
        slice: Slice::PaymentDisputes,
        has_input: true,
    },
    Call {
        path: "paymentDisputes.answerOffer",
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
        slice: Slice::PaymentDisputes,
        has_input: true,
    },
    Call {
        path: "paymentDisputes.appeal",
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
        slice: Slice::PaymentDisputes,
        has_input: true,
    },
    Call {
        path: "paymentDisputes.decide",
        kind: Kind::Mutation,
        access: Access::Service(&["svc-support"]),
        slice: Slice::PaymentDisputes,
        has_input: true,
    },
    Call {
        path: "paymentDisputes.eligibility",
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
        slice: Slice::PaymentDisputes,
        has_input: true,
    },
    Call {
        path: "paymentDisputes.escalate",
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
        slice: Slice::PaymentDisputes,
        has_input: true,
    },
    Call {
        path: "paymentDisputes.get",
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
        slice: Slice::PaymentDisputes,
        has_input: true,
    },
    Call {
        path: "paymentDisputes.list",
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
        slice: Slice::PaymentDisputes,
        has_input: true,
    },
    Call {
        path: "paymentDisputes.offer",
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
        slice: Slice::PaymentDisputes,
        has_input: true,
    },
    Call {
        path: "paymentDisputes.open",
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
        slice: Slice::PaymentDisputes,
        has_input: true,
    },
    Call {
        path: "paymentDisputes.questions",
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
        slice: Slice::PaymentDisputes,
        has_input: true,
    },
    Call {
        path: "paymentDisputes.respond",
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
        slice: Slice::PaymentDisputes,
        has_input: true,
    },
    Call {
        path: "paymentDisputes.withdraw",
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
        slice: Slice::PaymentDisputes,
        has_input: true,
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
        path: "plans.list",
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
        path: "portfolio.balanceAccounts",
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
        path: "railSends.addPayee",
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
        slice: Slice::Bills,
        has_input: true,
    },
    Call {
        path: "railSends.check",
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
        path: "railSends.checkPayee",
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
        path: "railSends.invitePayee",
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
        path: "railSends.list",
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
        path: "railSends.payees",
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
        path: "railSends.readPayeeWarning",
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
        path: "railSends.removePayee",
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
        path: "railSends.requirements",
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
        has_input: false,
    },
    Call {
        path: "railSends.send",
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
        slice: Slice::Bills,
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
        path: "ramps.fiatSettle",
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
        path: "ramps.live",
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
        path: "ramps.offramp",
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
        path: "ramps.offrampQuote",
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
        path: "ramps.offramps",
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
        path: "ramps.onrampCreate",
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
        path: "ramps.onrampQuote",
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
        path: "ramps.onramps",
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
        path: "ramps.programme",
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
        path: "ramps.setWithdrawDestination",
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
        path: "rules.createMoneyRule",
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
        path: "rules.get",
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
        path: "rules.setReminder",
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
        path: "safety.regionNotice",
        kind: Kind::Query,
        access: Access::Public,
        slice: Slice::Transfers,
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
        path: "salary.credits",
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
        path: "salary.details",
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
        path: "salary.form",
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
        path: "spaces.unarchive",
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
        path: "statements.jobs.create",
        kind: Kind::Mutation,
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
        path: "statements.jobs.download",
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
        path: "statements.jobs.list",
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
        path: "statements.letters.request",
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
        path: "statements.tax.list",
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
        path: "testPartner.businessStatement",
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
        path: "testPartner.cardRefund",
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
        path: "testPartner.closurePaidOut",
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
        has_input: false,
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
        path: "testPartner.fundBusiness",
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
        path: "testPartner.openCompliance",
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
        path: "testPartner.settlePayment",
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
        path: "testPartner.switches",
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
        has_input: false,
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
        path: "transfers.executions",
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
        path: "transfers.get",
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
        path: "transfers.pause",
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
        path: "transfers.resume",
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
        path: "transfers.scheduleToUser",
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
        path: "transfers.updateSchedule",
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
