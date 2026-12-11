import { betaAccess, betaHides, betaRooms, betaRow, betaShownHref, type BetaAccess, type BetaNeed } from './beta-volt';
import { hasPattern, matchPath } from './path-match';
import { bankFeatures } from './rooms/money';
import type { WaitsFor } from './waits-for-copy';

/**
 * One row per feature that is still to be confirmed live (UI-SPEC 3.4), with the reason and what unlocks it.
 * Founder order 2026-10-17: nothing in the customer app is hidden. A `blocked` row is reachable and linked from the
 * menus, Home actions, More and search like any other; its own screen shows the honest refusal or empty state, and the
 * reason and unlock here are what `/dev/features` lists. A row becomes `live` only when its screen loads real data on
 * the local stack with no refusal; whoever flips it writes the evidence in the pull request.
 *
 * `hidden` stays as a mechanism (the lookups below, and every `isHiddenPath` consumer, still honour it) but no row uses
 * it, and no build but the beta's redirects a hidden path: a Docker build behaves exactly like `vite dev`.
 *
 * The beta's build alone (owner decision, 23 Nov 2026: "Hide unfinished screens from the beta's menus") also drops from
 * its menus, lists and links each `blocked` row's rooms and each row whose `needs` the signed-in account lacks
 * (`betaOffFeatureFor`), and sends the address of a `blocked` row's customer room to the nearest room it shows (a page
 * that can't do anything yet is hidden until it works; `betaAddressRedirect`). A row's
 * `status` is its switch. The rooms keep their routes, and every other build shows them all.
 */
export type FeatureStatus = 'live' | 'blocked' | 'hidden';
export type FeatureTab = 'home' | 'money' | 'trade' | 'pay' | 'more' | 'person' | 'public';

export interface Feature {
  id: string;
  label: string;
  /**
   * Route patterns (`:param`, trailing `*`). Empty for a section or a switch with no route of its own. A pattern may end
   * in a query (`/trade/futures?open=account`): it then holds only a link or move that carries each of those pairs, so a
   * part of a room opened by its address (the desk's account sheet) is gated with the row while the room itself is not.
   */
  paths: readonly string[];
  /** Query strings that are also hidden, as `name=value`. */
  queries?: readonly string[];
  status: FeatureStatus;
  /** Shown in the dev ribbon, so it names the cause in plain words. */
  reason: string;
  /** What a blocked room waits for, in a customer's words, shown above the room; a row without it shows nothing there. A copy key, written in every language (`waits-for-copy.ts`). */
  waitsFor?: WaitsFor;
  unlock: string;
  /** The tab the feature belongs to (`tabHome` gives that tab's landing page). */
  tab: FeatureTab;
  /** Evidence for rows that were re-checked on the local stack. */
  checked?: string;
  /** What the signed-in account must have for the beta's menus to show the rooms (beta-volt.ts): a business account, the venue door on, or a venue that offers staking or vaults. */
  needs?: BetaNeed;
}

// A business's own rooms. `/pay/checkout` is the merchant's checkout room; the payer opens it from a shared link, which
// the beta's menus rule never touches.
/** Where a person opens a business account: for someone who has none yet, so the beta's menus never ask for one. */
const businessOnboardingPaths = [
  '/pay/onboarding',
  '/pay/onboarding/business',
  '/pay/onboarding/verification',
  '/pay/onboarding/go-live',
  '/identbusiness',
];
const businessPaySlugs = [
  'checkout',
  'refunds',
  'refunds/new',
  'refunds/:refundId',
  'merchant',
  'money',
  'money/activity',
  'links',
  'links/new',
  'links/:linkId',
  'payments',
  'customers',
  'payouts',
  'settlements',
  'disputes',
  'network',
  'permissions',
  'conversion',
  'conversion/new',
  'conversion/:orderId',
  'compliance',
  'settings',
  'settings/profile',
  'settings/team',
  'settings/notifications',
  'invoices',
  'invoices/:invoiceId',
  'subscriptions',
  'subscriptions/new',
  'subscriptions/:subscriptionId',
  'reports',
  'reports/exports',
  'developer',
  'developer/keys',
  'developer/signing',
  'developer/webhooks',
  'developer/webhooks/:endpointId',
  'developer/deliveries',
  'team',
  'exports',
  'notifications',
  'approvals',
  'pricing',
  'limits',
  'payouts/new',
  'payouts/destinations',
  'analytics',
  'analytics/fees',
  'settings/security',
  'activity',
  'invoices/new',
  'products',
  'products/new',
  'products/import',
  'settings/stores',
  'products/:productId',
  'developer/sandbox',
  'developer/docs',
  'network/:childId',
  'disputes/:disputeId',
  'customers/:customerRef',
  'payments/:paymentId',
  'settlements/:settlementId',
  'payouts/:payoutId',
] as const;

export const features: readonly Feature[] = [
  {
    id: 'deposit',
    label: 'Deposit',
    paths: ['/uc/recharge'],
    status: 'blocked',
    reason: 'Custody is not connected',
    unlock: 'deposit address endpoint (U10) + custody',
    tab: 'money',
  },
  {
    id: 'withdraw',
    label: 'Withdraw',
    paths: ['/uc/withdraw', '/uc/withdraw/address', '/uc/withdraw/approvals', '/uc/withdraw/allowlist', '/approveAddress'],
    status: 'blocked',
    reason: 'Custody withdrawal is not connected',
    unlock: 'custody contract',
    waitsFor: 'custody withdrawals to be connected',
    tab: 'money',
  },
  {
    id: 'supported-assets',
    label: 'Supported assets',
    paths: ['/uc/assets'],
    status: 'live',
    reason: 'svc-ledger’s asset registry through svc-bank, proven on main',
    unlock: 'already live',
    tab: 'money',
    checked: 'Real-app journeys run 11655, J-wallet-01 #5',
  },
  {
    id: 'repeat-buy',
    label: 'Repeat buy',
    paths: ['/portfolio/:asset/repeat-buy'],
    status: 'blocked',
    reason: 'Scheduled transfers are off locally',
    unlock: 'scheduler flag + review',
    waitsFor: 'scheduled transfers, which are switched off',
    tab: 'money',
  },
  // The Bank's rows: their one table is in rooms/money.ts.
  ...bankFeatures,
  {
    id: 'margin-futures-options',
    label: 'Options',
    paths: ['/trade/options'],
    status: 'blocked',
    reason: 'Contracts or flags not live',
    unlock: 'per contract',
    waitsFor: 'published settlement rules for live option orders',
    tab: 'trade',
  },
  {
    id: 'copy',
    label: 'Copy trading',
    paths: ['/trade/copy'],
    status: 'blocked',
    reason:
      'The leader fee share and the list of countries where copy trading is allowed are not approved, so the service refuses every new follow',
    unlock: 'Approval of the leader fee share and of the country list',
    waitsFor: 'approval of the leader fee share and of the countries where copy trading is allowed',
    tab: 'trade',
  },
  {
    id: 'bots',
    label: 'Bots',
    paths: ['/trade/bots'],
    status: 'live',
    reason: 'Catalogue, set-up and controls load real data through svc-trade',
    unlock: 'already live',
    tab: 'trade',
    checked:
      '2026-10-17, local stack as the TEST account: every bot room and action walked to a result or a typed refusal (TRCOPY receipt).',
  },
  {
    id: 'execution-quote',
    label: 'Execution, Quote desk',
    paths: ['/execution', '/otc', '/otc/*'],
    status: 'blocked',
    reason: 'Not a first-release customer path',
    unlock: 'per contract',
    waitsFor: 'a later release: scheduled execution and the quote desk are not part of the first one',
    tab: 'trade',
  },
  {
    id: 'buy-flow',
    label: 'Buy and sell (instant)',
    paths: ['/trade/buy'],
    status: 'live',
    reason: 'M2 Buy card (B8) places a market order on the live USDT/USDC market through svc-trade',
    unlock: 'already live',
    tab: 'trade',
    checked:
      '2026-10-14, local stack as test_friend: bought $10 of BTC (0.00015 BTC filled through the ledger); Opus money review PASS at 48826285c.',
  },
  {
    id: 'convert-flow',
    label: 'Convert',
    paths: ['/trade/convert'],
    status: 'live',
    reason: 'M2 Convert card (B8) quotes and settles through svc-trade convert',
    unlock: 'already live',
    tab: 'trade',
    checked: '2026-10-14, local stack as test_friend: converted 10 USDT to 0.0038 ETH; Opus money review PASS at 48826285c.',
  },
  {
    id: 'coin-page',
    label: 'Coin page',
    paths: ['/coin/:asset', '/portfolio/:asset'],
    status: 'live',
    reason: 'M3 coin page (B13) reads the ticker, candles, balance and fills',
    unlock: 'already live',
    tab: 'trade',
    checked: '2026-10-14, local stack as test_friend: Home coin card to /coin/BTC, price, chart, ranges and Buy card.',
  },
  {
    id: 'simulated-markets',
    label: 'Simulated markets',
    paths: [],
    queries: ['simulated=true'],
    status: 'blocked',
    reason: 'No paper market is published',
    unlock: 'publish a paper market',
    tab: 'trade',
  },
  {
    id: 'request-bills-global',
    label: 'Request, Bill pay, Send globally',
    paths: ['/pay/request', '/pay/bills', '/pay/global'],
    status: 'blocked',
    reason:
      'Request makes payment links on this device and has no service behind it; Bill pay has no biller network and Send globally has no live rate, so both show their steps with the controls off',
    unlock: 'the request service (PP-send-request-12), the bills rail (PP-send-request-19) and the cross-border rail (PP-send-request-21)',
    waitsFor: 'connected services for payment requests, bill pay and sending abroad',
    tab: 'pay',
  },
  {
    id: 'pay-request-detail',
    label: 'Request detail and payment link',
    paths: ['/pay/request/:requestId', '/pay/l/:linkId'],
    status: 'blocked',
    reason:
      'A request made on this device shows its details; no service tracks it, so it cannot be paid, rejected or expire, and a link from someone else names no payee the app can read',
    unlock: 'the request service (PP-send-request-12)',
    tab: 'pay',
  },
  {
    id: 'pay-scheduled-preferences',
    label: 'Scheduled payments and Pay preferences',
    paths: ['/pay/scheduled', '/pay/preferences'],
    status: 'blocked',
    reason: 'No service stores a scheduled payment or a pay preference, so the controls are off',
    unlock: 'funding and scheduling preferences (PP-send-request-06)',
    tab: 'pay',
  },
  {
    id: 'pay-contacts',
    label: 'Contacts, groups and pools',
    paths: ['/pay/contacts', '/pay/contacts/groups/:groupId', '/pay/contacts/pools/:poolId'],
    status: 'blocked',
    reason: 'People paid from this device are listed; saved contacts, groups and pools are not stored by any service',
    unlock: 'contacts, groups and pools (PP-send-request-04 and PP-send-request-15)',
    tab: 'pay',
  },
  {
    id: 'pay-payment-detail',
    label: 'Payment detail',
    paths: ['/pay/history/:transferId'],
    status: 'blocked',
    reason: 'A payment in the latest activity shows its details and receipt; reporting a problem is not connected',
    unlock: 'the case desk (PP-disputes-safety-22)',
    tab: 'pay',
  },
  {
    id: 'pay-claim',
    label: 'Claim a payment',
    paths: ['/pay/claim/:token'],
    status: 'blocked',
    reason: 'Sending to someone without an account is not connected, so nothing can be claimed',
    unlock: 'unclaimed sends (PP-send-request-08)',
    tab: 'pay',
  },
  {
    id: 'pay-cases',
    label: 'Payment cases',
    paths: ['/pay/cases', '/pay/cases/:caseId'],
    status: 'blocked',
    reason: 'The case desk is not connected, so a case cannot be opened or read',
    unlock: 'the case desk (PP-disputes-safety-22)',
    tab: 'pay',
  },
  {
    id: 'pay-terms',
    label: 'Send limits and fees',
    paths: ['/pay/send/limits', '/pay/fees'],
    status: 'blocked',
    reason: 'No send limit or fee is published, so none is shown',
    unlock: 'published personal transfer terms (PP-send-request-07)',
    tab: 'pay',
  },
  {
    id: 'pay-scan',
    label: 'Scan to pay',
    paths: ['/pay/scan'],
    status: 'blocked',
    reason: "Scan to pay reads a person's pay code from the camera or an image and opens Send; shop and in-store codes are not read",
    unlock: 'shop and in-store codes, then a proof run of this room (PP-send-request-11)',
    tab: 'pay',
  },
  {
    id: 'pay-bill-detail',
    label: 'Bill detail',
    paths: ['/pay/bills/invoices/:invoiceId'],
    status: 'blocked',
    reason: 'There is no biller network, so a bill cannot be read or paid',
    unlock: 'the bills rail (PP-send-request-19)',
    tab: 'pay',
  },
  {
    id: 'developer-apps',
    label: 'Registered apps',
    paths: ['/developers/apps'],
    status: 'live',
    reason:
      "A developer registers an app, reads its status and changes a server app's secret through svc-identity; while the owner has not published the token lifetimes the room says so (oauth.lifetime_unset) and no app can sign a person in.",
    unlock: 'already live',
    tab: 'person',
    checked:
      'apps.render.test.tsx: registration, the one-time secret and the oauth.lifetime_unset notice; J-cex-spot-15 #1 opens it (issue 11177)',
  },
  {
    id: 'oauth-apps',
    label: 'App sign-in',
    paths: ['/oauth/authorize'],
    status: 'blocked',
    reason:
      'oauth.lifetime_unset: the owner has not published the authorisation code and access token lifetimes, so no app can sign a person in and no token is issued',
    unlock:
      'publish OAUTH_CODE_TTL_SECONDS and OAUTH_ACCESS_TOKEN_TTL_SECONDS, and add the token check to the services that will accept an app token',
    tab: 'person',
  },
  {
    id: 'developer-permissions',
    label: 'API permissions reference',
    paths: ['/developers/permissions'],
    status: 'live',
    reason: 'Published permission-to-endpoint table from the exchange contract, proven on main',
    unlock: 'already live',
    tab: 'public',
    checked: 'Real-app journeys run 11739, J-developer-03 #7',
  },
  {
    id: 'developer-idempotency',
    label: 'Idempotent order placement',
    paths: ['/developers/idempotency'],
    status: 'live',
    reason: 'Published API idempotency, retry and cursor pagination rules, proven on main',
    unlock: 'already live',
    tab: 'public',
    checked: 'Real-app journeys run 11739, J-developer-05 #5',
  },
  {
    id: 'developer-portal',
    label: 'Developer portal',
    paths: ['/developers', '/developers/*'],
    status: 'live',
    reason:
      'The portal reads the published hosts, terms and bot policy from svc-trade (developer-portal-rest.ts): a blank owner setting reads not set and refuses with its typed code. A section whose page is not written shows the slice it waits for.',
    unlock: 'already live',
    tab: 'public',
    checked:
      'Real-app journeys run 12722 on main (2026-11-27): J-developer-01 #1 to #7 and J-cex-spot-15 #1 to #4, #6 and #7 passed. /developers/apps has its own developer-apps row.',
  },
  {
    id: 'trade-news-calendar',
    label: 'News and economic calendar',
    paths: ['/trade/news', '/trade/calendar'],
    status: 'blocked',
    reason: 'feed.news: no news data feed is connected and no content store is mounted',
    unlock: 'connect a news data vendor and mount the content store',
    tab: 'trade',
  },
  {
    id: 'p2p-contract-escrow',
    label: 'Person-to-person (contract escrow)',
    paths: ['/p2p', '/ctc', '/uc/order', '/p2p/orders', '/p2p/orders/*'],
    status: 'live',
    reason: 'Browsing offers and trading with contract escrow on /p2p and /uc/order run on svc-p2p and svc-protocol, proven on main',
    unlock: 'already live',
    tab: 'pay',
    checked: '2026-11-24, Real-app journeys run 11739 (J-p2p-21 #1 to #5 passed on the real stack with proof v2 FAITHFUL reads).',
  },
  {
    id: 'p2p',
    label: 'Person-to-person',
    paths: ['/uc/ad', '/uc/ad/*', '/p2p/access', '/p2p/methods', '/chat', '/checkuser'],
    status: 'blocked',
    reason: "Needs owner's instrument encryption provider",
    unlock: 'owner',
    waitsFor: 'a provider that encrypts your payment details',
    tab: 'pay',
  },
  {
    id: 'business-pay',
    label: 'Business Pay and business account',
    paths: businessPaySlugs.map((slug) => `/pay/${slug}`),
    status: 'live',
    needs: 'business',
    reason: 'The rooms open from the signed-in session: business access comes from merchant.myAccess, with no separate provider',
    unlock: 'already live',
    tab: 'pay',
    checked:
      '2026-10-22, real svc-pay on the local stack (apps/customer/tests/real-app/J-merchant-01.pw.mjs and, since 2026-10-29, the room walk in J-merchant-01-team.pw.mjs): a person with no business is led to setup, and the owner of a business whose verification has not started opens every /pay room from navigation with no refused read.',
  },
  {
    id: 'business-onboarding',
    label: 'Opening a business account',
    paths: businessOnboardingPaths,
    status: 'live',
    reason: 'Setup opens from the signed-in session, as Business Pay does',
    unlock: 'already live',
    tab: 'pay',
    checked: 'as business-pay: J-merchant-01.pw.mjs leads a person with no business to setup.',
  },
  {
    id: 'user-venue',
    label: "Trading on the customer's own venue account",
    paths: ['/trade/account', '/trade/futures?open=account', '/trade/positions', '/uc/trading-permissions', '/fees'],
    status: 'live',
    needs: 'venue',
    reason:
      "The rooms read svc-trade's user-venue door (/api/v1/venue/status); with TRADE_USER_VENUE_URL unset it answers off and each room says so",
    unlock: 'already live where the door is on',
    tab: 'trade',
  },
  {
    id: 'user-venue-staking',
    label: "Staking on the customer's own venue account",
    paths: ['/trade/staking'],
    status: 'live',
    needs: 'staking',
    reason: "The room reads the venue's own staking terms (/api/v1/venue/staking); a venue that offers none refuses not_offered",
    unlock: 'already live where the door is on and the venue offers staking',
    tab: 'trade',
  },
  {
    id: 'user-venue-vaults',
    label: "Vaults on the customer's own venue account",
    paths: ['/trade/vaults'],
    status: 'live',
    needs: 'vaults',
    reason: "The room reads the venue's own vault list (/api/v1/venue/vaults); a venue that offers none refuses not_offered",
    unlock: 'already live where the door is on and the venue offers vaults',
    tab: 'trade',
  },
  {
    id: 'agents',
    label: 'Agents',
    paths: ['/agents', '/agents/new', '/agents/connect', '/agents/:agentId'],
    status: 'live',
    reason:
      'The agents catalogue, builder, outside-assistant connect and own-agent rooms run on svc-agents and svc-trade from the signed-in session',
    unlock: 'already live',
    tab: 'more',
    checked:
      '2026-11-24, Real-app journeys run 11600 (J-agents-08 #1 to #7) and run 11739 (J-agents-21 #1 to #19 passed on the real stack with proof v2 FAITHFUL and SHOWN pictures).',
  },
  {
    id: 'quant',
    label: 'Algo dev',
    paths: [
      '/quant',
      '/quant/sandbox',
      '/quant/strategies',
      '/quant/strategies/:strategyId',
      '/quant/studio',
      '/quant/shared',
      '/quant/shared/:strategyId',
      '/quant/library',
      '/quant/library/:listingId',
      '/quant/live',
      '/quant/live/:runId',
      '/quant/limits',
      '/quant/data',
      '/quant/backtest',
      '/quant/editor',
      '/quant/tester',
      '/quant/optimise',
    ],
    status: 'blocked',
    reason: 'Not a first-release customer path, or service/data not ready',
    unlock: 'per feature',
    waitsFor: 'a later release: algo trading is not part of the first one',
    tab: 'more',
  },
  {
    // The redesign's S24: Learn and the lesson its cards open, so the beta's More offers it.
    id: 'learn',
    label: 'Learn and its lessons',
    paths: ['/learn', '/academy/:slug'],
    status: 'live',
    reason: 'Learn lists the courses svc-academy publishes, and each card opens its lesson in the reader',
    unlock: 'already live',
    tab: 'more',
    checked:
      '2026-12-07, Real-app journeys run 47815523742 on main 10d700d6a: learn.pw.mjs signed up, listed the stack’s published courses on /learn and opened a lesson at /academy/:slug.',
  },
  {
    id: 'more-rooms',
    label: 'Academy, Agents extras, Launch, Market, Prediction, Token, Blueprint, Campaigns',
    paths: [
      '/academy',
      '/academy/learning',
      '/academy/certificates',
      '/academy/rooms',
      '/academy/videos',
      '/academy/programmes',
      '/academy/progress',
      '/academy/learning/course/:slug',
      '/academy/learning/course/:slug/assignment/:itemId',
      '/agents/team',
      '/agents/approvals',
      '/agents/runs/:runId',
      '/launch',
      '/market',
      '/market/mine',
      '/market/strategy',
      '/predict',
      '/predict/positions',
      '/predict/settings',
      '/predict/:marketId',
      '/market/purchases',
      '/market/:listingId',
      '/launch/new',
      '/launch/check',
      '/launch/requirements',
      '/launch/mine',
      '/launch/:projectId',
      '/token',
      '/token/governance',
      '/token/economy',
      '/token/burn',
      '/token/governance/:proposalId',
      '/blueprint',
      '/blueprint/crew',
      '/blueprint/shared/:cardId',
      '/predict/*',
      '/market/*',
      '/launch/*',
      '/token/*',
      '/blueprint/*',
      '/campaigns',
      '/campaigns/drops',
      '/campaigns/mine',
      '/campaigns/:campaignId',
      '/uc/innovation/myorders',
    ],
    status: 'blocked',
    reason: 'Not a first-release customer path, or service/data not ready',
    unlock: 'per feature',
    tab: 'more',
  },
  {
    id: 'mining',
    label: 'Mining',
    paths: ['/mining', '/mining/workers', '/mining/shares', '/mining/rewards', '/mining/status', '/mining/workers/:workerId', '/mining/*'],
    status: 'blocked',
    reason: "Its main action, connecting a rig to the pool, can't finish: the beta does not run the mining pool service",
    unlock: 'the beta runs the mining pool service and a rig connects there',
    tab: 'more',
  },
  {
    id: 'promotions-dividends',
    label: 'Promotions, Invitations, Dividends',
    paths: [
      '/uc/promotion',
      '/uc/promotion/mycards',
      '/uc/promotion/mypromotion',
      '/uc/promotion/points',
      '/uc/promotion/perks',
      '/uc/invitingmining',
      '/uc/paydividends',
    ],
    status: 'blocked',
    reason: 'Not redesigned / no contract',
    unlock: 'redesign later',
    tab: 'person',
  },
  {
    id: 'strategy-subaccounts',
    label: 'Strategy subaccounts (section of Account)',
    paths: [],
    status: 'blocked',
    reason: 'Not a first-release customer path',
    unlock: 'Copy trading and bots go live',
    tab: 'person',
  },
  {
    id: 'notices',
    label: 'Notices',
    paths: ['/notice', '/notice/:id', '/announcement', '/announcement/:id'],
    status: 'live',
    reason: 'svc-notify serves published notices on /notice and /notice/:id (with /announcement aliases), proven on main',
    unlock: 'already live',
    tab: 'public',
    checked:
      '2026-11-24, Real-app journeys run 11739 (J-cex-spot-10 #10 passed on the real stack with proof v2 FAITHFUL and SHOWN picture).',
  },
  {
    id: 'public-extras',
    label: 'Lab, App, Partner',
    paths: ['/lab', '/lab/detail/:id', '/bzb', '/app', '/partner'],
    status: 'blocked',
    reason: 'No service behind them; what the Lab holds is an owner decision',
    unlock: 'per feature; the Lab when the owner records what it holds',
    tab: 'public',
  },
  {
    id: 'official-channels',
    label: 'Official channels and scam guides',
    paths: ['/help/official-channels'],
    status: 'live',
    reason:
      'svc-support serves the published official channel list (and an honest unpublished state when blank) alongside the scam guides on /help/official-channels',
    unlock: 'already live',
    tab: 'public',
    checked: '2026-11-24, Real-app journeys run 11739 (J-identity-13 #1 passed on the real stack with proof v2 FAITHFUL).',
  },
  {
    id: 'platform-status',
    label: 'Platform status',
    paths: ['/status'],
    status: 'live',
    reason:
      "svc-notify serves the founders' status components and maintenance notices, and each market's trading mode is its own reported state; with no components set the page says so and shows no overall status",
    unlock: 'already live',
    tab: 'public',
    checked:
      '2026-11-27, Real-app journeys run 12722 on main (J-cex-spot-14 #2, #3, #4 and #5 passed on the real stack; their only hidden path was /status).',
  },
  {
    id: 'security-page',
    label: 'Security page',
    paths: ['/security'],
    status: 'blocked',
    reason:
      'Off until the owner approves its public text (NOTIFY_SECURITY_PAGE_ON), so the page says it is not published; once on, it lists only the protections whose live check passes, and no check reports yet',
    unlock: 'the owner approves the page text and turns it on, and each protection’s check reports its reading',
    tab: 'public',
  },
  {
    id: 'owner-blank-pages',
    label: 'Trading rulebook and support chat',
    paths: ['/rulebook', '/support/chat'],
    status: 'blocked',
    reason: 'Owner values not set: the published rulebook and support hours, so each page says it is blank or shows TEST text',
    unlock: 'the owner publishes the rulebook and sets support hours',
    tab: 'public',
  },
  {
    id: 'mule-policy',
    label: 'Money mule policy',
    paths: ['/help/mule-policy'],
    status: 'live',
    reason:
      "svc-support serves the owner's mule policy (support.safety.mulePolicy); with none published the page says so in place of any words of ours, and its ways to report a mule or a scam work either way",
    unlock: 'already live',
    tab: 'public',
    checked:
      "2026-11-30, Real-app journeys run 14417 on main (J-support-public-20 #6 opened it and followed its Contact support link; J-bank-18 #3 checks the owner's wording and the not-published notice).",
  },
  {
    id: 'chain-protocol',
    label: 'INTACHAIN explorer and the Protocol room',
    paths: ['/chain', '/chain/*', '/protocol', '/protocol/*'],
    status: 'blocked',
    reason:
      'Every action in these rooms carries a standing blocker (features/protocol/blockers.ts roomStandingBlockers: no chain service, no bridge service, not audited), so each room only reads a test network and says it is not launched',
    unlock: 'INTACHAIN runs its chain service and the external audit is published',
    tab: 'public',
  },
  {
    id: 'help-support',
    label: 'Help and Support',
    paths: [
      '/help',
      '/helplist',
      '/helpdetail',
      '/help/category/:id',
      '/help/section/:id',
      '/support',
      '/support/new',
      '/support/tickets',
      '/support/tickets/:ticketId',
      '/support/guest/verify',
      '/support/guest/request',
    ],
    status: 'live',
    reason: 'svc-support answers on the local stack',
    unlock: 'already live',
    tab: 'more',
    checked:
      '2026-10-13, local stack edge 127.0.0.1:14500 as test_friend: support.searchKb 200 with seeded articles (also 200 signed out), support.listMine 200 (empty list).',
  },
  {
    id: 'notifications',
    label: 'Notifications',
    paths: ['/notifications'],
    status: 'live',
    reason: 'svc-notify answers on the local stack',
    unlock: 'already live',
    tab: 'person',
    checked:
      '2026-10-13, local stack edge 127.0.0.1:14500 as test_friend: notify.list 200 with a real notification, notify.channels 200, notify.mutePrefs 200, notify.targets 200 (empty).',
  },
  {
    id: 'passkeys',
    label: 'Passkeys (section of Security)',
    paths: [],
    status: 'live',
    reason: 'WebAuthn is on in the local stack (relying party localhost)',
    unlock: 'already live',
    tab: 'person',
    checked:
      '2026-10-14, local stack: svc-identity runs WEBAUTHN_ENABLED=true with relying-party ID localhost (tooling/scripts/local-test-stack.mjs), open the app on http://localhost:3210; the founder tests the Touch ID enrolment there.',
  },
  {
    id: 'pro-mode-switch',
    label: 'Simple / Pro switch',
    paths: [],
    status: 'live',
    reason: 'Pro screens landed in M2',
    unlock: 'already live',
    tab: 'home',
  },
];

export function featureById(id: string): Feature | undefined {
  return features.find((feature) => feature.id === id);
}
export function isFeatureLive(id: string): boolean {
  return featureById(id)?.status === 'live';
}

/** An app href's path and its query, without its hash: `/trade/futures?open=account#x` to that path and `open=account`. */
function splitHref(href: string): [path: string, search: string] {
  const [path = '', search = ''] = href.split('#')[0]!.split('?');
  return [path, search];
}
function pathMatches(pattern: string, path: string): boolean {
  return pattern === path || (hasPattern(pattern) && matchPath(pattern, path) !== undefined);
}
/** Whether `pattern` holds `href`: its path matches, and a pattern with a query also needs each of its pairs in `href`'s. */
function patternMatches(pattern: string, href: string): boolean {
  const [want, wantQuery] = splitHref(pattern);
  const [path, search] = splitHref(href);
  if (!pathMatches(want, path)) return false;
  const query = new URLSearchParams(search);
  return [...new URLSearchParams(wantQuery)].every(([name, value]) => query.getAll(name).includes(value));
}

/** The hidden feature that owns `path` (and `search`, for hidden query strings), if any. */
export function hiddenFeatureFor(path: string, search = ''): Feature | undefined {
  const query = new URLSearchParams(search);
  const href = search ? `${path}?${search.replace(/^\?/, '')}` : path;
  return features.find(
    (feature) =>
      feature.status === 'hidden' &&
      (feature.paths.some((pattern) => patternMatches(pattern, href)) ||
        (feature.queries ?? []).some((pair) => {
          const [name = '', value = ''] = pair.split('=');
          return query.get(name) === value;
        })),
  );
}
/**
 * In the beta's build only, the row that keeps `href` (a path, with or without its query) out of the menus: one switched
 * off (`blocked`), or one whose `needs` the signed-in account lacks. A room comes back by itself when its row goes live or
 * the account gains what it needs.
 */
export function betaOffFeatureFor(href: string, access = betaAccess()): Feature | undefined {
  if (!betaRooms()) return undefined;
  const off = (feature: Feature) => feature.status === 'blocked' || (feature.needs !== undefined && !access[feature.needs]);
  const byQuery = features.find(
    (feature) => off(feature) && feature.paths.some((pattern) => pattern.includes('?') && patternMatches(pattern, href)),
  );
  if (byQuery) return byQuery;
  const [path] = splitHref(href);
  // An exact live row (such as /developers/permissions or /developers/idempotency inside /developers/*) takes precedence over a broader blocked wildcard.
  if (
    features.some(
      (feature) =>
        feature.status === 'live' &&
        (feature.needs === undefined || access[feature.needs]) &&
        feature.paths.some((pattern) => pattern === path),
    )
  )
    return undefined;
  return features.find(
    (feature) => off(feature) && feature.paths.some((pattern) => !pattern.includes('?') && patternMatches(pattern, path)),
  );
}
export function blockedFeatureFor(path: string): Feature | undefined {
  if (features.some((feature) => feature.status === 'live' && feature.paths.includes(path))) return undefined;
  return features.find((feature) => feature.status === 'blocked' && feature.paths.some((pattern) => patternMatches(pattern, path)));
}
/**
 * In the beta's build only, whether the beta leaves `href` (a path, with or without its query) out: a room not yet in Volt,
 * switched off, or not the account's, or a part of a room a row gates by its query. The one test for the menus
 * (isHiddenPath), every drawn link (beta-links.ts) and every move in code (location.ts).
 */
export function betaHidden(href: string): boolean {
  return betaHides(splitHref(href)[0]) || betaOffFeatureFor(href) !== undefined;
}
/** Every need met: what an address may open whatever the account turns out to hold (its answer can come after the first render). */
const EVERY_NEED: BetaAccess = { business: true, venue: true, staking: true, vaults: true };
/**
 * In the beta's build only, whether the beta keeps `path` off for everyone: a customer room not yet in Volt, or one whose
 * row is switched off (`blocked`). A row the account may lack (`needs`) is not counted, so a deep link never leaves before
 * the account's answer comes; nor are the rooms the beta never hides (sign-in, the public pages, the team's).
 */
function betaSwitchedOff(path: string): boolean {
  return betaRow(path) !== undefined && (betaHides(path) || betaOffFeatureFor(path, EVERY_NEED) !== undefined);
}
/**
 * In the beta's build only, where the address of a room the beta keeps off sends the person (App.tsx): the nearest parent
 * room it shows, else Home (betaShownHref), never a dead end. Undefined when the room opens, and in every other build.
 */
export function betaAddressRedirect(path: string): string | undefined {
  return betaSwitchedOff(path) ? betaShownHref(path, undefined, betaSwitchedOff) : undefined;
}
/** Hidden by a feature row, or, in the beta's build only, by betaHidden. `href` is a path, with or without its query. */
export function isHiddenPath(href: string): boolean {
  const [path, search] = splitHref(href);
  return hiddenFeatureFor(path, search) !== undefined || betaHidden(href);
}

const tabHomes: Record<FeatureTab, string> = {
  home: '/home',
  money: '/money',
  trade: '/trade',
  pay: '/pay',
  more: '/more',
  person: '/more',
  public: '/',
};
/** The landing page of a feature's tab. */
export function tabHome(feature: Feature): string {
  return tabHomes[feature.tab];
}

/** Dev builds (`vite dev`, or a `VITE_LOCAL_TEST` bundle) show the blocker ribbon and `/dev/features`; they open the same screens as every other build. */
export function isDevBuild(): boolean {
  return Boolean(import.meta.env.DEV) || import.meta.env.VITE_LOCAL_TEST === '1';
}
