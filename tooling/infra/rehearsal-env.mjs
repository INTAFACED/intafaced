#!/usr/bin/env node
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

export const POSTURE = {
  APP_ENV: 'staging',
  INTAFACED_BETA_POSTURE: 'test-networks',
  INTERNAL_SERVICE_BODY_BIND: 'require',
  WEBAUTHN_ENABLED: 'off',
  PAY_MERCHANT_CONTROLS: 'required',
  BANK_STEP_UP_MONEY_OUT: 'required',
};

export const TEST_STAND_INS = {
  EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS: '30',
  EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS: '5',
  EDGE_RATE_LIMIT_MAX: '6000',
  EDGE_RATE_LIMIT_WINDOW_MS: '60000',
  EDGE_BODY_LIMIT_BYTES: '1048576',
  RECONCILE_CRON_MINUTES: '60',
  MATCHING_SNAPSHOT_EVERY: '0',
  MATCHING_OPERATOR_IDS: '00000000-0000-4000-8000-00000000000a,00000000-0000-4000-8000-00000000000b',
  LOAN_QUOTE_ASSET_ID: 'USDT',
  LOAN_SWEEP_BATCH_SIZE: '1',
  TRANSFER_BATCH_SIZE: '1',
  IDENTITY_SIGNUP_CLOSED_COUNTRIES: 'AQ',
  P2P_FEE_BPS: '0',
  P2P_ESCROW_DEADLINE_SECONDS: '120',
  P2P_PAYMENT_DEADLINE_SECONDS: '180',
  P2P_RELEASE_DEADLINE_SECONDS: '1800',
  P2P_DISPUTE_SLA_SECONDS: '604800',
  P2P_DISPUTE_ESCALATION_RECHECK_SECONDS: '3600',
  P2P_SWEEP_INTERVAL_SECONDS: '30',
  P2P_INSTRUMENT_RETENTION_DAYS: '90',
  NOTIFY_REQUIRED_CHANNELS: 'none',
  INDEXER_START_HEIGHT: '0',
  INDEXER_FINALITY_DEPTH: '2',
  INDEXER_BATCH_SIZE: '50',
  // External: A staging identity mails through a gateway. `.invalid` names never resolve (RFC 2606), so no mail can leave the runner.
  IDENTITY_MAIL_TRANSPORT: 'http-gateway',
  IDENTITY_MAIL_GATEWAY_URL: 'https://mail-gateway.invalid/send',
  IDENTITY_MAIL_FROM: 'rehearsal@example.invalid',
  IDENTITY_MAIL_LINK_BASE: 'https://rehearsal.invalid/',
  LITELLM_CONFIG_PATH: '/dev/null',
  LITELLM_MASTER_KEY: 'TEST-rehearsal-gateway-not-started',
};

export const TEST_NETWORK = {
  PROTOCOL_CHAIN_ID: '84532',
  PROTOCOL_RPC_URL: 'https://base-sepolia-rpc.invalid',
  INDEXER_RPC_URL: 'https://base-sepolia-rpc.invalid',
  INDEXER_VENUE_ADDRESS: '0x0000000071727De22E5E9d8BAf0edAc6f37da032',
  PROTOCOL_FACTORY_ADDRESS: '',
  PROTOCOL_IMPLEMENTATION_ADDRESS: '',
  PROTOCOL_TOKEN_FACTORY_ADDRESS: '',
};

export const DEPLOY_KEYS = ['API_KEY_SIGNING_ENC_KEY', 'IDENTITY_MAIL_GATEWAY_KEY'];

const LINE = /^([A-Z][A-Z0-9_]*)=(.*)$/;
const DB_PASSWORD = /\$\{(SVC_([A-Z0-9_]+)_DB_PASSWORD):-/g;

export function rehearsalEnv({ example, compose, random = () => randomBytes(32).toString('hex'), extra = {} }) {
  const env = new Map();
  const generated = [];
  for (const raw of example.split('\n')) {
    const m = LINE.exec(raw.trim());
    if (!m) continue;
    const [, name, value] = m;
    if (value.replace(/^["']/, '').startsWith('dev-only-')) {
      env.set(name, random());
      generated.push(name);
    } else {
      env.set(name, value);
    }
  }
  for (const name of DEPLOY_KEYS) {
    env.set(name, random());
    generated.push(name);
  }
  // Fresh Ed25519 key pair for forwarded principals: private key masked on the runner, matching public key to receivers.
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  env.set('EDGE_PRINCIPAL_PRIVATE_KEY', privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url'));
  env.set('EDGE_PRINCIPAL_PUBLIC_KEY', publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url'));
  generated.push('EDGE_PRINCIPAL_PRIVATE_KEY');
  const standIns = [];
  for (const [name, value] of Object.entries(TEST_STAND_INS)) {
    if (env.get(name)) continue;
    env.set(name, value);
    standIns.push(name);
  }
  for (const [name, value] of Object.entries({ ...TEST_NETWORK, ...POSTURE })) env.set(name, value);
  const roles = [];
  for (const [, name, svc] of compose.matchAll(DB_PASSWORD)) {
    if (roles.some((r) => r.name === name)) continue;
    env.set(name, random());
    generated.push(name);
    roles.push({ role: `svc_${svc.toLowerCase()}`, name });
  }
  for (const [name, value] of Object.entries(extra)) if (value) env.set(name, value);
  return { env, roles, generated, standIns };
}

export function rolesSql(env, roles) {
  return roles.map(({ role, name }) => `ALTER ROLE ${role} PASSWORD '${env.get(name)}';`).join('\n') + '\n';
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [envFile, sqlFile] = process.argv.slice(2);
  if (!envFile || !sqlFile) {
    console.error('usage: node tooling/infra/rehearsal-env.mjs <env-file> <roles-sql-file>');
    process.exit(2);
  }
  const { env, roles, generated, standIns } = rehearsalEnv({
    example: readFileSync(join(ROOT, '.env.example'), 'utf8'),
    compose: readFileSync(join(ROOT, 'docker-compose.apps.yml'), 'utf8'),
  });
  if (process.env.GITHUB_ACTIONS === 'true') for (const name of generated) console.log(`::add-mask::${env.get(name)}`);
  writeFileSync(envFile, [...env].map(([k, v]) => `${k}=${v}`).join('\n') + '\n', { mode: 0o600 });
  writeFileSync(sqlFile, rolesSql(env, roles), { mode: 0o600 });
  console.log(
    `posture: ${Object.entries(POSTURE)
      .map(([k, v]) => `${k}=${v}`)
      .join(' ')}`,
  );
  console.log(`fresh random values (names only): ${generated.join(' ')}`);
  console.log(`TEST stand-ins for blank owner values (a hosted stack needs the owner's): ${standIns.join(' ') || 'none'}`);
  console.log(`roles rotated: ${roles.map((r) => r.role).join(' ')}`);
}
