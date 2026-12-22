import { startCustodyLayer } from '../local-test-state.mjs';
import path from 'node:path';
import { publicName } from '../public-words.mjs';
import { loadProfile } from '../owner-settings.mjs';
import { userVenueKind } from '../local-test-venue.mjs';

import { CHAIN_HOST, CHAIN_PORTS, LOCAL_TEST_SANCTIONED_ADDRESS, TEST_CHAIN_ID } from '../local-test-facts.mjs';

export { LOCAL_TEST_SANCTIONED_ADDRESS };
const LOCAL_TEST_SANCTIONED_DESTINATION = `*:${LOCAL_TEST_SANCTIONED_ADDRESS}`;

function testValue(name) {
  const entry = loadProfile().values[name];
  if (!entry) throw new Error(`${name} is missing from tooling/profiles/test-owner-values/bank.json.`);
  return entry.value;
}

function blockedRegionNotice() {
  const asked = process.env.LOCAL_STACK_BANK_BLOCKED_REGION_NOTICE;
  if (asked === undefined || asked === '') return { BANK_BLOCKED_REGION_NOTICE: testValue('BANK_BLOCKED_REGION_NOTICE') };
  if (asked === 'off') return {};
  throw new Error(`LOCAL_STACK_BANK_BLOCKED_REGION_NOTICE is "${asked}"; leave it unset for the TEST wording, or set it to off.`);
}

function earnRiskWording() {
  const asked = process.env.LOCAL_STACK_BANK_EARN_RISK_WORDING;
  if (asked === undefined || asked === '') return { BANK_EARN_RISK_WORDING_JSON: testValue('BANK_EARN_RISK_WORDING_JSON') };
  if (asked === 'off') return {};
  throw new Error(`LOCAL_STACK_BANK_EARN_RISK_WORDING is "${asked}"; leave it unset for the TEST wording, or set it to off.`);
}

function offrampCooling() {
  const asked = process.env.LOCAL_STACK_BANK_OFFRAMP_COOLING;
  if (asked === undefined || asked === '') return { BANK_OFFRAMP_COOLING_HOURS: '24' };
  if (asked === 'off') return {};
  throw new Error(`LOCAL_STACK_BANK_OFFRAMP_COOLING is "${asked}"; leave it unset for the TEST 24 hours, or set it to off.`);
}

function addressBookCap() {
  const asked = process.env.LOCAL_STACK_BANK_ADDRESS_BOOK_CAP;
  if (asked === undefined || asked === '') return { BANK_ADDRESS_BOOK_CAP: '10' };
  if (asked === 'off') return {};
  if (/^[1-9]$/.test(asked)) return { BANK_ADDRESS_BOOK_CAP: asked };
  throw new Error(`LOCAL_STACK_BANK_ADDRESS_BOOK_CAP is "${asked}"; leave it unset for the TEST 10, set it to 1 to 9, or set it to off.`);
}

function marginWarning() {
  const asked = process.env.LOCAL_STACK_BANK_MARGIN_WARNING_LTV_BPS;
  if (asked === undefined || asked === '') return {};
  if (/^[1-9]\d{0,3}$/.test(asked)) return { BANK_MARGIN_WARNING_LTV_BPS: asked };
  throw new Error(
    `LOCAL_STACK_BANK_MARGIN_WARNING_LTV_BPS is "${asked}"; leave it unset for the level blank, or set a TEST level of 1 to 9999 basis points (custody on only).`,
  );
}

function lendingPolicy() {
  const asked = process.env.LOCAL_STACK_BANK_LOANS;
  if (asked === undefined || asked === '') return {};
  if (asked === 'off') return { BANK_LOANS_ENABLED: 'false' };
  throw new Error(`LOCAL_STACK_BANK_LOANS is "${asked}"; leave it unset for loans open, or set it to off.`);
}

function originationFee() {
  const asked = process.env.LOCAL_STACK_BANK_LOAN_ORIGINATION_FEE;
  if (asked === undefined || asked === '') return { BANK_LOAN_ORIGINATION_FEE_BPS: testValue('BANK_LOAN_ORIGINATION_FEE_BPS') };
  if (asked === 'off') return {};
  if (asked === 'published') return { BANK_LOAN_ORIGINATION_FEE_BPS: '50' };
  throw new Error(
    `LOCAL_STACK_BANK_LOAN_ORIGINATION_FEE is "${asked}"; leave it unset for the TEST zero fee, or set it to off or published.`,
  );
}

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
    const reported = {
      ...partner,
      lossLiability: { bearer: 'programme', terms: 'TEST terms: the programme bears card fraud and lost chargebacks' },
      reserve: { required: true, amount: '25000.00', assetId: 'USDC' },
      funder: 'TEST: the programme pre-funds in USDC',
      programmeFigures: { USDC: { held: '5', captured: '20' }, BTC: { held: '0', captured: '0.0005' } },
      figuresAsOf: 'now',
      fundingAssetId: 'USDC',
      fundingOffers: { fund: true, defund: true, autoReload: false },
    };
    const figuresAsOf = { reported: 'now', reported_stale: '2026-01-01T00:00:00.000Z', reported_no_time: null }[asked];
    return { ...out, BANK_CARD_SIM_PARTNER_JSON: JSON.stringify({ ...reported, figuresAsOf }) };
  }
  throw new Error(
    `LOCAL_STACK_BANK_CARD_PARTNER is "${asked}"; leave it unset for the TEST partner, or set it to wallet_pull, narrow, reported, reported_stale, reported_no_time or off.`,
  );
}

function onrampPartnerSetting() {
  const asked = process.env.LOCAL_STACK_BANK_ONRAMP_PARTNER;
  if (asked === undefined || asked === '') return 'payin-sim';
  if (asked === 'off') return 'none';
  throw new Error(`LOCAL_STACK_BANK_ONRAMP_PARTNER is "${asked}"; leave it unset for the TEST pay-in partner, or set it to off.`);
}

function disputeCap() {
  const asked = process.env.LOCAL_STACK_BANK_CARD_DISPUTE_CAP;
  if (asked === undefined || asked === '') return { BANK_CARD_DISPUTE_CAP_JSON: testValue('BANK_CARD_DISPUTE_CAP_JSON') };
  if (asked === 'off') return {};
  throw new Error(`LOCAL_STACK_BANK_CARD_DISPUTE_CAP is "${asked}"; leave it unset for the TEST cap, or set it to off.`);
}

function moneyOutStepUp() {
  const asked = process.env.LOCAL_STACK_BANK_STEP_UP_MONEY_OUT;
  if (asked === undefined || asked === '') return {};
  if (asked === 'required') return { BANK_STEP_UP_MONEY_OUT: 'required' };
  throw new Error(`LOCAL_STACK_BANK_STEP_UP_MONEY_OUT is "${asked}"; leave it unset for the rule off, or set it to required.`);
}

function sendReview() {
  const asked = process.env.LOCAL_STACK_BANK_PERSONAL_SEND_REVIEW;
  if (asked === undefined || asked === '') return {};
  if (asked === 'on') return { BANK_PERSONAL_SEND_REVIEW_JSON: testValue('BANK_PERSONAL_SEND_REVIEW_JSON') };
  throw new Error(`LOCAL_STACK_BANK_PERSONAL_SEND_REVIEW is "${asked}"; leave it unset for no review rule, or set it to on.`);
}

function statementJobs() {
  const jobs = { BANK_STATEMENT_JOBS_INTERVAL_MS: '1000', BANK_STATEMENT_JOBS_LEASE_MS: '5000' };
  const asked = process.env.LOCAL_STACK_BANK_STATEMENT_HOLD;
  if (asked === undefined || asked === '') return jobs;
  if (asked === 'on') return { ...jobs, BANK_STATEMENT_JOBS_TEST_RENDER_HOLD_MS: '600000' };
  throw new Error(`LOCAL_STACK_BANK_STATEMENT_HOLD is "${asked}"; leave it unset for renders that finish, or set it to on.`);
}

function activityFault() {
  const asked = process.env.LOCAL_STACK_BANK_ACTIVITY_FAULT;
  if (asked === undefined || asked === '') return {};
  if (asked === 'on') return { BANK_ACTIVITY_TEST_FAULT: 'on' };
  throw new Error(`LOCAL_STACK_BANK_ACTIVITY_FAULT is "${asked}"; leave it unset for activity that reads, or set it to on.`);
}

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

function spaceLimit() {
  const asked = process.env.LOCAL_STACK_BANK_SPACE_LIMIT;
  if (asked === undefined || asked === '') return { BANK_SPACE_LIMIT: '5' };
  if (asked === 'off') return {};
  throw new Error(`LOCAL_STACK_BANK_SPACE_LIMIT is "${asked}"; leave it unset for the TEST limit, or set it to off.`);
}

function accountDetailsCurrencies() {
  const asked = process.env.LOCAL_STACK_BANK_ACCOUNT_DETAILS_CURRENCIES;
  if (asked === undefined || asked === '') return { BANK_ACCOUNT_DETAILS_CURRENCIES: testValue('BANK_ACCOUNT_DETAILS_CURRENCIES') };
  if (asked === 'off') return {};
  throw new Error(`LOCAL_STACK_BANK_ACCOUNT_DETAILS_CURRENCIES is "${asked}"; leave it unset for the TEST list, or set it to off.`);
}

function testPayIn(chain) {
  if (!chain?.usdToken) return {};
  return {
    BANK_TEST_PAY_IN_RPC_URL: `http://${CHAIN_HOST}:${CHAIN_PORTS.anvil}`,
    BANK_TEST_PAY_IN_CHAIN_ID: String(TEST_CHAIN_ID),
    BANK_TEST_PAY_IN_TOKEN: chain.usdToken,
  };
}

function depositCustody(urlOf) {
  const asked = process.env.LOCAL_STACK_BANK_DEPOSIT_CUSTODY;
  if (asked === undefined || asked === '') return { PAY_URL: urlOf('pay') };
  if (asked === 'off') return {};
  throw new Error(`LOCAL_STACK_BANK_DEPOSIT_CUSTODY is "${asked}"; leave it unset for custody connected, or set it to off.`);
}

export default ({ c, secrets, dbUrl, urlOf, PORTS, STATE, CUSTOMER_ORIGIN, PUBLIC_ORIGIN, testChain }) => ({
  name: 'bank',
  rust: true,
  env: () => ({
    ...c('svc-bank', PORTS.bank),
    DATABASE_URL: dbUrl('svc_bank', secrets),
    TEST_AGE_DOOR: 'on',
    LEDGER_URL: urlOf('ledger'),
    IDENTITY_URL: urlOf('identity'),
    TRADE_URL: urlOf('trade'),
    ...depositCustody(urlOf),
    ...statementJobs(),
    ...activityFault(),
    LOAN_QUOTE_ASSET_ID: 'USDT',
    TRANSFER_BATCH_SIZE: '1',
    LOAN_SWEEP_BATCH_SIZE: '1',
    ...accountTerms(),
    BANK_ACCOUNT_CURRENCIES: 'USDT,USDC,BTC,ETH',
    ...spaceLimit(),
    BANK_SPACE_UNLOCK_WAIT_HOURS: testValue('BANK_SPACE_UNLOCK_WAIT_HOURS'),
    BANK_STRANGER_HOLD_DAYS: testValue('BANK_STRANGER_HOLD_DAYS'),
    BANK_REQUEST_REMIND_POLICY_JSON: testValue('BANK_REQUEST_REMIND_POLICY_JSON'),
    BANK_INCOME_SORTER_MIN_CREDIT: testValue('BANK_INCOME_SORTER_MIN_CREDIT'),
    BANK_SHARED_POT_INVITE_MINUTES: testValue('BANK_SHARED_POT_INVITE_MINUTES'),
    BANK_SHARED_POT_PEOPLE_CAP: testValue('BANK_SHARED_POT_PEOPLE_CAP'),
    BANK_BUSINESS_INVITE_MINUTES: testValue('BANK_BUSINESS_INVITE_MINUTES'),
    BANK_BILL_READER: testValue('BANK_BILL_READER'),
    ...accountDetailsCurrencies(),
    BANK_CARD_ISSUER: 'card-sim',
    BANK_CARD_PROGRAMME_JSON: testValue('BANK_CARD_PROGRAMME_JSON'),
    BANK_CARD_PIN_TRY_LIMIT: testValue('BANK_CARD_PIN_TRY_LIMIT'),
    BANK_CARD_3DS_TRY_LIMIT: testValue('BANK_CARD_3DS_TRY_LIMIT'),
    BANK_CARD_CASHBACK_RATES_JSON: testValue('BANK_CARD_CASHBACK_RATES_JSON'),
    BANK_PLANS_JSON: testValue('BANK_PLANS_JSON'),
    BANK_DORMANCY_RULES_JSON: testValue('BANK_DORMANCY_RULES_JSON'),
    BANK_ONBOARDING_REQUIREMENTS_JSON: testValue('BANK_ONBOARDING_REQUIREMENTS_JSON'),
    BANK_INFO_REQUEST_UPLOAD_JSON: testValue('BANK_INFO_REQUEST_UPLOAD_JSON'),
    BANK_REOPEN_WINDOW_DAYS: testValue('BANK_REOPEN_WINDOW_DAYS'),
    BANK_CARD_SIM_CASHBACK: 'test',
    ...addressBookCap(),
    ...offrampCooling(),
    BANK_DESTINATION_SANCTIONS: LOCAL_TEST_SANCTIONED_DESTINATION,
    BANK_WALLET_PROOF_WINDOW_MINUTES: '30',
    BANK_WALLET_PROOF_VALID_DAYS: '180',
    BANK_ADDRESS_APPROVAL_LINK_MINUTES: '30',
    BANK_DEPOSIT_ADDRESS_CAP: '3',
    BANK_DEPOSIT_ADDRESS_EXPIRY_DAYS: '30',
    BANK_PAYEE_CONTROLS_JSON: testValue('BANK_PAYEE_CONTROLS_JSON'),
    BANK_EXCHANGE_ALLOWANCE_JSON: testValue('BANK_EXCHANGE_ALLOWANCE_JSON'),
    BANK_PROOF_LIMITS_JSON: testValue('BANK_PROOF_LIMITS_JSON'),
    BANK_GLOBAL_PARTNER: 'global-sim',
    BANK_GLOBAL_SIM_JSON: testValue('BANK_GLOBAL_SIM_JSON'),
    BANK_SEND_FIELD_RULES_JSON: testValue('BANK_SEND_FIELD_RULES_JSON'),
    BANK_TEST_PARTNER: 'test',
    ...(PUBLIC_ORIGIN
      ? { BANK_TEST_PARTNER_WRITES: 'tools', BANK_TEST_PARTNER_LABEL: publicName(PUBLIC_ORIGIN, 'TEST partner bank') }
      : {}),
    ...(userVenueKind(process.env.LOCAL_STACK_USER_VENUE) === 'sim'
      ? { BANK_TEST_CASH_LEG_RATES: 'EUR:USDC:1.08,USD:USDC:1', BANK_TEST_CASH_LEG_VENUE_URL: urlOf('test-venue') }
      : {}),
    BANK_TAX_EFFECTS: 'test',
    LEDGER_CUSTODY_LAYER: startCustodyLayer(),
    BANK_ONRAMP_RATES: 'ramp-sim',
    BANK_ONRAMP_SIM_JSON: testValue('BANK_ONRAMP_SIM_JSON'),
    BANK_ONRAMP_PARTNER: onrampPartnerSetting(),
    BANK_PAYIN_SIM_JSON: testValue('BANK_PAYIN_SIM_JSON'),
    BANK_PAYIN_SIM_PAGE_URL: urlOf('bank'),
    BANK_PAYIN_SIM_RETURN_URL: `${CUSTOMER_ORIGIN}/bank/ramps/new`,
    BANK_PAYIN_SIM_DELIVER_URL: `http://${CHAIN_HOST}:${CHAIN_PORTS.relay}/payin-deliver`,
    BANK_PAYOUT_PARTNER: 'payout-sim',
    BANK_PAYOUT_SIM_JSON: testValue('BANK_PAYOUT_SIM_JSON'),
    BANK_PAYOUT_SIM_RECORDS_DIR: path.join(STATE, 'test-rail-records'),
    BANK_PAYROLL_PARTNER: 'payroll-sim',
    BANK_PAYROLL_SIM_RECORDS_DIR: path.join(STATE, 'test-payroll-records'),
    BANK_DIRECT_DEPOSIT_REVERSAL_DAYS: testValue('BANK_DIRECT_DEPOSIT_REVERSAL_DAYS'),
    ...testPayIn(testChain?.()),
    BANK_DD_SCHEME: 'dd-sim',
    BANK_DD_SIM_JSON: testValue('BANK_DD_SIM_JSON'),
    BANK_PAYEE_COOLING_HOURS: testValue('BANK_PAYEE_COOLING_HOURS'),
    BANK_GLOBAL_HOLD_CANCEL_HOURS: testValue('BANK_GLOBAL_HOLD_CANCEL_HOURS'),
    BANK_GLOBAL_REFUND_FEE: testValue('BANK_GLOBAL_REFUND_FEE'),
    BANK_SCHEDULE_EDIT_CUTOFF_MINUTES: testValue('BANK_SCHEDULE_EDIT_CUTOFF_MINUTES'),
    BANK_LOAN_PAYOFF_FEE: testValue('BANK_LOAN_PAYOFF_FEE'),
    BANK_LOAN_PAYOFF_WINDOW_MINUTES: testValue('BANK_LOAN_PAYOFF_WINDOW_MINUTES'),
    ...lendingPolicy(),
    ...marginWarning(),
    ...originationFee(),
    ...earnRiskWording(),
    ...blockedRegionNotice(),
    ...(process.env.LOCAL_STACK_TEST_REGION_SERVED === 'off' ? { INTAFACED_TEST_BUSINESS_BLOCKS: 'TEST:AA' } : {}),
    ...moneyOutStepUp(),
    ...cardPartner(),
    ...disputeCap(),
    BANK_CARDHOLDER_SANCTIONS: testValue('BANK_CARDHOLDER_SANCTIONS'),
    ...sendReview(),
    SCHEDULED_TRANSFERS_ENABLED: 'true',
    AUTO_INVEST_ENABLED: 'true',
    INTEREST_ACCRUAL_ENABLED: 'true',
    LOAN_ACCRUAL_ENABLED: 'true',
    LOAN_RISK_SWEEP_ENABLED: 'false',
  }),
});
