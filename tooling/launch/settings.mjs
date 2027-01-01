// What the owner would bring to a launch rehearsal, and who is outside it. `prod` leaves blank what the owner hasn't decided; `test`
// differs in three things only: APP_ENV, the stand-in exchange, and TEST values for the blanks (tooling/profiles/test-owner-values).
// Every setting and secret of the platform itself is made by the host command, as on the real machine (tooling/host/settings.mjs).
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadProfile } from '../scripts/owner-settings.mjs';

export const SITE = 'https://intafaced.test';
/** The exchange shares svc-trade's own address, because a simulator answers nobody from outside (tooling/launch/stand-in.yml). */
export const STAND_IN_EXCHANGE = 'http://127.0.0.1:7560';
/** Beside the machine that gets lost, never on it: certificates of the world outside, and the recovery sheet the founders keep. */
export const OUTSIDE = join(process.env.RUNNER_TEMP ?? tmpdir(), 'launch-outside');
export const STORE = {
  host: 'store.intafaced.test',
  port: 7443,
  bucket: 'backups',
  region: 'auto',
  image: 'ghcr.io/versity/versitygw:v1.12.0',
};

/** An authority of our own and its certificate for the addresses of the rehearsal. */
export function worldOutside() {
  if (existsSync(OUTSIDE)) return;
  mkdirSync(join(OUTSIDE, 'store', STORE.bucket), { recursive: true });
  const openssl = (words) => execFileSync('openssl', words.split(' '), { cwd: OUTSIDE, stdio: 'pipe' });
  writeFileSync(
    join(OUTSIDE, 'names'),
    'subjectAltName=DNS:intafaced.test,DNS:mail.intafaced.test,DNS:store.intafaced.test,DNS:phone.intafaced.test\n',
  );
  openssl('req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=rehearsal -keyout ca.key -out ca.pem');
  openssl('req -newkey rsa:2048 -nodes -subj /CN=intafaced.test -keyout site.key -out site.csr');
  openssl('x509 -req -in site.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 2 -extfile names -out site.pem');
  for (const name of ['ca.pem', 'site.pem', 'site.key']) chmodSync(join(OUTSIDE, name), 0o644);
  // Somebody else's storage, on the machine's own network: it goes on when everything of ours is gone.
  const [id, secret] = [randomBytes(10).toString('hex'), randomBytes(20).toString('hex')];
  writeFileSync(join(OUTSIDE, 'store.env'), `ROOT_ACCESS_KEY=${id}\nROOT_SECRET_KEY=${secret}\n`, { mode: 0o600 });
  const gateway = `run -d --name launch-store --network host --user 0 --env-file ${OUTSIDE}/store.env -v ${OUTSIDE}:/outside ${STORE.image}`;
  const serving = `--port :${STORE.port} --region ${STORE.region} --cert /outside/site.pem --key /outside/site.key --quiet posix /outside/store`;
  execFileSync('docker', `${gateway} ${serving}`.split(' '), { stdio: 'pipe' });
}
export const outsideCa = () => readFileSync(join(OUTSIDE, 'ca.pem'), 'utf8');

/** Stand-ins for a partner, a mail box, a file scanner or an AI model. The rehearsal has one stand-in: the exchange. */
const STAND_IN = /(_SIM_|_MOCK_|_TEST_)|^SUPPORT_(ATTACHMENT_STORE|MALWARE_SCANNER)$|^PROTOCOL_(EMBEDDED_WALLET_PROVIDER|PQ_RELAY_URL)$/;

function decided(posture) {
  const [id, secret] = [...readFileSync(join(OUTSIDE, 'store.env'), 'utf8').matchAll(/=(.+)/g)].map((found) => found[1]);
  return {
    env: {
      SITE: 'intafaced.test',
      IDENTITY_MAIL_GATEWAY_URL: 'https://mail.intafaced.test:8443/send',
      IDENTITY_MAIL_GATEWAY_KEY: randomBytes(32).toString('hex'),
      IDENTITY_MAIL_FROM: 'hello@intafaced.test',
      ...(posture === 'prod' ? {} : { MAIL: 'on' }),
      PROTOCOL_CHAIN_ID: posture === 'prod' ? '8453' : '84532',
      PROTOCOL_RPC_URL: 'https://node.intafaced.test/',
      INDEXER_RPC_URL: 'https://node.intafaced.test/',
      INDEXER_VENUE_ADDRESS: '0x0000000071727De22E5E9d8BAf0edAc6f37da032',
      REGISTRATION_OPEN: 'true',
      BACKUP_ENDPOINT: `${STORE.host}:${STORE.port}`,
      BACKUP_REGION: STORE.region,
      BACKUP_BUCKET: STORE.bucket,
      BACKUP_KEY_ID: id,
      BACKUP_KEY_SECRET: secret,
    },
    own: {},
  };
}

/** What the owner hasn't decided takes its TEST value. Returns how many. */
function madeUp({ env, own }, root) {
  const compose = readFileSync(join(root, 'docker-compose.apps.yml'), 'utf8');
  const host = readFileSync(join(root, 'tooling/host/settings.mjs'), 'utf8');
  let many = 0;
  const put = (service, name, value) => {
    if (new RegExp(`\\$\\{${name}[:}?-]`).test(compose)) env[name] = value;
    else (own[service] ??= {})[name] = value;
    many += 1;
  };
  for (const [name, { service, value }] of Object.entries(loadProfile().values))
    if (!STAND_IN.test(name) && !(name in env) && !new RegExp(`\\b${name}:`).test(host)) put(`svc-${service}`, name, value);
  put('svc-identity', 'IDENTITY_SIGNUP_CLOSED_COUNTRIES', 'AQ');
  put('svc-identity', 'IDENTITY_SIGNUP_MIN_AGE_YEARS', '18');
  put('svc-protocol', 'PROTOCOL_WALLET_SESSION_ORIGINS', SITE);
  put('svc-protocol', 'PROTOCOL_VENUE_CONNECTION_TTL_SECONDS', '86400');
  put('svc-trade', 'TRADE_USER_VENUE_URL', STAND_IN_EXCHANGE);
  return many;
}

/** The file an owner would fill in, `tooling/host/owner.env.example`, filled in: `{ path, undecided }`. */
export function ownerFile(root, posture, change = () => {}) {
  const owner = decided(posture);
  const undecided = posture === 'prod' ? 0 : madeUp(owner, root);
  change(owner);
  const lines = (values) =>
    Object.entries(values)
      .map(([name, value]) => `${name}=${value}\n`)
      .join('');
  const path = join(OUTSIDE, 'owner.env');
  const services = Object.entries(owner.own).map(([service, values]) => `\n[${service}]\n${lines(values)}`);
  writeFileSync(path, `${lines(owner.env)}${services.join('')}`, { mode: 0o600 });
  return { path, undecided };
}
