import { isProductionPosture } from './production-posture.js';

type Env = Record<string, unknown>;

export const EDGE_PRINCIPAL_REFUSE_CODE = 'config.edge_principal_not_asymmetric' as const;

const set = (env: Env, key: string): boolean => typeof env[key] === 'string' && env[key].trim() !== '';

export function edgePostureIssues(env: Env = process.env): string[] {
  if (!isProductionPosture(env) || !set(env, 'EDGE_PRINCIPAL_SECRET')) return [];
  if (set(env, 'EDGE_PRINCIPAL_PUBLIC_KEY') || set(env, 'EDGE_PRINCIPAL_PRIVATE_KEY')) return [];
  return [
    "EDGE_PRINCIPAL_SECRET is set without EDGE_PRINCIPAL_PUBLIC_KEY (or svc-edge's EDGE_PRINCIPAL_PRIVATE_KEY): " +
      "the shared-secret user signature carries no issue time, and every holder can mint any user's principal. " +
      'Fix: verify with EDGE_PRINCIPAL_PUBLIC_KEY, EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS and EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS ' +
      '(svc-edge signs with EDGE_PRINCIPAL_PRIVATE_KEY)',
  ];
}

export class EdgePostureError extends Error {
  readonly code = EDGE_PRINCIPAL_REFUSE_CODE;
  constructor(
    readonly appEnv: string | null,
    readonly issues: readonly string[],
  ) {
    const shown = `APP_ENV=${appEnv === null || appEnv === '' ? '<unset>' : appEnv}`;
    super(
      `SHARED-SECRET USER SIGNATURES ARE NOT ALLOWED HERE (${shown}, ${EDGE_PRINCIPAL_REFUSE_CODE}). Refusing to start.\n` +
        `Only APP_ENV exactly "dev" or "test" may verify forwarded principals without the edge's public key.\n  - ${issues.join('\n  - ')}`,
    );
    this.name = 'EdgePostureError';
  }
}

export function assertEdgePosture(env: Env = process.env): void {
  const issues = edgePostureIssues(env);
  if (issues.length === 0) return;
  throw new EdgePostureError(typeof env.APP_ENV === 'string' ? env.APP_ENV : null, issues);
}
