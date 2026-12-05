import { startCustodyLayer } from '../local-test-state.mjs';
import path from 'node:path';
import { loadProfile } from '../owner-settings.mjs';
import { userVenueKind } from '../local-test-venue.mjs';

/** LOCAL TEST sanctioned destination, not a real list (J-wallet-05 #2), kept in local-test-facts.mjs. */
import { CHAIN_HOST, CHAIN_PORTS, LOCAL_TEST_SANCTIONED_ADDRESS, TEST_CHAIN_ID } from '../local-test-facts.mjs';

export { LOCAL_TEST_SANCTIONED_ADDRESS };
const LOCAL_TEST_SANCTIONED_DESTINATION = `*:${LOCAL_TEST_SANCTIONED_ADDRESS}`;

/** One labelled TEST value from this service's profile file; a missing one names the file instead of a bare TypeError. */
function testValue(name) {
  const entry = loadProfile().values[name];
  if (!entry) throw new Error(`${name} is missing from tooling/profiles/test-owner-values/bank.json.`);
  return entry.value;
}

/** The blocked-region notice (BK-safe-01, J-bank-18 #1): the profile's TEST wording, or blank when asked to show it unset. */
function blockedRegionNotice() {
  const asked = process.env.LOCAL_STACK_BANK_BLOCKED_REGION_NOTICE;
  if (asked === undefined || asked === '') return { BANK_BLOCKED_REGION_NOTICE: testValue('BANK_BLOCKED_REGION_NOTICE') };
  if (asked === 'off') return {};
  throw new Error(`LOCAL_STACK_BANK_BLOCKED_REGION_NOTICE is "${asked}"; leave it unset for the TEST wording, or set it to off.`);
}

/** The staking risk wording (BK-earn-04): the profile's TEST wording, or blank when the stack is asked to show it unset. */
function earnRiskWording() {
  const asked = process.env.LOCAL_STACK_BANK_EARN_RISK_WORDING;
  if (asked === undefined || asked === '') return { BANK_EARN_RISK_WORDING_JSON: testValue('BANK_EARN_RISK_WORDING_JSON') };
  if (asked === 'off') return {};
  throw new Error(`LOCAL_STACK_BANK_EARN_RISK_WORDING is "${asked}"; leave it unset for the TEST wording, or set it to off.`);
}

/**
 * The owner's cooling-off for a new bank destination (J-bank-03 #2): the stack's TEST 24 hours, or blank when the stack is
 * asked to show it unset, so a cash-out to any account refuses `bank.offramp_cooling_unset`.
 */
function offrampCooling() {
  const asked = process.env.LOCAL_STACK_BANK_OFFRAMP_COOLING;
  if (asked === undefined || asked === '') return { BANK_OFFRAMP_COOLING_HOURS: '24' };
  if (asked === 'off') return {};
  throw new Error(`LOCAL_STACK_BANK_OFFRAMP_COOLING is "${asked}"; leave it unset for the TEST 24 hours, or set it to off.`);
}

/**
 * The owner's address-book cap (J-wallet-04 #2): the stack's TEST 10, a smaller whole number so a journey can fill the book
 * and see the refusal name the cap (bank.address_book_full), or blank when the stack is asked to show it unset, so every
 * address save refuses bank.address_book_cap_unset.
 */
function addressBookCap() {
  const asked = process.env.LOCAL_STACK_BANK_ADDRESS_BOOK_CAP;
  if (asked === undefined || asked === '') return { BANK_ADDRESS_BOOK_CAP: '10' };
  if (asked === 'off') return {};
  if (/^[1-9]$/.test(asked)) return { BANK_ADDRESS_BOOK_CAP: asked };
  throw new Error(`LOCAL_STACK_BANK_ADDRESS_BOOK_CAP is "${asked}"; leave it unset for the TEST 10, set it to 1 to 9, or set it to off.`);
}

/** The lending policy (BK-loan-01, J-bank-09 #1): new loans open, or switched off when the stack is asked to show it. */
function lendingPolicy() {
  const asked = process.env.LOCAL_STACK_BANK_LOANS;
  if (asked === undefined || asked === '') return {};
  if (asked === 'off') return { BANK_LOANS_ENABLED: 'false' };
  throw new Error(`LOCAL_STACK_BANK_LOANS is "${asked}"; leave it unset for loans open, or set it to off.`);
}

/**
 * The loan origination fee (BK-loan-01, J-bank-09 #3): the profile's TEST zero fee, blank when the stack is asked to
 * show it unset, or the profile's TEST non-zero fee when asked to publish one.
 */
function originationFee() {
  const asked = process.env.LOCAL_STACK_BANK_LOAN_ORIGINATION_FEE;
  if (asked === undefined || asked === '') return { BANK_LOAN_ORIGINATION_FEE_BPS: testValue('BANK_LOAN_ORIGINATION_FEE_BPS') };
  if (asked === 'off') return {};
  // LOCAL TEST non-zero fee, only to see a published fee refuse new loans bank.loan_fee_unwired (J-bank-09 #3).
  if (asked === 'published') return { BANK_LOAN_ORIGINATION_FEE_BPS: '50' };
  throw new Error(
    `LOCAL_STACK_BANK_LOAN_ORIGINATION_FEE is "${asked}"; leave it unset for the TEST zero fee, or set it to off or published.`,
  );
}

/**
 * The TEST partner card adapter's switches (CUSTODY-DELTA §4, `crates/svc-bank/src/cards/terms.rs`): the
 * profile's TEST partner (holds the crypto; spends USDC, BTC and USD; liability, reserve and funder not known), or on a
 * restart `LOCAL_STACK_BANK_CARD_PARTNER`:
 *   · `wallet_pull`: the same partner, but the card pulls from the person's own wallet (J-bank-29 in its second mode);
 *   · `reported`: the same partner, reporting TEST answers for loss liability, reserve, funder, its programme figures,
 *     the funding stablecoin and which of fund, defund and auto reload it offers, so a journey can see the reported path
 *     beside the "not known" one, with its own time for its figures and reserve (its clock at each read);
 *   · `reported_stale` and `reported_no_time`: the same answers, with a TEST time long past the partner's limit, or with
 *     no time (so the figures and reserve read "not known"), to prove the stale and unknown states (b2 change 6);
 *   · `narrow`: the same partner, spending from USDC and USD only, so an asset on the owner's list (BTC) reads "not
 *     offered by the partner" (J-bank-29 #2 tells the partner's list from the owner's);
 *   · `off`: the partner reports nothing at all (every answer "not known").
 * Alongside, `LOCAL_STACK_BANK_CARD_SPEND_ASSETS=off` blanks the owner's spendable-asset list (J-bank-29 #1).
 */
function cardPartner() {
  const out = {};
  const assets = process.env.LOCAL_STACK_BANK_CARD_SPEND_ASSETS;
  if (assets === undefined || assets === '') out.BANK_CARD_SPEND_ASSETS = testValue('BANK_CARD_SPEND_ASSETS');
  else if (assets !== 'off')
    throw new Error(`LOCAL_STACK_BANK_CARD_SPEND_ASSETS is "${assets}"; leave it unset for the TEST list, or set it to off.`);
  const asked = process.env.LOCAL_STACK_BANK_CARD_PARTNER;
  const partner = JSON.parse(testValue('BANK_CARD_SIM_PARTNER_JSON'));
  if (asked === undefined || asked === '') return { ...out, BANK_CARD_SIM_PARTNER_JSON: JSON.stringify(partner) };
  if (asked === 'off') return out;
  if (asked === 'wallet_pull') return { ...out, BANK_CARD_SIM_PARTNER_JSON: JSON.stringify({ ...partner, custodyMode: 'wallet_pull' }) };
  if (asked === 'narrow') return { ...out, BANK_CARD_SIM_PARTNER_JSON: JSON.stringify({ ...partner, spendFrom: ['USDC', 'USD'] }) };
  if (asked === 'reported' || asked === 'reported_stale' || asked === 'reported_no_time') {
    // LOCAL TEST answers, made up for the stack: not a partner's terms.
    const reported = {
      ...partner,
      lossLiability: { bearer: 'programme', terms: 'TEST terms: the programme bears card fraud and lost chargebacks' },
      reserve: { required: true, amount: '25000.00', assetId: 'USDC' },
      funder: 'TEST: the programme pre-funds in USDC',
      // The partner's own programme figures, TEST: in USDC the 5 held and 20 captured J-bank-26 #6 makes on a fresh stack
      // (so that row matches there), and a BTC capture the app has no record of (a break).
      programmeFigures: { USDC: { held: '5', captured: '20' }, BTC: { held: '0', captured: '0.0005' } },
      // The TEST partner's own time for its figures and reserve: its own clock at each read (b2 change 6).
      figuresAsOf: 'now',
      fundingAssetId: 'USDC',
      // Fund and defund offered; auto reload not offered by this TEST partner.
      fundingOffers: { fund: true, defund: true, autoReload: false },
    };
    // `reported_stale`: the same answers with a TEST time long past the partner's limit; `reported_no_time`: with none.
    const figuresAsOf = { reported: 'now', reported_stale: '2026-01-01T00:00:00.000Z', reported_no_time: null }[asked];
    return { ...out, BANK_CARD_SIM_PARTNER_JSON: JSON.stringify({ ...reported, figuresAsOf }) };
  }
  throw new Error(
    `LOCAL_STACK_BANK_CARD_PARTNER is "${asked}"; leave it unset for the TEST partner, or set it to wallet_pull, narrow, reported, reported_stale, reported_no_time or off.`,
  );
}

/**
 * The add-money pay-in partner: the profile's TEST stand-in, or none when a restart asks
 * `LOCAL_STACK_BANK_ONRAMP_PARTNER=off`, so the finance desk's ramp metrics read "no data" (J-bank-28 #3).
 */
function onrampPartnerSetting() {
  const asked = process.env.LOCAL_STACK_BANK_ONRAMP_PARTNER;
  if (asked === undefined || asked === '') return 'payin-sim';
  if (asked === 'off') return 'none';
  throw new Error(`LOCAL_STACK_BANK_ONRAMP_PARTNER is "${asked}"; leave it unset for the TEST pay-in partner, or set it to off.`);
}

/**
 * The card dispute cap (J-bank-27 #4): the profile's TEST cap, or blank when a restart asks
 * `LOCAL_STACK_BANK_CARD_DISPUTE_CAP=off`, so a journey can see a credit and a cardholder decision refused
 * bank.card_dispute_cap_unset.
 */
function disputeCap() {
  const asked = process.env.LOCAL_STACK_BANK_CARD_DISPUTE_CAP;
  if (asked === undefined || asked === '') return { BANK_CARD_DISPUTE_CAP_JSON: testValue('BANK_CARD_DISPUTE_CAP_JSON') };
  if (asked === 'off') return {};
  throw new Error(`LOCAL_STACK_BANK_CARD_DISPUTE_CAP is "${asked}"; leave it unset for the TEST cap, or set it to off.`);
}

/**
 * The owner's money-out step-up rule (ADR 2026-10-14-money-out-step-up): off on the stack, as in production today, or
 * `required` when a journey asks for it on a restart (J-pay-01 #5: the fresh confirmation before a send to a person).
 */
function moneyOutStepUp() {
  const asked = process.env.LOCAL_STACK_BANK_STEP_UP_MONEY_OUT;
  if (asked === undefined || asked === '') return {};
  if (asked === 'required') return { BANK_STEP_UP_MONEY_OUT: 'required' };
  throw new Error(`LOCAL_STACK_BANK_STEP_UP_MONEY_OUT is "${asked}"; leave it unset for the rule off, or set it to required.`);
}

/**
 * The owner's personal send review rule (PP-send-request-10): unset on the stack, so no send is held, or the profile's
 * TEST review line when a journey asks for it on a restart (J-pay-01 #6: a held send reads In review with its reason).
 */
function sendReview() {
  const asked = process.env.LOCAL_STACK_BANK_PERSONAL_SEND_REVIEW;
  if (asked === undefined || asked === '') return {};
  if (asked === 'on') return { BANK_PERSONAL_SEND_REVIEW_JSON: testValue('BANK_PERSONAL_SEND_REVIEW_JSON') };
  throw new Error(`LOCAL_STACK_BANK_PERSONAL_SEND_REVIEW is "${asked}"; leave it unset for no review rule, or set it to on.`);
}

/**
 * Background exports (PF-statements-02, J-portfolio-11 #4 and #5). LOCAL TEST values, not the owner's: the worker looks
 * every second and a claim lapses after 5 seconds; blank in a deployment, asking for one refuses bank.statement_jobs_unset.
 * `LOCAL_STACK_BANK_STATEMENT_HOLD=on` on a restart makes every render wait 10 minutes (a TEST fault), so a journey can
 * stop the bank while a job is being made and see it re-queued on the same key after the next start.
 */
function statementJobs() {
  const jobs = { BANK_STATEMENT_JOBS_INTERVAL_MS: '1000', BANK_STATEMENT_JOBS_LEASE_MS: '5000' };
  const asked = process.env.LOCAL_STACK_BANK_STATEMENT_HOLD;
  if (asked === undefined || asked === '') return jobs;
  if (asked === 'on') return { ...jobs, BANK_STATEMENT_JOBS_TEST_RENDER_HOLD_MS: '600000' };
  throw new Error(`LOCAL_STACK_BANK_STATEMENT_HOLD is "${asked}"; leave it unset for renders that finish, or set it to on.`);
}

/**
 * `LOCAL_STACK_BANK_ACTIVITY_FAULT=on` on a restart fails every activity history read (a TEST fault, J-home-ia-01 #5), so a
 * journey sees the activity list fail in the running bank while balances still answer. Unset: activity reads as normal.
 */
function activityFault() {
  const asked = process.env.LOCAL_STACK_BANK_ACTIVITY_FAULT;
  if (asked === undefined || asked === '') return {};
  if (asked === 'on') return { BANK_ACTIVITY_TEST_FAULT: 'on' };
  throw new Error(`LOCAL_STACK_BANK_ACTIVITY_FAULT is "${asked}"; leave it unset for activity that reads, or set it to on.`);
}

/** The account terms (BK-acct-01): the TEST base tier, or blank when the stack is asked to show them unpublished. */
function accountTerms() {
  const asked = process.env.LOCAL_STACK_BANK_ACCOUNT_TERMS;
  if (asked === undefined || asked === '')
    return {
      BANK_ACCOUNT_TERMS_JSON: JSON.stringify({
        tier: 'TEST base tier',
        version: 'local-test-1',
        currency: 'USDT',
        monthlyFee: '0',
        minimumBalance: '0',
        overdraftFee: '1',
        included: ['TEST spaces for your goals', 'TEST moves between your spaces'],
      }),
    };
  if (asked === 'off') return {};
  throw new Error(`LOCAL_STACK_BANK_ACCOUNT_TERMS is "${asked}"; leave it unset for the TEST terms, or set it to off.`);
}

/** The space limit (BK-pots-01): the TEST limit of 5, or blank when the stack is asked to show it not set. */
function spaceLimit() {
  const asked = process.env.LOCAL_STACK_BANK_SPACE_LIMIT;
  if (asked === undefined || asked === '') return { BANK_SPACE_LIMIT: '5' };
  if (asked === 'off') return {};
  throw new Error(`LOCAL_STACK_BANK_SPACE_LIMIT is "${asked}"; leave it unset for the TEST limit, or set it to off.`);
}

/**
 * The currencies with account details (BK-acct-03, J-bank-30 #1): the TEST list, or blank when the stack is asked to show
 * it unpublished (`LOCAL_STACK_BANK_ACCOUNT_DETAILS_CURRENCIES=off` on a restart).
 */
function accountDetailsCurrencies() {
  const asked = process.env.LOCAL_STACK_BANK_ACCOUNT_DETAILS_CURRENCIES;
  if (asked === undefined || asked === '') return { BANK_ACCOUNT_DETAILS_CURRENCIES: testValue('BANK_ACCOUNT_DETAILS_CURRENCIES') };
  if (asked === 'off') return {};
  throw new Error(`LOCAL_STACK_BANK_ACCOUNT_DETAILS_CURRENCIES is "${asked}"; leave it unset for the TEST list, or set it to off.`);
}

/** The TEST partner's USDC pay-in settings on the stack's TEST chain, or none when the stack has no TEST chain or TEST USD. */
function testPayIn(chain) {
  if (!chain?.usdToken) return {};
  return {
    BANK_TEST_PAY_IN_RPC_URL: `http://${CHAIN_HOST}:${CHAIN_PORTS.anvil}`,
    BANK_TEST_PAY_IN_CHAIN_ID: String(TEST_CHAIN_ID),
    BANK_TEST_PAY_IN_TOKEN: chain.usdToken,
  };
}

/** svc-pay as the deposit custody port, or none at all when the stack is asked to show custody unset. */
function depositCustody(urlOf) {
  const asked = process.env.LOCAL_STACK_BANK_DEPOSIT_CUSTODY;
  if (asked === undefined || asked === '') return { PAY_URL: urlOf('pay') };
  if (asked === 'off') return {};
  throw new Error(`LOCAL_STACK_BANK_DEPOSIT_CUSTODY is "${asked}"; leave it unset for custody connected, or set it to off.`);
}

export default ({ c, secrets, dbUrl, urlOf, PORTS, STATE, CUSTOMER_ORIGIN, PUBLIC_ORIGIN, testChain }) => ({
  name: 'bank',
  // The Rust binary (crates/svc-bank), built by the stack (ensureRustBinaries); it applies its own migrations
  // (`svc-bank migrate`).
  rust: true,
  env: () => ({
    ...c('svc-bank', PORTS.bank),
    DATABASE_URL: dbUrl('svc_bank', secrets),
    // The TEST age door (packages/service-kit test-age.ts): a journey makes one TEST invite end now instead of waiting out
    // its minutes (J-bank-07 #6, J-bank-19). svc-bank refuses to start with it outside APP_ENV dev/test or under
    // NODE_ENV=production.
    TEST_AGE_DOOR: 'on',
    LEDGER_URL: urlOf('ledger'),
    IDENTITY_URL: urlOf('identity'),
    TRADE_URL: urlOf('trade'),
    // Deposit catalogue and addresses come from svc-pay's custody paths; without it every deposit answer is "not published".
    // `LOCAL_STACK_BANK_DEPOSIT_CUSTODY=off` on a start or restart leaves it blank, so the Deposit room's custody-unset
    // refusal can be seen too (J-wallet-02 #1).
    ...depositCustody(urlOf),
    ...statementJobs(),
    ...activityFault(),
    // Required, no default (owner-unpublished). Inert LOCAL TEST placeholders so the service can
    // boot: the jobs they size are all switched off below, so no batch size is ever exercised.
    LOAN_QUOTE_ASSET_ID: 'USDT',
    TRANSFER_BATCH_SIZE: '1',
    LOAN_SWEEP_BATCH_SIZE: '1',
    // LOCAL TEST, not owner decisions (BK-acct-01, BK-acct-03, BK-pots-01): blank refuses each by name, so the
    // J-bank-01 journey can read labelled TEST account terms, add and remove a currency, make spaces up to a TEST
    // limit and see the account details per currency switched off with rail.bank (no banking partner here).
    // The TEST tier publishes a TEST overdraft fee of 1 USDT, so it is a plan that allows a negative balance: J-bank-02 #8
    // pays more than the balance holds on it and sees the bank refuse, naming the overdraft as switched off
    // (bank.overdraft_switched_off), as no overdraft engine exists in this build.
    // `LOCAL_STACK_BANK_ACCOUNT_TERMS=off` or `LOCAL_STACK_BANK_SPACE_LIMIT=off` on a restart leaves that value blank, so
    // the panel's "terms not published" and the create's "limit not set" can be seen too (J-bank-01 #2 and #4).
    ...accountTerms(),
    BANK_ACCOUNT_CURRENCIES: 'USDT,USDC,BTC,ETH',
    ...spaceLimit(),
    // LOCAL TEST value from the bank profile (BK-pots-02): how long an early unlock of a locked space waits. Unset, every
    // early unlock refuses bank.space_unlock_rule_unset and the space stays locked to its date.
    BANK_SPACE_UNLOCK_WAIT_HOURS: testValue('BANK_SPACE_UNLOCK_WAIT_HOURS'),
    // TEST release period for a stranger's held payment (J-pay-03 #5); nothing is held unless a person chooses to.
    BANK_STRANGER_HOLD_DAYS: testValue('BANK_STRANGER_HOLD_DAYS'),
    // TEST reminder rule for payment requests (J-pay-05 #4): one manual reminder per request in 24 hours. Unset, every
    // reminder refuses bank.reminder_policy_unset.
    BANK_REQUEST_REMIND_POLICY_JSON: testValue('BANK_REQUEST_REMIND_POLICY_JSON'),
    // LOCAL TEST value from the bank profile (BK-pots-03): the smallest payment from another person the income sorter
    // splits. Unset, making a sorter refuses bank.sorter_terms_unset and no payment is sorted.
    BANK_INCOME_SORTER_MIN_CREDIT: testValue('BANK_INCOME_SORTER_MIN_CREDIT'),
    // LOCAL TEST values from the bank profile (BK-acct-09): how long a shared pot invite stays open and how many people one
    // pot may be shared with. Unset, inviting and accepting refuse bank.joint_unset and no pot is shared.
    BANK_SHARED_POT_INVITE_MINUTES: testValue('BANK_SHARED_POT_INVITE_MINUTES'),
    BANK_SHARED_POT_PEOPLE_CAP: testValue('BANK_SHARED_POT_PEOPLE_CAP'),
    // LOCAL TEST value from the bank profile (J-bank-19 #3): how long a business team invite stays open. Unset, every team
    // invite refuses bank.business_invite_lifetime_unset.
    BANK_BUSINESS_INVITE_MINUTES: testValue('BANK_BUSINESS_INVITE_MINUTES'),
    // LOCAL TEST value from the bank profile (J-bank-20 #1): the TEST bill reader, which reads a TEST bill's labelled lines
    // and is shown as "Preview · sample data". It runs only beside the TEST partner bank; unset, every field is typed by hand.
    BANK_BILL_READER: testValue('BANK_BILL_READER'),
    ...accountDetailsCurrencies(),
    // LOCAL TEST values, not owner decisions: how many withdrawal addresses one person may save, and how long a
    // new one waits before money may leave to it. Unset, the address book refuses saves and lists every row as
    // blocked (bank.offramp_cooling_unset).
    // LOCAL TEST card simulator (no issuer, no network): cards can be issued, frozen and closed, so the console's
    // account close (J-ops-console-04 #7) can be proved against an account that holds a card. Never a live issuer.
    BANK_CARD_ISSUER: 'card-sim',
    // LOCAL TEST card programme from the bank profile (J-bank-13): eligible countries, count limits, TEST cardholder terms,
    // designs and delivery speeds. Unset, the card room refuses bank.card_eligibility_unset and no card can be ordered there.
    BANK_CARD_PROGRAMME_JSON: testValue('BANK_CARD_PROGRAMME_JSON'),
    // LOCAL TEST count of wrong PIN tries that block a card's PIN (J-bank-14 #3).
    BANK_CARD_PIN_TRY_LIMIT: testValue('BANK_CARD_PIN_TRY_LIMIT'),
    // LOCAL TEST count of wrong 3D Secure codes that lock a challenge (J-bank-14 #5).
    BANK_CARD_3DS_TRY_LIMIT: testValue('BANK_CARD_3DS_TRY_LIMIT'),
    // LOCAL TEST cashback by rank card tier (J-bank-13 #7): the profile's TEST rates in IFC, and the card simulator's
    // cashback stand-in (refused at boot outside dev/test), so a TEST card spend can be paid cashback from the one reward
    // pot. Without the stand-in a simulated card pays none (bank.rewards_issuer_unset).
    BANK_CARD_CASHBACK_RATES_JSON: testValue('BANK_CARD_CASHBACK_RATES_JSON'),
    BANK_PLANS_JSON: testValue('BANK_PLANS_JSON'),
    BANK_DORMANCY_RULES_JSON: testValue('BANK_DORMANCY_RULES_JSON'),
    // LOCAL TEST bank account values (J-bank-17): the owner's onboarding requirements, an answer's size cap, the reopen window.
    BANK_ONBOARDING_REQUIREMENTS_JSON: testValue('BANK_ONBOARDING_REQUIREMENTS_JSON'),
    BANK_INFO_REQUEST_UPLOAD_JSON: testValue('BANK_INFO_REQUEST_UPLOAD_JSON'),
    BANK_REOPEN_WINDOW_DAYS: testValue('BANK_REOPEN_WINDOW_DAYS'),
    BANK_CARD_SIM_CASHBACK: 'test',
    ...addressBookCap(),
    ...offrampCooling(),
    // LOCAL TEST sanctioned destination, not a real list: one made-up address on every network, so J-wallet-05 #2 can show a
    // listed address refused by name (bank.destination_sanctions_listed). Set only here, never in a deploy; unset, every
    // address save refuses bank.destination_sanctions_unset.
    BANK_DESTINATION_SANCTIONS: LOCAL_TEST_SANCTIONED_DESTINATION,
    // LOCAL TEST values: how long a wallet ownership proof stays open to sign, and how long a verified one holds.
    BANK_WALLET_PROOF_WINDOW_MINUTES: '30',
    BANK_WALLET_PROOF_VALID_DAYS: '180',
    // LOCAL TEST value: how long an emailed link that approves a new withdrawal address works (J-wallet-04 #5).
    BANK_ADDRESS_APPROVAL_LINK_MINUTES: '30',
    // LOCAL TEST values: how many deposit addresses one person may hold open per asset and network (small, so J-wallet-02 #4
    // reaches it), and how long an extra one lasts. Unset, making another deposit address refuses by name.
    BANK_DEPOSIT_ADDRESS_CAP: '3',
    BANK_DEPOSIT_ADDRESS_EXPIRY_DAYS: '30',
    // LOCAL TEST values from the bank profile, not owner decisions (BK-xfer-07): one made-up blocked payee, one made-up
    // exchange account with a small allowance, and the proof files a held send may upload. Unset, every global send
    // refuses before its quote, so the sending journeys could not reach a hold or a refusal on this stack.
    BANK_PAYEE_CONTROLS_JSON: testValue('BANK_PAYEE_CONTROLS_JSON'),
    BANK_EXCHANGE_ALLOWANCE_JSON: testValue('BANK_EXCHANGE_ALLOWANCE_JSON'),
    BANK_PROOF_LIMITS_JSON: testValue('BANK_PROOF_LIMITS_JSON'),
    // LOCAL TEST stand-in for a global-send partner (no network, pays nobody, refused under live posture): it answers
    // from the TEST catalogue in the bank profile, so a global send can pass its corridor, quote and payee checks and post
    // once to the stand-in's rail boundary on this stack. The send-field rules are TEST reference lengths for its methods.
    BANK_GLOBAL_PARTNER: 'global-sim',
    BANK_GLOBAL_SIM_JSON: testValue('BANK_GLOBAL_SIM_JSON'),
    BANK_SEND_FIELD_RULES_JSON: testValue('BANK_SEND_FIELD_RULES_JSON'),
    // LOCAL TEST partner bank and ramp (CUSTODY-DELTA §4; holds no money, refused at boot outside dev/test): per-person
    // switches a journey sets through its own `testPartner.set` (a feature not offered by the partner, a fee not known, a
    // reserve required, the partner down, a ramp quote expired, a ramp fee not known). Every switch starts off.
    BANK_TEST_PARTNER: 'test',
    // On a stack people reach on a public name (LOCAL_STACK_PUBLIC_ORIGIN, the hosted beta) a person's own session never
    // funds or switches their TEST partner account: only the stack's own tools do, through svc-bank's signed loopback door
    // (`POST /test-partner/fund` and `/set`), so nobody tops up past the grant they were given (#12422). A builder or CI
    // stack leaves it unset, and a journey sets its own person up with `testPartner.set` and `testPartner.fund`.
    ...(PUBLIC_ORIGIN ? { BANK_TEST_PARTNER_WRITES: 'tools' } : {}),
    // LOCAL TEST cash leg of a cash convert (J-cex-spot-11 #11), not a partner's price: the TEST partner sells USDC at a
    // TEST 1.08 a euro and 1 a dollar, paid into the person's own TEST venue account. Only with the TEST venue running.
    ...(userVenueKind(process.env.LOCAL_STACK_USER_VENUE) === 'sim'
      ? { BANK_TEST_CASH_LEG_RATES: 'EUR:USDC:1.08,USD:USDC:1', BANK_TEST_CASH_LEG_VENUE_URL: urlOf('test-venue') }
      : {}),
    // LOCAL TEST tax-effect map (J-portfolio-03 #7; refused at boot outside dev/test): made up for test stacks, not the
    // owner's or counsel's call, and the answer and the screen say TEST.
    BANK_TAX_EFFECTS: 'test',
    // The custody switch as svc-bank reads it, the same value as svc-ledger's (startCustodyLayer): on, the TEST stack runs
    // the custodial layer for the journeys marked Later. A journey puts its own person's money at the TEST partner with `testPartner.set({ custody:
    // 'off' })`, and then nothing of theirs is posted to the ledger and their card money is
    // partner-held (OWNER 226).
    LEDGER_CUSTODY_LAYER: startCustodyLayer(),
    // LOCAL TEST rate stand-in for add money (J-bank-02 #3 to #5; prices nothing real, opens no payment, refused under live
    // posture): it quotes only the asks its TEST catalogue lists, so a price can be shown, run out and be refused, or paid
    // through the pay-in stand-in below.
    BANK_ONRAMP_RATES: 'ramp-sim',
    BANK_ONRAMP_SIM_JSON: testValue('BANK_ONRAMP_SIM_JSON'),
    // LOCAL TEST pay-in stand-in for add money (J-bank-02 #3, #5; takes no money, refused under live posture): for the
    // ways to pay its TEST catalogue lists it opens a TEST payment page on svc-bank's own address and sends the payer back
    // to the app; saying paid is its signed job call, which only a test makes here. Value arrives from its own TEST rail
    // boundary, through the deposit recipe.
    // A restart with LOCAL_STACK_BANK_ONRAMP_PARTNER=off runs with no pay-in partner at all (J-bank-28 #3 "no data").
    BANK_ONRAMP_PARTNER: onrampPartnerSetting(),
    BANK_PAYIN_SIM_JSON: testValue('BANK_PAYIN_SIM_JSON'),
    BANK_PAYIN_SIM_PAGE_URL: urlOf('bank'),
    BANK_PAYIN_SIM_RETURN_URL: `${CUSTOMER_ORIGIN}/bank/ramps/new`,
    // LOCAL TEST partner delivery (J-dex-protocol-05 #4): a purchase for the buyer's own wallet is delivered, once the payer
    // approves, by the TEST chain's stand-in partner (tooling/scripts/local-test-chain.mjs /payin-deliver), which sends TEST
    // USD to the wallet; the stand-in then says paid with that transfer. With no TEST chain it refuses and the request waits.
    BANK_PAYIN_SIM_DELIVER_URL: `http://${CHAIN_HOST}:${CHAIN_PORTS.relay}/payin-deliver`,
    // LOCAL TEST payout stand-in for cash out (J-bank-03 #4/#5; pays nobody, refused under live posture): it prices the
    // assets its TEST catalogue lists and takes a payout; verifying an account and saying paid, failed or returned are the
    // partner's signed job calls, which only a test makes here. Value moves to and from its own TEST rail boundary.
    BANK_PAYOUT_PARTNER: 'payout-sim',
    BANK_PAYOUT_SIM_JSON: testValue('BANK_PAYOUT_SIM_JSON'),
    // The stand-in keeps its own TEST record of rail payout-sim in the stack's records folder (read by
    // local-test-rail-records.mjs), so a reconciliation compares that rail with its own word, not the ledger's.
    BANK_PAYOUT_SIM_RECORDS_DIR: path.join(STATE, 'test-rail-records'),
    // LOCAL TEST payroll stand-in for salary by direct deposit (J-bank-30; pays nobody, refused under live posture and
    // without the TEST partner bank): a credit to TEST account details and an employer's reversal are the network's signed
    // job calls, which only a test makes here. The money is the TEST partner bank's; the ledger posts nothing. It keeps its
    // own TEST record in a folder of its own, never the ledger rail records (the ledger has no boundary for this money).
    BANK_PAYROLL_PARTNER: 'payroll-sim',
    BANK_PAYROLL_SIM_RECORDS_DIR: path.join(STATE, 'test-payroll-records'),
    // LOCAL TEST value from the bank profile (J-bank-30 #7): how many days an employer may reverse a salary credit.
    BANK_DIRECT_DEPOSIT_REVERSAL_DAYS: testValue('BANK_DIRECT_DEPOSIT_REVERSAL_DAYS'),
    // LOCAL TEST USDC pay-in at the TEST partner bank (J-bank-31; pays nobody, refused without the TEST partner bank): the
    // TEST partner gives each person a TEST address on the stack's TEST chain that a venue withdrawal can pay, and credits
    // the TEST USD that arrives there once, as USDC. With no TEST chain (or its TEST USD) there is no pay-in.
    ...testPayIn(testChain?.()),
    // LOCAL TEST stand-in for a direct debit scheme (BK-xfer-11; no network, pays nobody, refused under live posture): its
    // TEST creditors set up mandates and present collections only through the signed job doors, as J-bank-06 #4 does.
    BANK_DD_SCHEME: 'dd-sim',
    BANK_DD_SIM_JSON: testValue('BANK_DD_SIM_JSON'),
    // LOCAL TEST value from the bank profile, not an owner decision (BK-xfer-06): how long a new bank-rail recipient waits
    // before money may go to it. Unset, every send to a saved recipient refuses bank.payee_cooling_unset.
    BANK_PAYEE_COOLING_HOURS: testValue('BANK_PAYEE_COOLING_HOURS'),
    // LOCAL TEST value from the bank profile (BK-xfer-08): how long a global send may stay on hold before it is cancelled.
    BANK_GLOBAL_HOLD_CANCEL_HOURS: testValue('BANK_GLOBAL_HOLD_CANCEL_HOURS'),
    // LOCAL TEST value from the bank profile (BK-xfer-09): the fee on refunding a send the rail returned.
    BANK_GLOBAL_REFUND_FEE: testValue('BANK_GLOBAL_REFUND_FEE'),
    // LOCAL TEST value from the bank profile (J-bank-06): how close to its next run a standing order may still be edited.
    BANK_SCHEDULE_EDIT_CUTOFF_MINUTES: testValue('BANK_SCHEDULE_EDIT_CUTOFF_MINUTES'),
    // LOCAL TEST values from the bank profile (BK-loan-06, J-bank-11 #1): the fee on clearing a loan early and how long a
    // payoff quote holds. Unset, every payoff quote refuses bank.loan_fee_unset, so the loan page could only show the refusal.
    BANK_LOAN_PAYOFF_FEE: testValue('BANK_LOAN_PAYOFF_FEE'),
    BANK_LOAN_PAYOFF_WINDOW_MINUTES: testValue('BANK_LOAN_PAYOFF_WINDOW_MINUTES'),
    // The lending policy is on and the origination fee is the profile's TEST zero. `LOCAL_STACK_BANK_LOANS=off`, or
    // `LOCAL_STACK_BANK_LOAN_ORIGINATION_FEE=off` or `=published` on a restart, shows each refusal (J-bank-09 #1 and #3).
    ...lendingPolicy(),
    ...originationFee(),
    // LOCAL TEST wording from the bank profile (BK-earn-04, J-bank-08 #6): what slashing means and who owns a staked saving.
    // `LOCAL_STACK_BANK_EARN_RISK_WORDING=off` on a restart leaves it blank, so the pool page's "not published" can be seen.
    ...earnRiskWording(),
    // LOCAL TEST notice from the bank profile for a transfer opened from a blocked region (BK-safe-01, J-bank-18 #1).
    // `LOCAL_STACK_BANK_BLOCKED_REGION_NOTICE=off` on a restart leaves it blank, so the notice's "not published" can be seen.
    ...blockedRegionNotice(),
    // LOCAL TEST only: `LOCAL_STACK_TEST_REGION_SERVED=off` on a restart adds a TEST business block for the TEST region AA
    // (packages/config jurisdiction.ts testBusinessBlocksFromEnv), and edge.mjs then stamps every request from AA, so the
    // bank's doors refuse denied.region_blocked with its reason (J-bank-18 #1), as svc-protocol's do (J-wallet-09 #1).
    ...(process.env.LOCAL_STACK_TEST_REGION_SERVED === 'off' ? { INTAFACED_TEST_BUSINESS_BLOCKS: 'TEST:AA' } : {}),
    // The money-out step-up rule is off unless `LOCAL_STACK_BANK_STEP_UP_MONEY_OUT=required` on a restart (J-pay-01 #5).
    ...moneyOutStepUp(),
    ...cardPartner(),
    ...disputeCap(),
    BANK_CARDHOLDER_SANCTIONS: testValue('BANK_CARDHOLDER_SANCTIONS'),
    // No send review rule unless `LOCAL_STACK_BANK_PERSONAL_SEND_REVIEW=on` on a restart (J-pay-01 #6).
    ...sendReview(),
    // Nothing moves money in the background of a test stack.
    // The standing-order runner has no timer: it is a signed job door, and on this stack only a test's own signed call
    // (J-bank-06) runs it. Left off, a one-off or a standing order could never be shown running here.
    SCHEDULED_TRANSFERS_ENABLED: 'true',
    // Auto-invest has no timer either: its runner is a signed job door no test calls. On, a card capture's round-up
    // (J-bank-07 #3) moves the spare change into the person's space; off, every round-up would only say it is switched off.
    AUTO_INVEST_ENABLED: 'true',
    // Earn interest has no timer either: on this stack only a test's own staff call (`ops.accrueInterest` for one TEST pool
    // and day, J-bank-07 #5) pays a day. Left off, savings here could never show a day of interest.
    INTEREST_ACCRUAL_ENABLED: 'true',
    // Loan interest moves no money (it writes the day's interest row) and has no timer either: on this stack only a
    // test's own signed call to its job door runs it (J-bank-11 #2, after `local-test-seed.mjs age-loan`). Left off, a
    // loan here could never owe interest, so a repayment could never be shown paying interest first.
    LOAN_ACCRUAL_ENABLED: 'true',
    LOAN_RISK_SWEEP_ENABLED: 'false',
  }),
});
