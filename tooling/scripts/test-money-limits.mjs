// The beta holds TEST money only, so nobody there waits or meets a limit that only protects real money (project-state
// decision PR #5549). The stack behind a public link takes these values by itself; LOCAL_STACK_TEST_MONEY_LIMITS=off puts
// the ordinary ones back there, for the launch check.
// TEST values for that stack alone, never an owner decision or a default: the services keep every refusal, and one whose
// setting is blank still refuses by name.
const LOOSENED = Object.freeze({
  bank: {
    BANK_OFFRAMP_COOLING_HOURS: '0',
    BANK_SPACE_UNLOCK_WAIT_HOURS: '0',
    BANK_ADDRESS_BOOK_CAP: '1000',
    BANK_SPACE_LIMIT: '1000',
    BANK_DEPOSIT_ADDRESS_CAP: '1000',
    BANK_SHARED_POT_INVITE_MINUTES: '10080',
    BANK_SHARED_POT_PEOPLE_CAP: '50',
  },
  identity: {
    IDENTITY_SELF_FREEZE_LIFT_WAIT_SECONDS: '0',
    IDENTITY_SECURITY_LOCK_UNLOCK_WAIT_SECONDS: '0',
    IDENTITY_API_KEYS_MAX_BY_TIER: 'none=100,basic=100,full=100,institutional=100',
    IDENTITY_PORTFOLIO_KEYS_MAX: '100',
    IDENTITY_MAX_SUB_ACCOUNTS: '100',
    IDENTITY_STREAM_TOKEN_TTL_SECONDS: '3600',
    IDENTITY_HANDLE_CHANGE_MAX: '100',
    IDENTITY_RECEIVE_CONTACT_MAX: '20',
    IDENTITY_KYC_MAX_DENIALS: '1000',
    IDENTITY_WATCHLIST_LIST_CAP: '20',
    IDENTITY_WATCHLIST_SYMBOL_CAP: '1000',
    IDENTITY_SAVED_SCREEN_CAP: '50',
    IDENTITY_DESK_LAYOUT_CAP: '100',
  },
  trade: {
    TRADE_MARKET_SPREAD_LIMIT_BPS: '1000',
    TRADE_AGENT_ACCOUNT_CEILING: '100000',
    TRADE_AGENT_MAX_ORDER_NOTIONAL: '100000',
    TRADE_AGENT_MAX_DAILY_LOSS: '100000',
    TRADE_AGENT_MAX_LEVERAGE: '50',
    TRADE_AGENT_MARKETS: 'BTC-USDC,ETH-USDC,HYPE-USDC,BTC-PERP,ETH-PERP,SOL-PERP,HYPE-PERP',
    TRADE_SIGNAL_MAX_ALERT_AGE_SECONDS: '300',
    TRADE_RECURRING_TOPUP_CAP: '{"USDC":"100000"}',
    TRADE_BOTS_WITHDRAW_DAILY_CAP: '{"USDT":"100000","USDC":"100000"}',
  },
  agents: {
    AGENTS_OWN_TOKEN_LIFETIME_MINUTES: '43200',
    AGENTS_APPROVAL_TTL_SECONDS: '86400',
    AGENTS_SCHEDULE_DAILY_LIMIT: '1000',
  },
  notify: {
    NOTIFY_ALERT_MAX_ACTIVE_PRICE: '1000',
    NOTIFY_ALERT_BURST_MAX_TRIGGERS: '100',
  },
  p2p: {
    P2P_ESCROW_DEADLINE_SECONDS: '1800',
    P2P_PAYMENT_DEADLINE_SECONDS: '1800',
    P2P_BUYER_CANCEL_LIMIT: '1000',
    P2P_ACTIVE_ORDER_CAP: '1000',
    P2P_OFFER_EDITS_PER_DAY: '1000',
  },
  support: {
    SUPPORT_FEEDBACK_RATE_LIMIT: '1000',
    SUPPORT_GUEST_RATE_LIMIT: '1000',
  },
});

/** The developer pages of a stack behind a public link say what is true of that stack, where the owner's own words are still blank. */
function developerPages(publicOrigin) {
  if (!publicOrigin) return {};
  const host = new URL(publicOrigin).host;
  return {
    TRADE_DEVELOPER_HOSTS: JSON.stringify({ rest: { production: host } }),
    TRADE_DEVELOPER_REGIONAL_RULE: 'This beta has one address for every region. It asks for the login of the beta before it answers.',
    TRADE_DEVELOPER_BOT_POLICY:
      'This beta uses test money. A bot may trade here with an API key that has the Trade permission, once the owner of the wallet has signed its trading permission, and within the rate limits shown on the limits page.',
  };
}

export function testMoneyLimits(service, publicOrigin, env = process.env) {
  const raw = env.LOCAL_STACK_TEST_MONEY_LIMITS ?? '';
  if (raw !== '' && raw !== 'on' && raw !== 'off') throw new Error(`LOCAL_STACK_TEST_MONEY_LIMITS must be on or off, not "${raw}"`);
  const loosened = raw === '' ? Boolean(publicOrigin) : raw === 'on';
  if (!loosened) return {};
  return { ...LOOSENED[service], ...(service === 'trade' ? developerPages(publicOrigin) : {}) };
}
