import { startCustodyLayer } from '../local-test-state.mjs';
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

function activityFault() {
  const asked = process.env.LOCAL_STACK_BANK_ACTIVITY_FAULT;
  if (asked === undefined || asked === '') return {};
  if (asked === 'on') return { BANK_ACTIVITY_TEST_FAULT: 'on' };
  throw new Error(`LOCAL_STACK_BANK_ACTIVITY_FAULT is "${asked}"; leave it unset for activity that reads, or set it to on.`);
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

export default ({ c, secrets, dbUrl, urlOf, PORTS, CUSTOMER_ORIGIN, PUBLIC_ORIGIN, testChain }) => ({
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
    ...activityFault(),
    TRANSFER_BATCH_SIZE: '1',
    BANK_ACCOUNT_CURRENCIES: 'USDT,USDC,BTC,ETH',
    BANK_SPACE_LIMIT: '5',
    BANK_SPACE_UNLOCK_WAIT_HOURS: testValue('BANK_SPACE_UNLOCK_WAIT_HOURS'),
    BANK_STRANGER_HOLD_DAYS: testValue('BANK_STRANGER_HOLD_DAYS'),
    BANK_REQUEST_REMIND_POLICY_JSON: testValue('BANK_REQUEST_REMIND_POLICY_JSON'),
    BANK_INCOME_SORTER_MIN_CREDIT: testValue('BANK_INCOME_SORTER_MIN_CREDIT'),
    BANK_SHARED_POT_INVITE_MINUTES: testValue('BANK_SHARED_POT_INVITE_MINUTES'),
    BANK_SHARED_POT_PEOPLE_CAP: testValue('BANK_SHARED_POT_PEOPLE_CAP'),
    BANK_ACCOUNT_DETAILS_CURRENCIES: testValue('BANK_ACCOUNT_DETAILS_CURRENCIES'),
    BANK_CARD_ISSUER: 'card-sim',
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
    BANK_ONRAMP_PARTNER: 'payin-sim',
    BANK_PAYIN_SIM_JSON: testValue('BANK_PAYIN_SIM_JSON'),
    BANK_PAYIN_SIM_PAGE_URL: urlOf('bank'),
    BANK_PAYIN_SIM_RETURN_URL: `${CUSTOMER_ORIGIN}/bank/ramps/new`,
    BANK_PAYIN_SIM_DELIVER_URL: `http://${CHAIN_HOST}:${CHAIN_PORTS.relay}/payin-deliver`,
    ...testPayIn(testChain?.()),
    BANK_GLOBAL_HOLD_CANCEL_HOURS: testValue('BANK_GLOBAL_HOLD_CANCEL_HOURS'),
    BANK_GLOBAL_REFUND_FEE: testValue('BANK_GLOBAL_REFUND_FEE'),
    ...(process.env.LOCAL_STACK_TEST_REGION_SERVED === 'off' ? { INTAFACED_TEST_BUSINESS_BLOCKS: 'TEST:AA' } : {}),
    ...moneyOutStepUp(),
    BANK_CARD_SIM_PARTNER_JSON: testValue('BANK_CARD_SIM_PARTNER_JSON'),
    BANK_CARD_PROGRAMME_JSON: testValue('BANK_CARD_PROGRAMME_JSON'),
    BANK_CARD_CASHBACK_RATES_JSON: testValue('BANK_CARD_CASHBACK_RATES_JSON'),
    BANK_CARD_SPEND_ASSETS: testValue('BANK_CARD_SPEND_ASSETS'),
    ...sendReview(),
    SCHEDULED_TRANSFERS_ENABLED: 'true',
    AUTO_INVEST_ENABLED: 'true',
    INTEREST_ACCRUAL_ENABLED: 'true',
  }),
});
