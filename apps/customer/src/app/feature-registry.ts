import { betaAccess, betaHides, betaRooms, type BetaNeed } from './beta-volt';
import { hasPattern, matchPath } from './path-match';

/**
 * One row per feature that is still to be confirmed live (UI-SPEC 3.4), with the reason and what unlocks it.
 * Founder order 2026-10-17: nothing in the customer app is hidden. A `blocked` row is reachable and linked from the
 * menus, Home actions, More and search like any other; its own screen shows the honest refusal or empty state, and the
 * reason and unlock here are what `/dev/features` lists. A row becomes `live` only when its screen loads real data on
 * the local stack with no refusal; whoever flips it writes the evidence in the pull request.
 *
 * `hidden` stays as a mechanism (the lookups below, and every `isHiddenPath` consumer, still honour it) but no row uses
 * it, and no build redirects a hidden path any more: a Docker build behaves exactly like `vite dev`.
 *
 * The beta's build alone (owner decision, 23 Nov 2026: "Hide unfinished screens from the beta's menus") also drops from
 * its menus, lists and links each `blocked` row's rooms and each row whose `needs` the signed-in account lacks
 * (`betaOffFeatureFor`); the rooms keep their routes, and every other build shows them all.
 */
export type FeatureStatus = 'live' | 'blocked' | 'hidden';
export type FeatureTab = 'home' | 'money' | 'trade' | 'pay' | 'more' | 'person' | 'public';

export interface Feature {
  id: string;
  label: string;
  /** Route patterns (`:param`, trailing `*`). Empty for a section or a switch with no route of its own. */
  paths: readonly string[];
  /** Query strings that are also hidden, as `name=value`. */
  queries?: readonly string[];
  status: FeatureStatus;
  /** Shown in the dev ribbon, so it names the cause in plain words. */
  reason: string;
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
    tab: 'money',
  },
  // Bank, one row per room (split 2026-10-23). A room is live once a Real-app journey proves it on the local stack;
  // the others stay blocked with the blocker their screen names.
  {
    id: 'bank-overview',
    label: 'Bank overview',
    paths: ['/bank'],
    status: 'live',
    reason: 'Terms, currencies, the profile in view and the room list load from svc-bank; account details name rail.bank in place',
    unlock: 'already live',
    tab: 'money',
    checked:
      'Real-app journeys run 39886483027 on main at dc30da1 (2026-10-23): J-bank-01 #1, #2, #3, #6 and #7 pass as a new TEST account (overview, terms, add and remove a currency, account details refusing with rail.bank, profile switch).',
  },
  {
    id: 'bank-spaces',
    label: 'Spaces',
    paths: ['/bank/spaces'],
    status: 'live',
    reason: 'Spaces list, create and the owner limit load from svc-bank',
    unlock: 'already live',
    tab: 'money',
    checked:
      'Real-app journeys run 39886483027 on main at dc30da1 (2026-10-23): J-bank-01 #4 creates a space and is refused at the TEST limit of 5.',
  },
  {
    id: 'bank-recovery-claim',
    label: 'Recovery claim',
    paths: ['/bank/recovery'],
    status: 'blocked',
    reason:
      'A named heir claims a dead owner’s free balances with the owner’s recovery keys once two staff confirm the death notice (RC-identity-08). Its journey step has not passed on main',
    unlock: 'J-identity-05 #7 (RC-identity-08) passing in the Real-app journeys run on main',
    tab: 'money',
  },
  {
    id: 'bank-direct-debits',
    label: 'Direct debits',
    paths: ['/bank/direct-debits'],
    status: 'blocked',
    reason: 'No direct debit scheme is connected (rail.bank); the scheme, failure fees and guarantee periods are owner decisions',
    unlock: 'an owner-chosen scheme, then J-bank-06 #4 passing against it',
    tab: 'money',
  },
  {
    id: 'bank-rules',
    label: 'Rules and notifications',
    paths: ['/bank/rules'],
    status: 'blocked',
    reason:
      'Rules that move money by themselves wait for owner-published terms (bank.rule_terms_unset). Reminders and failure notices reach the inbox through the notification service',
    unlock: 'J-bank-06 #6 passing on main',
    tab: 'money',
  },
  {
    id: 'bank-loan-apply',
    label: 'Apply for a loan',
    paths: ['/bank/loans/apply'],
    status: 'blocked',
    reason:
      'Rate tiers, the origination fee table and rules by jurisdiction are owner values: an unset fee refuses bank.loan_fee_unset and the page says not set; a published non-zero fee refuses bank.loan_fee_unwired',
    unlock: 'J-bank-09 #1 to #5 passing on main',
    tab: 'money',
  },
  {
    id: 'bank-loan-detail',
    label: 'Loan details',
    paths: ['/bank/loans/detail'],
    status: 'blocked',
    reason:
      "The payoff fee and how long a quote holds are owner values: unset, the quote refuses bank.loan_fee_unset or bank.loan_payoff_window_unset. The projection and statement are the bank's own reads",
    unlock: 'J-bank-11 #1 and #6 passing on main',
    tab: 'money',
  },
  {
    id: 'bank-salary',
    label: 'Salary',
    paths: ['/bank/salary'],
    status: 'blocked',
    reason:
      "Salary by direct deposit is rail.bank: the partner bank's account details and the payroll network's credits and reversals; with no network wired every salary read refuses rail.bank, and the reversal window is an owner value: blank, a reversal refuses bank.direct_deposit_reversal_window_unset",
    unlock: 'J-bank-30 passing on main',
    tab: 'money',
  },
  {
    id: 'bank-account',
    label: 'Your bank account',
    paths: ['/bank/account'],
    status: 'blocked',
    reason:
      "Onboarding, information requests, reviews, closure and data requests are the partner bank's; the owner's requirements, an answer's size cap and the reopen window are owner values: blank, each refuses with its own code",
    unlock: 'J-bank-17 #1 #2 #4 #5 #6 passing on main',
    tab: 'money',
  },
  {
    id: 'bank-limits',
    label: 'Limits, fees and plan',
    paths: ['/bank/limits'],
    status: 'blocked',
    reason:
      "Limits come from the bank's send quote and plans from the owner's table; a blank account fee table says not set, and a paid plan refuses bank.plan_fee_unwired until a plan-fee recipe exists",
    unlock: 'J-bank-16 #6 passing on main',
    tab: 'money',
  },
  {
    id: 'bank-statements',
    label: 'Statements and exports',
    paths: ['/bank/statements'],
    status: 'blocked',
    reason:
      'Statements, ledgers and trades are signed by svc-bank; a balance snapshot at a past date refuses bank.statement_balances_unavailable until the ledger offers a past-balance read, and background export jobs are not built',
    unlock: 'J-portfolio-11 passing on main',
    tab: 'money',
  },
  {
    id: 'bank-calendar',
    label: 'Money calendar',
    paths: ['/bank/calendar'],
    status: 'blocked',
    reason:
      'Loan products publish no repayment dates and no bill payment partner is connected, so those kinds show their reason instead of dates',
    unlock: 'published loan repayment dates and a bill partner, then J-bank-06 #5 passing with every kind dated',
    tab: 'money',
  },
  {
    id: 'bank-transfers',
    label: 'Bank transfers',
    paths: ['/bank/transfers'],
    status: 'live',
    reason: 'Moves between the person’s own spaces post through svc-bank and the ledger',
    unlock: 'already live',
    tab: 'money',
    checked:
      'Real-app journeys run 39886483027 on main at dc30da1 (2026-10-23): J-bank-01 #5 moves TEST 20 USDT from the main balance into a space, and a locked source is refused before any request.',
  },
  {
    id: 'bank-earn',
    label: 'Earn',
    paths: ['/bank/earn', '/bank/earn/pool'],
    status: 'live',
    reason: 'Earn pools and their rates come from svc-bank; on a test stack they are the labelled TEST pools of the TEST seed',
    unlock: 'already live',
    tab: 'money',
    checked:
      'Real-app journeys run 46289041521 on main at 1fffa44 (2026-11-29): J-bank-08 #1 opens Earn and compares the seeded TEST pools side by side with their rates, and J-bank-08 #2 to #8 open a pool, save, pay out and withdraw.',
  },
  {
    id: 'bank-loans',
    label: 'Loans',
    paths: ['/bank/loans'],
    status: 'blocked',
    reason:
      "Loan terms are set by operators; the TEST stack seeds labelled TEST products, which the room lists, but no journey proves this room yet: J-bank-09 #1 waits on the owner's rate tiers (BK-loan-02), and the loan risk sweep is switched off on the local stack",
    unlock: 'J-bank-09 #1 passing on main, then a proof run of this room',
    tab: 'money',
  },
  {
    id: 'bank-cards',
    label: 'Cards',
    paths: ['/bank/cards'],
    status: 'blocked',
    reason: 'No card issuer is connected (bank.no_card_issuer)',
    unlock: 'a card issuer, then a proof run of this room',
    tab: 'money',
  },
  {
    id: 'bank-card-order',
    label: 'Get a card',
    paths: ['/bank/cards/new'],
    status: 'blocked',
    reason:
      'Eligibility, card limits and cardholder terms are owner values (blank refuses bank.card_eligibility_unset); a real card needs rail.card and printing needs hardware, so cards here are simulation records',
    unlock: 'J-bank-13 #1 to #7 passing on main',
    tab: 'money',
  },
  {
    id: 'bank-add-money',
    label: 'Add money',
    paths: ['/bank/ramps/new'],
    status: 'live',
    reason: 'Card, bank pull and bank transfer purchases run through the configured pay-in partner',
    unlock: 'already live',
    tab: 'money',
    checked: 'Real-app journeys run 11655, J-wallet-01 #3 and J-bank-02 #1 to #7',
  },
  {
    id: 'bank-ramps',
    label: 'Add money and cash out',
    paths: ['/bank/ramps', '/bank/ramps/accounts', '/bank/ramps/cash-out'],
    status: 'blocked',
    reason:
      'No payment partner is connected (rail.bank, rail.card), so no linked bank account can be verified; J-bank-02 proves only the refused ending',
    unlock: 'a payment partner, then J-bank-02 and J-bank-03 passing with money credited and paid out',
    tab: 'money',
  },
  {
    id: 'bank-analytics',
    label: 'Bank analytics',
    paths: ['/bank/analytics'],
    status: 'blocked',
    reason: 'No Real-app journey proves this room',
    unlock: 'a proof run of this room, with the evidence',
    tab: 'money',
  },
  {
    id: 'bank-business',
    label: 'Business banking',
    paths: ['/bank/business'],
    status: 'blocked',
    reason: 'No Real-app journey proves this room; a business has no account of its own in this build (bank.company_account_unwired)',
    unlock: 'a proof run of this room, with the evidence',
    tab: 'money',
  },
  {
    id: 'bank-credit-previews',
    label: 'Credit previews',
    paths: [
      '/bank/loans/overdraft',
      '/bank/loans/personal',
      '/bank/loans/schedule',
      '/bank/cards/credit-card',
      '/bank/cards/credit',
      '/bank/business/loan',
    ],
    status: 'blocked',
    reason:
      'Overdraft, personal and business loans, credit cards and revolving credit are not offered: their engines are not built and need a licence INTAFACED does not hold, so the bank refuses every action with preview.engine_not_built',
    unlock: 'a lending licence and a built engine, then J-bank-12 passing on main with a real offer',
    tab: 'money',
  },
  {
    id: 'margin-futures-options',
    label: 'Options',
    paths: ['/trade/options'],
    status: 'blocked',
    reason: 'Contracts or flags not live',
    unlock: 'per contract',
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
    paths: ['/trade/account', '/trade/positions', '/uc/trading-permissions', '/fees'],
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
    id: 'more-rooms',
    label: 'Academy, Agents extras, Quant, Launch, Market, Prediction, Mining, Token, Blueprint, Campaigns',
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
      '/academy/:slug',
      '/agents/team',
      '/agents/approvals',
      '/agents/runs/:runId',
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
      '/mining',
      '/mining/workers',
      '/mining/shares',
      '/mining/rewards',
      '/mining/status',
      '/mining/workers/:workerId',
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
      '/mining/*',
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

function patternMatches(pattern: string, path: string): boolean {
  return pattern === path || (hasPattern(pattern) && matchPath(pattern, path) !== undefined);
}

/** The hidden feature that owns `path` (and `search`, for hidden query strings), if any. */
export function hiddenFeatureFor(path: string, search = ''): Feature | undefined {
  const query = new URLSearchParams(search);
  return features.find(
    (feature) =>
      feature.status === 'hidden' &&
      (feature.paths.some((pattern) => patternMatches(pattern, path)) ||
        (feature.queries ?? []).some((pair) => {
          const [name = '', value = ''] = pair.split('=');
          return query.get(name) === value;
        })),
  );
}
/**
 * In the beta's build only, the row that keeps `path` out of the menus: one switched off (`blocked`), or one whose `needs`
 * the signed-in account lacks. A room comes back by itself when its row goes live or the account gains what it needs.
 */
export function betaOffFeatureFor(path: string, access = betaAccess()): Feature | undefined {
  if (!betaRooms()) return undefined;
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
    (feature) =>
      (feature.status === 'blocked' || (feature.needs !== undefined && !access[feature.needs])) &&
      feature.paths.some((pattern) => patternMatches(pattern, path)),
  );
}
/**
 * In the beta's build only, whether the beta leaves `path` out: a room not yet in Volt, switched off, or not the account's.
 * The one test for the menus (isHiddenPath), every drawn link (beta-links.ts) and every move in code (location.ts).
 */
export function betaHidden(path: string): boolean {
  return betaHides(path) || betaOffFeatureFor(path) !== undefined;
}
/** Hidden by a feature row, or, in the beta's build only, by betaHidden. */
export function isHiddenPath(path: string): boolean {
  return hiddenFeatureFor(path) !== undefined || betaHidden(path);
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
