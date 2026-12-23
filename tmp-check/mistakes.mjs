// Temporary (project-state#5207): the rules the Blueprint service's tests shared with every other service, each broken once.
const C = (id, file, what, ...edits) => ({ id, pkg: 'contracts', file: `packages/contracts/src/${file}`, what, edits });
const F = (id, file, what, ...edits) => ({ id, pkg: 'contracts', build: 'config', file: `packages/config/src/${file}`, what, edits });
export default [
  C('B1', 'trpc.ts', 'the signed-in door stops asking the sanctions check', ["  return protectedProcedure.use(async ({ ctx, next }) => {\n    refuseJurisdiction(ctx, guards);", "  return protectedProcedure.use(async ({ ctx, next }) => {"]),
  C('B2', 'trpc.ts', 'the scoped door stops asking the sanctions check', ["    await assertLiveOwnerPayScope(ctx, scope);\n    refuseJurisdiction(ctx, guards);\n    if (guards.check)", "    await assertLiveOwnerPayScope(ctx, scope);\n    if (guards.check)"]),
  C('B3', 'trpc.ts', 'the any-scope door stops asking the sanctions check', ["new AuthError(message, 'scope.denied') });\n    }\n    refuseJurisdiction(ctx, guards);", "new AuthError(message, 'scope.denied') });\n    }"]),
  C('B4', 'trpc.ts', 'the scope-or-service door stops asking the sanctions check', ['      refuseJurisdiction(authedCtx, guards);\n', '']),
  C('B5', 'trpc.ts', 'the public door stops asking the sanctions check', ["kycTier: ctx.principal?.tier ?? 'none' });\n    if (!decision.allowed) {", "kycTier: ctx.principal?.tier ?? 'none' });\n    if (!decision.allowed && !module) {"]),
  C('B6', 'trpc.ts', 'the person door stops asking the sanctions check', ["    if (scope) await assertLiveOwnerPayScope(ctx, scope);\n    refuseJurisdiction(ctx, guards);\n    return next({ ctx });", "    if (scope) await assertLiveOwnerPayScope(ctx, scope);\n    return next({ ctx });"]),
  F('B7', 'jurisdiction.ts', 'the strict setting is ignored', ['if (!screeningFailClosedIsExplicitlyOff(env)) return true;\n  return !isExplicitDevOrTest(env.APP_ENV);', 'return screeningFailClosedIsExplicitlyOff(env) && !isExplicitDevOrTest(env.APP_ENV);']),
  F('B8', 'jurisdiction.ts', 'a blank sanctions list lets a person through', ["if (screeningFailClosed && provenance.moneyGrade === 'unconfigured') {", "if (screeningFailClosed && !q.module && provenance.moneyGrade === 'unconfigured') {"]),
  C('B9', 'edge.ts', 'a forged identity is believed', ['} else if (!hmacSecret || !signatureMatches(raw, signature, hmacSecret, region)) {', '} else if (!hmacSecret) {']),
  C('B11', 'edge.ts', 'a forged identity is believed when the edge signs with its own key', ['if (!publicKey || !ed25519Matches(raw, signature, publicKey, region))', 'if (!publicKey)']),
  C('B10', 'edge.ts', 'an expired identity is believed', ["if (expiresAt.getTime() <= now.getTime()) return { principal: null, rejected: 'expired' };", '']),
];
