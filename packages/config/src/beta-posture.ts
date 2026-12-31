import { BETA_POSTURE_ENV, BETA_POSTURE_VALUE } from './app-env.js';

type Env = Record<string, unknown>;

export const BETA_POSTURE_REFUSE_CODE = 'config.beta_posture_refused' as const;

export const BETA_TESTNET_CHAIN_IDS: ReadonlyMap<number, string> = new Map([
  [11155111, 'Ethereum Sepolia'],
  [560048, 'Ethereum Hoodi'],
  [17000, 'Ethereum Holesky'],
  [84532, 'Base Sepolia'],
  [421614, 'Arbitrum Sepolia'],
  [11155420, 'OP Sepolia'],
  [80002, 'Polygon Amoy'],
  [998, 'HyperEVM testnet'],
]);

const MAINNET_HOSTS = new Set(['api.hyperliquid.xyz', 'cloudflare-eth.com', 'eth.llamarpc.com', 'base.llamarpc.com']);

function isMainnetHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (MAINNET_HOSTS.has(host)) return true;
  return host.split('.').some((label) => label === 'mainnet' || label.startsWith('mainnet-') || label.endsWith('-mainnet'));
}

const BANK_ROUTE_KEY = /^BANK_[A-Z0-9_]*(?:PARTNER|ISSUER|SCHEME)$/;
const BANK_STAND_IN_VALUE = /^(?:none|off|test|[a-z0-9]+(?:-[a-z0-9]+)*-sim)$/;

export class BetaPostureError extends Error {
  readonly code = BETA_POSTURE_REFUSE_CODE;
  constructor(readonly issues: readonly string[]) {
    super(
      `BETA POSTURE REFUSED (${BETA_POSTURE_REFUSE_CODE}). Refusing to start.\n` +
        `${BETA_POSTURE_ENV}=${BETA_POSTURE_VALUE} runs only beside APP_ENV=staging, on TEST networks and labelled TEST stand-ins.\n  - ${issues.join('\n  - ')}`,
    );
    this.name = 'BetaPostureError';
  }
}

/** Settings that name several nodes at once: JSON {"<chainId>": "<node URL>"}. */
const NODE_URLS_KEY = /_(?:NODE|RPC)_URLS$/;

/** What is wrong inside such a setting. Whatever can't be read is wrong as well, since nobody can say where it leads. */
function nodeUrlsIssue(value: string): string | null {
  let nodes: unknown;
  try {
    nodes = JSON.parse(value);
  } catch {
    nodes = null;
  }
  if (typeof nodes !== 'object' || nodes === null || Array.isArray(nodes)) return 'is not JSON {"<chainId>": "<node URL>"}';
  for (const [chainId, node] of Object.entries(nodes)) {
    if (!/^[1-9]\d*$/.test(chainId) || !BETA_TESTNET_CHAIN_IDS.has(Number(chainId)))
      return 'names a chain that is not a public TEST network (a mainnet route)';
    let url: URL;
    try {
      url = new URL(String(node).trim());
    } catch {
      return 'names a node without a URL';
    }
    if (isMainnetHost(url.hostname)) return 'points at a mainnet endpoint (a mainnet route)';
  }
  return null;
}

export function betaPostureIssues(env: Env = process.env): string[] {
  const raw = env[BETA_POSTURE_ENV];
  if (typeof raw !== 'string' || raw.trim() === '') return [];
  const issues: string[] = [];
  if (raw !== BETA_POSTURE_VALUE) {
    issues.push(`${BETA_POSTURE_ENV} is set to a value other than ${BETA_POSTURE_VALUE}`);
    return issues;
  }
  if (env.APP_ENV !== 'staging') {
    issues.push(`${BETA_POSTURE_ENV} is set but APP_ENV is not exactly staging (the beta posture never runs in prod, dev or test)`);
  }
  for (const [key, value] of Object.entries(env)) {
    if (typeof value !== 'string' || value.trim() === '') continue;
    const v = value.trim();
    if (key.endsWith('_CHAIN_ID')) {
      const id = Number(v);
      if (!Number.isInteger(id) || !BETA_TESTNET_CHAIN_IDS.has(id)) {
        issues.push(`${key} names a chain that is not a public TEST network (a mainnet route)`);
      }
      continue;
    }
    if (NODE_URLS_KEY.test(key)) {
      const wrong = nodeUrlsIssue(v);
      if (wrong) issues.push(`${key} ${wrong}`);
      continue;
    }
    if (BANK_ROUTE_KEY.test(key)) {
      if (!BANK_STAND_IN_VALUE.test(v))
        issues.push(`${key} names a bank or card partner that is not a TEST stand-in (a real bank or card route)`);
      continue;
    }
    for (const part of v.split(',')) {
      let url: URL;
      try {
        url = new URL(part.trim());
      } catch {
        continue;
      }
      if (/^(?:https?|wss?):$/.test(url.protocol) && isMainnetHost(url.hostname)) {
        issues.push(`${key} points at a mainnet endpoint (a mainnet route)`);
        break;
      }
    }
  }
  return issues;
}

export function assertBetaPosture(env: Env = process.env): void {
  const issues = betaPostureIssues(env);
  if (issues.length > 0) throw new BetaPostureError(issues);
}
