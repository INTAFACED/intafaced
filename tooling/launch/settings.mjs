// Settings for one launch rehearsal, made on a machine that is thrown away. Every secret is random. `prod` leaves blank what
// the owner hasn't decided. `test` differs in three things only: APP_ENV, the stand-in exchange, and TEST values for the blanks
// (tooling/profiles/test-owner-values). It is never `staging`: there and in `prod` nobody gets in without a signed sanctions list.
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { envFileValue } from '../scripts/local-test-compose-env.mjs';
import { loadProfile } from '../scripts/owner-settings.mjs';

export const SITE = 'https://intafaced.test';
/** The exchange shares svc-trade's own address, because a simulator answers nobody from outside (tooling/launch/stand-in.yml). */
export const STAND_IN_EXCHANGE = 'http://127.0.0.1:7560';
const made = [];
const kept = (value) => (made.push(value), value);
const secret = () => kept(randomBytes(32).toString('hex'));

/** Without these a service or compose itself refuses to start: whoever runs the platform decides them, none is a price. */
const TO_START = {
  AGENTS_FEE_ASSET_ID: 'USDC',
  AGENTS_METERING_ENABLED: 'false',
  AGENTS_USAGE_WINDOW_MINUTES: '60',
  DATABASE_POOL_MAX: '10',
  EDGE_BODY_LIMIT_BYTES: '1048576',
  EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS: '5',
  EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS: '30',
  EDGE_RATE_LIMIT_MAX: '6000',
  EDGE_RATE_LIMIT_WINDOW_MS: '60000',
  INDEXER_BATCH_SIZE: '50',
  INDEXER_FINALITY_DEPTH: '2',
  INDEXER_START_HEIGHT: '0',
  NOTIFY_MAX_DELIVERY_ATTEMPTS: '3',
  NOTIFY_REQUIRED_CHANNELS: 'none',
  NOTIFY_VERIFY_TTL_MINUTES: '15',
  P2P_DISPUTE_ESCALATION_RECHECK_SECONDS: '3600',
  P2P_DISPUTE_SLA_SECONDS: '604800',
  P2P_ESCROW_DEADLINE_SECONDS: '120',
  P2P_FEE_BPS: '0',
  P2P_INSTRUMENT_RETENTION_DAYS: '90',
  P2P_PAYMENT_DEADLINE_SECONDS: '180',
  P2P_RELEASE_DEADLINE_SECONDS: '1800',
  P2P_SWEEP_INTERVAL_SECONDS: '30',
  PROTOCOL_ENTRYPOINT_ADDRESS: '0x0000000071727De22E5E9d8BAf0edAc6f37da032',
  RECONCILE_CRON_MINUTES: '1',
  REGISTRATION_OPEN: 'true',
  TRANSFER_BATCH_SIZE: '1',
};

/** Stand-ins for a partner, a mail box, a file scanner or an AI model. The rehearsal has one stand-in: the exchange. */
const STAND_IN = /(_SIM_|_MOCK_|_TEST_)|^SUPPORT_(ATTACHMENT_STORE|MALWARE_SCANNER)$|^PROTOCOL_(EMBEDDED_WALLET_PROVIDER|PQ_RELAY_URL)$/;

function given(posture) {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const der = (key, type) => key.export({ format: 'der', type }).toString('base64url');
  const pair = { edge: secret(), ws: secret(), pay: secret(), trade: secret() };
  const env = {
    ...TO_START,
    APP_ENV: posture,
    VITE_MONEY: 'real',
    INTERNAL_SERVICE_SECRET: secret(),
    INTERNAL_SERVICE_BODY_BIND: 'require',
    JWT_ACCESS_SECRET: secret(),
    EDGE_PRINCIPAL_PRIVATE_KEY: kept(der(privateKey, 'pkcs8')),
    EDGE_PRINCIPAL_PUBLIC_KEY: publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url'),
    EDGE_ALLOWED_ORIGINS: SITE,
    // Both fronts, or everybody behind the https one shares one caller's limit.
    EDGE_TRUST_PROXY: '172.30.0.10,172.30.0.11',
    WS_TRUST_PROXY: '172.30.0.10,172.30.0.11',
    ADMIN_SESSION_SECRET: secret(),
    API_KEY_SIGNING_ENC_KEY: secret(),
    IDENTITY_TOTP_SECRET_KEY: secret(),
    IDENTITY_FLOW_SUBJECT_KEY: secret(),
    // Without this one people can sign up, and nobody can ever trade: their checks don't run.
    IDENTITY_KYC_DOC_KEY: secret(),
    IDENTITY_SIGNIN_CHALLENGE_KEY: secret(),
    SUPPORT_GUEST_ADDRESS_KEY: secret(),
    NOTIFY_SUPPORT_SERVICE_SECRET: secret(),
    IDENTITY_MAIL_TRANSPORT: 'http-gateway',
    IDENTITY_MAIL_GATEWAY_URL: 'https://mail.intafaced.test/send',
    IDENTITY_MAIL_GATEWAY_KEY: secret(),
    IDENTITY_MAIL_FROM: 'hello@intafaced.test',
    IDENTITY_MAIL_LINK_BASE: `${SITE}/`,
    WEBAUTHN_RP_ID: 'intafaced.test',
    WEBAUTHN_ORIGIN: SITE,
    PROTOCOL_CHAIN_ID: posture === 'prod' ? '8453' : '84532',
    PROTOCOL_RPC_URL: 'https://node.intafaced.test/',
    INDEXER_RPC_URL: 'https://node.intafaced.test/',
    INDEXER_VENUE_ADDRESS: '0x0000000071727De22E5E9d8BAf0edAc6f37da032',
    // Compose reads them although the AI gateway isn't started.
    LITELLM_CONFIG_PATH: '/dev/null',
    LITELLM_MASTER_KEY: secret(),
  };
  const own = {
    'svc-edge': { IDENTITY_OWNERSHIP_SECRET: pair.edge },
    'svc-ws': { IDENTITY_OWNERSHIP_SECRET: pair.ws },
    'svc-pay': { IDENTITY_ADMISSION_SECRET: pair.pay },
    'svc-trade': { IDENTITY_ADMISSION_SECRET: pair.trade, TRADE_AGENT_KEY_SEED: secret(), TRADE_VIP_PROOF_KEY: secret() },
    'svc-identity': {
      IDENTITY_EDGE_AUTHORITY_SECRET: pair.edge,
      IDENTITY_WS_AUTHORITY_SECRET: pair.ws,
      IDENTITY_PAY_ADMISSION_SECRET: pair.pay,
      IDENTITY_TRADE_ADMISSION_SECRET: pair.trade,
      IDENTITY_SHARE_TAG_KEY: secret(),
      IDENTITY_PAY_QR_KEY: secret(),
      NODE_EXTRA_CA_CERTS: '/launch/ca.pem',
    },
    'svc-protocol': { PROTOCOL_WALLET_SESSION_SECRET: secret() },
    'pg-backup': { PGPASSWORD: secret() },
  };
  return { env, own };
}

/** What the owner hasn't decided takes its TEST value. Returns the names. */
function madeUp({ env, own }, compose) {
  const names = [];
  const put = (service, name, value) => {
    if (new RegExp(`\\$\\{${name}[:}?-]`).test(compose)) env[name] = value;
    else (own[service] ??= {})[name] = value;
    names.push(name);
  };
  const secretly = new Set(Object.values(own).flatMap((settings) => Object.keys(settings)));
  for (const [name, { service, value }] of Object.entries(loadProfile().values))
    if (!STAND_IN.test(name) && !(name in env) && !secretly.has(name)) put(`svc-${service}`, name, value);
  put('svc-identity', 'IDENTITY_SIGNUP_CLOSED_COUNTRIES', 'AQ');
  put('svc-identity', 'IDENTITY_SIGNUP_MIN_AGE_YEARS', '18');
  put('svc-identity', 'IDENTITY_NEXT_FRONT_EVERYONE', 'yes');
  put('svc-protocol', 'PROTOCOL_WALLET_SESSION_ORIGINS', SITE);
  put('svc-protocol', 'PROTOCOL_VENUE_CONNECTION_TTL_SECONDS', '86400');
  put('svc-trade', 'TRADE_USER_VENUE_URL', STAND_IN_EXCHANGE);
  // Which markets we offer. In `prod` two founders say so, market by market, and this setting is refused.
  put('svc-trade', 'TRADE_USER_VENUE_TEST_LISTINGS', '*');
  return names;
}

/** An authority of our own and its certificate for the two addresses of the rehearsal, beside the settings. */
export function writeCertificate(root) {
  const dir = join(root, '.env.d');
  const openssl = (...args) => execFileSync('openssl', args, { cwd: dir, stdio: 'pipe' });
  openssl(
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-days',
    '2',
    '-subj',
    '/CN=Launch rehearsal',
    '-keyout',
    'ca.key',
    '-out',
    'ca.pem',
  );
  openssl('req', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=intafaced.test', '-keyout', 'site.key', '-out', 'site.csr');
  writeFileSync(join(dir, 'names'), 'subjectAltName=DNS:intafaced.test,DNS:mail.intafaced.test\n');
  openssl(
    'x509',
    '-req',
    '-in',
    'site.csr',
    '-CA',
    'ca.pem',
    '-CAkey',
    'ca.key',
    '-CAcreateserial',
    '-days',
    '2',
    '-extfile',
    'names',
    '-out',
    'site.pem',
  );
  chmodSync(join(dir, 'ca.pem'), 0o644);
  return readFileSync(join(dir, 'ca.pem'), 'utf8');
}

const file = (values) =>
  Object.entries(values)
    .map(([name, value]) => `${name}=${envFileValue(String(value))}\n`)
    .join('');

/** Writes `.env`, `.env.d/` and the SQL that takes every role off its published password, which is that function's one way out for a value. */
export function writeSettings(root, posture, change = () => {}) {
  const compose = readFileSync(join(root, 'docker-compose.apps.yml'), 'utf8');
  const settings = given(posture);
  const undecided = posture === 'prod' ? [] : madeUp(settings, compose);
  const roles = [...new Set([...compose.matchAll(/\$\{(SVC_[A-Z0-9_]+_DB_PASSWORD):-/g)].map((m) => m[1]))];
  for (const name of roles) settings.env[name] = secret();
  change(settings);
  if (process.env.GITHUB_ACTIONS === 'true') for (const value of made) console.log(`::add-mask::${value}`);
  rmSync(join(root, '.env.d'), { recursive: true, force: true });
  mkdirSync(join(root, '.env.d'), { mode: 0o700 });
  writeFileSync(join(root, '.env'), file(settings.env), { mode: 0o600 });
  for (const [service, values] of Object.entries(settings.own))
    writeFileSync(join(root, '.env.d', `${service}.env`), file(values), { mode: 0o600 });
  const sql = roles
    .map((name) => `ALTER ROLE ${name.replace(/_DB_PASSWORD$/, '').toLowerCase()} PASSWORD '${settings.env[name]}';\n`)
    .join('');
  return { sql: `${sql}ALTER ROLE intafaced PASSWORD '${settings.own['pg-backup'].PGPASSWORD}';\n`, undecided };
}
