// A public origin still rules out the ordinary local issuer switch. The beta
// host may request exactly this test combination in its own checkout and slot.
import path from 'node:path';
import fs from 'node:fs';
import { PUBLIC_ORIGIN } from '../beta/beta-front.mjs';
import { BETA_SLOT } from './stack-rule.mjs';
import { slotPorts, TEST_CHAIN_ID } from './local-test-facts.mjs';
import { loadProfile } from './owner-settings.mjs';

export const COUNTER = 'bank=test,card=card-sim,issuer=stand-in,maker=stand-in';
export function counterSwitch(root) {
  if (!root) return 'off';
  try {
    const file = path.join(root, 'test-card-counter');
    const info = fs.lstatSync(file);
    if (
      info.isFile() &&
      info.uid === process.getuid?.() &&
      !(info.mode & 0o022) &&
      info.nlink === 1 &&
      info.size <= 128 &&
      fs.readFileSync(file, 'utf8').trim() === COUNTER
    )
      return COUNTER;
  } catch {
    /* Missing or unreadable means off. */
  }
  return 'off';
}

function privateState(repo, state) {
  try {
    for (const dir of [repo, state]) if (fs.realpathSync(dir) !== dir) return false;
    const data = path.join(state, 'data');
    if (fs.existsSync(data) && fs.realpathSync(data) !== data) return false;
    for (const name of [
      'test-card-issuer.signing',
      'test-card-issuer.sqlite',
      'test-card-issuer.sqlite-wal',
      'test-card-issuer.sqlite-shm',
    ]) {
      const info = fs.lstatSync(path.join(data, name), { throwIfNoEntry: false });
      if (
        info &&
        (!info.isFile() ||
          info.nlink !== 1 ||
          info.uid !== process.getuid?.() ||
          (name.endsWith('.signing') && (info.size !== 32 || info.mode & 0o077)))
      )
        return false;
    }
    return true;
  } catch {
    return false;
  }
}
const { stack, chain } = slotPorts(BETA_SLOT);
const local = (port) => 'http://127.0.0.1:' + port;
function practice(bank) {
  const fixed = {
    APP_ENV: 'dev',
    NODE_ENV: 'development',
    SERVICE_NAME: 'svc-bank',
    HTTP_HOST: '127.0.0.1',
    HTTP_PORT: String(stack.bank),
    BANK_TEST_PARTNER: 'test',
    BANK_TEST_PARTNER_WRITES: 'tools',
    BANK_CARD_ISSUER: 'card-sim',
    BANK_ONRAMP_PARTNER: 'payin-sim',
    BANK_ONRAMP_RATES: 'ramp-sim',
    BANK_TAX_EFFECTS: 'test',
    BANK_PAYIN_SIM_PAGE_URL: local(stack.bank),
    BANK_PAYIN_SIM_RETURN_URL: local(stack.customer) + '/bank/ramps/new',
    BANK_PAYIN_SIM_DELIVER_URL: local(chain.relay) + '/payin-deliver',
    LEDGER_URL: local(stack.ledger),
    IDENTITY_URL: local(stack.identity),
    TRADE_URL: local(stack.trade),
    NATS_URL: 'nats://127.0.0.1:' + stack.nats,
  };
  for (const [key, value] of Object.entries(fixed)) if (bank[key] !== value) return false;
  const profile = loadProfile().values;
  for (const key of [
    'BANK_CARD_SIM_PARTNER_JSON',
    'BANK_CARD_PROGRAMME_JSON',
    'BANK_CARD_CASHBACK_RATES_JSON',
    'BANK_CARD_SPEND_ASSETS',
    'BANK_PAYIN_SIM_JSON',
    'BANK_ONRAMP_SIM_JSON',
  ]) {
    if (!profile[key] || bank[key] !== profile[key].value) return false;
  }
  if (bank.BANK_TEST_CASH_LEG_VENUE_URL !== undefined && bank.BANK_TEST_CASH_LEG_VENUE_URL !== local(stack['test-venue'])) return false;
  if (
    Object.keys(bank).some((k) => k.startsWith('BANK_TEST_PAY_IN_')) &&
    (bank.BANK_TEST_PAY_IN_RPC_URL !== local(chain.anvil) ||
      bank.BANK_TEST_PAY_IN_CHAIN_ID !== String(TEST_CHAIN_ID) ||
      !/^0x[a-fA-F0-9]{40}$/.test(bank.BANK_TEST_PAY_IN_TOKEN))
  )
    return false;
  try {
    const db = new URL(bank.DATABASE_URL);
    if (
      db.protocol !== 'postgres:' ||
      db.hostname !== '127.0.0.1' ||
      db.port !== String(stack.postgres) ||
      db.pathname !== '/intafaced_local_test' ||
      db.search ||
      db.hash
    )
      return false;
  } catch {
    return false;
  }
  const known = new Set([
    'BANK_ACCOUNT_CURRENCIES',
    'BANK_ACCOUNT_DETAILS_CURRENCIES',
    'BANK_ADDRESS_APPROVAL_LINK_MINUTES',
    'BANK_ADDRESS_BOOK_CAP',
    'BANK_DESTINATION_SANCTIONS',
    'BANK_INCOME_SORTER_MIN_CREDIT',
    'BANK_OFFRAMP_COOLING_HOURS',
    'BANK_ONRAMP_SIM_JSON',
    'BANK_PAYIN_SIM_JSON',
    'BANK_SHARED_POT_INVITE_MINUTES',
    'BANK_SHARED_POT_PEOPLE_CAP',
    'BANK_SPACE_LIMIT',
    'BANK_SPACE_UNLOCK_WAIT_HOURS',
    'BANK_TEST_CASH_LEG_RATES',
    'BANK_WALLET_PROOF_VALID_DAYS',
    'BANK_WALLET_PROOF_WINDOW_MINUTES',
    ...Object.keys(fixed),
    'DATABASE_URL',
    'BANK_TEST_CASH_LEG_VENUE_URL',
    'BANK_TEST_PAY_IN_RPC_URL',
    'BANK_TEST_PAY_IN_CHAIN_ID',
    'BANK_TEST_PAY_IN_TOKEN',
    'BANK_TEST_PARTNER_LABEL',
    'BANK_CARD_SIM_PARTNER_JSON',
    'BANK_CARD_PROGRAMME_JSON',
    'BANK_CARD_CASHBACK_RATES_JSON',
    'BANK_CARD_SPEND_ASSETS',
  ]);
  return !Object.keys(bank).some(
    (k) =>
      !known.has(k) && (/^(RAIL_|TEST_CARD_|BANK_)/.test(k) || /(_URL|_RPC|_CHAIN_ID|_NETWORK|_PRIVATE_KEY|_API_KEY|_ADDRESS)$/.test(k)),
  );
}

export function allowCounter({ origin, home, repo, state, env, bank }) {
  if (!origin) return env.LOCAL_STACK_TEST_CARD_ISSUER === 'on';
  if (
    origin !== PUBLIC_ORIGIN ||
    env.LOCAL_STACK_PUBLIC_ORIGIN !== PUBLIC_ORIGIN ||
    env.LOCAL_STACK_BETA_CARD_COUNTER !== COUNTER ||
    env.LOCAL_STACK_TEST_CARD_ISSUER
  )
    return false;
  const root = path.join(home, '.intafaced', 'beta');
  if (
    repo !== path.join(root, 'checkout') ||
    state !== path.join(root, 'state') ||
    env.LOCAL_STACK_STATE !== state ||
    env.LOCAL_STACK_SLOT !== String(BETA_SLOT) ||
    env.LOCAL_STACK_PROFILE !== 'launch-desk' ||
    env.LOCAL_STACK_PG_DURABLE !== '1' ||
    env.LOCAL_STACK_RESTART_ON_SETTINGS !== 'on'
  )
    return false;
  if (counterSwitch(root) !== COUNTER || !privateState(repo, state)) return false;
  if (
    Object.keys(env).some(
      (key) =>
        env[key] &&
        /^(RAIL_|BANK_|TEST_ISSUER_|TEST_CARD_|PARTNER_|ISSUER_|LOCAL_STACK_BANK_|PAYMENT_|RPC_URL$|CHAIN_ID$|PRIVATE_KEY$|CARD_|PAYIN_|PAYOUT_|LOCAL_STACK_(?:CARD_|PARTNER_|ISSUER_)|.+_(?:RPC_URL|CHAIN_ID|PRIVATE_KEY|PARTNER_URL|ISSUER_URL|CARD_KEY)$)/.test(
          key,
        ),
    )
  )
    return false;
  return practice(bank);
}
