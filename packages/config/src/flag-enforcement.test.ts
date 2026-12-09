import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FLAG_REGISTRY, WAITLIST_REFERRAL_FLAGS, assertEnabled, enforcedFlags, FlagDisabledError, isEnabled } from './flags.js';

/**
 * DOES THE REGISTRY'S ENFORCEMENT CLAIM SURVIVE CONTACT WITH THE SERVICES?
 *
 * ── The finding this suite exists to keep fixed ─────────────────────────────
 *
 * `FLAG_REGISTRY` was read by exactly two things: its own unit test, and
 * `apps/admin`. The console rendered `isEnabled()` as the state of the
 * capability. At the default `LAUNCH_DROP=0` that meant an operator saw
 * `protocol.amm`, `academy.inviteLobbies` and `edge.gateway` reported OFF while
 * every one of those paths served traffic.
 *
 * A comment saying "these flags do not gate" would decay in a week. These
 * assertions read the services' own source and re-derive the answer, so the
 * registry cannot claim a gate that is not there, and cannot go on claiming
 * "not enforced" after someone wires one up.
 *
 * ── When one of these goes red ──────────────────────────────────────────────
 *
 * The fix is never to loosen the assertion. It is to update the `enforcement`
 * field on the flag so the registry matches what the code now does — which is
 * the whole point: the console reads that field, so correcting it is what makes
 * the console tell the truth again.
 */

const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const SERVICES_DIR = join(REPO_ROOT, 'services');

/**
 * svc-edge's live route table, imported at run time. Its path is a URL rather
 * than a static specifier only so this package's type program does not pull a
 * services/ file under its own rootDir; the value is the module's real export.
 */
const EDGE_ROUTES_URL = new URL('../../../services/svc-edge/src/routes.ts', import.meta.url).href;
const { UPSTREAMS: EDGE_UPSTREAMS } = (await import(EDGE_ROUTES_URL)) as { UPSTREAMS: readonly { module: string }[] };

/**
 * Where a service reads its boot-time env: `src/env.ts` for a Node service, the `"NAME"` string
 * constants in `crates/<service>/src/env.rs` for a Rust service (svc-academy, svc-tax).
 */
function bootEnvSource(service: string): string {
  const envRs = join(REPO_ROOT, 'crates', service, 'src', 'env.rs');
  if (existsSync(envRs)) {
    // Only string constants outside comments count: a comment naming the variable is not a switch.
    const code = readFileSync(envRs, 'utf8').replace(/\/\/.*$/gm, '');
    return (code.match(/"[A-Z][A-Z0-9_]*"/g) ?? []).join('\n');
  }
  return readFileSync(join(SERVICES_DIR, service, 'src', 'env.ts'), 'utf8');
}

describe('a declared gate exists in the service that is said to hold it', () => {
  /**
   * The half that catches a lie in the flattering direction: the registry
   * claiming `notify.fanout` is enforced after someone deletes
   * `NOTIFY_FANOUT_ENABLED`. Reading the service's own `env.ts` is the closest
   * a unit test gets to asking the running process.
   */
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
  /**
   * THE EVIDENCE FOR THE DECISION, RE-DERIVED RATHER THAN ASSERTED.
   *
   * The edge is the obvious chokepoint — it owns the route table and already
   * 404s unknown prefixes, so gating there would be one place instead of
   * sixteen. It is also the wrong answer, and this is why.
   *
   * `LAUNCH_DROP` defaults to `'0'`. At drop 0 the registry has waitlist and
   * referral on (`core-ops`), and `/api/ops` now routes that module — those two
   * stay live. Every other routed module's flags resolve off. An edge that
   * refused a request whose module had no live flag would still refuse identity
   * and trade. `edge.gateway` itself is drop I, so the gateway would refuse
   * before it got as far as asking about anything else.
   *
   * That is the case the brief called out: a flag that silently 404s a live
   * capability at drop 0 is worse than today. The module kill-switch already
   * gives the edge a real, live, audited control at module granularity
   * (`services/svc-edge/src/kill-switch.ts`); the launch flags are the rollout
   * plan on top of it, and the console now says so.
   *
   * Taken from svc-edge's own route table (`UPSTREAMS`) rather than hardcoded, so raising `LAUNCH_DROP`'s
   * default or moving a flag's drop turns this red and forces the argument to be
   * made again with the new numbers.
   */
  const ROUTED_MODULES: string[] = [...new Set(EDGE_UPSTREAMS.map((u) => u.module))];

  const DEFAULT_DROP = '0' as const;

  it.each(ROUTED_MODULES)('every %s flag is off at the default drop, so a flag-gating edge would refuse it', (module) => {
    const flags = FLAG_REGISTRY.filter((f) => f.module === module);
    expect(flags.length, `${module} is routed but has no flag at all`).toBeGreaterThan(0);

    const live = flags.filter((f) => isEnabled(f.key, { drop: DEFAULT_DROP })).map((f) => f.key);
    // waitlist/referral are drop-0 and live on module `core-ops`. `/api/ops`
    // routes that module; they must stay on at the default drop.
    const allowedOn = module === 'core-ops' ? ['waitlist.enabled', 'referral.queue'] : module === 'mining-pool' ? ['mining.testnet'] : [];
    expect(live, `${module} would still serve if the edge gated on flags`).toEqual(allowedOn);
  });
});

/**
 * Pin: waitlist / referral stay refuse-closed when the switch is OFF.
 * `isEnabled === false` is not enough — `assertEnabled` must throw
 * `FlagDisabledError`. Do not treat OFF as ready.
 */
describe('waitlist / referral stay refuse-closed when OFF', () => {
  it.each(WAITLIST_REFERRAL_FLAGS)('%s: assertEnabled throws FlagDisabledError when overridden off', (key) => {
    expect(isEnabled(key, { drop: '0', overrides: { [key]: false } })).toBe(false);
    expect(() => assertEnabled(key, { drop: '0', overrides: { [key]: false } })).toThrow(FlagDisabledError);
    expect(() => assertEnabled(key, { drop: 'V', overrides: { [key]: false } })).toThrow(FlagDisabledError);
  });
});
