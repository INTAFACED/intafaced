// What the beta sets and a real server leaves blank, each with its reason. Every other setting of the beta is made by settings.mjs or
// asked for in owner.env.example, and settings.test.mjs holds that: what somebody can do on the beta they can do on a real server too, or
// it stands here why not. Blank is safe: what needs it refuses and names it.

/** Only a test stack may hold these, and most of them stop a service at its start in production. */
export const ONLY_ON_A_TEST_STACK = [
  /^INTAFACED_BETA_/,
  /^INTAFACED_SCREENING_FAIL_CLOSED$/,
  /^LOCAL_|_LOCAL_/,
  /(^|_)TEST_/,
  /_SIM_/,
  /^(IDENTITY_SMS_TRANSPORT|NOTIFY_STATUS_MAIL_(TRANSPORT|OUTBOX))$/,
  /^(EDGE_SANDBOX_HOSTS|PRACTICE_VENUE_LENDS|PROTOCOL_PQ_ACCOUNT_URL)$/,
];

/** By reason: the names, one after the other. */
export const LEFT_BLANK = {
  'The service does the same without it.': `
    EDGE_COMPLIANCE_QUEUE_PATH EDGE_RECONCILE_LAST_PATH LEDGER_CLOCK_SKEW_BOUND_MS
    IDENTITY_ACCOUNT_CLOSE_ENABLED REFRESH_RECOVERY_SECONDS
    TRADE_BUILDER_FEE_COLLECT_INTERVAL_MS TRADE_BUILDER_FEE_POSTER TRADE_BUILDER_FEE_POSTER_ACCOUNTS_PER_MINUTE
    TRADE_BUILDER_FEE_POSTER_INTERVAL_MS TRADE_BUILDER_FEE_RECON_ACCOUNTS_PER_MINUTE TRADE_BUILDER_FEE_RECON_INTERVAL_MS
    TRADE_BUILDER_MODE_CHECK_INTERVAL_MS TRADE_PROFIT_LOCK_READ_EVERY_MS TRADE_PROTECTION_ENGINE_INTERVAL_MS
    TRADE_VENUE_BALANCE_WATCH_ACCOUNTS_PER_MINUTE TRADE_VENUE_BALANCE_WATCH_INTERVAL_MS`,

  'Nothing in this service needs it on a real server: each one signs with a key of its own, and checks people where it has to.': `
    EDGE_PRINCIPAL_PUBLIC_KEY EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS
    INTERNAL_SERVICE_BODY_BIND INTERNAL_SERVICE_SECRET JWT_ACCESS_SECRET`,

  'For a room that gets one door and not the secret every service has. Here each has a key of its own.': `
    IDENTITY_FREEZE_READ_SECRET IDENTITY_OPEN_ACCOUNT_READ_SECRET NOTIFY_WAYS_READ_SECRET PROTOCOL_WALLET_OWNER_READ_SECRET
    PROTOCOL_WALLET_STANDS_READ_SECRET TRADE_PARTNER_DESK_SECRET`,

  "The address of a room that starts only when the owner names it (ROOMS). These two can't show our other services who they are yet.": `
    ONCHAIN_DESK_URL SAVINGS_URL TRADE_ONCHAIN_DESK_URL`,

  'Known only once the two founders have opened their accounts: `host.mjs founders` then writes them into the settings.': `
    IDENTITY_FOUNDER_NITRO_USER_ID IDENTITY_FOUNDER_PHANTOM_USER_ID`,

  "Letters from our invitation site: who answers them, when, and how long we keep them is the owners' to say. Blank, none is taken.": `
    OPS_OUTREACH_CONFIG`,

  'Read only for those letters. docker-compose.outreach.yml, which takes them, makes it with the fixed address it gives the edge. Without that file the edge has none towards svc-ops, so a value here would trust an address that is not the edge.': `
    OPS_TRUSTED_PROXY_CIDRS`,

  'The payout desk inside the app pays on a practice network beside it, and there is none here.': `PAYOUTS_URL`,

  "Trying an idea on past prices, and following a trader: both need a reader of the market's past beside them, and only the practice exchange is one.": `
    FOLLOW_URL IDENTITY_LAB_URL LAB_URL TRADE_FOLLOW_URL TRADE_LAB_URL`,

  'The pages beside the app have no address of their own here: the front answers for one name.': `EDGE_PAGE_ROOMS`,

  "Identity checks: what we ask of whom is the owners' to say, with a lawyer.": `
    IDENTITY_KYC_CAPABILITY_REASONS IDENTITY_KYC_DENIAL_WINDOW_HOURS IDENTITY_KYC_DOCUMENT_TYPES_BY_COUNTRY
    IDENTITY_KYC_HANDOFF_TTL_SECONDS IDENTITY_KYC_LOCKOUT_HOURS IDENTITY_KYC_MAX_DENIALS IDENTITY_KYC_POA_MAX_AGE_DAYS
    IDENTITY_KYC_POA_TYPES_BY_COUNTRY IDENTITY_KYC_REJECT_REASONS IDENTITY_KYC_REVIEW_HOURS_BY_LEVEL IDENTITY_KYC_UPLOAD_MAX_BYTES
    IDENTITY_KYC_UPLOAD_TYPES`,

  'Prices, tiers and who earns on whom: nobody has decided them.': `
    BANK_PLANS_JSON IDENTITY_ACCOUNT_TIERS IDENTITY_LIMIT_OVERRIDE_POLICY IDENTITY_PARTNER_PROGRAMME_DEPTH
    IDENTITY_REFERRAL_LAPSE_PERIOD_SECONDS IDENTITY_REFERRAL_LAPSE_SWEEP_SECONDS IDENTITY_WAITLIST_WAVE_SIZE
    TRADE_FEE_SCHEDULE TRADE_FEE_TIER_JOBS_INTERVAL_MS`,

  'Nothing trades by itself with real money before its owners say so.': `
    TRADE_QUANT_LIVE TRADE_QUANT_LIVE_HEARTBEAT_MS TRADE_STRATEGY_MAX_ORDER_NOTIONAL TRADE_STRATEGY_RUNS`,

  'Our own money, and the key that moves it.': `
    TRADE_BUILDER_KEY_SEED TRADE_OWN_FUNDS_FLOAT TRADE_OWN_FUNDS_PUT_IN_VENUE TRADE_OWN_FUNDS_PUT_IN_WALLET
    TRADE_OWN_FUNDS_SWEEP_INTERVAL_MS TRADE_OWN_FUNDS_WALLET TRADE_OWN_FUNDS_WALLET_COIN TRADE_OWN_FUNDS_WALLET_RPC_URL`,

  'The bank and the card are stand-ins until a real partner is there.': `
    BANK_ACCOUNT_CURRENCIES BANK_ACCOUNT_DETAILS_CURRENCIES BANK_ADDRESS_APPROVAL_LINK_MINUTES BANK_ADDRESS_BOOK_CAP
    BANK_CARD_CASHBACK_RATES_JSON BANK_CARD_PROGRAMME_JSON BANK_CARD_SPEND_ASSETS BANK_DESTINATION_SANCTIONS
    BANK_DOLLARS_IN
    BANK_INCOME_SORTER_MIN_CREDIT BANK_MONEY_SIGNING BANK_MONEY_URL BANK_WALLET_URL BANK_MONTHLY_BILLS BANK_ONRAMP_PARTNER
    BANK_ONRAMP_RATES BANK_PAYDAY_TO BANK_SHARED_POT_INVITE_MINUTES BANK_SHARED_POT_PEOPLE_CAP
    BANK_SHOP_RATE_APART_BP BANK_SHOP_RATE_JUMP_BP BANK_SHOP_RATE_OLD_SECONDS BANK_SHOP_RATE_SOURCE BANK_SPACE_LIMIT
    BANK_TAX_EFFECTS BANK_WALLET_PROOF_VALID_DAYS BANK_WALLET_PROOF_WINDOW_MINUTES BANK_WEEKLY_PAYDAY
    RAIL_BANK RAIL_BANK_SECRET_FILE RAIL_BANK_URL RAIL_ISSUER RAIL_ISSUER_SECRET_FILE RAIL_ISSUER_URL RAIL_MAKER`,

  "Only the markets of our own that we had before ask for it. The exchange's markets do not read it.": `TRADE_FUTURES_ENABLED`,

  "The chart feed has no second source, and the beta's is made up.": `TRADE_CHART_FEED_FALLBACK_SOURCES`,

  'A bot of ours at Telegram says its own name, and we ask it for what came instead of being called.': `NOTIFY_TELEGRAM_BOT_NAME NOTIFY_TELEGRAM_WEBHOOK_SECRET`,

  "A list of known passwords has to be found first. The beta's holds one made-up line.": `IDENTITY_BREACHED_PASSWORDS_FILE`,

  'Our support desk has no groups and no staff yet.': `SUPPORT_ALL_GROUPS_ROLES SUPPORT_FRAUD_GROUP`,

  'A lost server comes back by tooling/host/host.mjs, and not by the console.': `OPS_RESTORE_ARCHIVE_URL OPS_RESTORE_TARGET`,

  'Left out, it is the network the wallets live on. Which one the real exchange wants is settled with its adapter.': `
    PROTOCOL_VENUE_CHAIN_ID`,
};

/** Every name above with its reason. */
export const reasons = new Map(
  Object.entries(LEFT_BLANK).flatMap(([why, names]) =>
    names
      .trim()
      .split(/\s+/)
      .map((name) => [name, why]),
  ),
);
