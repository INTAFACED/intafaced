import assert from 'node:assert/strict';

import test from 'node:test';
import { tsImport } from 'tsx/esm/api';
import { BETA_SETTINGS, betaEnvs, betaSecretPlan, generateValues, secretUses, writeToGitHub } from './beta-secrets.mjs';
import { edgePrincipalPublicKeyFromPrivate } from '../scripts/local-test-stack.mjs';

const posture = await tsImport('../../packages/config/src/production-posture.ts', import.meta.url);

const config = await tsImport('../../packages/config/src/env.ts', import.meta.url);
const appEnv = await tsImport('../../packages/config/src/app-env.ts', import.meta.url);

const uses = secretUses();
const plan = betaSecretPlan(uses);
const names = plan.secrets.map((s) => s.name);

function refusalsOfPlannedSecrets(envs) {
  const planned = new Set(uses.map((u) => u.key));
  const out = [];
  for (const { name, env } of envs) {
    for (const issue of [...posture.productionPostureIssues(env), ...posture.productionPostureS2sIssues(env)])
      if ([...planned].some((k) => issue.startsWith(`${k} `)) || issue.includes('INTERNAL_SERVICE_BODY_BIND'))
        out.push(`${name}: ${issue}`);
    for (const schema of [config.internalServiceEnvSchema, config.authEnvSchema]) {
      const held = Object.keys(schema.shape).some((k) => k in env && planned.has(k));
      if (!held) continue;
      const r = schema.safeParse(env);
      if (!r.success) out.push(`${name}: ${r.error.issues.map((i) => i.path.join('.')).join(', ')}`);
    }
  }
  return out;
}

test('the same boot check refuses a planted dev value, published password, TEST marker or soft body binding', () => {
  const values = generateValues(plan);
  const planted = (name, value) => refusalsOfPlannedSecrets(betaEnvs(new Map(values).set(name, value), uses, plan));
  assert.ok(planted('JWT_ACCESS_SECRET', `dev-only-${'a'.repeat(40)}`).some((i) => i.includes('JWT_ACCESS_SECRET')));
  assert.ok(planted('SVC_IDENTITY_DB_PASSWORD', 'svc_identity').some((i) => i.startsWith('identity: DATABASE_URL')));
  assert.ok(planted('INTERNAL_SERVICE_SECRET', 'short').some((i) => i.includes('INTERNAL_SERVICE_SECRET')));
  const soft = betaEnvs(values, uses, plan).map(({ name, env }) => ({ name, env: { ...env, INTERNAL_SERVICE_BODY_BIND: 'accept-both' } }));
  assert.ok(refusalsOfPlannedSecrets(soft).length > 0, 'accept-both is refused');
  assert.ok(appEnv.hasLocalTestMarker(`local-test:${values.get('IDENTITY_PAY_QR_KEY')}`), 'the stack form would be refused');
});

function fakeGh({ environment = true, secrets = [] } = {}) {
  const calls = [];
  const gh = (args, input) => {
    calls.push({ args, input });
    if (args[0] === 'api') return { status: environment ? 0 : 1, stdout: '', stderr: environment ? '' : 'HTTP 404' };
    if (args[0] === 'secret' && args[1] === 'list')
      return { status: 0, stdout: JSON.stringify(secrets.map((name) => ({ name }))), stderr: '' };
    return { status: 0, stdout: `✓ Set ${args[2]}`, stderr: '' };
  };
  return { gh, calls };
}

test('write hands each value to gh on stdin only, never on a command line or on screen', () => {
  const { gh, calls } = fakeGh();
  const said = [];
  const { set, kept } = writeToGitHub({ env: 'beta', plan, gh, say: (l) => said.push(l) });
  assert.deepEqual(set, names);
  assert.deepEqual(kept, []);
  const sets = calls.filter((c) => c.args[0] === 'secret' && c.args[1] === 'set');
  assert.equal(sets.length, names.length);
  const values = sets.map((c) => c.input);
  assert.equal(new Set(values).size, values.length, 'every secret its own value');
  for (const c of sets) {
    assert.deepEqual(c.args.slice(3), ['--env', 'beta', '--repo', 'INTAFACED/intafaced']);
    assert.ok(c.input.length >= 32);
  }
  const visible = [...calls.flatMap((c) => c.args), ...said].join('\n');
  for (const v of values) assert.ok(!visible.includes(v), 'no value in any argument or printed line');
  const vars = calls.filter((c) => c.args[0] === 'variable').map((c) => `${c.args[2]}=${c.args.at(-1)}`);
  const edgePrivateCall = sets.find((c) => c.args[2] === 'EDGE_PRINCIPAL_PRIVATE_KEY');
  assert.ok(edgePrivateCall, 'EDGE_PRINCIPAL_PRIVATE_KEY is written as a secret');
  const expectedPub = edgePrincipalPublicKeyFromPrivate(edgePrivateCall.input);
  assert.deepEqual(vars, [`EDGE_PRINCIPAL_PUBLIC_KEY=${expectedPub}`, ...Object.entries(BETA_SETTINGS).map(([k, v]) => `${k}=${v}`)]);
});
