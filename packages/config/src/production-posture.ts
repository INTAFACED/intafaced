import { BETA_POSTURE_ENV, BETA_POSTURE_VALUE, isExplicitDevOrTest } from './app-env.js';

type Env = Record<string, unknown>;

export const PRODUCTION_POSTURE_REFUSE_CODE = 'config.dev_material_in_production_posture' as const;

export const KNOWN_DEV_PRIVATE_KEYS = [
  '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80',
  '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d',
  '0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a',
  '0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6',
  '0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a',
  '0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba',
  '0x92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e',
  '0x4bbbf85ce3377467afe5d46f804f221813b2bb87f24d81f60f1fcdbf7cbf4356',
  '0xdbda1821b80551c9d65939329250298aa3472ba22feea921c0cf5d620ea67b97',
  '0x2a871d0798f97d79848a013d4936a73bf4cc922c825d33c1cf7073dff6d409c6',
  '0xf214f2b2cd398c806f84e317254e0f0b801d0643303237d97a22a48e01628897',
  '0x701b615bbdfb9de65240bc28bd21bbc0d996645a3dd57e7b12bc2bdf6f192c82',
  '0xa267530f49f8280200edf313ee7af6b827f2a8bce2897751d06a843f644967b1',
  '0x47c99abed3324a2707c28affff1267e45918ec8c3f20b8aa892e8b065d2942dd',
  '0xc526ee95bf44d8fc405a158bb884d9d1238d99f0612e9f33d006bb0789009aaa',
  '0x8166f546bab6da521a8369cab06c5d2b9e46670292d85c875ee9ec20e84ffb61',
  '0xea6c44ac03bff858b476bba40716402b03e41b8e97e276d1baec7c37d42484a0',
  '0x689af8efa8c651a91ad287602527f3af2fe9f6501a7ac4b061667b5a93e037fd',
  '0xde9be858da4a475276426320d5e9262ecfc3ba460bfac56360bfa6c4c28b4ee0',
  '0xdf57089febbacf7ba0bc227dafbffa9fc08a93fdc68e1e42411a14efcf23656e',
] as const;

export const KNOWN_DEV_ADDRESSES = [
  '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266',
  '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
  '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC',
  '0x90F79bf6EB2c4f870365E785982E1f101E93b906',
  '0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65',
  '0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc',
  '0x976EA74026E726554dB657fA54763abd0C3a0aa9',
  '0x14dC79964da2C08b23698B3D3cc7Ca32193d9955',
  '0x23618e81E3f5cdF7f54C3d65f7FBc0aBf5B21E8f',
  '0xa0Ee7A142d267C1f36714E4a8F75612F20a79720',
  '0xBcd4042DE499D14e55001CcbB24a551F3b954096',
  '0x71bE63f3384f5fb98995898A86B02Fb2426c5788',
  '0xFABB0ac9d68B0B445fB7357272Ff202C5651694a',
  '0x1CBd3b2770909D4e10f157cABC84C7264073C9Ec',
  '0xdF3e18d64BC6A983f673Ab319CCaE4f1a57C7097',
  '0xcd3B766CCDd6AE721141F452C550Ca635964ce71',
  '0x2546BcD3c84621e976D8185a91A922aE77ECEc30',
  '0xbDA5747bFD65F08deb54cb465eB87D40e51B197E',
  '0xdD2FD4581271e230360230F9337D5c0430Bf44C0',
  '0x8626f6940E2eb28930eFb4CeF49B2d1F2C9C1199',
  '0x5FbDB2315678afecb367f032d93F642f64180aa3',
  '0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512',
  '0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0',
  '0xCf7Ed3AccA5a467e9e704C703E8D87F634fB0Fc9',
  '0xDc64a140Aa3E981100a9becA4E685f962f0cF6C9',
  '0x5FC8d32690cc91D4c39d9d3abcBD16989F875707',
  '0x0165878A594ca255338adfa4d48449f69242Eb8F',
  '0xa513E6E4b8f2a923D98304ec87F64353C4D5C853',
  '0x2279B7A0a67DB372996a5FaB50D91eAA73d2eBe6',
  '0x8A791620dd6260079BF849Dc5567aDC3F2FdC318',
] as const;

const KNOWN_DEV_MNEMONIC = 'test test test test test test test test test test test junk';

const DEV_CHAIN_IDS = new Set([31337, 1337]);

const SERVICE_ROLE_NAMES = [
  'identity',
  'ledger',
  'token',
  'matching',
  'trade',
  'pay',
  'p2p',
  'blueprint',
  'bank',
  'launch',
  'academy',
  'market',
  'mining_pool',
  'agents',
  'core_ops',
  'ops',
  'notify',
  'support',
  'quant',
  'tax',
  'campaigns',
  'partner_desk',
  'strategy_lab',
  'payout_desk',
  'personal_pay',
  'get_paid',
  'money',
  'savings',
  'onchain_desk',
  'trader_record',
  'follow',
  'chain',
  'indexer',
  'bridge',
  'protocol',
  'connect_lake',
] as const;
export const PUBLISHED_DATABASE_PASSWORDS: ReadonlySet<string> = new Set([
  ...SERVICE_ROLE_NAMES.map((name) => `svc_${name}`),
  'intafaced',
  'intafaced_ops',
  'postgres',
  'password',
  'changeme',
]);

const PLACEHOLDER = /(?:^|[^a-z0-9])(?:dev|test)[-_]only[-_]|(?:^|[^a-z0-9])(?:replace|change)[-_]?me(?:$|[^a-z0-9])/i;
const LOCAL_CHAIN_HOSTNAMES = new Set(['evm', 'anvil', 'hardhat', 'ganache', 'host.docker.internal']);

function isLocalChainHost(hostname: string): boolean {
  const host = hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host === '0.0.0.0' || host === '::' || host === '::1') return true;
  if (/^127(?:\.\d{1,3}){3}$/.test(host)) return true;
  if (/^::ffff:(?:127\.|7f)/.test(host)) return true;
  return LOCAL_CHAIN_HOSTNAMES.has(host);
}

export function isProductionPosture(env: Env = process.env): boolean {
  const appEnv = typeof env.APP_ENV === 'string' ? env.APP_ENV : undefined;
  if (isExplicitDevOrTest(appEnv)) return false;
  if (appEnv !== undefined && appEnv.trim() !== '') return true;
  return env.NODE_ENV === 'production';
}

function urlParts(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function decoded(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

const KNOWN_DEV_KEYS_LOWER = KNOWN_DEV_PRIVATE_KEYS.flatMap((k) => [k, k.slice(2)]);
const KNOWN_DEV_ADDRESSES_LOWER = KNOWN_DEV_ADDRESSES.map((a) => a.toLowerCase());
const DB_URL = /^(?:postgres|postgresql|redis|rediss|nats|tls|amqp|amqps):\/\//i;
const HERE = new Set(['localhost', '127.0.0.1', '[::1]', '']);
/** packages/db's `overSafeLine` holds every pool to the same. This asks before anything is opened, so a service that forgets it is held to it too. */
function openLineIssues(key: string, value: string, env: Env): string[] {
  if (!/^postgres(?:ql)?:\/\//i.test(value)) return [];
  const url = urlParts(value);
  if (url === null || HERE.has(url.hostname.toLowerCase()) || url.searchParams.get('sslmode') === 'verify-full') return [];
  const named =
    typeof env.DATABASE_WITHOUT_ENCRYPTION === 'string' ? env.DATABASE_WITHOUT_ENCRYPTION.split(',').map((one) => one.trim()) : [];
  return named.includes(url.hostname)
    ? []
    : [`${key} leads to another machine without sslmode=verify-full, so the line to the database is open or nobody checks who answers`];
}

const TEST_RUNNER_KEY = /^TEST_DATABASE_URL(?:_[A-Z0-9_]+)?$/;

function credentialIssues(key: string, value: string, env: Env): string[] {
  const issues: string[] = [];
  for (const part of value.split(',')) {
    const text = part.trim();
    if (!DB_URL.test(text)) continue;
    const url = urlParts(text);
    if (url === null) continue;
    const user = decoded(url.username);
    const password = decoded(url.password) || url.searchParams.get('password') || '';
    const isPostgres = /^postgres(?:ql)?:/i.test(text);
    if (password === '') {
      const pgPassword = typeof env.PGPASSWORD === 'string' && env.PGPASSWORD.trim() !== '';
      if (isPostgres && user !== '' && !pgPassword && !url.searchParams.get('sslcert')) {
        issues.push(`${key} has no database password (and no PGPASSWORD or client certificate)`);
      }
    } else if (password === user || PUBLISHED_DATABASE_PASSWORDS.has(password.toLowerCase())) {
      issues.push(`${key} uses a connection password that is published in this repo (or equals the user name)`);
    }
  }
  return issues;
}

/** One seed stands behind the keys of many people, or behind what we earn, and whoever guesses it has all of them: at least 32 random bytes, as `openssl rand -hex 32` gives them. */
const KEY_SEEDS = ['TRADE_AGENT_KEY_SEED', 'TRADE_BUILDER_KEY_SEED'] as const;
const LEAST_SEED_DIGITS = 16;

const isRandomSeed = (value: string): boolean =>
  /^(?:[0-9a-f]{2}){32,}$/i.test(value) && new Set(value.toLowerCase().match(/../g)).size >= LEAST_SEED_DIGITS;

function keySeedIssues(env: Env): string[] {
  return KEY_SEEDS.filter((key) => {
    const value = env[key];
    if (typeof value !== 'string' || value.trim() === '') return false;
    // The beta's fees are play money, and the key they go to is a public TEST one.
    if (key === 'TRADE_BUILDER_KEY_SEED' && env[BETA_POSTURE_ENV] === BETA_POSTURE_VALUE) return false;
    return !isRandomSeed(value.trim());
  }).map((key) => `${key} must be at least 32 random bytes in hex (openssl rand -hex 32)`);
}

export function productionPostureIssues(env: Env = process.env): string[] {
  if (!isProductionPosture(env)) return [];
  const issues: string[] = keySeedIssues(env);
  for (const [key, raw] of Object.entries(env)) {
    if (typeof raw !== 'string') continue;
    const value = raw.trim();
    if (value === '') continue;
    if (TEST_RUNNER_KEY.test(key)) continue;
    const lower = value.toLowerCase();

    if (PLACEHOLDER.test(value)) {
      issues.push(`${key} holds a dev/test placeholder value ("dev-only-", "test-only-", "replace-me" or "change-me")`);
    }
    if (KNOWN_DEV_KEYS_LOWER.some((k) => lower.includes(k))) {
      issues.push(`${key} holds a well-known Anvil/Hardhat private key (public, anyone can spend from it)`);
    }
    if (lower.includes(KNOWN_DEV_MNEMONIC)) {
      issues.push(`${key} holds the well-known Anvil/Hardhat test mnemonic (public, anyone can derive its keys)`);
    }
    if (KNOWN_DEV_ADDRESSES_LOWER.some((a) => lower.includes(a))) {
      issues.push(`${key} holds a well-known Anvil/Hardhat address (its keys are public, so anyone controls it on a real chain)`);
    }
    if (/CHAIN_IDS?$/i.test(key)) {
      for (const part of value.split(/[,\s]+/)) {
        const id = Number(part);
        if (part !== '' && Number.isFinite(id) && DEV_CHAIN_IDS.has(id))
          issues.push(`${key} includes ${part}, a local development chain id`);
      }
    }
    if (/(?:^|_)(?:RPC|BUNDLER)(?:_|$)|(?:^|_)(?:INDEXER|PROTOCOL|CHAIN)_WS_URL$|CHAIN_URL$/i.test(key)) {
      for (const part of value.split(',')) {
        const host = urlParts(part.trim())?.hostname;
        if (host !== undefined && isLocalChainHost(host)) issues.push(`${key} points at a local chain node (${host.toLowerCase()})`);
      }
    }
    issues.push(...credentialIssues(key, value, env), ...openLineIssues(key, value, env));
    if (key === 'PRACTICE_VENUE_LENDS' && env[BETA_POSTURE_ENV] !== BETA_POSTURE_VALUE)
      issues.push(`${key} is for our practice exchange alone: with it a frozen wallet still signs what pays back a loan there`);
    if (/^PGPASSWORD$/i.test(key) && PUBLISHED_DATABASE_PASSWORDS.has(value.toLowerCase())) {
      issues.push(`${key} is a database password that is published in this repo`);
    }
  }
  return issues;
}

export const S2S_BODY_BIND_REFUSE_CODE = 'config.s2s_body_bind_not_required' as const;

export function productionPostureS2sIssues(env: Env = process.env): string[] {
  if (!isProductionPosture(env)) return [];
  const mode = env.S2S_AUTH_MODE;
  const secret = env.INTERNAL_SERVICE_SECRET;
  const calls = typeof secret === 'string' && secret.trim() !== '';
  // A staging host may still run on the shared secret while its keys are handed out; production never does.
  // Without the secret and without a key to sign with, a process calls nobody and may say nothing, also where it holds everybody's public
  // halves (S2S_KEYRING). One that has a key and doesn't use it is set up wrong.
  const holdsKey = typeof env.S2S_SIGNING_KEY === 'string' && env.S2S_SIGNING_KEY.trim() !== '';
  const mayBeOff = env.APP_ENV === 'staging' || (!calls && mode === undefined && !holdsKey);
  const doors =
    mode === 'keypair' ? Object.keys(env).filter((key) => key.endsWith('_READ_SECRET') && env[key] && String(env[key]).trim() !== '') : [];
  const known = mode === 'keypair' || ((mode === undefined || mode === 'off') && mayBeOff);
  const modeIssues = known
    ? []
    : [
        mode === undefined || mode === 'off'
          ? 'S2S_AUTH_MODE must be exactly "keypair" here: without it this service answers to one secret that every other service knows too, ' +
            'so whoever holds one of them speaks for all. Fix: give every service a key of its own, as tooling/host/settings.mjs does'
          : `S2S_AUTH_MODE must be exactly "keypair" here: "${mode === 'dual' ? 'dual' : 'that value'}" is the migration setting ` +
            '(dual accepts the shared secret as well as the key) or is not a known mode, and neither may run on a real server',
      ];
  for (const key of doors)
    modeIssues.push(
      `${key} opens a door by a shared secret, where every service has a key of its own: whoever holds it speaks for any of them`,
    );
  if (!calls) return modeIssues;
  if (mode === 'keypair' && env.APP_ENV !== 'staging')
    return [
      ...modeIssues,
      'INTERNAL_SERVICE_SECRET must not be set here: every service has a key of its own, so nobody needs a word that all ' +
        'of them know. Fix: take it out of the settings, as tooling/host/settings.mjs does',
    ];
  if (env.INTERNAL_SERVICE_BODY_BIND === 'require') return modeIssues;
  return [
    ...modeIssues,
    'INTERNAL_SERVICE_BODY_BIND must be exactly "require" where INTERNAL_SERVICE_SECRET is set: any other value (or none) ' +
      'leaves signed service calls replayable against any body for 300 seconds. Fix: set INTERNAL_SERVICE_BODY_BIND=require ' +
      '(docs/decisions/s2s-body-bind.md)',
  ];
}

export class ProductionPostureError extends Error {
  readonly code: typeof PRODUCTION_POSTURE_REFUSE_CODE | typeof S2S_BODY_BIND_REFUSE_CODE;
  constructor(
    readonly appEnv: string | null,
    readonly issues: readonly string[],
    code: typeof PRODUCTION_POSTURE_REFUSE_CODE | typeof S2S_BODY_BIND_REFUSE_CODE = PRODUCTION_POSTURE_REFUSE_CODE,
  ) {
    const shown = `APP_ENV=${appEnv === null || appEnv === '' ? '<unset>' : appEnv}`;
    super(
      code === S2S_BODY_BIND_REFUSE_CODE
        ? `SERVICE-CALL SETTINGS ARE NOT ALLOWED HERE (${shown}, ${code}). Refusing to start.\n` +
            `Only APP_ENV exactly "dev" or "test" may run on a migration setting.\n  - ${issues.join('\n  - ')}`
        : `DEVELOPMENT MATERIAL IS NOT ALLOWED HERE (${shown}, ${code}). Refusing to start.\n` +
            `Only APP_ENV exactly "dev" or "test" may run on dev keys, the Anvil chain or published passwords.\n  - ${issues.join('\n  - ')}`,
    );
    this.code = code;
    this.name = 'ProductionPostureError';
  }
}

export function assertProductionPosture(env: Env = process.env): void {
  const material = productionPostureIssues(env);
  const s2s = productionPostureS2sIssues(env);
  if (material.length === 0 && s2s.length === 0) return;
  const appEnv = typeof env.APP_ENV === 'string' ? env.APP_ENV : null;
  throw new ProductionPostureError(
    appEnv,
    [...material, ...s2s],
    material.length > 0 ? PRODUCTION_POSTURE_REFUSE_CODE : S2S_BODY_BIND_REFUSE_CODE,
  );
}
