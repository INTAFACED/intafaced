import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { tsImport } from 'tsx/esm/api';
import { buildCommand } from './build-scope.mjs';
import { edgeUpstreamsOff, profileOff, stackProfile } from './local-stack-profile.mjs';
import { anvilArgs } from './local-test-chain.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const desk = { LOCAL_STACK_PROFILE: 'launch-desk' };
const offOnBeta = (name) => profileOff(name, desk);

test('a misspelled profile starts nothing, and Edge is told which services the beta leaves off', () => {
  assert.throws(() => stackProfile({ LOCAL_STACK_PROFILE: 'launchdesk' }), /all or one of launch-desk/);
  assert.deepEqual(edgeUpstreamsOff({ BANK_URL: 'bank', CAMPAIGNS_URL: 'campaigns' }, desk), ['CAMPAIGNS_URL']);
});

test("the beta runs every service the launch desk's walks use (#13674)", async () => {
  const { UPSTREAMS } = await tsImport('../../services/svc-edge/src/routes.ts', import.meta.url);
  const longestFirst = [...UPSTREAMS].sort((a, b) => b.prefix.length - a.prefix.length);
  const serviceOf = (api) => {
    const route = longestFirst.find((u) => api === u.prefix || api.startsWith(`${u.prefix}/`));
    return route?.envVar.replace(/_URL$/, '').toLowerCase().replaceAll('_', '-');
  };
  // J-home-ia-11 checks the whole tester build.
  const notOnBeta = ['J-home-ia-11'];
  const journeys = JSON.parse(readFileSync(path.join(ROOT, 'docs/roadmap/journeys.json'), 'utf8'));
  const launch = journeys.filter((j) => j.order === 1 && !notOnBeta.includes(j.id)).map((j) => j.id);
  const dir = path.join(ROOT, 'apps/customer/tests/real-app');
  const walks = readdirSync(dir).filter(
    (f) => f.endsWith('.pw.mjs') && launch.some((id) => f === `${id}.pw.mjs` || f.startsWith(`${id}-`)),
  );
  const missing = (off) =>
    walks.flatMap((f) => {
      const text = readFileSync(path.join(dir, f), 'utf8');
      const called = [...text.matchAll(/['"`](\/api\/[A-Za-z0-9/_.-]+)/g)].map((m) => serviceOf(m[1]));
      const restarted = [...text.matchAll(/restartService\(\s*'([^']+)'|'restart',\s*'([^']+)'/g)].map((m) => m[1] ?? m[2]);
      return [...new Set([...called, ...restarted])].filter((name) => name && off(name)).map((name) => `${f}: ${name}`);
    });
  assert.deepEqual(missing(offOnBeta), []);
  assert.deepEqual(
    missing((name) => name === 'quant').filter((m) => m.startsWith('J-wallet-13')),
    ['J-wallet-13.pw.mjs: quant'],
  );
});

test("the beta's builds run behind the desks its testers use, and a failed one fails (#12926)", () => {
  const env = { LOCAL_STACK_BUILD_SCOPE: 'low', XDG_RUNTIME_DIR: '/run/user/1' };
  const [, args] = buildCommand('pnpm', ['build'], { env, systemdRun: () => 'systemd-run' });
  assert.ok(args.includes('--scope'), 'without a scope systemd-run returns before the build ends, as if it had passed');
  assert.ok(Number(/CPUWeight=(\d+)/.exec(args.join(' '))[1]) < 1000, 'a build stays far behind the beta itself');
  assert.deepEqual(args.slice(args.indexOf('--')), ['--', 'pnpm', 'build']);
});

test("the beta's TEST chain keeps only the past it is told to, so it never fills the box's memory (#11282)", () => {
  assert.deepEqual(anvilArgs(1, 84532, undefined).slice(-2), ['--prune-history', '100']);
  assert.equal(anvilArgs(1, 84532, 'off').includes('--prune-history'), false);
  assert.deepEqual(anvilArgs(1, 84532, '3600').slice(-2), ['--prune-history', '3600']);
  assert.throws(() => anvilArgs(1, 84532, '0'), /LOCAL_STACK_CHAIN_HISTORY/);
});
