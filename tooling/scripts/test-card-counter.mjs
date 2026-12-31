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
const local = (port) => 'http://127.0.0.1:' + port;
function practice(bank, slot) {
  const { stack, chain } = slotPorts(slot);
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
    ...`PATH HOME LANG TMPDIR LOCAL_STACK_STATE MALLOC_ARENA_MAX LOCAL_STACK_SLOT
    LOG_LEVEL OTEL_ENABLED DATABASE_SSL DATABASE_POOL_MAX NATS_STREAM_PREFIX
    EDGE_PRINCIPAL_PUBLIC_KEY EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS
    INTERNAL_SERVICE_SECRET INTERNAL_SERVICE_BODY_BIND JWT_ACCESS_SECRET INTAFACED_SCREENING_FAIL_CLOSED
    INTAFACED_BETA_SHORTCUT_CONFIRM TEST_AGE_DOOR TRANSFER_BATCH_SIZE SCHEDULED_TRANSFERS_ENABLED AUTO_INVEST_ENABLED
    INTAFACED_SANCTIONS_REGIONS INTAFACED_SANCTIONS_LIST_SOURCE S2S_AUTH_MODE S2S_KEYRING S2S_SIGNING_KID S2S_SIGNING_KEY`.split(/\s+/),
  ]);
  return Object.keys(bank).every((key) => known.has(key));
}

const hostSettings = new Set(
  `PATH HOME USER LOGNAME SHELL LANG LC_ALL LC_CTYPE TZ TERM TMPDIR PWD OLDPWD SHLVL _ XDG_RUNTIME_DIR
  LOCAL_STACK_TEST_CARD_ISSUER LOCAL_STACK_BETA_CARD_COUNTER LOCAL_STACK_SLOT LOCAL_STACK_STATE LOCAL_STACK_RESTART_ON_SETTINGS
  LOCAL_STACK_PG_DURABLE LOCAL_STACK_MARKET_INTERVAL LOCAL_STACK_QUANT_LAKE_CAPTURE_SECONDS LOCAL_STACK_BUILD_SCOPE
  LOCAL_STACK_PUBLIC_ORIGIN LOCAL_STACK_USER_VENUE LOCAL_STACK_VENUE_LISTINGS LOCAL_STACK_LIVE_TEST_NETWORK
  LOCAL_STACK_DESK_OUTSIDE_SOURCES LOCAL_STACK_TEST_MARKETS LOCAL_STACK_HOSTS LOCAL_STACK_SUPPORT_OFFICIAL_CHANNELS
  LOCAL_STACK_SUPPORT_MULE_POLICY LOCAL_STACK_VALUATION_PRICES LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET
  LOCAL_STACK_EMBEDDED_WALLET_WALKERS LOCAL_STACK_PAID_SIGNATURES_PER_MONTH LOCAL_STACK_PROFILE LOCAL_STACK_CHAIN_HISTORY
  LOCAL_STACK_WS_MAX_CONNECTIONS LOCAL_STACK_WS_PER_IP_MAX_CONNECTIONS LOCAL_STACK_VENUE_CONNECTION_TTL_SECONDS
  LOCAL_STACK_IDENTITY_REFRESH_RECOVERY_SECONDS LOCAL_STACK_SUPPORT_ATTACHMENT_LIMITS BETA_PUSH_GATEWAY LOCAL_STACK_ROOMS
  LOCAL_STACK_STRATEGY_RUNS LOCAL_STACK_PARTNER_DESK_URL LOCAL_STACK_EMBEDDED_WALLET_OWNER_WALK LOCAL_STACK_BACKEND_PREBUILT
  LOCAL_STACK_ANVIL_BIN INTAFACED_VOICE_ASSETS_DIR EDGE_CARD_ART_DIR NOTIFY_PUSH_GATEWAY_URL NOTIFY_PUSH_GATEWAY_TOKEN
  NOTIFY_PUSH_PUBLIC_KEY INTAFACED_SANCTIONS_REGIONS INTAFACED_SANCTIONS_LIST_SOURCE LOCAL_STACK_S2S`.split(/\s+/),
);

export function allowCounter({ origin, home, repo, state, env, bank }) {
  if (!env || !home || !repo || !state || !bank || !['hl-testnet', 'practice'].includes(env.LOCAL_STACK_USER_VENUE)) return false;
  if (!Object.keys(env).every((k) => hostSettings.has(k)) || (env.HOME !== undefined && env.HOME !== home)) return false;
  if (env.LOCAL_STACK_STATE !== undefined && env.LOCAL_STACK_STATE !== state) return false;
  const slotText = env.LOCAL_STACK_SLOT ?? '0';
  if (!/^(?:[0-9]|1[0-5])$/.test(slotText)) return false;
  const slot = Number(slotText);
  const root = path.join(home, '.intafaced', 'beta');
  const localOnly = origin === null || origin === undefined;
  if (localOnly) {
    if (
      env.LOCAL_STACK_TEST_CARD_ISSUER !== 'on' ||
      env.LOCAL_STACK_PUBLIC_ORIGIN !== undefined ||
      env.LOCAL_STACK_BETA_CARD_COUNTER !== undefined ||
      slot === BETA_SLOT ||
      repo.startsWith(root + '/') ||
      state.startsWith(root + '/')
    )
      return false;
  } else if (
    origin !== PUBLIC_ORIGIN ||
    env.LOCAL_STACK_PUBLIC_ORIGIN !== PUBLIC_ORIGIN ||
    env.LOCAL_STACK_BETA_CARD_COUNTER !== COUNTER ||
    env.LOCAL_STACK_TEST_CARD_ISSUER !== undefined ||
    repo !== path.join(root, 'checkout') ||
    state !== path.join(root, 'state') ||
    env.LOCAL_STACK_STATE !== state ||
    slot !== BETA_SLOT ||
    env.LOCAL_STACK_PROFILE !== 'launch-desk' ||
    env.LOCAL_STACK_PG_DURABLE !== '1' ||
    env.LOCAL_STACK_RESTART_ON_SETTINGS !== 'on' ||
    counterSwitch(root) !== COUNTER
  )
    return false;
  return privateState(repo, state) && practice(bank, slot);
}
