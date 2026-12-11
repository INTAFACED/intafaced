export const LOCAL_TEST_ALLOWED_APP_ENVS = ['dev', 'test'] as const;

export const LOCAL_TEST_MARKER_PREFIX = 'local-test:' as const;

export function isExplicitDevOrTest(appEnv: string | null | undefined): boolean {
  return appEnv === 'dev' || appEnv === 'test';
}

export function isExplicitDevOrTestEnv(env: Record<string, string | undefined> = process.env): boolean {
  return isExplicitDevOrTest(env.APP_ENV);
}

export function hasLocalTestMarker(value: unknown): boolean {
  return typeof value === 'string' && value.trim().toLowerCase().startsWith(LOCAL_TEST_MARKER_PREFIX);
}

/**
 * External: ISO 3166-1 user-assigned alpha-2 codes: AA, QM-QZ, XA-XZ, ZZ. No country holds one.
 * `XK` (Kosovo) sits in the XA-XZ range but is in real use, so it is excluded.
 */
export function isUserAssignedRegionCode(code: string): boolean {
  const upper = code.trim().toUpperCase();
  if (upper === 'XK') return false;
  return upper === 'AA' || upper === 'ZZ' || /^Q[M-Z]$/.test(upper) || /^X[A-Z]$/.test(upper);
}

export const BETA_POSTURE_ENV = 'INTAFACED_BETA_POSTURE' as const;
export const BETA_POSTURE_VALUE = 'test-networks' as const;

export function isBetaPosture(appEnv: string | null | undefined, betaPosture: string | null | undefined): boolean {
  return appEnv === 'staging' && betaPosture === BETA_POSTURE_VALUE;
}

export function isBetaPostureEnv(env: Record<string, string | undefined> = process.env): boolean {
  return isBetaPosture(env.APP_ENV, env[BETA_POSTURE_ENV]);
}

export function testNetworksAllowed(env: Record<string, string | undefined> = process.env): boolean {
  return isExplicitDevOrTest(env.APP_ENV) || isBetaPostureEnv(env);
}
