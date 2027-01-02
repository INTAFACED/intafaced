import { PUBLIC_ORIGIN as BETA_ORIGIN } from '../../beta/beta-front.mjs';
import { edgeRooms } from '../../beta/beta-rooms-list.mjs';
import { loadProfile } from '../owner-settings.mjs';
import { userVenueKind } from '../local-test-venue.mjs';
import { NOT_ASKED_AGAIN, shortWayIn } from '../short-way-in.mjs';

import { CHAIN_HOST, CHAIN_PORTS, LOCAL_TEST_SANCTIONED_ADDRESS, TEST_CHAIN_ID, WALK_ORIGIN } from '../local-test-facts.mjs';

export { LOCAL_TEST_SANCTIONED_ADDRESS };
/**
 * The public addresses behind which the pretend bank, card company and card sales run: the beta, and a walk of it under a name that leads nowhere.
 * Every other address gets none of them. Test money only (project-state decision PR #6078).
 */
export const testSite = (origin) => origin === BETA_ORIGIN || origin === WALK_ORIGIN;
const LOCAL_TEST_SANCTIONED_DESTINATION = `*:${LOCAL_TEST_SANCTIONED_ADDRESS}`;

function testValue(name) {
  const entry = loadProfile().values[name];
  if (!entry) throw new Error(`${name} is missing from tooling/profiles/test-owner-values/bank.json.`);
  return entry.value;
}

/** A dollar in rupiah from a source that the partner has no part in. No stack asks a market: the beta's check for outside addresses (`fundsCheck` in
 * `beta-host.mjs`) lets no price host through, and that is the owner's to change. So the rate is one practice value, the pretend partner's own. */
const shopRate = () => ({
  BANK_SHOP_RATE_SOURCE: testValue('BANK_SHOP_RATE_SOURCE'),
  BANK_SHOP_RATE_OLD_SECONDS: testValue('BANK_SHOP_RATE_OLD_SECONDS'),
  BANK_SHOP_RATE_APART_BP: testValue('BANK_SHOP_RATE_APART_BP'),
  BANK_SHOP_RATE_JUMP_BP: testValue('BANK_SHOP_RATE_JUMP_BP'),
});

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

/**
 * Who counts what leaves a person's wallet and Spending together. Named only where it runs, so it opens for the bank with its room. From then on no payment
 * leaves Spending without its yes. Beside it who keeps the payments out of people's own wallets, which a shop can be paid from: never without that count.
 */
export function sharedDay({ moneyRooms }, { MONEY_URL, PERSONAL_PAY_URL } = edgeRooms()) {
  if (!MONEY_URL || !moneyRooms) return {};
  const wallet = PERSONAL_PAY_URL ? { BANK_WALLET_URL: PERSONAL_PAY_URL } : {};
  return { BANK_MONEY_URL: MONEY_URL, BANK_MONEY_SIGNING: moneyRooms, ...wallet };
}

export default ({ c, secrets, dbUrl, urlOf, PORTS, CUSTOMER_ORIGIN, PUBLIC_ORIGIN, testChain }) => ({
  name: 'bank',
  rust: true,
  env: () => ({
    ...c('svc-bank', PORTS.bank),
    ...(shortWayIn(PUBLIC_ORIGIN) ? NOT_ASKED_AGAIN : {}),
    DATABASE_URL: dbUrl('svc_bank', secrets),
    TEST_AGE_DOOR: 'on',
    LEDGER_URL: urlOf('ledger'),
    IDENTITY_URL: urlOf('identity'),
    TRADE_URL: urlOf('trade'),
    NOTIFY_URL: urlOf('notify'),
    ...activityFault(),
    TRANSFER_BATCH_SIZE: '1',
    BANK_ACCOUNT_CURRENCIES: 'USDT,USDC,BTC,ETH',
    BANK_SPACE_LIMIT: '5',
    BANK_SPACE_UNLOCK_WAIT_HOURS: testValue('BANK_SPACE_UNLOCK_WAIT_HOURS'),
    BANK_INCOME_SORTER_MIN_CREDIT: testValue('BANK_INCOME_SORTER_MIN_CREDIT'),
    BANK_SHARED_POT_INVITE_MINUTES: testValue('BANK_SHARED_POT_INVITE_MINUTES'),
    BANK_SHARED_POT_PEOPLE_CAP: testValue('BANK_SHARED_POT_PEOPLE_CAP'),
    BANK_ACCOUNT_DETAILS_CURRENCIES: testValue('BANK_ACCOUNT_DETAILS_CURRENCIES'),
    BANK_CARD_ISSUER: 'card-sim',
    ...(testSite(PUBLIC_ORIGIN) && secrets.moneyRooms
      ? { BANK_TEST_SALES_URL: 'http://127.0.0.1:4064', BANK_TEST_SALES_SIGNING: secrets.moneyRooms }
      : {}),
    ...sharedDay(secrets),
    ...addressBookCap(),
    ...offrampCooling(),
    BANK_DESTINATION_SANCTIONS: LOCAL_TEST_SANCTIONED_DESTINATION,
    BANK_WALLET_PROOF_WINDOW_MINUTES: '30',
    BANK_WALLET_PROOF_VALID_DAYS: '180',
    BANK_ADDRESS_APPROVAL_LINK_MINUTES: '30',
    BANK_TEST_PARTNER: 'test',
    ...shopRate(),
    ...(process.env.LOCAL_STACK_WEEKLY_PAYDAY === 'on' ? { BANK_WEEKLY_PAYDAY: 'on' } : {}),
    ...(process.env.LOCAL_STACK_PAYDAY_TO_WALLET === 'on' ? { BANK_PAYDAY_TO: 'wallet' } : {}),
    ...(process.env.LOCAL_STACK_DOLLARS_AT_HOME === 'on' ? { BANK_DOLLARS_IN: 'wallet' } : {}),
    ...(process.env.LOCAL_STACK_MONTHLY_BILLS === 'on' ? { BANK_MONTHLY_BILLS: 'on' } : {}),
    ...(PUBLIC_ORIGIN ? { BANK_TEST_PARTNER_WRITES: 'tools', BANK_TEST_PARTNER_LABEL: 'Partner bank' } : {}),
    ...(userVenueKind(process.env.LOCAL_STACK_USER_VENUE) === 'sim'
      ? { BANK_TEST_CASH_LEG_RATES: 'EUR:USDC:1.08,USD:USDC:1', BANK_TEST_CASH_LEG_VENUE_URL: urlOf('test-venue') }
      : {}),
    BANK_TAX_EFFECTS: 'test',
    BANK_ONRAMP_RATES: 'ramp-sim',
    BANK_ONRAMP_SIM_JSON: testValue('BANK_ONRAMP_SIM_JSON'),
    BANK_ONRAMP_PARTNER: 'payin-sim',
    BANK_PAYIN_SIM_JSON: testValue('BANK_PAYIN_SIM_JSON'),
    BANK_PAYIN_SIM_PAGE_URL: urlOf('bank'),
    BANK_PAYIN_SIM_RETURN_URL: `${CUSTOMER_ORIGIN}/bank/ramps/new`,
    BANK_PAYIN_SIM_DELIVER_URL: `http://${CHAIN_HOST}:${CHAIN_PORTS.relay}/payin-deliver`,
    ...testPayIn(testChain?.()),
    ...(process.env.LOCAL_STACK_TEST_REGION_SERVED === 'off' ? { INTAFACED_TEST_BUSINESS_BLOCKS: 'TEST:AA' } : {}),
    ...moneyOutStepUp(),
    BANK_CARD_SIM_PARTNER_JSON: testValue('BANK_CARD_SIM_PARTNER_JSON'),
    BANK_CARD_PROGRAMME_JSON: testValue('BANK_CARD_PROGRAMME_JSON'),
    BANK_CARD_CASHBACK_RATES_JSON: testValue('BANK_CARD_CASHBACK_RATES_JSON'),
    BANK_CARD_SPEND_ASSETS: testValue('BANK_CARD_SPEND_ASSETS'),
    ...sendReview(),
    SCHEDULED_TRANSFERS_ENABLED: 'true',
    AUTO_INVEST_ENABLED: 'true',
  }),
});
