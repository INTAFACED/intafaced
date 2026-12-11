import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  FLAG_REGISTRY,
  NOT_ENFORCED,
  WAITLIST_REFERRAL_FLAGS,
  assertEnabled,
  enforcedFlags,
  enforcementOf,
  FlagDisabledError,
  isEnabled,
  isEnforced,
} from './flags.js';

const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const SERVICES_DIR = join(REPO_ROOT, 'services');

const EDGE_ROUTES_URL = new URL('../../../services/svc-edge/src/routes.ts', import.meta.url).href;
const { UPSTREAMS: EDGE_UPSTREAMS } = (await import(EDGE_ROUTES_URL)) as { UPSTREAMS: readonly { module: string }[] };

function serviceSourceFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.tsx?$/.test(entry.name)) out.push(full);
    }
  };

  for (const service of readdirSync(SERVICES_DIR)) {
    const src = join(SERVICES_DIR, service, 'src');
    try {
      if (statSync(src).isDirectory()) walk(src);
    } catch {
    }
  }
  return out;
}

const SERVICE_FILES = serviceSourceFiles();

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

describe('no flag is enforced through this registry', () => {
  const RESOLVERS = ['isEnabled', 'resolveAll', 'explainAll', 'FLAG_REGISTRY', 'flagsForModule', 'flagDef', 'assertEnabled'];

  it('no services/*/src file imports a flag resolver from @intafaced/config except named request-path gates', { timeout: 20_000 }, () => {
    const offenders: string[] = [];
    const allowedAssertEnabled = new Set(['waitlist-service.ts']);

    for (const file of SERVICE_FILES) {
      const source = readFileSync(file, 'utf8');
      for (const match of source.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+'@intafaced\/config[^']*'/g)) {
        const named = (match[1] ?? '').split(',').map(
          (s) =>
            s
              .trim()
              .split(/\s+as\s+/)[0]
              ?.trim() ?? '',
        );
        const found = named.filter((n) => RESOLVERS.includes(n));
        const allowed =
          found.every((n) => n === 'assertEnabled') && allowedAssertEnabled.has(file.replace(/\\/g, '/').split('/').pop() ?? '');
        if (found.length > 0 && !allowed) offenders.push(`${file.slice(REPO_ROOT.length)} imports ${found.join(', ')}`);
      }
    }

    expect(offenders, offenders.join('\n')).toEqual([]);
  });
});

describe('enforcement lookups fail closed', () => {
  it('treats an unknown key as ungated rather than assuming a gate', () => {
    expect(enforcementOf('not.a.flag')).toEqual(NOT_ENFORCED);
    expect(isEnforced('not.a.flag')).toBe(false);
  });

  it('still refuses to resolve an unknown flag at all', () => {
    expect(() => isEnabled('not.a.flag', { drop: 'V' })).toThrow();
  });

  it('leaves a phase-gated flag off at every drop, including the last one', () => {
    for (const drop of ['0', 'I', 'II', 'III', 'IV', 'V'] as const) {
      expect(isEnabled('protocol.amm', { drop })).toBe(false);
    }
  });
});

describe('why the edge does not gate on these flags', () => {
  const ROUTED_MODULES: string[] = [...new Set(EDGE_UPSTREAMS.map((u) => u.module))];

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

  it('waitlist.enabled: env pin off is FlagDisabledError, not silent serve', () => {
    const ctx = { drop: '0' as const, env: { INTAFACED_FLAG_WAITLIST_ENABLED: 'off' } };
    expect(isEnabled('waitlist.enabled', ctx)).toBe(false);
    try {
      assertEnabled('waitlist.enabled', ctx);
      expect.unreachable('must refuse');
    } catch (err) {
      expect(err).toBeInstanceOf(FlagDisabledError);
      const e = err as FlagDisabledError;
      expect(e.code).toBe('flag.waitlist.enabled.disabled');
      expect(e.key).toBe('waitlist.enabled');
    }
  });

  it('referral.queue: env pin off is FlagDisabledError, not silent serve', () => {
    const ctx = { drop: '0' as const, env: { INTAFACED_FLAG_REFERRAL_QUEUE: 'off' } };
    expect(isEnabled('referral.queue', ctx)).toBe(false);
    expect(() => assertEnabled('referral.queue', ctx)).toThrow(FlagDisabledError);
  });
});
