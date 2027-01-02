// Every setting of a host, made on that host: the secrets are random and never leave it except sealed (tooling/host/store.mjs),
// what the owner decides comes from their own file (owner.env.example lists it), and the rest follows from the address.
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { generateInvites } from '../scripts/local-founder-seed.mjs';
import { envFileValue } from '../scripts/local-test-compose-env.mjs';
import { busFile, keyName, MAKES_STREAMS, ON_THE_BUS } from './bus.mjs';

const BUS_KEYS = [...Object.keys(ON_THE_BUS), MAKES_STREAMS].map(keyName);

/** What whoever runs the platform decides and nobody pays for. The owner's file may say otherwise. */
const RUNNING = {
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
  IDENTITY_MAX_SUB_ACCOUNTS: '100',
  NOTIFY_REQUIRED_CHANNELS: 'none',
  NOTIFY_VERIFY_TTL_MINUTES: '15',
  OPS_DATABASE_POOL_MAX: '5',
  // An alarm about our books that nobody has ended rings again every hour.
  OPS_RECON_ALERT_REPEAT_SECONDS: '3600',
  OTEL_ENABLED: 'false',
  PROTOCOL_ENTRYPOINT_ADDRESS: '0x0000000071727De22E5E9d8BAf0edAc6f37da032',
  RECONCILE_CRON_MINUTES: '1',
  REGISTRATION_OPEN: 'false',
  // Repeating and spread orders are taken either way, and without this they never run.
  TRADE_ALGO_JOBS_ENABLED: 'true',
  // The European Central Bank's public rates: no account, no key.
  TRADE_DAY_RATES_SOURCE: 'ecb',
  // The public calendars of the Federal Reserve, the ECB and the US statistics offices: no account, no key.
  TRADE_BIG_DATES_SOURCE: 'publishers',
  TRANSFER_BATCH_SIZE: '1',
};
/**
 * The same for one service: paces, tries and how long a code works. Blank, the service refuses, so nobody has to be asked about them.
 * The beta's values, apart from the ones that say why not. The owner's file may say otherwise.
 */
const RUNNING_OF = {
  'svc-edge': {
    // What one call of a program costs of the allowance below (IDENTITY_API_RATE_LIMITS).
    EDGE_RATE_ROUTE_COSTS: JSON.stringify([
      { route: 'GET /api/v1/account/balance', cost: 2 },
      { route: 'POST /api/v1/orders', cost: 2 },
      { route: '* /api/v1/**', cost: 1 },
      { route: '* /api/trade/**', cost: 1 },
      { route: '* /api/pay/**', cost: 1 },
    ]),
  },
  'svc-identity': {
    // As long as the code to sign in, and ten minutes are the most NIST allows (SP 800-63B, 5.1.3).
    IDENTITY_EMAIL_CONFIRM_TTL_SECONDS: '600',
    IDENTITY_EMAIL_CONFIRM_CODE_MAX_ATTEMPTS: '5',
    IDENTITY_EMAIL_CONFIRM_RESEND_SECONDS: '10',
    IDENTITY_EMAIL_CONFIRM_RATE_MAX: '5',
    IDENTITY_EMAIL_CONFIRM_RATE_WINDOW_SECONDS: '3600',
    IDENTITY_CONTACT_CHANGE_TTL_SECONDS: '600',
    IDENTITY_CONTACT_CHANGE_MAX_ATTEMPTS: '5',
    IDENTITY_RECEIVE_CONTACT_MAX: '20',
    IDENTITY_RECEIVE_CONTACT_CODE_TTL_SECONDS: '600',
    IDENTITY_RECEIVE_CONTACT_CODE_MAX_ATTEMPTS: '5',
    // One of us asks for somebody's trading to be paused, and a second one agrees.
    IDENTITY_TRADING_RESTRICT_REQUIRES_APPROVAL: 'true',
    IDENTITY_EXTRA_CONTROLS_MIN: '2',
    IDENTITY_SHARE_TAG_HITS_PER_IP_MINUTE: '600',
    // Keys for somebody's own programs: how many, how fast, and how long a forgotten one lives (90 days).
    IDENTITY_API_KEYS_MAX_BY_TIER: 'none=100,basic=100,full=100,institutional=100',
    IDENTITY_PORTFOLIO_KEYS_MAX: '100',
    IDENTITY_DEVELOPER_ROLES: 'keys_admin,keys_read',
    IDENTITY_REQUEST_SIGN_WINDOW_SECONDS: '300',
    IDENTITY_API_KEY_ROTATE_OVERLAP_MAX_SECONDS: '300',
    IDENTITY_API_KEY_IDLE_EXPIRY_SECONDS: '7776000',
    IDENTITY_API_RATE_LIMITS: JSON.stringify({
      tiers: [
        { id: 'base', burst: 60, refillPerMinute: 1200 },
        { id: 'sandbox', burst: 30, refillPerMinute: 600 },
        { id: 'user', burst: 75, refillPerMinute: 1200 },
      ],
      grantCeilingPerMinute: 6000,
    }),
  },
  'svc-notify': {
    NOTIFY_ALERT_WEBHOOK_PORTS: '443',
    NOTIFY_ALERT_WEBHOOK_RETRY_SECONDS: '5,5,5',
  },
  'svc-support': {
    // For whoever can't sign in. Five letters an hour from one address; the beta's 1,000 are for our own tests.
    SUPPORT_GUEST_LINK_TTL_MINUTES: '30',
    SUPPORT_GUEST_RATE_LIMIT: '5',
    SUPPORT_GUEST_RATE_WINDOW_SECONDS: '3600',
    SUPPORT_GUEST_RETENTION_DAYS: '30',
  },
  'svc-trade': {
    TRADE_AGENT_ACCOUNT_ASSET: 'USDC',
    TRADE_CHART_CONTROL_EXPORT_ROW_LIMIT: '1000',
    TRADE_CONVERT_ACCEPT_WINDOW_MS: '30000',
    TRADE_VENUE_DAY_LINES_PACE_MS: '12000',
  },
};
/**
 * Rooms beside the app that start only when the owner's file names them (ROOMS), and the settings in which the others hear where one
 * stands. Each refuses a real network by itself, so for now they are for the copy.
 */
export const ROOMS = {
  money: {
    env: 'MONEY_URL',
    'svc-trade': 'TRADE_MONEY_URL',
    'svc-get-paid': 'GET_PAID_MONEY_URL',
    'svc-personal-pay': 'PERSONAL_PAY_MONEY_URL',
  },
  'partner-desk': { 'svc-trade': 'TRADE_PARTNER_DESK_URL' },
  'payout-desk': {},
  'personal-pay': { env: 'PERSONAL_PAY_URL', 'svc-trade': 'TRADE_PERSONAL_PAY_URL', 'svc-identity': 'IDENTITY_PAY_URL' },
};
/** Where the dollars of a payment link are real: Base. svc-money refuses to start on it, and then no start of this machine would count as done. */
const REAL_NETWORKS = new Set(['8453']);
/** Of the 1,200 points a minute that the exchange gives one address; the app keeps 700 (services/svc-partner-desk/README.md). */
const DESKS_WEIGHT = '500';
/** Nothing starts, or nobody could ever sign in, without these. */
export const NEEDED = [
  'SITE',
  'IDENTITY_MAIL_GATEWAY_URL',
  'IDENTITY_MAIL_GATEWAY_KEY',
  'IDENTITY_MAIL_FROM',
  'PROTOCOL_RPC_URL',
  'PROTOCOL_CHAIN_ID',
  'INDEXER_RPC_URL',
  'INDEXER_VENUE_ADDRESS',
  'BACKUP_ENDPOINT',
  'BACKUP_REGION',
  'BACKUP_BUCKET',
  'BACKUP_KEY_ID',
  'BACKUP_KEY_SECRET',
];
/** The name in the code for what this machine is. A copy for testing can't reach real money: every service refuses it at its start. */
const POSTURE = {
  production: { APP_ENV: 'prod' },
  copy: { APP_ENV: 'staging', INTAFACED_BETA_POSTURE: 'test-networks' },
  rehearsal: { APP_ENV: 'test' },
};

/** `[svc-trade]` starts what only that service gets; above the first one stands what compose passes on itself. Blank is not decided. */
export function readOwnerFile(text) {
  const owner = { env: {}, own: {} };
  let into = owner.env;
  for (const [i, raw] of text.split('\n').entries()) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const service = /^\[(svc-[a-z-]+)\]$/.exec(line)?.[1];
    if (service) {
      into = owner.own[service] ??= {};
      continue;
    }
    const [, name, value] = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line) ?? [];
    if (!name) throw new Error(`line ${i + 1} of the owner's file is neither NAME=value, [service] nor a comment`);
    if (value.trim() !== '') into[name] = value.trim().replace(/^(['"])(.*)\1$/, '$2');
  }
  return owner;
}

/** One key pair for each service that calls another: its own private half, and everybody's public halves. */
function serviceKeys(names, der) {
  const keys = [];
  const own = {};
  for (const svc of names) {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const kid = `${svc}.k1`;
    keys.push({ kid, svc, use: 's2s', x: publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url') });
    own[svc] = { S2S_SIGNING_KID: kid, S2S_SIGNING_KEY: der(privateKey) };
  }
  return { keyring: JSON.stringify({ keys }), own };
}

/** Who our pushes come from (RFC 8292). A phone that said yes said it to this key, so it stays for good. */
function pushSender(kept, site) {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const { x, y, d } = privateKey.export({ format: 'jwk' });
  const point = Buffer.concat([Buffer.from([4]), Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')]);
  return {
    publicKey: point.toString('base64url'),
    privateKey: kept(d),
    token: kept(randomBytes(32).toString('base64url')),
    subject: `mailto:alarm@${site}`,
  };
}

/** The services in compose that call another one and so sign, and the ones that are only asked. */
const SIGNS =
  /^svc-(bank|edge|get-paid|identity|ledger|money|notify|onchain-desk|ops|partner-desk|payout-desk|personal-pay|protocol|savings|support|trade|ws)$/;

/** What the rooms that start need, and what the rest has to know about them: `{ env, own }`. */
function roomSettings(named, { compose, site, desks, links }) {
  const rooms = (named ?? '').split(',').flatMap((one) => one.trim() || []);
  const isReal = REAL_NETWORKS.has(links?.GET_PAID_CHAIN_ID);
  if (isReal && rooms.includes('money')) throw new Error('ROOMS: svc-money takes no real dollars, so it can’t start beside links that do');
  // One wallet pays by a link, to people and into savings, so svc-money, which counts what all of them have promised, starts with the links.
  if (links && !isReal && !rooms.includes('money')) rooms.push('money');
  const env = {};
  const own = {};
  const addressOf = (room) => {
    const port = new RegExp(`\\n      SERVICE_NAME: svc-${room}\\n      HTTP_PORT: '(\\d+)'`).exec(compose)?.[1];
    if (!port) throw new Error(`ROOMS: docker-compose.apps.yml has no svc-${room}`);
    return `http://svc-${room}:${port}`;
  };
  // Nobody answers there. So the wallets that the app made pay nothing and give nothing back, and whoever pays from a wallet of their own needs no yes.
  if (isReal) own['svc-get-paid'] = { GET_PAID_MONEY_URL: addressOf('money') };
  for (const room of rooms) {
    if (!Object.hasOwn(ROOMS, room)) throw new Error(`ROOMS: "${room}" is none of ${Object.keys(ROOMS).join(', ')}`);
    const at = addressOf(room);
    const { env: door, ...tells } = ROOMS[room];
    if (door) env[door] = at;
    for (const [service, name] of Object.entries(tells)) (own[service] ??= {})[name] = at;
  }
  if (rooms.includes('money')) {
    const pays = [links && 'get-paid', rooms.includes('personal-pay') && 'people-pay'].filter(Boolean);
    own['svc-money'] = {
      ...(pays.length ? { MONEY_ROOMS: pays.join() } : {}),
      ...(links
        ? { MONEY_RPC_URL: links.GET_PAID_RPC_URL, MONEY_CHAIN_ID: links.GET_PAID_CHAIN_ID, MONEY_TOKEN: links.GET_PAID_TOKEN }
        : {}),
    };
  }
  if (rooms.includes('partner-desk')) {
    const weight = desks?.VENUE_WEIGHT_PER_MINUTE ?? DESKS_WEIGHT;
    own['svc-partner-desk'] = { VENUE_WEIGHT_PER_MINUTE: weight, PARTNER_DESK_APP_URL: `https://${site}` };
    // Both ask the exchange from this machine's one address, and what the desks use the app leaves alone.
    env.HL_OTHERS_WEIGHT_PER_MINUTE = weight;
  }
  return { rooms, env, own };
}

export function makeSettings({ as, owner, compose }) {
  if (!POSTURE[as]) throw new Error(`a machine is one of ${Object.keys(POSTURE).join(', ')}`);
  const missing = NEEDED.filter((name) => !owner.env[name]);
  if (missing.length) throw new Error(`the owner's file leaves these blank, and nothing starts without them: ${missing.join(', ')}`);
  const secrets = [];
  const kept = (value) => (secrets.push(value), value);
  const secret = () => kept(randomBytes(32).toString('hex'));
  const der = (key) => kept(key.export({ format: 'der', type: 'pkcs8' }).toString('base64url'));
  const {
    SITE: site,
    PUSH,
    ROOMS: named,
    GET_PAID,
    BACKUP_ENDPOINT,
    BACKUP_REGION,
    BACKUP_BUCKET,
    BACKUP_KEY_ID,
    BACKUP_KEY_SECRET,
    ...decided
  } = owner.env;
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(site)) throw new Error('SITE is a name alone, such as app.example.com');
  // No message leaves the real-money application for anybody's phone unless the owner says so. The copy rings the founders for it then.
  const push = as === 'production' ? (PUSH === 'on' ? 'on' : 'off') : 'on';
  // Payment links stand still too until the owner switches them on and says on which network. On Base they hand out nothing without the release that both founders signed.
  const getPaid = GET_PAID === 'on';
  const unsaid = ['GET_PAID_CHAIN_ID', 'GET_PAID_RPC_URL', 'GET_PAID_TOKEN', 'GET_PAID_TRADING_PAYS_FROM'].filter(
    (name) => !owner.own['svc-get-paid']?.[name],
  );
  if (getPaid && unsaid.length) throw new Error(`GET_PAID is on, and under [svc-get-paid] these are blank: ${unsaid.join(', ')}`);
  const edge = generateKeyPairSync('ed25519');
  const pair = { edge: secret(), ws: secret(), pay: secret(), trade: secret() };
  const invites = generateInvites();
  const sender = pushSender(kept, site);
  const names = [...new Set([...compose.matchAll(/\n      SERVICE_NAME: (svc-[a-z-]+)\n/g)].map((found) => found[1]))];
  const keys = serviceKeys(
    names.filter((name) => SIGNS.test(name)),
    der,
  );
  const beside = roomSettings(named, { compose, site, desks: owner.own['svc-partner-desk'], links: getPaid && owner.own['svc-get-paid'] });
  const profiles = [push === 'on' && 'push', getPaid && 'get-paid', ...beside.rooms].filter(Boolean);
  const env = {
    ...RUNNING,
    ...beside.env,
    VITE_MONEY: as === 'copy' ? 'test' : 'real',
    SITE: site,
    DATABASE_LINE: '?sslmode=verify-full',
    PG_BACKUP_PASSWORD: secret(),
    WATCH_DB_PASSWORD: secret(),
    WATCH_KEY: secret(),
    // A copy for testing wakes nobody about itself. It looks at production from outside.
    WATCH_RINGS: as === 'copy' ? 'off' : 'on',
    JWT_ACCESS_SECRET: secret(),
    EDGE_PRINCIPAL_PRIVATE_KEY: der(edge.privateKey),
    EDGE_PRINCIPAL_PUBLIC_KEY: edge.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url'),
    EDGE_ALLOWED_ORIGINS: `https://${site}`,
    // Both fronts, or everybody behind the HTTPS one shares one caller's limit.
    EDGE_TRUST_PROXY: '172.30.0.10,172.30.0.11',
    WS_TRUST_PROXY: '172.30.0.10,172.30.0.11',
    ADMIN_SESSION_SECRET: kept(randomBytes(32).toString('base64url')),
    ADMIN_BFF_SHARED_SECRET: secret(),
    API_KEY_SIGNING_ENC_KEY: secret(),
    IDENTITY_TOTP_SECRET_KEY: secret(),
    IDENTITY_FLOW_SUBJECT_KEY: secret(),
    // Without this one people can sign up, and nobody can ever trade: their checks don't run.
    IDENTITY_KYC_DOC_KEY: secret(),
    IDENTITY_SIGNIN_CHALLENGE_KEY: secret(),
    SUPPORT_GUEST_ADDRESS_KEY: secret(),
    NOTIFY_SUPPORT_SERVICE_SECRET: secret(),
    WATCH_PUSHES: push,
    ...(profiles.length > 0 ? { COMPOSE_PROFILES: profiles.join(',') } : {}),
    ...(push === 'on' ? { NOTIFY_PUSH_GATEWAY_URL: 'http://push:6295/push', NOTIFY_PUSH_GATEWAY_TOKEN: sender.token } : {}),
    SUPPORT_PUBLIC_ORIGIN: `https://${site}`,
    // Whoever names the coins to watch for (TRADE_WALLET_WATCH_TOKENS) means the network the wallets live on.
    ...(decided.TRADE_WALLET_WATCH_TOKENS
      ? {
          TRADE_WALLET_WATCH_RPC_URL: decided.PROTOCOL_RPC_URL,
          TRADE_WALLET_WATCH_CHAIN_ID: decided.PROTOCOL_CHAIN_ID,
          // A minute of Base's blocks, so that nobody hears of money that was taken back.
          TRADE_WALLET_WATCH_CONFIRMATIONS: '30',
        }
      : {}),
    ...(getPaid ? { GET_PAID_URL: 'http://svc-get-paid:4064' } : {}),
    // The owner's file asks once who the founders are, for svc-trade. The lock of the payment links hears it from compose.
    ...(owner.own['svc-trade']?.REAL_MONEY_FOUNDERS ? { REAL_MONEY_FOUNDERS: owner.own['svc-trade'].REAL_MONEY_FOUNDERS } : {}),
    IDENTITY_MAIL_TRANSPORT: 'http-gateway',
    IDENTITY_MAIL_LINK_BASE: `https://${site}/`,
    WEBAUTHN_RP_ID: site,
    WEBAUTHN_ORIGIN: `https://${site}`,
    // Only the hashes: the two codes themselves go to the founders, once.
    IDENTITY_FOUNDER_INVITE_HASHES: invites.hashes.join(','),
    IDENTITY_FOUNDER_INVITE_EXPIRES_AT: invites.expiresAt,
    ...decided,
    ...POSTURE[as],
  };
  const own = {
    'svc-edge': { IDENTITY_OWNERSHIP_SECRET: pair.edge, EDGE_GEO_COUNTRY_HEADER: 'x-caller-country' },
    'svc-ws': { IDENTITY_OWNERSHIP_SECRET: pair.ws },
    'svc-trade': { IDENTITY_ADMISSION_SECRET: pair.trade, TRADE_AGENT_KEY_SEED: secret(), TRADE_VIP_PROOF_KEY: secret() },
    'svc-identity': {
      IDENTITY_EDGE_AUTHORITY_SECRET: pair.edge,
      IDENTITY_WS_AUTHORITY_SECRET: pair.ws,
      IDENTITY_PAY_ADMISSION_SECRET: pair.pay,
      IDENTITY_TRADE_ADMISSION_SECRET: pair.trade,
      IDENTITY_SHARE_TAG_KEY: secret(),
      IDENTITY_PAY_QR_KEY: secret(),
      IDENTITY_FOUNDER_SESSION_SCOPES: 'admin:read,admin:write',
      IDENTITY_ACTION_APPROVAL_TTL_SECONDS: '3600',
    },
    'svc-protocol': { PROTOCOL_WALLET_SESSION_SECRET: secret(), PROTOCOL_WALLET_SESSION_ORIGINS: `https://${site}` },
    'svc-notify': {
      NOTIFY_PUBLIC_ORIGIN: `https://${site}`,
      NOTIFY_VERIFY_CODE_PEPPER: secret(),
      NOTIFY_STATUS_LINK_SECRET: secret(),
      ...(push === 'on' ? { NOTIFY_PUSH_PUBLIC_KEY: sender.publicKey } : {}),
    },
    // Whoever buys by a link sends it from their own wallet, so no key of ours has to lie here for that.
    ...(getPaid ? { 'svc-get-paid': { GET_PAID_SENDS: 'buyer' } } : {}),
  };
  for (const more of [RUNNING_OF, beside.own]) for (const [name, values] of Object.entries(more)) own[name] = { ...own[name], ...values };
  // Every service checks who calls it against the public halves, and no shared secret opens anything any more.
  for (const name of names) (own[name] ??= {}).S2S_KEYRING = keys.keyring;
  for (const [name, mine] of Object.entries(keys.own)) Object.assign(own[name], { S2S_AUTH_MODE: 'keypair', ...mine });
  for (const [name, values] of Object.entries(owner.own)) Object.assign((own[name] ??= {}), values);

  // Every role a service or its migrations sign in with. A role that nothing signs in with any more can't sign in.
  const roles = [...new Set([...compose.matchAll(/\$\{(SVC_[A-Z0-9_]+_DB_PASSWORD):-/g)].map((found) => found[1]))];
  for (const name of roles) env[name] = secret();
  // Nobody speaks on the message bus without a key, and each service has its own.
  for (const name of BUS_KEYS) env[name] = secret();
  const store = {
    PGBACKREST_REPO1_TYPE: 's3',
    PGBACKREST_REPO1_PATH: `/${as}/database`,
    PGBACKREST_REPO1_S3_ENDPOINT: BACKUP_ENDPOINT,
    PGBACKREST_REPO1_S3_REGION: BACKUP_REGION,
    PGBACKREST_REPO1_S3_BUCKET: BACKUP_BUCKET,
    PGBACKREST_REPO1_S3_KEY: BACKUP_KEY_ID,
    PGBACKREST_REPO1_S3_KEY_SECRET: kept(BACKUP_KEY_SECRET),
    PGBACKREST_REPO1_S3_URI_STYLE: 'path',
    PGBACKREST_REPO1_STORAGE_CA_FILE: '/settings/store.pem',
    // What lies at the other place is unreadable there.
    PGBACKREST_REPO1_CIPHER_TYPE: 'aes-256-cbc',
    PGBACKREST_REPO1_CIPHER_PASS: secret(),
  };
  return { env, own, store, sender, secrets, invites: invites.codes };
}

const lines = (values) =>
  Object.entries(values)
    .map(([name, value]) => `${name}=${envFileValue(String(value))}\n`)
    .join('');

const roleOf = (name) => name.replace(/_DB_PASSWORD$/, '').toLowerCase();
/** Runs once, in an empty database, before anybody can connect: no role is ever reachable with the password everybody can read. */
function rolesSql(env) {
  const roles = Object.keys(env).filter((name) => /^SVC_[A-Z0-9_]+_DB_PASSWORD$/.test(name));
  const used = roles.map((name) => `'${roleOf(name)}'`).join(', ');
  return `${roles.map((name) => `ALTER ROLE ${roleOf(name)} PASSWORD '${env[name]}';\n`).join('')}DO $$ DECLARE one text; BEGIN
  FOR one IN SELECT rolname FROM pg_roles WHERE (rolname LIKE 'svc\\_%' OR rolname = 'intafaced_ops') AND rolname NOT IN (${used})
  LOOP EXECUTE format('ALTER ROLE %I NOLOGIN PASSWORD NULL', one); END LOOP; END $$;\n`;
}

/** An authority that only this host knows, and the database's certificate by it: who answers at `postgres` has to show it. */
function databaseCertificate(dir) {
  const openssl = (...words) => execFileSync('openssl', words, { cwd: dir, stdio: 'pipe' });
  const ec = ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes'];
  writeFileSync(join(dir, 'names'), 'subjectAltName=DNS:postgres\n');
  openssl('req', '-x509', ...ec, '-days', '3650', '-subj', '/CN=our own database', '-keyout', 'authority.key', '-out', 'authority.pem');
  openssl('req', ...ec, '-subj', '/CN=postgres', '-keyout', 'server.key', '-out', 'server.csr');
  openssl(
    ...'x509 -req -in server.csr -CA authority.pem -CAkey authority.key -CAcreateserial -days 3650 -extfile names -out server.pem'.split(
      ' ',
    ),
  );
  // Nobody signs a second one: a new certificate comes with a new authority.
  execFileSync('rm', ['-f', 'authority.key', 'server.csr', 'names', 'authority.srl'], { cwd: dir });
}

/** Who may say and hear what follows from the code, so a new version brings it, and a key for every service that is new on the bus. */
export function busSettings(root) {
  const file = join(root, '.env');
  const text = readFileSync(file, 'utf8');
  const env = Object.fromEntries([...text.matchAll(/^(BUS_[A-Z0-9_]+_KEY)=(\S+)$/gm)].map(([, name, value]) => [name, value]));
  const made = {};
  for (const name of BUS_KEYS) if (!env[name]) made[name] = env[name] = randomBytes(32).toString('hex');
  if (Object.keys(made).length > 0) writeFileSync(file, `${text.replace(/\n?$/, '\n')}${lines(made)}`, { mode: 0o600 });
  const bus = join(root, '.env.d', 'bus.conf');
  writeFileSync(
    bus,
    busFile((name) => env[keyName(name)]),
  );
  chmodSync(bus, 0o644);
}

/** Writes them beside the code: `.env`, and `.env.d/` that nobody else on the host may open. */
export function writeSettings(root, { env, own, store, sender }, { storeCa, outsideCa, certificate } = {}) {
  const dir = join(root, '.env.d');
  mkdirSync(dir, { mode: 0o700 });
  for (const name of ['db', 'front']) mkdirSync(join(dir, name));
  databaseCertificate(join(dir, 'db'));
  const ours = readFileSync(join(dir, 'db', 'authority.pem'), 'utf8');
  // `own` outlives a restart of the host, and what a container reads has to be readable there: the folder is what keeps others out.
  const open = (name, text) => (writeFileSync(join(dir, name), text), chmodSync(join(dir, name), 0o644));
  open('ca.pem', `${ours}${outsideCa ?? ''}`);
  open('store.pem', storeCa ?? readFileSync('/etc/ssl/certs/ca-certificates.crt', 'utf8'));
  open('roles.sql', rolesSql(env));
  open('sender.json', `${JSON.stringify(sender)}\n`);
  // A certificate the owner brings. Without one the front gets its own.
  for (const [i, text] of (certificate ?? []).entries())
    writeFileSync(join(dir, 'front', ['site.pem', 'site.key'][i]), text, { mode: 0o600 });
  const front = certificate ? { SITE_CERTIFICATE: 'tls /settings/site.pem /settings/site.key' } : {};
  writeFileSync(join(root, '.env'), lines({ ...env, ...front }), { mode: 0o600 });
  busSettings(root);
  writeFileSync(join(dir, 'postgres.env'), lines(store), { mode: 0o600 });
  for (const [service, values] of Object.entries(own)) writeFileSync(join(dir, `${service}.env`), lines(values), { mode: 0o600 });
}
