export const EDGE_PRINCIPAL_REFUSE_CODE = 'config.edge_principal_not_asymmetric' as const;

export const EDGE_SECRET_ONLY_ISSUE =
  "EDGE_PRINCIPAL_SECRET is set without EDGE_PRINCIPAL_PUBLIC_KEY (or svc-edge's EDGE_PRINCIPAL_PRIVATE_KEY): " +
  "the shared-secret user signature carries no issue time, and every holder can mint any user's principal. " +
  'Fix: verify with EDGE_PRINCIPAL_PUBLIC_KEY, EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS and EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS ' +
  '(svc-edge signs with EDGE_PRINCIPAL_PRIVATE_KEY)';

export class EdgePostureError extends Error {
  readonly code = EDGE_PRINCIPAL_REFUSE_CODE;
  constructor(
    readonly appEnv: string | null,
    readonly issues: readonly string[] = [EDGE_SECRET_ONLY_ISSUE],
  ) {
    const shown = `APP_ENV=${appEnv === null || appEnv === '' ? '<unset>' : appEnv}`;
    super(
      `SHARED-SECRET USER SIGNATURES ARE NOT ALLOWED HERE (${shown}, ${EDGE_PRINCIPAL_REFUSE_CODE}). Refusing to start.\n` +
        `Only APP_ENV exactly "dev" or "test" may verify forwarded principals without the edge's public key.\n  - ${issues.join('\n  - ')}`,
    );
    this.name = 'EdgePostureError';
  }
}
