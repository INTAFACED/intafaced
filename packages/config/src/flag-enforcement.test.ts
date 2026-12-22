import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FLAG_REGISTRY, WAITLIST_REFERRAL_FLAGS, assertEnabled, enforcedFlags, FlagDisabledError, isEnabled } from './flags.js';

const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const SERVICES_DIR = join(REPO_ROOT, 'services');

const EDGE_ROUTES_URL = new URL('../../../services/svc-edge/src/routes.ts', import.meta.url).href;
const { UPSTREAMS: EDGE_UPSTREAMS } = (await import(EDGE_ROUTES_URL)) as { UPSTREAMS: readonly { module: string }[] };

function bootEnvSource(service: string): string {
  const envRs = join(REPO_ROOT, 'crates', service, 'src', 'env.rs');
  if (existsSync(envRs)) {
    const code = readFileSync(envRs, 'utf8').replace(/\/\/.*$/gm, '');
    return (code.match(/"[A-Z][A-Z0-9_]*"/g) ?? []).join('\n');
  }
  return readFileSync(join(SERVICES_DIR, service, 'src', 'env.ts'), 'utf8');
}

describe('a declared gate exists in the service that is said to hold it', () => {
  it.each(enforcedFlags().map((f) => [f.key, f.enforcement] as const))('%s', (key, enforcement) => {
    if (enforcement.kind === 'none') throw new Error('unreachable — enforcedFlags() excludes none');

    if (enforcement.kind === 'request-path') {
      const service = join(SERVICES_DIR, enforcement.service, 'src', 'waitlist', 'waitlist-service.ts');
      const source = readFileSync(service, 'utf8');
      expect(source, `${key} claims assertEnabled on ${enforcement.service}`).toContain(`assertEnabled('${key}'`);
      const envFile = readFileSync(join(SERVICES_DIR, enforcement.service, 'src', 'env.ts'), 'utf8');
      expect(envFile, `${key} pin ${enforcement.envVar}`).toContain(enforcement.envVar);
      const router = readFileSync(join(SERVICES_DIR, enforcement.service, 'src', 'router.ts'), 'utf8');
      expect(router, `${key} surface ${enforcement.surface}`).toContain(enforcement.surface);
      return;
    }

    const source = bootEnvSource(enforcement.service);

    expect(source, `${key} claims ${enforcement.envVar} on ${enforcement.service}, and that file does not declare it`).toContain(
      enforcement.envVar,
    );
  });
});

describe('why the edge does not gate on these flags', () => {
  const NO_FEATURE_BEHIND_A_FLAG = ['pay'];
  const ROUTED_MODULES: string[] = [...new Set(EDGE_UPSTREAMS.map((u) => u.module))].filter(
    (module) => !NO_FEATURE_BEHIND_A_FLAG.includes(module),
  );

  const DEFAULT_DROP = '0' as const;

  it.each(ROUTED_MODULES)('every %s flag is off at the default drop, so a flag-gating edge would refuse it', (module) => {
    const flags = FLAG_REGISTRY.filter((f) => f.module === module);
    expect(flags.length, `${module} is routed but has no flag at all`).toBeGreaterThan(0);

    const live = flags.filter((f) => isEnabled(f.key, { drop: DEFAULT_DROP })).map((f) => f.key);
    const allowedOn = module === 'core-ops' ? ['waitlist.enabled', 'referral.queue'] : module === 'mining-pool' ? ['mining.testnet'] : [];
    expect(live, `${module} would still serve if the edge gated on flags`).toEqual(allowedOn);
  });
});

describe('waitlist / referral stay refuse-closed when OFF', () => {
  it.each(WAITLIST_REFERRAL_FLAGS)('%s: assertEnabled throws FlagDisabledError when overridden off', (key) => {
    expect(isEnabled(key, { drop: '0', overrides: { [key]: false } })).toBe(false);
    expect(() => assertEnabled(key, { drop: '0', overrides: { [key]: false } })).toThrow(FlagDisabledError);
    expect(() => assertEnabled(key, { drop: 'V', overrides: { [key]: false } })).toThrow(FlagDisabledError);
  });
});
