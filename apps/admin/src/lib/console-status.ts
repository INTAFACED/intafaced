import { consoleCopy } from './console-copy';

export type Authority = 'module' | 'treasury';

/** The module switches are pressed with the founder's own sign-in. Only the ledger's doors still ask for a token of the console. */
const TREASURY_TOKEN_VAR = 'ADMIN_TREASURY_TOKEN';

const AUTHORITY_REACH_KEY: Readonly<Record<Authority, string>> = {
  module: 'admin.console.transport.reach.module',
  treasury: 'admin.console.transport.reach.treasury',
};

export interface AuthorityStatus {
  readonly authority: Authority;
  readonly configured: boolean;
  readonly missing: readonly string[];
}

export interface ConsoleStatus {
  readonly edgeUrl: string | null;
  readonly module: AuthorityStatus;
  readonly treasury: AuthorityStatus;
  readonly missing: readonly string[];
  readonly moduleActionAvailable: false;
  readonly fullyConfigured: boolean;
  readonly bffGated: boolean;
}

function present(env: NodeJS.ProcessEnv, name: string): boolean {
  return (env[name] ?? '').trim().length > 0;
}

function authorityStatus(env: NodeJS.ProcessEnv, authority: Authority, edgeUrl: string | null): AuthorityStatus {
  const missing: string[] = [];
  if (!edgeUrl) missing.push('EDGE_URL');
  if (authority === 'treasury' && !present(env, TREASURY_TOKEN_VAR)) missing.push(TREASURY_TOKEN_VAR);
  return { authority, configured: missing.length === 0, missing };
}

export function readConsoleStatus(env: NodeJS.ProcessEnv = process.env): ConsoleStatus {
  const raw = (env.EDGE_URL ?? '').trim();
  const edgeUrl = raw.length > 0 ? raw.replace(/\/$/, '') : null;

  const moduleStatus = authorityStatus(env, 'module', edgeUrl);
  const treasuryStatus = authorityStatus(env, 'treasury', edgeUrl);

  return {
    edgeUrl,
    module: moduleStatus,
    treasury: treasuryStatus,
    missing: [...new Set([...moduleStatus.missing, ...treasuryStatus.missing])],
    moduleActionAvailable: false,
    fullyConfigured: moduleStatus.configured && treasuryStatus.configured,
    bffGated: present(env, 'ADMIN_BFF_SHARED_SECRET'),
  };
}

export function describeUnconfigured(status: AuthorityStatus): string {
  const reach = consoleCopy(AUTHORITY_REACH_KEY[status.authority]);
  if (status.missing.length === 1) {
    return consoleCopy('admin.console.unconfigured.one', { reach, name: status.missing[0]! });
  }
  return consoleCopy('admin.console.unconfigured.many', { reach, names: status.missing.join(' and ') });
}
