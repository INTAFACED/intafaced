export async function register(
  env: Record<string, unknown> = process.env,
  exit: (code: number) => void = (code) => process.exit(code),
): Promise<void> {
  if (env.NEXT_RUNTIME !== 'nodejs') return;
  const { assertNoLocalTestFixtures, assertProductionPosture, isProductionPosture } = await import('@intafaced/config');
  try {
    assertProductionPosture(env);
    assertNoLocalTestFixtures(env);
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'admin.production_posture_refused');
    exit(1);
    return;
  }
  const { HSTS_REFUSE_CODE, hstsIssues } = await import('./lib/security-headers.mjs');
  const issues = hstsIssues(env, { productionPosture: isProductionPosture(env) });
  if (issues.length > 0) {
    console.error(
      `ADMIN HSTS CONFIGURATION IS INVALID (${HSTS_REFUSE_CODE}). Refusing to start.\n` +
        issues.map((issue) => `  - ${issue.code} (${issue.variable})`).join('\n'),
    );
    exit(1);
  }
}
