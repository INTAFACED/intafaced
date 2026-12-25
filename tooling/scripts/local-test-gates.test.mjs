import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { FOUNDER_STEPS_NAME, FOUNDER_VAULT_NAME, draftFounderVault } from './local-test-founders.mjs';
import {
  GuardError,
  approverSessions,
  assertLocalTarget,
  founderStepRefused,
  founderTotp,
  makeContext,
  mergeSteps,
} from './local-test-gates.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const script = resolve(here, 'local-test-gates.mjs');
const run = (home, args) => spawnSync(process.execPath, [script, ...args], { env: { ...process.env, HOME: home }, encoding: 'utf8' });

const home = mkdtempSync(join(tmpdir(), 'local-test-gates-test-'));
const state = join(home, '.intafaced', 'local-test-stack');
const ports = { edge: 14500, ledger: 14501, identity: 14502, trade: 14504, customer: 3210 };
const marker = (extra = {}) => JSON.stringify({ kind: 'intafaced-local-test-stack', ports, ...extra });
const refuses = (fn, re) => assert.throws(fn, (e) => e instanceof GuardError && re.test(e.message));
const shellState = process.env.LOCAL_STACK_STATE;
delete process.env.LOCAL_STACK_STATE;
try {
  refuses(() => assertLocalTarget({ home }), /state directory .* not found/);
  mkdirSync(state, { recursive: true });
  refuses(() => assertLocalTarget({ home }), /marker .* not found/);
  writeFileSync(join(state, 'LOCAL-TEST-STACK.json'), JSON.stringify({ kind: 'something-else', ports }));
  refuses(() => assertLocalTarget({ home }), /not a local test stack marker/);
  writeFileSync(join(state, 'LOCAL-TEST-STACK.json'), '{not json');
  refuses(() => assertLocalTarget({ home }), /unreadable/);

  writeFileSync(join(state, 'LOCAL-TEST-STACK.json'), JSON.stringify({ kind: 'intafaced-local-test-stack', ports: { edge: 14500 } }));
  refuses(() => assertLocalTarget({ home }), /does not list ports for ledger, identity, trade/);

  writeFileSync(join(state, 'LOCAL-TEST-STACK.json'), marker());
  assert.ok(assertLocalTarget({ home }).marker);
  refuses(() => assertLocalTarget({ home, urls: ['http://example.com:14500'] }), /not http:\/\/127\.0\.0\.1/);
  refuses(() => assertLocalTarget({ home, urls: ['http://10.0.0.5:14504'] }), /not http:\/\/127\.0\.0\.1/);
  refuses(() => assertLocalTarget({ home, urls: ['https://127.0.0.1:14504'] }), /not http:\/\/127\.0\.0\.1/);
  refuses(() => assertLocalTarget({ home, urls: ['http://127.0.0.1:9999'] }), /not a port of the local test stack/);

  const empty = mkdtempSync(join(tmpdir(), 'local-test-gates-empty-'));
  await assert.rejects(
    () => makeContext({ home: empty }),
    (e) => e instanceof GuardError,
  );
  rmSync(empty, { recursive: true, force: true });

  const nothing = mkdtempSync(join(tmpdir(), 'local-test-gates-none-'));
  for (const cmd of ['apply', 'operators', 'lifecycle', 'open', 'verify', 'status', ['posting-freeze', 'on'], ['posting-freeze', 'off']]) {
    const r = run(nothing, [cmd].flat());
    assert.equal(r.status, 1, `${cmd}: ${r.stderr}`);
    assert.match(r.stderr, /refusing: state directory .* not found/);
  }
  rmSync(nothing, { recursive: true, force: true });

  // Monotonic step merge: never clobbers a newer step backwards, and preserves untouched keys & sessions.
  assert.deepEqual(mergeSteps({ a: 105, b: 200, sessions: { a: { handle: 'x' } } }, { a: 100, b: 201 }), {
    a: 105,
    b: 201,
    sessions: { a: { handle: 'x' } },
  });

  // Concurrent founderTotp + founderStepRefused + approverSessions never reuse a step or clobber another founder backwards.
  const stepState = mkdtempSync(join(tmpdir(), 'local-test-gates-steps-'));
  try {
    const stepsFile = join(stepState, FOUNDER_STEPS_NAME);
    const baseStep = 1000;
    const stepCtx = {
      paths: { stateDir: stepState },
      clock: () => baseStep * 30_000,
      sleep: async () => {},
      totp: { totp: (secret, { at }) => `${secret}@${at.getTime() / 30_000}` },
    };
    const [a1, a2, b1] = await Promise.all([
      founderTotp(stepCtx, 'a', 'SEC_A'),
      founderTotp(stepCtx, 'a', 'SEC_A'),
      founderTotp(stepCtx, 'b', 'SEC_B'),
    ]);
    assert.deepEqual([a1, a2].sort(), ['SEC_A@1000', 'SEC_A@1001']);
    assert.equal(b1, 'SEC_B@1000');
    assert.deepEqual(JSON.parse(readFileSync(stepsFile, 'utf8')), { a: 1001, b: 1000 });

    const refused = founderStepRefused(stepCtx, 'b');
    assert.deepEqual(refused, { refused: 1000, current: 1000, next: 1001 });
    assert.deepEqual(JSON.parse(readFileSync(stepsFile, 'utf8')), { a: 1001, b: 1001 });

    // Stale founderOps snapshot: while founders are logging in, another worker advances founder b's step; saveSteps must keep max.
    const vault = draftFounderVault();
    vault.founders.forEach((f, i) => Object.assign(f, { userId: `founder-${i}`, totpSecret: `S${i}`, totpConfirmed: true }));
    writeFileSync(join(stepState, FOUNDER_VAULT_NAME), JSON.stringify(vault));
    writeFileSync(stepsFile, JSON.stringify({ a: 1000, b: 1000 }));
    let tick = 1005;
    let entered = 0;
    const pairCtx = {
      paths: { stateDir: stepState },
      sessionCache: null,
      clock: () => tick * 30_000,
      sleep: async () => {
        tick += 1;
      },
      log: () => {},
      totp: { totp: (secret, { at }) => `${secret}@${at.getTime() / 30_000}` },
      edge: {
        async mutate(_svc, proc, input) {
          assert.equal(proc, 'auth.login');
          entered += 1;
          if (entered === 2) {
            // Both a and b already reserved their steps; another worker writes a higher step for b before saveSteps runs.
            writeFileSync(stepsFile, JSON.stringify({ ...JSON.parse(readFileSync(stepsFile, 'utf8')), b: 1020 }));
          }
          const who = input.identifier === vault.founders[0].email ? 0 : 1;
          const sid = Buffer.from(JSON.stringify({ sid: `sess-${who}` })).toString('base64url');
          return { status: 200, json: { result: { data: { userId: `founder-${who}`, accessToken: `h.${sid}.s` } } } };
        },
      },
    };
    await approverSessions(pairCtx);
    const saved = JSON.parse(readFileSync(stepsFile, 'utf8'));
    assert.ok(saved.a >= 1005, `expected a >= 1005, got ${saved.a}`);
    assert.equal(saved.b, 1020, `expected b === 1020 (no backward clobber), got ${saved.b}`);
  } finally {
    rmSync(stepState, { recursive: true, force: true });
  }
} finally {
  rmSync(home, { recursive: true, force: true });
  if (shellState !== undefined) process.env.LOCAL_STACK_STATE = shellState;
}
console.log('local-test-gates: guard checks passed');
